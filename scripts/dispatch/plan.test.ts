// The planner (CUL-1615) replayed on 2026-10-05: the 21:10Z Engines v3 slot arithmetic,
// the 084 clash, and the rules the prose kept dropping.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { parsePage } from './page.ts';
import * as F from './fixtures/facts-2026-10-05.ts';
import { PARKED_UNTIL_TRACK, autoEligible, bringsDecision, gateOf, pathsIn, planDispatch, planVerdict, queueCount, type PlanInput, type QueueItem } from './plan.ts';
import { WAITING_ON_PM } from './sort.ts';

const AT_2110 = '2026-10-05T21:10:19Z';

// The repo as the Engines v3 dispatcher read it at 21:10Z (its update 795e6582).
function enginesAt2110(over: Partial<PlanInput> = {}): PlanInput {
  return {
    now: AT_2110,
    project: F.ENGINES_V3,
    others: [F.OUT_OF_BETA],
    prs: [...F.MERGED, F.PR_1064, F.PR_1072_AT_2110, F.PR_1074_AT_2110],
    issues: F.ISSUES,
    claims: F.CLAIMS_AT_2110,
    sessions: F.SESSIONS_AT_2110,
    launches: F.LAUNCHES,
    mainMigrations: F.MAIN_MIGRATIONS_THROUGH_083,
    appliedMigrations: ['vet_call_cover'],
    productionLib: F.PRODUCTION_LIB,
    ...over,
  };
}

describe('the 10/5 21:10Z Engines v3 slot arithmetic', () => {
  const p = planDispatch(enginesAt2110());

  it('counts what the dispatcher counted, repo-wide, under the cap of 6', () => {
    expect(p.arithmetic).toBe('6 − PR-36 (#1072) − PR-36a (#1074) − PR-23c (claim, claude/engines-v3-pr23b-10051806) = 3');
    expect(p.slots).toBe(3);
  });

  it('reproduces the v1.3 line exactly at the old cap of 3', () => {
    // "Slots: 3 − PR-36 (#1072) − PR-36a (#1074) − PR-23c (outside claim) = 0."
    const old = planDispatch(enginesAt2110({ cap: 3 }));
    expect(old.arithmetic).toBe('3 − PR-36 (#1072) − PR-36a (#1074) − PR-23c (claim, claude/engines-v3-pr23b-10051806) = 0');
    expect(old.slots).toBe(0);
    expect(old.proposal).toEqual([]);
    // "Ready, over the cap" again: CUL-2886 held these clinical rows on the PM-waiting
    // sub-limit; since CUL-2995 a kept row posts and proceeds, so it waits on no one.
    expect(old.overCap).toEqual(['23a', '27b']);
  });

  it('parks Out of beta PR-60: no slot, files and its migration number reserved', () => {
    expect(p.parked.map((x) => x.label)).toEqual(['Out of beta PR-60 (#1064, parked)']);
    expect(p.reservations.find((r) => r.file === 'CLAUDE.md')!.holders).toEqual(['#1064 (Out of beta PR-60, parked)']);
  });

  it('shows the three sub-limits', () => {
    expect(p.subLimits).toEqual({ waitingOnPm: 3, writesProduction: 3, migrations: 1 });
  });

  it('proposes the two ready rows and holds the rest with a reason in words', () => {
    const why = (r: string) => p.verdicts.find((v) => v.row === r)!.reasons;
    // Clinical rows post and proceed (CUL-2995), so the PM-waiting sub-limit holds neither.
    expect(p.proposal).toEqual(['23a', '27b']);
    expect(why('23a')).toEqual([]);
    expect(why('27b')).toEqual([]);
    expect(why('23c')).toEqual(['a live claim on CUL-1600 (claude/engines-v3-pr23b-10051806, 2026-10-05T19:06:00Z)']);
    expect(why('13b')).toEqual(['a release gate in After: "rides the first build after 1.2.0" (move it to a Merge gate)']);
    expect(why('33')).toEqual(['after PR-31, not merged']);
    expect(why('36')).toEqual(['an open PR: #1072']);
  });

  it('never proposes a merged row (the "merged rows listed as ready" drift)', () => {
    const merged = new Set(p.verdicts.filter((v) => v.state.kind === 'merged').map((v) => v.row));
    expect(merged.size).toBeGreaterThan(40);
    for (const r of [...p.proposal, ...p.overCap]) expect(merged.has(r)).toBe(false);
  });

  it('a stale claim (over 24 hours, no open PR) holds nothing and takes no slot', () => {
    const q = planDispatch(enginesAt2110({ claims: [{ ...F.CLAIMS_AT_2110[0], at: '2026-10-04T19:00:00Z' }] }));
    expect(q.arithmetic).toBe('6 − PR-36 (#1072) − PR-36a (#1074) = 4');
    // The stale claim no longer holds it, and a clinical row waits on no one (CUL-2995).
    expect(q.verdicts.find((v) => v.row === '23c')!.reasons).toEqual([]);
  });
});

describe('the 084 clash', () => {
  it('holds PR-36a, whose PR took a number a parked PR already reserved', () => {
    const p = planDispatch(enginesAt2110());
    expect(p.clashes).toEqual([{ number: '084', keeps: '#1064 (Out of beta PR-60, parked)', renumbers: ['#1074 (PR-36a)'] }]);
    expect(p.verdicts.find((v) => v.row === '36a')!.reasons).toContain(
      'migration 084 clashes with #1064 (Out of beta PR-60, parked); #1074 renumbers to 085',
    );
  });

  it('tells a ready migration row the next free number, past every reserved one', () => {
    const p = planDispatch(enginesAt2110({ prs: [...F.MERGED, F.PR_1064] }));
    expect(p.nextMigration).toBe('085');
    // No clash holds it, and the clinical rows in flight no longer wait on the PM (CUL-2995).
    expect(p.verdicts.find((v) => v.row === '36a')!.reasons).toEqual([]);
  });

  it('once main carries 084, the parked PR is the one that renumbers', () => {
    const now = '2026-10-05T21:40:00Z';
    const p = planDispatch({
      ...enginesAt2110(),
      now,
      project: F.OUT_OF_BETA,
      others: [F.ENGINES_V3],
      prs: [...F.MERGED, F.PR_1064, { ...F.PR_1074_AT_2110, state: 'merged', mergedAt: '2026-10-05T21:33:36Z' }],
      mainMigrations: [...F.MAIN_MIGRATIONS_THROUGH_083, '084_vet_call_cover.sql'],
    });
    expect(p.clashes).toEqual([{ number: '084', keeps: 'main', renumbers: ['#1064 (PR-60, parked)'] }]);
    expect(p.verdicts.find((v) => v.row === '60')!.reasons).toContain('migration 084 clashes with main; #1064 renumbers to 085');
  });
});

describe('the sub-limits hold a ready row', () => {
  it('a migration row waits while another migration is in flight', () => {
    // 36a with no PR yet, beside #1074 as an unmatched open migration PR.
    const other = { ...F.PR_1074_AT_2110, number: 2000, title: 'Something else (CUL-9999)', headRef: 'claude/other' };
    const p = planDispatch(enginesAt2110({ prs: [...F.MERGED, F.PR_1064, other] }));
    expect(p.verdicts.find((v) => v.row === '36a')!.reasons).toContain('migrations: 1 of 1');
  });
});

describe('the gate predicate reads the kept list (CUL-2886) and stops only on a fork (CUL-2995)', () => {
  // A12, CUL-2995: a kept file no longer plan-gates; its reasons still decide `kept`.
  it('a kept row posts and proceeds; its kept answer is unchanged', () => {
    expect(gateOf({ what: 'x', note: '', migration: true }).planGated).toEqual(['migration']);
    const rls = gateOf({ what: 'x', note: 'rls-privacy-reviewer, in `scripts/dispatch/plan.ts`.', migration: false });
    expect(rls).toMatchObject({ line: 'routine', planGated: [], kept: 'stakes', keptReasons: ['stakes: privacy, RLS, Storage, deletion, export or share links'] });
    const clinical = gateOf({ what: 'x', note: '`scripts/dispatch/plan.ts`', migration: false }, { labels: ['Gate: clinical'] });
    expect(clinical).toMatchObject({ line: 'routine', kept: 'stakes' });
    // A12, CUL-2997: kept is reported, never a reason to keep a row from auto.
    expect(autoEligible(clinical)).toBe(true);
    expect(gateOf({ what: 'x', note: 'the Tier-2 edits in `scripts/dispatch/plan.ts`', migration: false })).toMatchObject({ line: 'routine', kept: 'scope' });
    expect(gateOf({ what: 'The board keeps a stale row', note: '`scripts/dispatch/board.ts`.', migration: false })).toMatchObject({ line: 'routine', planGated: [] });
  });

  it('a note that names a fork in advance waits for its go', () => {
    const g = gateOf({ what: 'x', note: 'Fork: does a saved visit move pets too? Edit `lib/vetVisits.ts`.', migration: false });
    expect(g).toMatchObject({ line: 'plan', planGated: ['fork: does a saved visit move pets too'] });
    const at = (note: string) => gateOf({ what: 'x', note: `${note} Edit \`lib/vetVisits.ts\`.`, migration: false }).planGated;
    expect(at('**Fork:** re-book or move in place?')).toEqual(['fork: re-book or move in place']);
    expect(at('fork: which pet keeps the report?')).toEqual(['fork: which pet keeps the report']);
    for (const none of ['Fork: none.', 'Fork: n/a.', 'Fork: —.', 'No fork here.']) expect(at(none)).toEqual([]);
  });

  it('planVerdict: a kept fork in the plan stops; a team call proceeds', () => {
    const g = gateOf({ what: 'x', note: '`lib/vetVisits.ts`', migration: false });
    expect(planVerdict(g, [])).toBe('proceeds');
    expect(planVerdict(g, [{ question: 'which helper name', kept: 'none' }])).toBe('proceeds');
    expect(planVerdict(g, [{ question: 'relax the pet trigger or re-book', kept: 'stakes' }])).toBe('stops (stakes fork: relax the pet trigger or re-book)');
    expect(planVerdict(gateOf({ what: 'x', note: '', migration: true }), [])).toBe('stops (migration)');
  });

  // The dry run in CUL-2995's Done when, on Correct the visit's own rows (page as of
  // 2026-12-04). Each plan's forks are what its session posted on its issue.
  it('dry run on Correct the visit: PR-09 proceeds, PR-08 stops, PR-03 (migration) stops', () => {
    const page = parsePage(fs.readFileSync(path.join(__dirname, 'fixtures/correct-the-visit.2026-12-04.page.md'), 'utf8'));
    const row = (id: string) => page.rows.find((r) => r.id === id)!;
    // PR-09 (CUL-2928): its plan named no question; it ran with no PM word.
    expect(planVerdict(gateOf(row('09')), [])).toBe('proceeds');
    // PR-08 (CUL-2824): its plan opened on a fork, 113's same-pet trigger (privacy, schema).
    expect(planVerdict(gateOf(row('08')), [{ question: 'relax the same-pet trigger (migration) or re-book under the new pet', kept: 'stakes' }])).toMatch(/^stops \(stakes fork/);
    // PR-03 (CUL-2931): a schema lane, so a migration whatever its plan says.
    expect(row('03').migration).toBe(true);
    expect(planVerdict(gateOf(row('03')), [])).toBe('stops (migration)');
    // Before CUL-2995 all six rows were plan-gated by file name; now only the migration is.
    expect(page.rows.filter((r) => gateOf(r).line === 'plan').map((r) => r.id)).toEqual(['03']);
  });

  it.each([
    ['plain additive words', 'Migration `supabase/migrations/105_add_food_note.sql` adds a nullable column, and `scripts/dispatch/plan.ts` reads it.'],
    ['a clinical-sounding column', 'Migration `supabase/migrations/105_add_wellness_score.sql` adds a nullable column.'],
    ['an unnamed migration', ''],
  ])('a migration row with %s is plan-gated, never routine or auto', (_k, note) => {
    const g = gateOf({ what: 'x', note, migration: true });
    expect(g.line).toBe('plan');
    expect(g.planGated[0]).toBe('migration');
    expect(autoEligible(g)).toBe(false);
  });

  it('keeps money, App Store and the irreversible, which the old predicate missed', () => {
    expect(gateOf({ what: 'a paywall on Ask', note: '', migration: false }).kept).toBe('stakes');
    expect(gateOf({ what: 'x', note: 'ships through App Review.', migration: false }).kept).toBe('stakes');
    expect(gateOf({ what: 'x', note: 'purge the drafts.', migration: false }).kept).toBe('stakes');
  });

  it('a taste call is reported on a BUILD row; a DISCOVERY row is the thing the PM reacts to', () => {
    expect(gateOf({ what: 'a new layout for the header', note: '`lib/haptics.ts`', migration: false })).toMatchObject({ line: 'routine', kept: 'taste' });
    const mock = gateOf({ what: 'a mock round for the header', note: '`docs/home-mockups.html`', migration: false });
    expect(mock).toMatchObject({ mode: 'DISCOVERY', planGated: [], kept: 'taste' });
    expect(autoEligible(mock)).toBe(false);
  });

  // CUL-2997 adversarial pass 2: `kept` held these from auto; the gate holds them itself now.
  it.each([
    ['create a table', 'Create a visit_notes table for the notes; `lib/visitNotes.ts` reads it.'],
    ['create an index', 'Create an index on entries (pet_id, logged_at); `lib/timeline.ts`.'],
    ['an RPC', 'Add a get_visit_summary RPC; `lib/visits.ts` calls it.'],
    ['a trigger', 'Add a trigger that stamps updated_at on entries; `lib/entries.ts`.'],
    ['an RLS policy', 'Tighten the visits select policy so a revoked viewer sees no rows; `lib/visits.ts`.'],
    ['a Storage bucket', 'Create the visit-photos Storage bucket, private; `lib/storage.ts`.'],
    ['NOT NULL', 'Make visits.pet_id NOT NULL; `lib/visits.ts`.'],
    ['a constraint', 'Widen the check constraint on entries.kind; `lib/entries.ts`.'],
    ['an enum type', 'Add regurgitation to the symptom_kind type; `lib/entries.ts`.'],
    ['the verb migrate', 'Migrate pets to per-household ownership; `lib/pets.ts`.'],
    ['a grant', 'Grant select on visit_notes to authenticated; `lib/visitNotes.ts`.'],
    ['a SQL file outside migrations', 'Run `scripts/sql/fix_visit_dates.sql` once; `lib/visits.ts`.'],
  ])('schema work worded as %s is a migration: plan-gated, never auto', (_k, note) => {
    const g = gateOf({ what: 'x', note, migration: false });
    expect(g.migration).toBe(true);
    expect(g.line).toBe('plan');
    expect(autoEligible(g)).toBe(false);
  });

  it('a schema or database lane is a migration; rls-privacy-reviewer alone is not', () => {
    expect(gateOf({ what: 'x', note: '`lib/visits.ts`.', migration: false, lane: 'db' }).migration).toBe(true);
    expect(gateOf({ what: 'x', note: '`lib/visits.ts`.', migration: false, lane: 'bookings' }).migration).toBe(false);
    expect(gateOf({ what: 'x', note: 'plan-gated: `rls-privacy-reviewer`. `lib/visits.ts`.', migration: false }).migration).toBe(false);
  });

  it.each([
    ['release to production', 'Release to production after review; `lib/a.ts`.'],
    ['db push', 'Run supabase db push; `lib/a.ts`.'],
    ['the SQL editor', 'Run the cleanup SQL in the Supabase SQL editor; `lib/a.ts`.'],
    ['the SQL editor alone', 'Paste the fix into the Supabase SQL editor; `lib/a.ts`.'],
    ['a key rotation', 'Rotate the anon key; `lib/a.ts`.'],
    ['a production hard delete', 'Hard-delete orphan entries in the production database; `lib/a.ts`.'],
  ])('a row that names %s is privileged, never auto', (_k, note) => {
    const g = gateOf({ what: 'x', note, migration: false });
    expect(g.privileged.length).toBeGreaterThan(0);
    expect(autoEligible(g)).toBe(false);
  });

  it('the label Gate: deploy is privileged, never auto', () => {
    const g = gateOf({ what: 'x', note: '`lib/a.ts`.', migration: false }, { labels: ['Gate: deploy'] });
    expect(g.privileged).toEqual(['kept: stakes: a production write (label Gate: deploy)']);
    expect(autoEligible(g)).toBe(false);
  });

  it('auto-eligible when BUILD, privilege-free and no migration, kept or not (CUL-2997)', () => {
    expect(autoEligible(gateOf({ what: 'The board keeps a stale row', note: '`scripts/dispatch/board.ts`.', migration: false }))).toBe(true);
    // Kept rows, each its own reason: intake, clinical server code, an unread surface, clinical copy, privacy.
    for (const [what, note] of [
      ['A refused meal keeps counting', '`lib/utils.ts`.'],
      ['Stop the extra line', 'edit supabase/functions/_shared/incident-tier.ts'],
      ['The board keeps a stale row', ''],
      ['x', 'tighten the clinical copy.'],
      ['x', 'rls-privacy-reviewer, in `lib/vetVisits.ts`.'],
    ]) {
      const g = gateOf({ what, note, migration: false });
      expect(g.kept).toBe('stakes');
      expect(autoEligible(g)).toBe(true);
    }
    expect(pathsIn('edit `lib/freeFedIntake.ts`, then supabase/functions/_shared/ and app.json.')).toEqual(['lib/freeFedIntake.ts', 'supabase/functions/_shared/', 'app.json']);
    // What still keeps a row from auto: a migration, a privileged verb, a DISCOVERY row.
    expect(autoEligible(gateOf({ what: 'x', note: '`lib/vetVisits.ts`.', migration: true }))).toBe(false);
    expect(autoEligible(gateOf({ what: 'x', note: 'merging redeploys `generate-report`.', migration: false }))).toBe(false);
    expect(autoEligible(gateOf({ what: 'a mock round', note: '', migration: false }))).toBe(false);
  });
});

it('drops merged rows from Auto (Out of beta carried five merged ones)', () => {
  const p = planDispatch({ ...enginesAt2110(), now: '2026-10-05T12:35:00Z', project: F.OUT_OF_BETA, others: [], previousAuto: ['27b', '27c', '28', '39b', '39c'] });
  expect(p.autoRows).toEqual([]);
});

it('a first dispatch has one slot, whatever the arithmetic', () => {
  const p = planDispatch(enginesAt2110({ project: { ...F.ENGINES_V3, firstDispatch: true } }));
  expect(p.slots).toBe(1);
  // One slot, and 23a takes it.
  expect(p.proposal).toEqual(['23a']);
});

describe('found by review (each red before its fix)', () => {
  const page = (rows: string, extra = '') => ({
    name: 'Tiny: a test page',
    description: `| PR | Issue(s) | What it is | After | Lane |\n| -- | -- | -- | -- | -- |\n${rows}\n\n### Never at the same time\n\n${extra}\n\n## End\n`,
  });
  const base = (over: Partial<PlanInput>): PlanInput => ({
    now: AT_2110, project: page('| 01 | CUL-1 | a | — | A |'), prs: [], issues: {}, claims: [], sessions: {}, launches: [], mainMigrations: [], ...over,
  });

  it('two sub-issues of one parent are two sessions in flight', () => {
    const pr = (number: number, issue: string) => ({ number, title: `Something (${issue})`, state: 'open' as const, headRef: `claude/x-${number}`, createdAt: AT_2110, lastCommitAt: AT_2110 });
    const p = planDispatch(base({
      prs: [pr(3, 'CUL-20'), pr(4, 'CUL-21')],
      issues: { 'CUL-20': { id: 'CUL-20', state: 'In Review', parentId: 'CUL-99' }, 'CUL-21': { id: 'CUL-21', state: 'In Review', parentId: 'CUL-99' } },
    }));
    expect(p.slots).toBe(4);
  });

  it('a combined row obeys the order rules that name its parts, and ranks by them', () => {
    const p = planDispatch(base({
      project: page('| 04 | CUL-4 | a | — | A |\n| 05 + 06 | CUL-5 | b | — | A |\n\n**Critical path to it:** PR-04 → PR-06', '* PR-04 → PR-05, strictly in order.'),
    }));
    const v = p.verdicts.find((x) => x.row === '05 + 06')!;
    expect(v.reasons).toEqual(['after PR-04 in "PR-04 → PR-05, strictly in order" (strictly in order)']);
    expect(v.rank).toBe(1);
  });

  // CUL-2249: Every iPhone's first run said its one gate "frees 0". A gate is written in
  // After and, since CUL-1621, as a blocks relation too; the relation is the same hold.
  it('a blocker that After already names is one hold, so ruling it frees the row', () => {
    for (const waitingOnPm of [false, true]) {
      const p = planDispatch(base({
        project: page('| 01 | CUL-1 | a | CUL-559 | A |\n| 02 | CUL-2 | b | CUL-559 | B |'),
        issues: {
          'CUL-1': { id: 'CUL-1', state: 'Todo', blockedBy: [{ id: 'CUL-559', open: true, waitingOnPm }] },
          'CUL-2': { id: 'CUL-2', state: 'Todo', blockedBy: [{ id: 'CUL-559', open: true, waitingOnPm }] },
          'CUL-559': { id: 'CUL-559', state: 'Todo' },
        },
      }));
      expect(p.verdicts.find((x) => x.row === '01')!.reasons).toEqual(['a PM action: "CUL-559"']);
      expect(p.pmHolds.map((h) => [h.key, h.freesOutright, h.rowsHeld])).toEqual([['CUL-559', ['01', '02'], ['01', '02']]]);
    }
  });

  it('a blocker After does not name still holds the row', () => {
    const p = planDispatch(base({
      issues: { 'CUL-1': { id: 'CUL-1', state: 'Todo', blockedBy: [{ id: 'CUL-7', open: true }] } },
    }));
    expect(p.verdicts.find((x) => x.row === '01')!.reasons).toEqual(['its issue waits: CUL-1 is blocked by CUL-7']);
  });
});

// D4 of CUL-2854 (CUL-2877): the cap counts what the PM can act on, and dispatch stops
// starting new decisions while the queue is over it.
describe('the PM queue cap (D4)', () => {
  const page = {
    name: 'Tiny: a test page',
    description: [
      '| PR | Issue(s) | What it is | After | Lane |',
      '| -- | -- | -- | -- | -- |',
      '| 01 | CUL-1 | The board keeps a stale row in `scripts/dispatch/board.ts` | — | A |',
      '| 02 | CUL-2 | A spec for the stall check in `scripts/dispatch/stall.ts` | — | B |',
      '| 03 | CUL-3 | Migration: a paywall column for Ask in `lib/ask.ts` | — | C |',
      '| 04 | CUL-4 | The status lines in `scripts/dispatch/status.ts` | — | D |',
      '| 05 | CUL-5 | The page parse, the ruling it needs, in `scripts/dispatch/page.ts` | — | E |',
      '',
      '## End',
      '',
    ].join('\n'),
  };
  const item = (n: number, labels: string[] = [WAITING_ON_PM], projectStarted?: boolean): QueueItem => ({ id: `CUL-${900 + n}`, labels, projectStarted });
  const queueOf = (n: number, extra: QueueItem[] = []) => [...Array.from({ length: n }, (_, i) => item(i)), ...extra];
  const at = (pmQueue?: QueueItem[], issues: PlanInput['issues'] = {}) =>
    planDispatch({ now: AT_2110, project: page, prs: [], issues, claims: [], sessions: {}, launches: [], mainMigrations: [], pmQueue });
  const held = (p: ReturnType<typeof at>) => p.queueHeld.map((h) => h.row);

  it('under the cap proposes every ready row, whatever it brings', () => {
    const p = at(queueOf(29));
    expect(p.queue).toEqual({ actionable: 29, parked: 0, cap: 30, over: false });
    expect(p.queueHeld).toEqual([]);
    expect(p.proposal).toEqual(['01', '02', '03', '04', '05']);
  });

  it('at the cap is not over it', () => {
    const p = at(queueOf(30));
    expect(p.queue!.over).toBe(false);
    expect(p.queueHeld).toEqual([]);
  });

  it('over the cap proposes only rows that bring no new decision, and says why the rest wait', () => {
    const p = at(queueOf(31), { 'CUL-4': { id: 'CUL-4', state: 'Todo', labels: [WAITING_ON_PM] } });
    expect(p.queue).toEqual({ actionable: 31, parked: 0, cap: 30, over: true });
    expect(p.proposal).toEqual(['01']);
    expect(p.queueHeld).toEqual([
      { row: '02', brings: ['a discovery deliverable'] },
      { row: '03', brings: ['a plan gate'] },
      { row: '04', brings: ['a pending ruling'] },
      { row: '05', brings: ['a ruling its note names'] },
    ]);
    // Held rows stay ready: the PM's typed `go <row>` still launches one; nothing else does.
    for (const r of held(p)) expect(p.verdicts.find((v) => v.row === r)!).toMatchObject({ ready: true, reasons: [] });
    expect(p.overCap).toEqual([]);
    expect(p.recommended).toEqual([]);
  });

  it('a round parked until its track starts comes off the count', () => {
    const parked = [item(50, [WAITING_ON_PM, PARKED_UNTIL_TRACK]), item(51, [WAITING_ON_PM, PARKED_UNTIL_TRACK])];
    const p = at(queueOf(30, parked));
    expect(p.queue).toEqual({ actionable: 30, parked: 2, cap: 30, over: false });
    expect(p.queueHeld).toEqual([]);
  });

  it('a round in a project that has not started comes off the count; one with no project counts', () => {
    expect(queueCount(queueOf(30, [item(60, [WAITING_ON_PM], false)]))).toEqual({ actionable: 30, parked: 1, cap: 30, over: false });
    expect(queueCount(queueOf(30, [item(61, [WAITING_ON_PM], undefined)]))).toMatchObject({ actionable: 31, over: true });
    expect(queueCount(queueOf(30, [item(62, [WAITING_ON_PM], true)]))).toMatchObject({ actionable: 31, over: true });
  });

  it('a note that says it needs no ruling brings none', () => {
    const g = gateOf({ what: 'The status lines in `scripts/dispatch/status.ts`', note: '', migration: false });
    const asks = { n: 0, parts: [] };
    expect(bringsDecision({ what: 'x', note: 'Needs no ruling: the page names the files.' }, g, asks)).toEqual([]);
    expect(bringsDecision({ what: 'x', note: 'Built without ruling.' }, g, asks)).toEqual([]);
    expect(bringsDecision({ what: 'x', note: 'Rides the ruling on CUL-1.' }, g, asks)).toEqual(['a ruling its note names']);
  });

  it('an issue listed twice counts once', () => {
    expect(queueCount([...queueOf(31), item(0)])).toMatchObject({ actionable: 31 });
  });

  it('no queue fact holds nothing and leaves the count unknown', () => {
    const p = at(undefined);
    expect(p.queue).toBeUndefined();
    expect(p.proposal).toEqual(['01', '02', '03', '04', '05']);
  });
});
