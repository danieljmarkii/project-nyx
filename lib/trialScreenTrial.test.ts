// CUL-2817 fork 1: the visit page asks which trial the trial screen would show before it
// opens that screen from an ENDED trial's row. Driven against a real database over the
// app's own schema, with the same statement the card and the screen read.

const { DatabaseSync } = require('node:sqlite');

interface RawDb {
  exec(sql: string): void;
  prepare(sql: string): { run(...p: unknown[]): unknown; get(...p: unknown[]): unknown };
  close(): void;
}
let mockDb: RawDb;
jest.mock('./db', () => ({
  getDb: () => ({
    getFirstAsync: jest.fn(async (sql: string, params: unknown[] = []) => mockDb.prepare(sql).get(...(params as never[])) ?? null),
  }),
}));

import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { MEDICATION_SCHEMA_SQL } from './medications';
import { DIET_TRIAL_SCHEMA_SQL } from './dietTrialMirror';
import { ENDED_TRIAL_GRACE_DAYS, readTrialScreenTrialId } from './dietTrialFacts';

const PET = 'pet-a';
// Local noon, so the day arithmetic below holds in every zone the suite runs in (C-29).
const NOW = new Date(2026, 10, 29, 12, 0, 0).getTime();
const dayKey = (daysAgo: number) => {
  const d = new Date(NOW - daysAgo * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function addTrial(id: string, status: string, endedDaysAgo: number | null, startedDaysAgo: number): void {
  mockDb
    .prepare(
      `INSERT INTO diet_trials (id, pet_id, started_at, target_duration_days, status, ended_at, created_at, updated_at, synced)
       VALUES (?, ?, ?, 56, ?, ?, 'c', 'u', 1)`,
    )
    .run(id, PET, dayKey(startedDaysAgo), status, endedDaysAgo === null ? null : dayKey(endedDaysAgo));
}

beforeEach(async () => {
  mockDb = new DatabaseSync(':memory:');
  for (const sql of [BASE_SCHEMA_SQL, MEDICATION_SCHEMA_SQL, DIET_TRIAL_SCHEMA_SQL]) mockDb.exec(sql);
  await applyColumnUpgrades(async (sql: string) => mockDb.exec(sql));
});
afterEach(() => mockDb.close());

describe('readTrialScreenTrialId', () => {
  it('is the ended trial while it sits inside the grace', async () => {
    addTrial('t-recent', 'completed', ENDED_TRIAL_GRACE_DAYS - 2, 80);
    expect(await readTrialScreenTrialId(PET, NOW)).toBe('t-recent');
  });

  // The PM's Sep 16 visit: the trial ended Oct 18, 42 days before Nov 29.
  it('is nothing once the ended trial is past the grace, so its row stays text', async () => {
    addTrial('t-sep', 'completed', 42, 117);
    expect(await readTrialScreenTrialId(PET, NOW)).toBeNull();
  });

  it('is the RUNNING trial when there is one, never the ended one beside it', async () => {
    addTrial('t-ended', 'completed', 3, 80);
    addTrial('t-running', 'active', null, 2);
    expect(await readTrialScreenTrialId(PET, NOW)).toBe('t-running');
  });

  it('never answers with another pet’s trial', async () => {
    addTrial('t-recent', 'completed', 2, 80);
    expect(await readTrialScreenTrialId('pet-b', NOW)).toBeNull();
  });
});
