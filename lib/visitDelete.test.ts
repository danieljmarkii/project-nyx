// Correct the visit row 10 (CUL-2826; spec §4.5 D6 with O2 and O3; CV-10): deleting a visit,
// driven against a REAL database built from the app's own schema constants (C-35, C-39). Every
// assertion is about what a ROW holds after the delete, on the spec's one fixture: Nyx, visits
// Jul 16, Sep 16 and Nov 14; on Sep 16 a trial linked to it, Nyx - Invoice filed under it, two
// asked questions on its booking and 1,817 characters of notes.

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
let mockFailOn: RegExp | null = null;

jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: async (sql: string, params: unknown[] = []) => {
      if (mockFailOn?.test(sql)) throw new Error('disk I/O error');
      return mockDb.prepare(sql).run(...(params as never[]));
    },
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

jest.mock('./sync', () => ({ syncPendingCareAcknowledgements: jest.fn(async () => undefined) }));

import { BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { readVisitCareAnswers } from './careAnswers';
import {
  logVisitFromAppointment,
  readAppointmentById,
  readVetVisitDetail,
  readVetVisitsHome,
  type AppointmentQuestion,
} from './vetVisits';
import {
  VisitDeleteRefused,
  deleteVetVisit,
  readVisitDeleteConsequence,
  visitDeleteConfirm,
  type VisitDeleteConsequence,
} from './visitDelete';

const PET = 'pet-nyx';
const SEEDED_AT = '2026-09-01T00:00:00.000Z';
const NOW = new Date(2026, 11, 2, 12, 0, 0); // Dec 2 2026, local noon
const NOTES = 'n'.repeat(1817);

const Q: AppointmentQuestion[] = [
  { id: 'q1', text: 'Is the trial worth continuing?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:00:00.000Z' },
  { id: 'q2', text: 'Which ear was it?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:01:00.000Z' },
];

function insert(table: string, row: Record<string, unknown>): void {
  const cols = Object.keys(row);
  mockDb.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c]));
}

function seedVisit(id: string, visitedAt: string, over: Record<string, unknown> = {}): void {
  insert('vet_visits', {
    id, pet_id: PET, visited_at: visitedAt, channel: 'in_clinic', notes: null, questions: null,
    deleted_at: null, created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1, ...over,
  });
}

function seedFixture(): void {
  seedVisit('v-jul', '2026-07-16');
  seedVisit('v-sep', '2026-09-16', { notes: NOTES });
  seedVisit('v-nov', '2026-11-14');
  insert('vet_appointments', {
    id: 'b-sep', pet_id: PET, scheduled_at: new Date(2026, 8, 16, 10, 0).toISOString(), clinic_name: 'Completely Cat Clinic',
    vet_name: 'Dr Coleman', reason: 'recheck', questions: JSON.stringify(Q), notes_draft: null,
    vet_visit_id: 'v-sep', cancelled_at: null, deleted_at: null, created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
  });
  insert('diet_trials', {
    id: 't-rc', pet_id: PET, food_label: 'Royal Canin Selected Protein', status: 'ended',
    started_at: '2026-08-04', ended_at: '2026-10-18', target_duration_days: 56, vet_visit_id: 'v-sep',
    created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
  });
  insert('vet_documents', {
    id: 'd-inv', pet_id: PET, vet_visit_id: 'v-sep', document_group_id: 'g-inv', kind: 'invoice',
    title: 'Nyx - Invoice', source: 'camera', mime_type: 'image/jpeg', storage_path: `${PET}/g-inv/0.jpg`, page_index: 0,
    created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
  });
  // A course on ANOTHER visit: never touched.
  insert('medications', {
    id: 'm-other', pet_id: PET, drug_name: 'Apoquel', status: 'active', started_at: '2026-11-14',
    vet_visit_id: 'v-nov', created_at: SEEDED_AT, updated_at: SEEDED_AT, synced: 1,
  });
}

function answer(id: string, visitId: string, sign: string, retracts: string | null = null): void {
  insert('care_acknowledgements', {
    id, pet_id: PET, symptom_type: sign, source: 'visit_answer', anchor_on: '2026-09-16',
    vet_visit_id: visitId, retracts, created_at: SEEDED_AT, synced: 1,
  });
}

const row = (table: string, id: string) => mockDb.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)!;

beforeEach(() => {
  mockFailOn = null;
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
  seedFixture();
});
afterEach(() => mockDb.close());

describe('deleteVetVisit (CV-10.2 to CV-10.5)', () => {
  it('CV-10.2: a soft delete through one writer; the row stays, re-queued', async () => {
    await deleteVetVisit('v-sep', NOW);
    const v = row('vet_visits', 'v-sep');
    expect(v.deleted_at).toBe(NOW.toISOString());
    expect(v.updated_at).toBe(NOW.toISOString());
    expect(v.synced).toBe(0);
    // Nothing removed anywhere.
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM vet_visits').get()!.n).toBe(3);
    expect(await readVetVisitDetail('v-sep')).toBeNull();
  });

  it('CV-10.3: exactly the trial and the document are untied; their rows otherwise unchanged', async () => {
    await deleteVetVisit('v-sep', NOW);
    const t = row('diet_trials', 't-rc');
    expect(t.vet_visit_id).toBeNull();
    expect(t.synced).toBe(0);
    expect(t.food_label).toBe('Royal Canin Selected Protein');
    expect(t.started_at).toBe('2026-08-04');
    expect(t.status).toBe('ended');
    const d = row('vet_documents', 'd-inv');
    expect(d.vet_visit_id).toBeNull();
    expect(d.deleted_at).toBeNull();
    expect(d.title).toBe('Nyx - Invoice');
    // Another visit's course is not touched.
    const m = row('medications', 'm-other');
    expect(m.vet_visit_id).toBe('v-nov');
    expect(m.synced).toBe(1);
    expect(m.updated_at).toBe(SEEDED_AT);
  });

  it('O2: in-room photos stay on the soft-deleted visit (nothing removes them)', async () => {
    insert('vet_visit_attachments', {
      id: 'a1', vet_visit_id: 'v-sep', pet_id: PET, local_uri: '', storage_path: `${PET}/v-sep/a1.jpg`, synced: 1,
    });
    await deleteVetVisit('v-sep', NOW);
    expect(row('vet_visit_attachments', 'a1').vet_visit_id).toBe('v-sep');
  });

  it('CV-10.4: the booking returns to Waiting on you with its questions and the notes (O3, equal)', async () => {
    const { bookingId } = await deleteVetVisit('v-sep', NOW);
    expect(bookingId).toBe('b-sep');
    const b = row('vet_appointments', 'b-sep');
    expect(b.vet_visit_id).toBeNull();
    expect(b.released_from_visit_id).toBe('v-sep');
    expect(b.notes_draft).toBe(NOTES);
    expect(JSON.parse(b.questions as string)).toEqual(Q);
    expect(b.synced).toBe(0);
    const home = await readVetVisitsHome(PET, NOW);
    expect(home.awaiting.map((a) => a.id)).toEqual(['b-sep']);
    expect(home.visits.map((v) => v.id)).not.toContain('v-sep');
  });

  it('CV-10.4: delete, reopen from Waiting on you, Save: one live visit results', async () => {
    await deleteVetVisit('v-sep', NOW);
    const appt = await readAppointmentById('b-sep');
    expect(appt).not.toBeNull();
    const id = await logVisitFromAppointment({ appointment: appt!, visitedAt: '2026-09-16', now: NOW });
    const live = mockDb.prepare(
      `SELECT id, notes FROM vet_visits WHERE visited_at = '2026-09-16' AND deleted_at IS NULL`,
    ).all();
    expect(live).toEqual([{ id, notes: NOTES }]);
    expect(row('vet_appointments', 'b-sep').vet_visit_id).toBe(id);
  });

  it('a visit with no notes leaves the booking\'s own draft as it is (team call)', async () => {
    mockDb.prepare(`UPDATE vet_visits SET notes = NULL WHERE id = 'v-sep'`).run();
    mockDb.prepare(`UPDATE vet_appointments SET notes_draft = 'kept' WHERE id = 'b-sep'`).run();
    await deleteVetVisit('v-sep', NOW);
    expect(row('vet_appointments', 'b-sep').notes_draft).toBe('kept');
  });

  it('CV-10.5: every standing answer gets a retraction row; nothing is removed', async () => {
    answer('a-vomit', 'v-sep', 'vomit');
    answer('a-itch', 'v-sep', 'itch');
    answer('a-old', 'v-sep', 'stool');
    answer('a-old-undo', 'v-sep', 'stool', 'a-old');
    answer('a-other', 'v-nov', 'vomit');
    const { retracted } = await deleteVetVisit('v-sep', NOW);
    expect(retracted.sort()).toEqual(['itch', 'vomit']);
    expect(await readVisitCareAnswers('v-sep')).toEqual(new Set());
    // Another visit's answer still stands.
    expect(await readVisitCareAnswers('v-nov')).toEqual(new Set(['vomit']));
    expect(mockDb.prepare('SELECT COUNT(*) AS n FROM care_acknowledgements').get()!.n).toBe(7);
  });

  it('the louder order: a failed tombstone leaves the answers taken back and the visit standing', async () => {
    answer('a-vomit', 'v-sep', 'vomit');
    mockFailOn = /UPDATE vet_visits/;
    await expect(deleteVetVisit('v-sep', NOW)).rejects.toThrow('disk I/O error');
    expect(row('vet_visits', 'v-sep').deleted_at).toBeNull();
    expect(row('vet_appointments', 'b-sep').vet_visit_id).toBe('v-sep');
    expect(row('diet_trials', 't-rc').vet_visit_id).toBe('v-sep');
    expect(await readVisitCareAnswers('v-sep')).toEqual(new Set());
  });

  it('a failed untie rolls the whole delete back', async () => {
    mockFailOn = /UPDATE vet_appointments/;
    await expect(deleteVetVisit('v-sep', NOW)).rejects.toThrow('disk I/O error');
    expect(row('vet_visits', 'v-sep').deleted_at).toBeNull();
    expect(row('diet_trials', 't-rc').vet_visit_id).toBe('v-sep');
  });

  it('refuses a visit already deleted (another phone) and writes nothing', async () => {
    mockDb.prepare(`UPDATE vet_visits SET deleted_at = '2026-12-01T00:00:00.000Z' WHERE id = 'v-sep'`).run();
    await expect(deleteVetVisit('v-sep', NOW)).rejects.toBeInstanceOf(VisitDeleteRefused);
    expect(row('vet_appointments', 'b-sep').vet_visit_id).toBe('v-sep');
    expect(row('vet_visits', 'v-sep').deleted_at).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('readVisitDeleteConsequence (CV-10.1)', () => {
  it('the fixture: booking with 2 questions and notes, trial and invoice stay, no report line', async () => {
    const c = (await readVisitDeleteConsequence('v-sep', NOW))!;
    expect(c.booking).toEqual({ day: '2026-09-16', questionCount: 2 });
    expect(c.hasNotes).toBe(true);
    expect(c.photoCount).toBe(0);
    expect(c.stays).toEqual({ courses: [], trials: ['Royal Canin Selected Protein'], documents: ['Nyx - Invoice'] });
    expect(c.answersStand).toBe(false);
    // Nov 14 is later, so Sep 16 is not where the report starts.
    expect(c.reportStart).toBeNull();
  });

  it('the latest exam names the previous one; a contact in between does not count', async () => {
    seedVisit('v-call', '2026-10-01', { channel: 'phone' });
    expect((await readVisitDeleteConsequence('v-nov', NOW))!.reportStart).toEqual({ previous: '2026-09-16' });
  });

  it('a deleted earlier visit is not named; with none left, the report no longer starts from a visit', async () => {
    mockDb.prepare(`UPDATE vet_visits SET deleted_at = 'x' WHERE id IN ('v-jul', 'v-sep')`).run();
    expect((await readVisitDeleteConsequence('v-nov', NOW))!.reportStart).toEqual({ previous: null });
  });

  it('today\'s or a future visit, a call, and a same-day twin exam anchor nothing', async () => {
    seedVisit('v-today', '2026-12-02');
    expect((await readVisitDeleteConsequence('v-today', NOW))!.reportStart).toBeNull();
    seedVisit('v-call2', '2026-11-20', { channel: 'phone' });
    expect((await readVisitDeleteConsequence('v-call2', NOW))!.reportStart).toBeNull();
    seedVisit('v-twin', '2026-11-14');
    expect((await readVisitDeleteConsequence('v-nov', NOW))!.reportStart).toBeNull();
  });

  it('counts the photos and the visit\'s own questions when there is no booking', async () => {
    seedVisit('v-cold', '2026-10-05', { notes: 'x', questions: JSON.stringify(Q) });
    for (const id of ['p1', 'p2']) {
      insert('vet_visit_attachments', { id, vet_visit_id: 'v-cold', pet_id: PET, local_uri: '', storage_path: `${PET}/v-cold/${id}.jpg`, synced: 1 });
    }
    const c = (await readVisitDeleteConsequence('v-cold', NOW))!;
    expect(c.booking).toBeNull();
    expect(c.visitQuestionCount).toBe(2);
    expect(c.photoCount).toBe(2);
  });

  it('answers that stand say so; a missing visit reads null', async () => {
    answer('a1', 'v-sep', 'vomit');
    expect((await readVisitDeleteConsequence('v-sep', NOW))!.answersStand).toBe(true);
    expect(await readVisitDeleteConsequence('v-none', NOW)).toBeNull();
  });
});

describe('visitDeleteConfirm (CV-10.1, mock §E1)', () => {
  const base: VisitDeleteConsequence = {
    petId: PET, visitedAt: '2026-09-16', photoCount: 0,
    booking: { day: '2026-09-16', questionCount: 2 }, hasNotes: true, visitQuestionCount: 0,
    stays: { courses: [], trials: ['Royal Canin Selected Protein'], documents: ['Nyx - Invoice'] },
    answersStand: true, reportStart: null,
  };

  it('the fixture reads as the frame', () => {
    expect(visitDeleteConfirm(base, 'Nyx', NOW)).toEqual({
      title: 'Delete this visit?',
      sentences: [
        'The Sep 16 booking goes back to Waiting on you with its 2 questions and your notes.',
        'The trial and Nyx - Invoice stay on Nyx’s record, untied.',
        'Anything you marked as talked about here shows on Home again.',
      ],
    });
  });

  it('a visit with no booking leads with the loss', () => {
    const { sentences } = visitDeleteConfirm(
      { ...base, booking: null, visitQuestionCount: 2, photoCount: 2 }, 'Nyx', NOW,
    );
    expect(sentences[0]).toBe('Its notes, 2 questions and 2 photos are deleted for good.');
  });

  it('a booked visit with photos leads with them, in the booking\'s sentence', () => {
    const { sentences } = visitDeleteConfirm({ ...base, photoCount: 1 }, 'Nyx', NOW);
    expect(sentences[0]).toBe(
      'Its 1 photo from the visit is deleted for good, and the Sep 16 booking goes back to Waiting on you with its 2 questions and your notes.',
    );
    expect(visitDeleteConfirm({ ...base, booking: null, hasNotes: false, photoCount: 1 }, 'Nyx', NOW).sentences[0])
      .toBe('Its 1 photo is deleted for good.');
  });

  it('the report line names the previous visit, or says the report no longer starts from one', () => {
    expect(visitDeleteConfirm({ ...base, reportStart: { previous: '2026-07-16' } }, 'Nyx', NOW).sentences.at(-1))
      .toBe('Nyx’s vet report will start from the Jul 16 visit instead.');
    expect(visitDeleteConfirm({ ...base, reportStart: { previous: null } }, 'Nyx', NOW).sentences.at(-1))
      .toBe('Nyx’s vet report will no longer start from a visit.');
  });

  it('never more than four sentences, never an exclamation, never an empty body (the copy test)', () => {
    for (const booking of [null, { day: '2026-09-16', questionCount: 0 }, { day: '2026-09-16', questionCount: 3 }]) {
      for (const photoCount of [0, 1, 4]) {
        for (const hasNotes of [false, true]) {
          for (const stays of [
            { courses: [], trials: [], documents: [] },
            { courses: ['Apoquel'], trials: [], documents: [] },
            { courses: ['A', 'B'], trials: ['T1', 'T2'], documents: ['D'] },
          ]) {
            for (const answersStand of [false, true]) {
              for (const reportStart of [null, { previous: null }, { previous: '2026-07-16' }]) {
                const { sentences } = visitDeleteConfirm(
                  { ...base, booking, photoCount, hasNotes, visitQuestionCount: booking ? 0 : 1, stays, answersStand, reportStart },
                  'Nyx',
                  NOW,
                );
                expect(sentences.length).toBeLessThanOrEqual(4);
                for (const s of sentences) {
                  expect(s).toMatch(/^[A-Z].*\.$/);
                  expect(s).not.toContain('!');
                  expect(s).not.toMatch(/ {2}|undefined|null/);
                }
              }
            }
          }
        }
      }
    }
  });
});
