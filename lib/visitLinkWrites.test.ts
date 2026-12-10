// CUL-2821 — attach, take off and move, driven against a REAL database (CV-05.1 to CV-05.8).
//
// `node:sqlite` over the app's schema constants, the `lib/vetVisitWrites.test.ts` harness:
// every assertion is about what a row HOLDS after a write, and a stub that answers
// `{ changes: 1 }` to everything cannot see a refused compare-and-set or a column that
// must not move (C-39). The rule itself is `lib/visitClaim.test.ts`; this suite proves the
// writers ENFORCE it, and that every reader shows an item under the visit it names now.
//
// The fixture is the spec's (§4.5): Nyx, visits on Jul 16, Sep 16 and Nov 14 of 2026, the
// Royal Canin trial that began Aug 4 and ended Oct 18 linked to Sep 16, and *Nyx - Invoice*
// filed under Sep 16.

const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number };
    all(...params: unknown[]): Record<string, unknown>[];
  };
  close(): void;
}

let mockDb: RawDb;

const mockRunAsync = jest.fn(async (sql: string, params: unknown[] = []) =>
  mockDb.prepare(sql).run(...(params as never[])),
);
const mockGetAllAsync = jest.fn(async (sql: string, params: unknown[] = []) =>
  mockDb.prepare(sql).all(...(params as never[])),
);
/** CUL-3089: runs once after the next origin read, so a test can land a write between read and take off. */
let mockAfterOriginRead: (() => void) | null = null;
const mockGetFirstAsync = jest.fn(async (sql: string, params: unknown[] = []) => {
  const row = mockDb.prepare(sql).all(...(params as never[]))[0] ?? null;
  if (/SELECT visit_origin FROM/.test(sql) && mockAfterOriginRead) {
    const between = mockAfterOriginRead;
    mockAfterOriginRead = null;
    between();
  }
  return row;
});
const mockWithTransactionAsync = jest.fn(async (cb: () => Promise<void>) => {
  mockDb.exec('BEGIN');
  try {
    await cb();
    mockDb.exec('COMMIT');
  } catch (e) {
    mockDb.exec('ROLLBACK');
    throw e;
  }
});

jest.mock('./db', () => ({
  getDb: () => ({
    runAsync: mockRunAsync,
    getAllAsync: mockGetAllAsync,
    getFirstAsync: mockGetFirstAsync,
    withTransactionAsync: mockWithTransactionAsync,
  }),
}));

// Vet Files' library module reaches the client for signed URLs; nothing here calls it.
jest.mock('./supabase', () => ({ supabase: {} }));

import { BASE_SCHEMA_SQL } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { linkVetDocumentVisit, refileVetDocumentUnderVisit, takeVetDocumentOffVisit } from './vetDocumentLibrary';
import { readVetDocumentDetail } from './vetDocumentDetail';
import {
  attachToVisit,
  linkTrialToVisit,
  moveToVisit,
  readAttachCandidates,
  readMoveTargets,
  readVetVisitDetail,
  readVetVisitsHome,
  readVisitLinks,
  takeOffVisit,
  takeOffVisitKeepingOrigin,
  undoTakeOff,
  VisitClaimRefused,
} from './vetVisits';

const PET = 'pet-nyx';
const JUL = 'v-jul-16';
const SEP = 'v-sep-16';
const NOV = 'v-nov-14';
const TRIAL = 't-royal-canin';
const INVOICE = 'g-invoice';
/** The stamp every seeded row carries, so a write that moved `updated_at` is visible. */
const SEEDED_AT = '2026-11-01T00:00:00.000Z';
const NOW = new Date(2026, 10, 30, 12);

function seedVisit(id: string, day: string, over: { pet?: string; deleted?: boolean; channel?: string } = {}): void {
  mockDb
    .prepare(
      `INSERT INTO vet_visits (id, pet_id, visited_at, clinic_name, deleted_at, channel, created_at, updated_at, synced)
       VALUES (?, ?, ?, 'Riverside Animal Hospital', ?, ?, ?, ?, 1)`,
    )
    .run(id, over.pet ?? PET, day, over.deleted ? SEEDED_AT : null, over.channel ?? 'in_clinic', SEEDED_AT, SEEDED_AT);
}

function seedCourse(
  id: string,
  name: string,
  startedAt: string,
  over: { endedAt?: string | null; status?: string; visit?: string | null; pet?: string } = {},
): void {
  mockDb
    .prepare(
      `INSERT INTO medications (id, pet_id, drug_name, dose_amount, doses_per_day, started_at, status, ended_at,
                                vet_visit_id, created_at, updated_at, synced)
       VALUES (?, ?, ?, '5 mg', 1, ?, ?, ?, ?, ?, ?, 1)`,
    )
    .run(id, over.pet ?? PET, name, startedAt, over.status ?? 'active', over.endedAt ?? null, over.visit ?? null, SEEDED_AT, SEEDED_AT);
}

function seedTrial(id: string, startedAt: string, over: { endedAt?: string | null; status?: string; visit?: string | null } = {}): void {
  mockDb
    .prepare(
      `INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, ended_at, food_label,
                                vet_visit_id, created_at, updated_at, synced)
       VALUES (?, ?, ?, 56, ?, ?, 'Royal Canin Selected Protein PR, Dry', ?, ?, ?, 1)`,
    )
    .run(id, PET, startedAt, over.status ?? 'active', over.endedAt ?? null, over.visit ?? null, SEEDED_AT, SEEDED_AT);
}

function seedDocument(groupId: string, visit: string | null): void {
  mockDb
    .prepare(
      `INSERT INTO vet_documents (id, pet_id, vet_visit_id, document_group_id, kind, title, source, storage_path,
                                  mime_type, page_index, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, 'invoice', 'Nyx - Invoice', 'camera', ?, 'image/jpeg', 0, ?, ?, 1)`,
    )
    .run(`${groupId}-p0`, PET, visit, groupId, `u/${groupId}.jpg`, SEEDED_AT, SEEDED_AT);
}

const row = (table: string, id: string) => mockDb.prepare(`SELECT * FROM ${table} WHERE id = ?`).all(id)[0];
const count = (table: string) => Number(mockDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0].n);
const without = (r: Record<string, unknown>, cols: string[]) =>
  Object.fromEntries(Object.entries(r).filter(([c]) => !cols.includes(c)));
/** The columns a link write may move. Everything else on the row must be byte-identical. */
const LINK_WRITE = ['vet_visit_id', 'updated_at', 'synced', 'sync_attempts', 'sync_error'];

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof VisitClaimRefused) return e.reason;
    throw e;
  }
  return 'NOT REFUSED';
}

beforeEach(() => {
  mockRunAsync.mockClear();
  mockDb = new DatabaseSync(':memory:') as RawDb;
  mockDb.exec(BASE_SCHEMA_SQL);
  mockDb.exec(MEDICATION_SCHEMA_SQL);
  mockDb.exec(DIET_TRIAL_SCHEMA_SQL);
  seedVisit(JUL, '2026-07-16');
  seedVisit(SEP, '2026-09-16');
  seedVisit(NOV, '2026-11-14');
  seedTrial(TRIAL, '2026-08-04', { endedAt: '2026-10-18', status: 'completed', visit: SEP });
  seedDocument(INVOICE, SEP);
});

afterEach(() => mockDb.close());

describe('Add to this visit lists every item with its reason (CV-05.1)', () => {
  beforeEach(() => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
    seedCourse('m-zyrtec', 'Zyrtec', '2026-08-30');
    seedCourse('m-cerenia', 'Cerenia', '2026-11-20');
    seedCourse('m-motozol', 'Motozol', '2026-07-16', { visit: JUL });
    seedCourse('m-old', 'Metronidazole', '2026-08-30', { endedAt: '2026-09-15', status: 'completed' });
    seedCourse('m-other-pet', 'Apoquel', '2026-09-16', { pet: 'pet-other' });
  });

  it('on Sep 16: the two it may claim are enabled, the rest are listed with why', async () => {
    const res = await readAttachCandidates(SEP, NOW);
    expect(res?.visitDay).toBe('2026-09-16');
    const byTitle = Object.fromEntries(res!.candidates.map((c) => [c.title, [c.verdict.allowed, c.line]]));
    expect(byTitle).toEqual({
      Prednisolone: [true, 'Started Sep 16, the day of this visit'],
      Zyrtec: [true, 'Started Aug 30 · running on Sep 16'],
      Cerenia: [false, 'Started Nov 20, after the Nov 14 visit'],
      Motozol: [false, 'On the Jul 16 visit'],
      Metronidazole: [false, 'Started Aug 30, ended before this visit'],
    });
    // Allowed rows lead; nothing of another pet's is here; the trial already on this visit is not offered.
    expect(res!.candidates.map((c) => c.verdict.allowed)).toEqual([true, true, false, false, false]);
  });

  it('returns null for a visit that is not on the record', async () => {
    expect(await readAttachCandidates('v-nowhere', NOW)).toBeNull();
  });
});

describe('attachToVisit enforces D3 inside the write', () => {
  it('attaches a course that began on the visit day, moving only the link and the sync columns', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
    const before = row('medications', 'm-pred');

    await attachToVisit('course', 'm-pred', SEP);

    const after = row('medications', 'm-pred');
    expect(after).toMatchObject({ vet_visit_id: SEP, synced: 0, sync_attempts: 0, sync_error: null });
    expect(after.updated_at).not.toBe(SEEDED_AT);
    expect(without(after, LINK_WRITE)).toEqual(without(before, LINK_WRITE));
  });

  it('REFUSES an old visit claiming a newer prescription, and writes nothing (CV-05.7)', async () => {
    seedCourse('m-cerenia', 'Cerenia', '2026-11-20');
    const before = row('medications', 'm-cerenia');

    expect(await refusal(attachToVisit('course', 'm-cerenia', SEP))).toBe('started_after_visit');
    expect(await refusal(attachToVisit('course', 'm-cerenia', JUL))).toBe('started_after_visit');
    expect(row('medications', 'm-cerenia')).toEqual(before);

    // An August visit logged late cannot claim it either.
    seedVisit('v-aug-10', '2026-08-10');
    expect(await refusal(attachToVisit('course', 'm-cerenia', 'v-aug-10'))).toBe('started_after_visit');
    expect(row('medications', 'm-cerenia')).toEqual(before);

    // The Nov 14 visit can.
    await attachToVisit('course', 'm-cerenia', NOV);
    expect(row('medications', 'm-cerenia').vet_visit_id).toBe(NOV);
  });

  it('REFUSES a course already on another live visit: it can never name two (CV-05.7)', async () => {
    seedCourse('m-motozol', 'Motozol', '2026-07-16', { visit: JUL });
    const before = row('medications', 'm-motozol');
    expect(await refusal(attachToVisit('course', 'm-motozol', SEP))).toBe('on_other_visit');
    expect(row('medications', 'm-motozol')).toEqual(before);
  });

  it('takes over a link to a DELETED visit, compare-and-set on the link it read', async () => {
    seedVisit('v-deleted', '2026-09-10', { deleted: true });
    seedCourse('m-pred', 'Prednisolone', '2026-09-16', { visit: 'v-deleted' });
    await attachToVisit('course', 'm-pred', SEP);
    expect(row('medications', 'm-pred').vet_visit_id).toBe(SEP);
  });

  it('refuses a link to a visit this phone does not hold', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16', { visit: 'v-not-hydrated' });
    expect(await refusal(attachToVisit('course', 'm-pred', SEP))).toBe('on_unknown_visit');
    expect(row('medications', 'm-pred').vet_visit_id).toBe('v-not-hydrated');
  });

  it('refuses another pet’s visit, a deleted visit and a missing item', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
    seedVisit('v-other-pet', '2026-09-16', { pet: 'pet-other' });
    seedVisit('v-deleted', '2026-09-16', { deleted: true });
    expect(await refusal(attachToVisit('course', 'm-pred', 'v-other-pet'))).toBe('visit_gone');
    expect(await refusal(attachToVisit('course', 'm-pred', 'v-deleted'))).toBe('visit_gone');
    expect(await refusal(attachToVisit('course', 'm-nowhere', SEP))).toBe('item_gone');
    expect(row('medications', 'm-pred').vet_visit_id).toBeNull();
  });

  it('attaching what is already here writes nothing and re-queues nothing', async () => {
    const before = row('diet_trials', TRIAL);
    await attachToVisit('trial', TRIAL, SEP);
    expect(row('diet_trials', TRIAL)).toEqual(before);
  });

  it('two attaches for one course: the second is refused, the first stands', async () => {
    seedCourse('m-zyrtec', 'Zyrtec', '2026-08-30');
    await attachToVisit('course', 'm-zyrtec', SEP);
    expect(await refusal(attachToVisit('course', 'm-zyrtec', NOV))).toBe('on_other_visit');
    expect(row('medications', 'm-zyrtec').vet_visit_id).toBe(SEP);
  });
});

describe('takeOffVisit writes the link to NULL and nothing else (CV-05.2)', () => {
  it('leaves every date, status and count where it was', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16', { visit: SEP });
    const before = { trial: row('diet_trials', TRIAL), course: row('medications', 'm-pred') };
    const counts = { meds: count('medications'), trials: count('diet_trials'), visits: count('vet_visits'), docs: count('vet_documents') };

    expect(await takeOffVisit('trial', TRIAL, SEP)).toBe(true);
    expect(await takeOffVisit('course', 'm-pred', SEP)).toBe(true);

    const trial = row('diet_trials', TRIAL);
    expect(trial).toMatchObject({ vet_visit_id: null, synced: 0, status: 'completed', started_at: '2026-08-04', ended_at: '2026-10-18' });
    expect(trial.updated_at).not.toBe(SEEDED_AT);
    expect(without(trial, LINK_WRITE)).toEqual(without(before.trial, LINK_WRITE));
    expect(without(row('medications', 'm-pred'), LINK_WRITE)).toEqual(without(before.course, LINK_WRITE));
    expect({ meds: count('medications'), trials: count('diet_trials'), visits: count('vet_visits'), docs: count('vet_documents') }).toEqual(counts);
  });

  it('returns false and writes nothing when the item no longer names this visit', async () => {
    seedCourse('m-motozol', 'Motozol', '2026-07-16', { visit: JUL });
    const before = row('medications', 'm-motozol');
    expect(await takeOffVisit('course', 'm-motozol', SEP)).toBe(false);
    expect(row('medications', 'm-motozol')).toEqual(before);
  });
});

describe('Undo, and attaching again after it lapses (O1, CV-05.7)', () => {
  it('Undo puts the same link back', async () => {
    await takeOffVisit('trial', TRIAL, SEP);
    expect(await undoTakeOff('trial', TRIAL, SEP)).toBe(true);
    expect(row('diet_trials', TRIAL)).toMatchObject({ vet_visit_id: SEP, synced: 0 });
  });

  it('the Sep 16 trial: taken off, the Undo let lapse, attached again', async () => {
    await takeOffVisit('trial', TRIAL, SEP);
    // No Undo. Under D3 as first ruled this was a one-way door (the trial began Aug 4,
    // before the visit). O1 admits it: it was running on Sep 16.
    const res = await readAttachCandidates(SEP, NOW);
    expect(res!.candidates.find((c) => c.id === TRIAL)).toMatchObject({
      verdict: { allowed: true, how: 'running_on' }, line: 'Started Aug 4 · running on Sep 16',
    });
    await attachToVisit('trial', TRIAL, SEP);
    expect(row('diet_trials', TRIAL).vet_visit_id).toBe(SEP);
  });

  it('Undo does not take a link made since the take off', async () => {
    seedCourse('m-zyrtec', 'Zyrtec', '2026-08-30', { visit: SEP });
    await takeOffVisit('course', 'm-zyrtec', SEP);
    await attachToVisit('course', 'm-zyrtec', NOV);
    expect(await undoTakeOff('course', 'm-zyrtec', SEP)).toBe(false);
    expect(row('medications', 'm-zyrtec').vet_visit_id).toBe(NOV);
  });

  it('Undo cannot point at a deleted visit or another pet’s', async () => {
    await takeOffVisit('trial', TRIAL, SEP);
    seedVisit('v-other-pet', '2026-09-16', { pet: 'pet-other' });
    expect(await undoTakeOff('trial', TRIAL, 'v-other-pet')).toBe(false);
    mockDb.prepare('UPDATE vet_visits SET deleted_at = ? WHERE id = ?').run(SEEDED_AT, SEP);
    expect(await undoTakeOff('trial', TRIAL, SEP)).toBe(false);
    expect(row('diet_trials', TRIAL).vet_visit_id).toBeNull();
  });
});

describe('moveToVisit is one compare-and-set, to a visit D3 allows (CV-05.3)', () => {
  beforeEach(() => seedCourse('m-zyrtec', 'Zyrtec', '2026-08-30', { visit: SEP }));

  it('offers only the visits the rule allows, newest first', async () => {
    // Running on Nov 14; began after Jul 16 and before the next visit (Sep 16).
    expect((await readMoveTargets('course', 'm-zyrtec', SEP, NOW)).map((t) => [t.visitId, t.label])).toEqual([
      [NOV, 'Nov 14 · Riverside Animal Hospital'],
      [JUL, 'Jul 16 · Riverside Animal Hospital'],
    ]);
    // The trial had ended before Nov 14: only Jul 16 could take it.
    expect((await readMoveTargets('trial', TRIAL, SEP, NOW)).map((t) => t.visitId)).toEqual([JUL]);
    // Asked about a visit the item is not on: nothing.
    expect(await readMoveTargets('course', 'm-zyrtec', NOV, NOW)).toEqual([]);
  });

  it('moves the link in one UPDATE and leaves the course as it was', async () => {
    const before = row('medications', 'm-zyrtec');
    mockRunAsync.mockClear();

    await moveToVisit('course', 'm-zyrtec', SEP, NOV);

    expect(mockRunAsync).toHaveBeenCalledTimes(1);
    const after = row('medications', 'm-zyrtec');
    expect(after).toMatchObject({ vet_visit_id: NOV, synced: 0 });
    expect(without(after, LINK_WRITE)).toEqual(without(before, LINK_WRITE));
  });

  it('refuses a target the rule does not allow', async () => {
    expect(await refusal(moveToVisit('trial', TRIAL, SEP, NOV))).toBe('ended_before');
    expect(row('diet_trials', TRIAL).vet_visit_id).toBe(SEP);
  });

  it('refuses when the item is no longer on the visit the sheet opened from', async () => {
    await moveToVisit('course', 'm-zyrtec', SEP, NOV);
    expect(await refusal(moveToVisit('course', 'm-zyrtec', SEP, JUL))).toBe('stale');
    expect(row('medications', 'm-zyrtec').vet_visit_id).toBe(NOV);
  });
});

describe('first wins stands for the chips (CV-05.8)', () => {
  it('a trial kept at one visit and ended at another stays with the visit that first linked it', async () => {
    mockDb.prepare('UPDATE diet_trials SET vet_visit_id = NULL WHERE id = ?').run(TRIAL);
    expect((await linkTrialToVisit(TRIAL, SEP)).linked).toBe(true);
    // The Nov 14 visit's chip ends the trial and tries to link it: zero rows, Sep 16 keeps it.
    expect((await linkTrialToVisit(TRIAL, NOV)).linked).toBe(false);
    expect(row('diet_trials', TRIAL).vet_visit_id).toBe(SEP);
  });
});

describe('a document comes off a visit, and goes back, by compare-and-set (CV-05.4)', () => {
  const doc = () => row('vet_documents', `${INVOICE}-p0`);

  it('take off un-files it and deletes nothing', async () => {
    const before = doc();
    expect(await takeVetDocumentOffVisit(INVOICE, SEP)).toBe(true);
    expect(doc()).toMatchObject({ vet_visit_id: null, deleted_at: null, synced: 0 });
    expect(doc().updated_at).not.toBe(SEEDED_AT);
    expect(without(doc(), LINK_WRITE)).toEqual(without(before, LINK_WRITE));
    expect(count('vet_documents')).toBe(1);
    expect(count('vet_visits')).toBe(3);
  });

  it('take off leaves a document that was refiled elsewhere meanwhile', async () => {
    await linkVetDocumentVisit(INVOICE, NOV);
    const before = doc();
    expect(await takeVetDocumentOffVisit(INVOICE, SEP)).toBe(false);
    expect(doc()).toEqual(before);
  });

  it('Undo files it back, but never over a refile made since, a deleted visit or another pet’s', async () => {
    await takeVetDocumentOffVisit(INVOICE, SEP);
    seedVisit('v-other-pet', '2026-09-16', { pet: 'pet-other' });
    expect(await refileVetDocumentUnderVisit(INVOICE, 'v-other-pet')).toBe(false);
    expect(await refileVetDocumentUnderVisit(INVOICE, SEP)).toBe(true);
    expect(doc().vet_visit_id).toBe(SEP);

    await takeVetDocumentOffVisit(INVOICE, SEP);
    await linkVetDocumentVisit(INVOICE, NOV);
    expect(await refileVetDocumentUnderVisit(INVOICE, SEP)).toBe(false);
    expect(doc().vet_visit_id).toBe(NOV);

    await takeVetDocumentOffVisit(INVOICE, NOV);
    mockDb.prepare('UPDATE vet_visits SET deleted_at = ? WHERE id = ?').run(SEEDED_AT, NOV);
    expect(await refileVetDocumentUnderVisit(INVOICE, NOV)).toBe(false);
    expect(doc().vet_visit_id).toBeNull();
  });

  it('a soft-deleted page keeps the link it had: neither writer touches it', async () => {
    mockDb
      .prepare(
        `INSERT INTO vet_documents (id, pet_id, vet_visit_id, document_group_id, kind, title, source, storage_path,
                                    mime_type, page_index, deleted_at, created_at, updated_at, synced)
         VALUES ('g-invoice-gone', ?, ?, ?, 'invoice', 'Nyx - Invoice', 'camera', 'u/gone.jpg', 'image/jpeg', 1, ?, ?, ?, 1)`,
      )
      .run(PET, SEP, INVOICE, SEEDED_AT, SEEDED_AT, SEEDED_AT);
    const gone = () => row('vet_documents', 'g-invoice-gone');
    const before = gone();
    expect(await takeVetDocumentOffVisit(INVOICE, SEP)).toBe(true);
    expect(gone()).toEqual(before);
    mockDb.prepare('UPDATE vet_documents SET vet_visit_id = NULL WHERE id = ?').run('g-invoice-gone');
    const unfiled = gone();
    expect(await refileVetDocumentUnderVisit(INVOICE, SEP)).toBe(true);
    expect(gone()).toEqual(unfiled);
  });

  it('Undo is all or nothing over a document’s pages: a part-refiled group is left alone', async () => {
    mockDb
      .prepare(
        `INSERT INTO vet_documents (id, pet_id, vet_visit_id, document_group_id, kind, title, source, storage_path,
                                    mime_type, page_index, created_at, updated_at, synced)
         VALUES ('g-invoice-p1', ?, ?, ?, 'invoice', 'Nyx - Invoice', 'camera', 'u/p1.jpg', 'image/jpeg', 1, ?, ?, 1)`,
      )
      .run(PET, NOV, INVOICE, SEEDED_AT, SEEDED_AT);
    mockDb.prepare('UPDATE vet_documents SET vet_visit_id = NULL WHERE id = ?').run(`${INVOICE}-p0`);
    expect(await refileVetDocumentUnderVisit(INVOICE, SEP)).toBe(false);
    expect(doc().vet_visit_id).toBeNull();
    expect(row('vet_documents', 'g-invoice-p1').vet_visit_id).toBe(NOV);
  });

  it('neither writes a visit: the report window cannot move (D7)', async () => {
    const visits = mockDb.prepare('SELECT * FROM vet_visits ORDER BY id').all();
    await takeVetDocumentOffVisit(INVOICE, SEP);
    await refileVetDocumentUnderVisit(INVOICE, SEP);
    expect(mockDb.prepare('SELECT * FROM vet_visits ORDER BY id').all()).toEqual(visits);
  });
});

describe('every reader shows the item under the visit it names now (CV-05.5)', () => {
  beforeEach(() => seedCourse('m-zyrtec', 'Zyrtec', '2026-08-30'));

  /** What each client reader says about each visit, in one comparable shape. */
  async function everyReader() {
    const visits = mockDb.prepare('SELECT * FROM vet_visits WHERE deleted_at IS NULL').all() as never[];
    const links = await readVisitLinks(visits);
    const home = await readVetVisitsHome(PET, NOW);
    // The document's own page in Vet Files: where it says it is filed.
    const invoice = await readVetDocumentDetail(INVOICE, NOW);
    const out: Record<string, unknown> = {};
    for (const id of [JUL, SEP, NOV]) {
      const detail = await readVetVisitDetail(id);
      out[id] = {
        page: {
          courses: detail!.medications.map((m) => m.drugName),
          trials: detail!.trials.map((t) => t.id),
          documents: detail!.documents.map((d) => d.groupId),
        },
        links: {
          meds: links.get(id)!.medicationNames, trials: links.get(id)!.trialCount, documents: links.get(id)!.documentCount,
        },
        // The vet page's row and History's: the plan tags are built from the same links.
        row: home.visits.find((v) => v.id === id)!.tags.map((t) => t.kind).sort(),
      };
    }
    return { ...out, filed: { [INVOICE]: invoice?.vetVisitId } };
  }

  const nothing = { page: { courses: [], trials: [], documents: [] }, links: { meds: [], trials: 0, documents: 0 }, row: [] };

  it('after an attach, a move and a take off', async () => {
    await attachToVisit('course', 'm-zyrtec', SEP);
    expect(await everyReader()).toEqual({
      [JUL]: nothing,
      [SEP]: {
        page: { courses: ['Zyrtec'], trials: [TRIAL], documents: [INVOICE] },
        links: { meds: ['Zyrtec'], trials: 1, documents: 1 },
        row: ['diet', 'document', 'med'],
      },
      [NOV]: nothing,
      filed: { [INVOICE]: SEP },
    });

    await moveToVisit('course', 'm-zyrtec', SEP, NOV);
    await linkVetDocumentVisit(INVOICE, NOV);
    expect(await everyReader()).toEqual({
      [JUL]: nothing,
      [SEP]: {
        page: { courses: [], trials: [TRIAL], documents: [] },
        links: { meds: [], trials: 1, documents: 0 },
        row: ['diet'],
      },
      [NOV]: {
        page: { courses: ['Zyrtec'], trials: [], documents: [INVOICE] },
        links: { meds: ['Zyrtec'], trials: 0, documents: 1 },
        row: ['document', 'med'],
      },
      filed: { [INVOICE]: NOV },
    });

    await takeOffVisit('course', 'm-zyrtec', NOV);
    await takeOffVisit('trial', TRIAL, SEP);
    await takeVetDocumentOffVisit(INVOICE, NOV);
    expect(await everyReader()).toEqual({ [JUL]: nothing, [SEP]: nothing, [NOV]: nothing, filed: { [INVOICE]: null } });
    // Taken off, never deleted: the file is still in Vet Files and the course and trial are still on the record.
    expect(count('vet_documents')).toBe(1);
    expect(row('vet_documents', `${INVOICE}-p0`)).toMatchObject({ deleted_at: null, vet_visit_id: null, synced: 0 });
    expect(count('medications')).toBe(1);
    expect(count('diet_trials')).toBe(1);
  });
});

// ── CUL-3037: the visit summary origin follows the link on the phone (migration 130's rule) ──
describe('the origin marker rides every link write (CUL-3037)', () => {
  it('Add to this visit from a proposal writes summary_added with the link', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
    await attachToVisit('course', 'm-pred', SEP, 'summary_added');
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: 'summary_added' });
  });

  it('a take off clears it, and the Undo puts back the origin it is handed', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
    await attachToVisit('course', 'm-pred', SEP, 'summary_added');
    expect(await takeOffVisit('course', 'm-pred', SEP)).toBe(true);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: null, visit_origin: null });
    expect(await undoTakeOff('course', 'm-pred', SEP, 'summary_added')).toBe(true);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: 'summary_added' });
  });

  it('the QUIET case: a course taken off and later linked by hand carries no stale origin', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
    mockDb.prepare(`UPDATE medications SET vet_visit_id = ?, visit_origin = 'summary_made' WHERE id = 'm-pred'`).run(SEP);
    await takeOffVisit('course', 'm-pred', SEP);
    await attachToVisit('course', 'm-pred', SEP); // by hand: no origin
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: null });
  });

  it('a move clears it, as the server trigger does', async () => {
    seedCourse('m-pred', 'Prednisolone', '2026-09-16', { visit: SEP });
    mockDb.prepare(`UPDATE medications SET visit_origin = 'summary_made' WHERE id = 'm-pred'`).run();
    await moveToVisit('course', 'm-pred', SEP, NOV);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: NOV, visit_origin: null });
  });
});

// ── CUL-3089: a take off and Undo never leave a course saved from a visit without its marker ──
describe('the take off keeps the origin it cleared for the Undo (CUL-3089)', () => {
  const markCourse = (origin: string | null) =>
    mockDb.prepare(`UPDATE medications SET vet_visit_id = ?, visit_origin = ? WHERE id = 'm-pred'`).run(SEP, origin);
  const pulled = () =>
    mockDb.prepare(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('medications', ?)`).run(SEEDED_AT);

  beforeEach(() => {
    mockAfterOriginRead = null;
    seedCourse('m-pred', 'Prednisolone', '2026-09-16');
  });

  it('instance 2: a fill landing between the read and the take off is the origin the Undo restores', async () => {
    pulled();
    markCourse(null);
    // The hydrate fill teaches the phone the server's marker after the first read.
    mockAfterOriginRead = () =>
      mockDb.prepare(`UPDATE medications SET visit_origin = 'summary_made' WHERE id = 'm-pred'`).run();
    const res = await takeOffVisitKeepingOrigin('course', 'm-pred', SEP);
    expect(res).toEqual({ status: 'took', origin: 'summary_made' });
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: null, visit_origin: null, synced: 0 });
    expect(await undoTakeOff('course', 'm-pred', SEP, 'summary_made')).toBe(true);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: 'summary_made' });
  });

  it('instance 1: a NULL origin while the re-pull is pending is not known, so nothing is taken off (PM ruling A2)', async () => {
    markCourse(null); // no watermark: the visit_origin re-pull has not landed
    const before = row('medications', 'm-pred');
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'syncing' });
    // Nothing written: the link, the origin, the version and the queue flag are as they were.
    expect(row('medications', 'm-pred')).toEqual(before);
  });

  it('the re-pull landing afterwards lets the same take off through, with its marker kept for the Undo', async () => {
    markCourse(null);
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'syncing' });
    // The re-pull fills the marker the server holds and sets the watermark.
    mockDb.prepare(`UPDATE medications SET visit_origin = 'summary_made' WHERE id = 'm-pred'`).run();
    pulled();
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'took', origin: 'summary_made' });
  });

  it('an origin that never holds still is refused, never taken off without its marker', async () => {
    pulled();
    markCourse('summary_made');
    // An unknown stored value reads as no origin, so the compare-and-set can never hold.
    mockDb.prepare(`UPDATE medications SET visit_origin = 'something_else' WHERE id = 'm-pred'`).run();
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'syncing' });
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: 'something_else' });
  });

  it('a marker the phone already holds is known while the re-pull is pending, and comes back', async () => {
    markCourse('summary_made');
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'took', origin: 'summary_made' });
    expect(await undoTakeOff('course', 'm-pred', SEP, 'summary_made')).toBe(true);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: 'summary_made' });
  });

  it('a course that never held the marker is unchanged once pulled: the Undo restores no origin', async () => {
    pulled();
    markCourse(null);
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'took', origin: null });
    expect(await undoTakeOff('course', 'm-pred', SEP, null)).toBe(true);
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: SEP, visit_origin: null });
  });

  it('an item no longer on this visit is not taken off and offers nothing to undo', async () => {
    pulled();
    mockDb.prepare(`UPDATE medications SET vet_visit_id = ? WHERE id = 'm-pred'`).run(NOV);
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'gone' });
    expect(row('medications', 'm-pred')).toMatchObject({ vet_visit_id: NOV });
  });

  it('a pending phone whose link moved to another visit reads gone, never syncing, and writes nothing', async () => {
    mockDb.prepare(`UPDATE medications SET vet_visit_id = ? WHERE id = 'm-pred'`).run(NOV);
    const before = row('medications', 'm-pred');
    expect(await takeOffVisitKeepingOrigin('course', 'm-pred', SEP)).toEqual({ status: 'gone' });
    expect(row('medications', 'm-pred')).toEqual(before);
  });

  it('a pulled trial saved from a summary is taken off with its marker, and the Undo restores it', async () => {
    mockDb.prepare(`INSERT INTO sync_watermarks (table_name, watermark) VALUES ('diet_trials', ?)`).run(SEEDED_AT);
    mockDb.prepare(`UPDATE diet_trials SET visit_origin = 'summary_made' WHERE id = ?`).run(TRIAL);
    expect(await takeOffVisitKeepingOrigin('trial', TRIAL, SEP)).toEqual({ status: 'took', origin: 'summary_made' });
    expect(await undoTakeOff('trial', TRIAL, SEP, 'summary_made')).toBe(true);
    expect(row('diet_trials', TRIAL)).toMatchObject({ vet_visit_id: SEP, visit_origin: 'summary_made' });
  });

  it('a trial reads its own table\'s re-pull', async () => {
    seedTrial('t-pending', '2026-09-16', { visit: SEP });
    pulled(); // medications pulled, diet_trials not
    expect(await takeOffVisitKeepingOrigin('trial', 't-pending', SEP)).toEqual({ status: 'syncing' });
  });
});
