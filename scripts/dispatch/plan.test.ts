// The planner (CUL-1615) replayed on 2026-10-05: the 21:10Z Engines v3 slot arithmetic,
// the 084 clash, and the rules the prose kept dropping.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { pausesOf, startsNow, type Go } from './go.ts';
import { parsePage } from './page.ts';
import * as F from './fixtures/facts-2026-10-05.ts';
import { finding } from './fixtures/sort-retro4.ts';
import { PARKED_UNTIL_TRACK, asksOf, gateOf, pathsIn, planDispatch, planVerdict, plainText, questionIn, queueCount, type ClaimFact, type IssueFact, type Launch, type Plan, type PlanInput, type PrFact, type QueueItem, type RowState, type SessionBucket } from './plan.ts';
import type { RowId } from './rules.ts';
import { WAITING_ON_PM, type Candidate } from './sort.ts';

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

  it('a stale claim (over 24 hours, no open PR, its session gone) holds nothing and takes no slot', () => {
    const [claim] = F.CLAIMS_AT_2110;
    const q = planDispatch(enginesAt2110({ claims: [{ ...claim, at: '2026-10-04T19:00:00Z' }], sessions: { ...F.SESSIONS_AT_2110, [claim.session!]: 'gone' } }));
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
  ])('a migration row with %s is plan-gated, never routine', (_k, note) => {
    const g = gateOf({ what: 'x', note, migration: true });
    expect(g.line).toBe('plan');
    expect(g.planGated[0]).toBe('migration');
  });

  it('keeps money, App Store and the irreversible, which the old predicate missed', () => {
    expect(gateOf({ what: 'a paywall on Ask', note: '', migration: false }).kept).toBe('stakes');
    expect(gateOf({ what: 'x', note: 'ships through App Review.', migration: false }).kept).toBe('stakes');
    expect(gateOf({ what: 'x', note: 'purge the drafts.', migration: false }).kept).toBe('stakes');
  });

  it('a taste call is reported on a BUILD row; a DISCOVERY row is the thing the PM reacts to', () => {
    expect(gateOf({ what: 'a new layout for the header', note: '`lib/haptics.ts`', migration: false })).toMatchObject({ line: 'routine', kept: 'taste' });
    const mock = gateOf({ what: 'a mock round for the header', note: '`docs/home-mockups.html`', migration: false });
    expect(mock).toMatchObject({ mode: 'DISCOVERY', modeGuessed: false, planGated: [], kept: 'taste' });
  });

  // A mode read off one word in the note or the lane is a guess; a declared one, or a title that
  // names the work, is not (54 of 552 real rows cite a spec and build, 2026-12-24).
  it.each([
    ['a note that cites a spec', { what: 'The day', note: 'Per spec §3, `lib/day.ts`.' }, 'DISCOVERY', true],
    ['the same, declared', { what: 'The day', note: 'Per spec §3, `lib/day.ts`. Mode: BUILD.' }, 'BUILD', false],
    ['the same, where a sentence only ends in those words', { what: 'The day', note: 'Per spec §3. The header then shows Mode: BUILD.' }, 'DISCOVERY', true],
    ['a title that names the work', { what: 'The requirements spec', note: 'Per spec §3.' }, 'DISCOVERY', false],
    ['such a title, declared a build', { what: 'The mock round', note: 'Mode: BUILD.' }, 'DISCOVERY', false],
    ['a lane alone that names it', { what: 'The day', note: 'Per the round.', lane: 'mock' }, 'DISCOVERY', true],
    ['a title and a lane that name it', { what: 'The mock round', note: 'Per the round.', lane: 'mock' }, 'DISCOVERY', false],
    ['both declared', { what: 'The day', note: 'Mode: BUILD. Mode: DISCOVERY.' }, 'DISCOVERY', true],
    ['no mode word at all', { what: 'The day', note: '`lib/day.ts`.' }, 'BUILD', false],
  ])('%s', (_k, row, mode, modeGuessed) => {
    expect(gateOf({ ...row, migration: false })).toMatchObject({ mode, modeGuessed });
  });

  it.each([
    ['a research brief', ['your answer to what it brings back'], 'The research brief', '`docs/day.md`.'],
    ['a row that only cites a spec', [], 'The day', 'Per spec §3, `lib/day.ts`.'], // its mode is a guess
    ['a row whose merge deploys a function', ['merge'], 'The report', '`supabase/functions/report/index.ts`.'],
  ])('%s asks the PM for %j', (_k, asks, what, note) => {
    const row = { what, note, migration: false };
    expect(asksOf(row, gateOf(row), { covered: true, rulings: 0 }).parts).toEqual(asks);
  });

  // CUL-2997 adversarial pass 2: worded as schema work with no migration file, each is one.
  it.each([
    ['create a table', 'Create a visit_notes table for the notes; `lib/visitNotes.ts` reads it.'],
    ['add a column', 'Add a nullable note column to visits; `lib/visits.ts` reads it.'],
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
  ])('schema work worded as %s is a migration, so it stops at its plan', (_k, note) => {
    const g = gateOf({ what: 'x', note, migration: false });
    expect(g.migration).toBe(true);
    expect(g.line).toBe('plan');
  });

  it('a schema or database lane is a migration; rls-privacy-reviewer alone is not', () => {
    expect(gateOf({ what: 'x', note: '`lib/visits.ts`.', migration: false, lane: 'db' }).migration).toBe(true);
    expect(gateOf({ what: 'x', note: '`lib/visits.ts`.', migration: false, lane: 'bookings' }).migration).toBe(false);
    expect(gateOf({ what: 'x', note: 'plan-gated: `rls-privacy-reviewer`. `lib/visits.ts`.', migration: false }).migration).toBe(false);
  });

  // What the PM's one go does not cover without a word (R6). Each stops its row at its plan.
  it.each([
    ['release to production', 'Release to production after review; `lib/a.ts`.', 'a production write'],
    ['db push', 'Run supabase db push; `lib/a.ts`.', 'a production write'],
    ['the SQL editor', 'Run the cleanup SQL in the Supabase SQL editor; `lib/a.ts`.', 'a production write'],
    ['the SQL editor alone', 'Paste the fix into the Supabase SQL editor; `lib/a.ts`.', 'a production write'],
    ['a key rotation', 'Rotate the anon key; `lib/a.ts`.', 'a step nothing can undo'],
    ['a production hard delete', 'Hard-delete orphan entries in the production database; `lib/a.ts`.', 'a step nothing can undo'],
    ['a purge', 'Purge the drafts older than a day; `lib/a.ts`.', 'a step nothing can undo'],
    ['a backfill of what is there', 'Backfill every old row; `lib/a.ts`.', 'a step nothing can undo'],
    ['a server secret', 'Reads the WEATHER_KEY secret; `lib/a.ts`.', 'a server secret'],
    ['an API key', 'Moves the API key to the server; `lib/a.ts`.', 'a server secret'],
    ['a share link', 'The share link opens the page; `lib/a.ts`.', 'sharing'],
    ['a signed URL', 'Returns a signed URL; `lib/a.ts`.', 'sharing'],
    ['sending a record out', 'Shares the visit with the clinic; `lib/a.ts`.', 'sharing'],
    ['the PM in the session', 'Interactive with the PM; `lib/a.ts`.', 'you in the session'],
    ['an older page\'s own word', 'Never auto; `lib/a.ts`.', 'you in the session'],
  ])('a row that names %s stops at its plan', (_k, note, why) => {
    const g = gateOf({ what: 'x', note, migration: false });
    expect(g.line).toBe('plan');
    expect(g.planGated).toContain(why);
  });

  it('the words that raise the flag are printed, the SQL editor among them', () => {
    expect(gateOf({ what: 'x', note: 'Paste the fix into the Supabase SQL editor; `lib/a.ts`.', migration: false }).privileged).toEqual(['sql editor']);
  });

  // The old word scan held 87 of 552 real rows on words like these (measured 2026-12-24).
  it.each([
    ['a shared helper', 'A shared helper under `lib/`.', ['shared']],
    ['a merge', 'merging redeploys `generate-report`.', ['merging', 'redeploys']],
    ['a design token', 'Theme tokens only; `lib/a.ts`.', ['tokens']],
    ['a wiped local cache', 'A local wipe on sign out; `lib/a.ts`.', []],
    ['a secret it does not need', 'Needs no secret; `lib/a.ts`.', ['secret']],
    ['a link to a page about sharing', 'Follows [the round](https://x.y/share-links); `lib/a.ts`.', []],
  ])('%s holds nothing, and its words are printed', (_k, note, words) => {
    expect(gateOf({ what: 'x', note, migration: false })).toMatchObject({ line: 'routine', planGated: [], privileged: words });
  });

  it('the label Gate: deploy stops its row at its plan; the other gate labels do not', () => {
    const labelled = (label: string) => gateOf({ what: 'x', note: '`lib/a.ts`.', migration: false }, { labels: [label] });
    expect(labelled('Gate: deploy')).toMatchObject({ kept: 'stakes', line: 'plan', planGated: ['a production write'] });
    for (const l of ['Gate: clinical', 'Gate: privacy', 'Gate: device', 'Live harm']) expect(labelled(l)).toMatchObject({ line: 'routine', planGated: [] });
  });

  it('a kept row is routine, whatever kept it (CUL-2997)', () => {
    // Intake, clinical server code, an unread surface, clinical copy, privacy.
    for (const [what, note] of [
      ['A refused meal keeps counting', '`lib/utils.ts`.'],
      ['Stop the extra line', 'edit supabase/functions/_shared/incident-tier.ts'],
      ['The board keeps a stale row', ''],
      ['x', 'tighten the clinical copy.'],
      ['x', 'rls-privacy-reviewer, in `lib/vetVisits.ts`.'],
    ])
      expect(gateOf({ what, note, migration: false })).toMatchObject({ kept: 'stakes', line: 'routine' });
    expect(pathsIn('edit `lib/freeFedIntake.ts`, then supabase/functions/_shared/ and app.json.')).toEqual(['lib/freeFedIntake.ts', 'supabase/functions/_shared/', 'app.json']);
  });
});

it('a first dispatch has one slot, whatever the arithmetic', () => {
  const p = planDispatch(enginesAt2110({ project: { ...F.ENGINES_V3, firstDispatch: true } }));
  expect(p.slots).toBe(1);
  // One slot, and 23a takes it.
  expect(p.proposal).toEqual(['23a']);
});

// One go per project (CUL-3367 R6): the PM's go starts every ready row on the list it
// answered. go.ts proves the go; here it is a fact.
describe('the rows the go starts', () => {
  const NOTE = 'Done when: it prints. Verify with: the suite.';
  const row = (id: string, after = '—', issue = `CUL-${Number(id.slice(0, 2))}`) => `| ${id} | ${issue} | Row ${id} | ${after} | A |`;
  const idOf = (line: string) => line.slice(2, 5).replace(' ', '');
  const page = (rows: string[], notes: Record<string, string> = {}, extra = '', done = rows.map(idOf).filter((id) => id !== '09').join(', ')) => ({
    name: 'Tiny: a test page',
    description: [
      '| PR | Issue(s) | What it is | After | Lane |',
      '| -- | -- | -- | -- | -- |',
      ...rows,
      '',
      ...rows.map(idOf).flatMap((id) => [`**PR-${id}:** \`scripts/x${id}.ts\`. ${notes[id] ?? NOTE}`, '']),
      extra,
      `Done means (rows): ${done}`,
      '',
    ].join('\n'),
  });
  type Project = ReturnType<typeof page>;
  type Facts = Partial<PlanInput>;
  const go = (ids: string[], over: Partial<Go> = {}): Go => ({ session: 'session_01Dispatcher', offer: 'o', go: 'g', at: '2026-10-05T20:00:00Z', listedAt: '2026-10-05T19:55:00Z', rows: ids.map((id) => ({ row: id, what: `Row ${id}` })), ...over });
  // An issue as a whole read brings it back; `issues` is the nine of them, with `changed` in place.
  const issue = (id: string, over: Partial<IssueFact> = {}): IssueFact => ({ id, state: 'Todo', labels: [], blockedBy: [], ...over });
  const issues = (...changed: IssueFact[]): PlanInput['issues'] => Object.fromEntries([...Array.from({ length: 9 }, (_, i) => issue(`CUL-${i + 1}`)), ...changed].map((f) => [f.id, f]));
  const run = (project: Project, over: Facts = {}) =>
    planDispatch({ now: AT_2110, project, prs: [], issues: issues(), claims: [], sessions: {}, launches: [], mainMigrations: [], wakes: [], ...over });
  const pr = (id: string, state: PrFact['state'], over: Partial<PrFact> = {}): PrFact => ({ number: 500 + Number(id), title: `Tiny PR-${id}: x`, state, headRef: `claude/tiny-pr${id}-10052000`, createdAt: '2026-10-05T20:10:00Z', lastCommitAt: AT_2110, files: [], ...over });
  const AT_2030 = '2026-10-05T20:30:00Z';
  const launched = (id: string, over: Partial<Launch> = {}): Launch => ({ project: 'Tiny', row: id, issue: `CUL-${Number(id)}`, session: 's0', branch: `claude/tiny-pr${id}-10052030`, at: AT_2030, how: 'go', ...over });
  const claimed = (over: Partial<ClaimFact> = {}): ClaimFact => ({ issue: 'CUL-1', branch: 'claude/x-1', at: AT_2030, ...over });
  const of = (p: Plan, id: string) => p.verdicts.find((v) => v.row === id)!;
  const three = page([row('01'), row('02', 'PR-01'), row('03')]);
  const SHARED = `${NOTE} Hotspot: \`scripts/shared.ts\`.`;
  const sharing = page([row('01'), row('03')], { '01': SHARED, '03': SHARED });
  const all = go(['01', '02', '03']);
  const both = go(['01', '03']);

  it('with no go nothing starts by itself, and with one every ready row does', () => {
    expect(run(three)).toMatchObject({ launch: [], proposal: ['01', '03'], goHeld: [] });
    expect(run(three, { go: all })).toMatchObject({ launch: ['01', '03'], proposal: [], goHeld: [] });
  });

  it('the next row starts when what it waits on has merged, with no second word', () => {
    expect(run(three, { go: all, prs: [pr('01', 'merged'), pr('03', 'open')] }).launch).toEqual(['02']);
  });

  it('a go lifts the first run\'s one slot', () => {
    const first = { ...page([row('01'), row('03')]), firstDispatch: true };
    expect(run(first).slots).toBe(1);
    expect(run(first, { go: both }).launch).toEqual(['01', '03']);
  });

  it('never starts past the slots, and the critical path goes first', () => {
    const p = run(three, { go: all, cap: 1 });
    expect([p.launch, p.overCap]).toEqual([['01'], ['03']]);
    const path = run(page([row('01'), row('03')], {}, '**Critical path to it:** PR-03 → PR-01\n'), { go: both, cap: 1 });
    expect([path.launch, path.overCap]).toEqual([['03'], ['01']]);
    const joined = run(page([row('01'), row('03 + 04')], {}, '**Critical path to it:** PR-04 → PR-01\n'), { go: go(['01', '03 + 04']), cap: 1 });
    expect(joined.launch).toEqual(['03 + 04']);
  });

  const second = page([row('01'), row('03', '—', 'CUL-3, CUL-4')]);
  it.each<[string, Facts, 'you' | 'dispatch' | 'out', RegExp, Project?]>([
    ['a row that was not on the list', { go: go(['01']) }, 'you', /not on the list your go answered/],
    ['a row the PM left out', { go: both, out: ['03'] }, 'out', /^you left it out$/],
    ['a row whose title changed', { go: go(['01', '03'], { rows: [{ row: '01', what: 'Row 01' }, { row: '03', what: 'Something else' }] }) }, 'you', /its title changed/],
    ['an issue that was not read', { go: both, issues: { 'CUL-1': issue('CUL-1') } }, 'dispatch', /^CUL-3 was not read$/],
    // A list of issues brings back neither, and a label or a blocker is what would hold the row.
    ['an issue whose labels were not read', { go: both, issues: issues(issue('CUL-3', { labels: undefined })) }, 'dispatch', /^CUL-3's labels and what blocks it were not read \(its `labels` and `blockedBy`, an empty list for none\)$/],
    ['an issue whose blockers were not read', { go: both, issues: issues(issue('CUL-3', { blockedBy: undefined })) }, 'dispatch', /^CUL-3's labels and what blocks it were not read/],
    ...['Done', 'Canceled', 'Duplicate'].map((state): [string, Facts, 'dispatch', RegExp] => [`an issue that is ${state}`, { go: both, issues: issues(issue('CUL-3', { state })) }, 'dispatch', new RegExp(`^CUL-3 is ${state} with nothing merged$`)]),
    ['an issue that waits for the PM', { go: both, issues: issues(issue('CUL-3', { labels: [WAITING_ON_PM] })) }, 'you', /^CUL-3 waits for your answer$/],
    ['a second issue that waits for the PM', { go: both, issues: issues(issue('CUL-4', { labels: [WAITING_ON_PM] })) }, 'you', /^CUL-4 waits for your answer$/, second],
    ['a second issue that was not read', { go: both, issues: { 'CUL-1': issue('CUL-1'), 'CUL-3': issue('CUL-3') } }, 'dispatch', /^CUL-4 was not read$/, second],
  ])('%s does not start', (_k, over, by, why, project = three) => {
    const p = run(project, over);
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by, why: expect.stringMatching(why) }]);
    // What needs a word is offered as a pick; what does not is never asked for.
    expect(p.proposal).toEqual(by === 'you' ? ['03'] : []);
    expect(of(p, '03').ready).toBe(true);
  });

  it('a row that waits for the PM is named with every slot taken, so the answer comes in time', () => {
    const p = run(three, { go: all, cap: 1, launches: [launched('01')], sessions: { s0: 'working' }, issues: issues(issue('CUL-3', { labels: [WAITING_ON_PM] })) });
    expect([p.slots, p.launch, p.goHeld]).toEqual([0, [], [{ row: '03', by: 'you', why: 'CUL-3 waits for your answer' }]]);
  });

  it('a row with a gap in its note waits for dispatch, not for the PM', () => {
    const p = run(page([row('01'), row('03')], { '03': 'Per spec §2.' }), { go: both });
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by: 'dispatch', why: expect.stringMatching(/no `Done when` line.*no verify line.*its mode is a guess/) }]);
    expect(p.proposal).toEqual([]);
  });

  it('a row off the Done means path is never on a go, even one that lists it', () => {
    const p = run(page([row('01'), row('09')]), { go: go(['01', '09']) });
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '09', by: 'you', why: 'it is off the Done means path' }]);
    expect([p.proposal, p.recommended]).toEqual([['09'], []]);
  });

  // Either row could be the one that merged, and the other one would never be built.
  it('a merge under a number the page gives twice is neither row\'s, and frees nothing', () => {
    const p = run(page([row('01'), row('01', '—', 'CUL-2'), row('03', 'PR-01')]), { go: go(['01', '03']), prs: [pr('01', 'merged')] });
    expect([p.launch, p.verdicts.map((v) => v.state.kind), of(p, '03').reasons]).toEqual([[], ['none', 'none', 'none'], ['after PR-01, not merged']]);
    // One naming the second row's issue is said once, as the number it is.
    const named = run(page([row('01'), row('01', '—', 'CUL-2'), row('03')]), { prs: [pr('01', 'merged', { title: 'Tiny PR-01: x (CUL-2)' })] });
    expect(named.settle).toEqual(['CUL-1', 'CUL-2'].map((i) => ({ row: '01', what: `the page's row "01" (${i}): the page gives PR-01 to more than one row. Give it a number of its own, with nothing else in the cell`, beforeOffer: true })));
    // With one of the two over, what waits for that number waits for the other, which gets a number of its own.
    const over = (...done: string[]) => run(page([row('01'), row('01', '—', 'CUL-2'), row('03', 'PR-01')]), { go: go(['01', '03']), issues: issues(...done.map((i) => issue(i, { state: 'Done' }))) });
    expect(over('CUL-1').settle).toEqual([{ row: '01', what: expect.stringMatching(/^the page's row "01" \(CUL-2\): .* Give it a number of its own, with nothing else in the cell$/), beforeOffer: true }]);
    expect(over('CUL-1', 'CUL-2').settle).toEqual(['CUL-1', 'CUL-2'].map((i) => ({ row: '01', what: expect.stringMatching(new RegExp(`^the page's row "01" \\(${i}\\): .*, or, if it ended with none, take it out of what PR-03 waits for$`)), beforeOffer: true })));
  });

  it('a joined row is on the path by either of its numbers', () => {
    expect(run(page([row('01'), row('03 + 04')], {}, '', '01, 04'), { go: go(['01', '03 + 04']) }).launch).toEqual(['01', '03 + 04']);
  });

  // ---- what the PM picked by number, and what they left out (cli.ts sets both) ----
  const fresh = { at: AT_2030, fresh: true };
  const queued = { at: '2026-10-05T09:00:00Z', fresh: false };

  it('a pick of the last two hours goes first, then an older one, then the rows the go covers', () => {
    const ids = ['01', '03', '04', '05', '06'];
    const p = run(page(ids.map((id) => row(id))), { go: go(ids), picks: { '04': queued, '05': fresh }, cap: 3 });
    expect([p.launch, p.overCap]).toEqual([['05', '04', '01'], ['03', '06']]);
  });

  it('a pick the PM paused since leaves the slot to one they made after it', () => {
    const picks = { '01': { ...fresh, paused: true }, '03': queued };
    expect(run(page([row('01'), row('03')]), { picks, cap: 1 })).toMatchObject({ launch: ['03'], overCap: ['01'] });
  });

  it('with no go a picked row starts, a row left out is not even offered, and the rest are', () => {
    const p = run(page([row('01'), row('03'), row('04')]), { picks: { '03': queued }, out: ['04'] });
    expect([p.launch, p.proposal, p.goHeld]).toEqual([['03'], ['01'], [{ row: '04', by: 'out', why: 'you left it out' }]]);
  });

  it.each<[string, Facts, Project?]>([
    ['the go does not list', { go: go(['03']) }],
    ['is off the Done means path', {}, page([row('01'), row('03')], {}, '', '03')],
    ['has a new title since the go', { go: go(['03'], { rows: [{ row: '01', what: 'Another row' }, { row: '03', what: 'Row 03' }] }) }],
    ['waits for the PM on its issue', { issues: issues(issue('CUL-1', { labels: [WAITING_ON_PM] })) }],
    ['merged and was undone', { prs: [pr('01', 'merged')], rollbacks: [{ pr: 501 }] }],
    ['had its pull request closed', { prs: [pr('01', 'closed')] }],
    ['had its session closed', { launches: [launched('01')], sessions: { s0: 'gone' } }],
  ])('a row that %s starts with a pick and not with the go alone', (_k, facts, project = page([row('01'), row('03')])) => {
    const at = (picks?: PlanInput['picks']) => run(project, { go: both, ...facts, picks });
    expect([at().launch, at().goHeld]).toEqual([['03'], [{ row: '01', by: 'you', why: expect.any(String) }]]);
    expect([at({ '01': fresh }).launch, at({ '01': fresh }).goHeld]).toEqual([['01', '03'], []]);
  });

  it.each<[string, Facts, Project?]>([
    ['its note has a gap', {}, page([row('01'), row('03')], { '01': 'Builds x.' })],
    ['its issue was not read', { issues: { 'CUL-3': issue('CUL-3') } }],
    ['its issue is closed', { issues: issues(issue('CUL-1', { state: 'Canceled' })) }],
    ['it names no issue', {}, page([row('01', '—', '—'), row('03')])],
    ['what it waits for has not merged', {}, page([row('01', 'PR-05'), row('03')])],
    ['somebody else has claimed it', { claims: [claimed()] }],
  ])('a pick starts no row while %s', (_k, facts, project = page([row('01'), row('03')])) => {
    expect(run(project, { go: both, ...facts, picks: { '01': fresh } }).launch).toEqual(['03']);
  });

  // What became of the row since the PM's word is news to them; what they had seen is not.
  const seen = (project: Project, facts: Facts, why: string | RegExp | undefined, by: 'you' | 'dispatch' = 'you') => {
    const p = run(project, { go: both, ...facts });
    expect([p.launch, p.goHeld]).toEqual(why ? [['03'], [{ row: '01', by, why: expect.stringMatching(why) }]] : [['01', '03'], []]);
    expect(p.proposal).toEqual(why && by === 'you' ? ['01'] : []);
  };
  const pair = page([row('01'), row('03')]);
  const at20 = (minute: number) => `2026-10-05T20:${minute}:00Z`;
  const reader = pr('01', 'merged', { title: 'The reader (CUL-1)', mergedAt: at20(15) });
  const takenBack = (over: Partial<PrFact>) => ({ prs: [reader, pr('01', 'merged', { number: 600, title: 'Revert "The reader (CUL-1)"', headRef: 'revert-501-claude/x-1', createdAt: at20(25), ...over })] });
  it.each<[string, Facts, boolean]>([
    ['before it', { prs: [pr('01', 'merged', { mergedAt: at20(20) })], rollbacks: [{ pr: 501 }] }, false],
    ['before it, its pull request touched since', { prs: [pr('01', 'merged', { mergedAt: at20(20), updatedAt: at20(50) })], rollbacks: [{ pr: 501 }] }, false],
    ['after it, since it had not merged by then', { prs: [pr('01', 'merged', { mergedAt: at20(40) })], rollbacks: [{ pr: 501 }] }, true],
    ['after it, since it was not even open by then', { prs: [pr('01', 'merged', { createdAt: at20(40) })], rollbacks: [{ pr: 501 }] }, true],
    ['by the ledger after it, though it had merged by then', { prs: [pr('01', 'merged', { mergedAt: at20(20) })], rollbacks: [{ pr: 501, at: at20(40) }] }, true],
    ['by the ledger before it, whose merge nobody dated', { prs: [pr('01', 'merged', { createdAt: at20(40) })], rollbacks: [{ pr: 501, at: at20(25) }] }, false],
    ["by GitHub's Revert before it", takenBack({ mergedAt: at20(28) }), false],
    ["by GitHub's Revert after it", takenBack({ mergedAt: at20(40) }), true],
    ["by GitHub's Revert opened after it", takenBack({ createdAt: at20(40) }), true],
  ])('a pick, and a merge undone %s', (_k, facts, news) => {
    seen(pair, { ...facts, picks: { '01': fresh } }, news ? /^#501 was rolled back/ : undefined);
  });

  it.each<[string, Partial<PrFact>, Facts, boolean]>([
    ['between the list and the go', { closedAt: '2026-10-05T19:57:00Z' }, {}, true],
    ['before the list, and touched since', { closedAt: '2026-10-05T19:50:00Z', updatedAt: at20(20) }, {}, false],
    ['some time before its last touch, which came after the list', { createdAt: '2026-10-02T20:00:00Z', updatedAt: at20(20) }, {}, true],
    ['before a pick', { closedAt: at20(20) }, { picks: { '01': fresh } }, false],
    ['after a pick', { closedAt: at20(40) }, { picks: { '01': fresh } }, true],
  ])('a pull request closed %s', (_k, over, facts, news) => {
    seen(pair, { ...facts, prs: [pr('01', 'closed', over)] }, news ? /^its PR #501 was closed without merging$/ : undefined);
  });

  // The branch a launch makes carries the row and the minute, so one with nothing beside it may be
  // a start whose line was lost.
  const JANUARY: Facts = { now: '2027-01-02T15:00:00Z', go: go(['01', '03'], { at: '2026-12-31T20:00:00Z', listedAt: '2026-12-31T19:55:00Z' }) };
  it.each<[string, string, Facts, boolean, Project?]>([
    ['made since the list', 'claude/tiny-pr01-10052010', {}, true],
    ['made between the list and the go', 'claude/tiny-pr01-10051957', {}, true],
    ["under the project's full name", 'claude/tiny-a-test-page-pr01-10052010', {}, true],
    ['made by a clock a little ahead', 'claude/tiny-pr01-10052115', {}, true],
    ['made since a pick', 'claude/tiny-pr01-10052040', { picks: { '01': fresh } }, true],
    ['made at the end of last year, in January', 'claude/tiny-pr01-12312010', JANUARY, true],
    ['made before the list', 'claude/tiny-pr01-10051950', {}, false],
    ['made before a pick', 'claude/tiny-pr01-10052010', { picks: { '01': fresh } }, false],
    ['made last December', 'claude/tiny-pr01-12262010', {}, false],
    ['of a row the page does not have', 'claude/tiny-pr07-10052010', {}, false],
    ["of another project's row", 'claude/lantern-pr01-10052010', {}, false],
    ['with its launch beside it', 'claude/tiny-pr01-10052030', { launches: [launched('01')], sessions: { s0: 'failed' } }, false],
    ['with a claim beside it, released', 'claude/tiny-pr01-10052010', { claims: [claimed({ branch: 'claude/tiny-pr01-10052010', released: true })] }, false],
  ])('a branch %s, and nothing more', (_k, branch, facts, held) => {
    seen(pair, { branches: ['main', branch], ...facts }, held ? `^${branch} is on the remote with no launch, claim or PR beside it, so somebody may have started it \\(find its session, and add it to \`launches\`\\)$` : undefined, 'dispatch');
  });

  it('a branch with a pull request beside it holds nothing, even one whose title is another row\'s', () => {
    const branch = 'claude/tiny-pr01-10052010';
    expect(run(pair, { go: both, branches: [branch], prs: [pr('03', 'merged', { headRef: branch })] }).launch).toEqual(['01']);
  });

  it.each([['03 + 04', '04'], ['03a', '03a']])('a branch holds row %s by the number %s', (id, number) => {
    const p = run(page([row('01'), row(id)]), { go: go(['01', id]), branches: [`claude/tiny-pr${number}-10052010`] });
    expect([p.launch, p.goHeld.map((h) => [h.row, h.by])]).toEqual([['01'], [[id, 'dispatch']]]);
  });

  // The newer list names only what had not started, so a row that ran on past it is the older go's.
  it('a row an earlier go started is that go\'s, in all that is asked of it', () => {
    const earlier = [go(['01', '03'], { at: '2026-10-05T18:00:00Z', listedAt: '2026-10-05T17:55:00Z' })];
    const ran = (hour: string, session = 's0') => launched('01', { at: `2026-10-05T${hour}:00Z`, session, branch: `claude/x-${session}` });
    const under = (facts: Facts, why?: RegExp) => seen(pair, { go: go(['03'], { earlier }), sessions: { s0: 'failed', s1: 'failed' }, ...facts }, why);
    under({ launches: [ran('19:00')] });
    under({ launches: [] }, /^it was not on the list your go answered$/);
    under({ launches: [ran('19:00'), ran('18:30', 's1')] }, /^started 2 times under this go, and neither session finished$/);
    under({ launches: [ran('19:00')], prs: [pr('01', 'closed', { closedAt: '2026-10-05T19:30:00Z' })] }, /^its PR #501 was closed without merging$/);
  });

  it('a pick starts a row that stands under a heading that sets it aside, and the go does not', () => {
    const under = (done: string) => {
      const p = page([row('01'), row('03')], {}, '', done);
      return { ...p, description: `### Not now\n\n${p.description}` };
    };
    const picks = { '01': fresh, '03': fresh };
    expect(run(under('01'), { go: both, picks })).toMatchObject({ launch: ['03'], goHeld: [{ row: '01', by: 'dispatch', why: expect.stringMatching(/^it stands under "Not now"/) }] });
  });

  // ---- files two rows share ----
  it('two rows sharing a file never start in the same run', () => {
    const p = run(sharing, { go: both });
    expect(p.launch).toEqual(['01']);
    expect(of(p, '03').reasons).toEqual(['hotspot scripts/shared.ts goes to PR-01, which starts first']);
  });

  // 01 has an open pull request or somebody on it, and 03 names the same file.
  const daysAgo = (n: number) => new Date(Date.parse(AT_2110) - n * 86_400_000).toISOString();
  it.each<[string, Facts, string | undefined]>([
    ['a draft that has not got to the file yet', { prs: [pr('01', 'open', { draft: true, files: ['docs/x.md'] })], launches: [launched('01')], sessions: { s0: 'working' } }, 'PR-01'],
    ['a pull request nobody launched, the file not in it yet', { prs: [pr('01', 'open', { files: ['docs/x.md'] })] }, 'PR-01'],
    ['a pull request that changed the file', { prs: [pr('01', 'open', { files: ['scripts/shared.ts'] })] }, '#501 (PR-01)'],
    ['a pull request quiet for three days', { prs: [pr('01', 'open', { files: ['scripts/shared.ts'], createdAt: daysAgo(4), lastCommitAt: daysAgo(3) })] }, '#501 (PR-01)'],
    ['a pull request opened long ago, its last touch not given', { prs: [pr('01', 'open', { files: ['scripts/shared.ts'], createdAt: daysAgo(20), lastCommitAt: undefined })] }, '#501 (PR-01)'],
    ['a claim made by hand', { claims: [claimed()] }, 'PR-01'],
    ['a session that stopped to ask', { launches: [launched('01')], sessions: { s0: 'blocked' } }, 'PR-01'],
    ['a session that waits for the PM, its pull request merged', { prs: [pr('01', 'merged')], launches: [launched('01')], sessions: { s0: 'review_ready' } }, undefined],
    ['a pull request that changed the file, untouched for a fortnight', { prs: [pr('01', 'open', { files: ['scripts/shared.ts'], createdAt: daysAgo(20), lastCommitAt: daysAgo(15) })] }, undefined],
    ['a pull request untouched for a fortnight, the file not in it', { prs: [pr('01', 'open', { files: ['docs/x.md'], createdAt: daysAgo(20), lastCommitAt: daysAgo(15) })] }, undefined],
  ])('beside %s', (_k, facts, holder) => {
    const p = run(sharing, { go: both, ...facts });
    expect(of(p, '03').reasons).toEqual(holder ? [`hotspot scripts/shared.ts is held by ${holder}`] : []);
    expect(p.launch).toEqual(holder ? [] : ['03']);
  });

  // A page may write a path short, or name the folder.
  it.each<[string, string, string, boolean]>([
    ['the file itself', 'scripts/shared.ts', 'scripts/shared.ts', true],
    ['the folder it is in', 'scripts/shared/', 'scripts/shared/a.ts', true],
    ['the end of its path', 'report/render.ts', 'supabase/functions/report/render.ts', true],
    ['a file whose name only ends the same', 'report/render.ts', 'supabase/functions/old-report/render.ts', false],
    ['another file of the folder', 'scripts/shared/a.ts', 'scripts/shared/b.ts', false],
  ])('a row that names %s', (_k, named, file, held) => {
    const naming = (h: string) => `${NOTE} Hotspot: \`${h}\`.`;
    const beside = run(page([row('01'), row('03')], { '03': naming(named) }), { go: both, prs: [pr('08', 'open', { title: 'Something else', headRef: 'claude/x-1', files: [file] })] });
    expect([beside.launch, of(beside, '03').reasons]).toEqual(held ? [['01'], [`hotspot ${named} is held by #508`]] : [['01', '03'], []]);
    // Two rows, either way round: one that runs, and one that starts in the same run.
    for (const [a, b] of [[named, file], [file, named]]) {
      const two = page([row('01'), row('03')], { '01': naming(a), '03': naming(b) });
      expect(run(two, { go: both }).launch).toEqual(held ? ['01'] : ['01', '03']);
      expect(run(two, { go: both, launches: [launched('01')], sessions: { s0: 'working' } }).launch).toEqual(held ? [] : ['03']);
    }
  });

  // ---- the three limits: rows that wait on the PM, that write production, that change the database ----
  const noted = (note: string) => page(['01', '03', '04', '05', '06'].map((id) => row(id)), Object.fromEntries(['01', '03', '04', '05', '06'].map((id) => [id, `${note} ${NOTE}`])));
  const five = go(['01', '03', '04', '05', '06']);
  const MIGRATION = 'Migration `supabase/migrations/200_a.sql`.';
  const PRODUCTION = 'Edits `supabase/functions/f/index.ts`.';

  it.each([
    ['stop for a plan go', 'Fork: one table or two?', 'waiting on the PM: 3 of 3'],
    ['wait at a merge gate', 'Merge gate: after the cut tag.', 'waiting on the PM: 3 of 3'],
    ['bring research back', 'Mode: DISCOVERY.', 'waiting on the PM: 3 of 3'],
    ['write production', PRODUCTION, 'writes production: 3 of 3'],
  ])('no more than three rows that %s start in one run', (_k, note, why) => {
    const p = run(noted(note), { go: five });
    expect([p.launch, of(p, '05').reasons]).toEqual([['01', '03', '04'], [why]]);
  });

  it('two database changes never start in the same run', () => {
    const p = run(noted(MIGRATION), { go: five });
    expect([p.launch, of(p, '03').reasons]).toEqual([['01'], ['migrations: 1 of 1']]);
  });

  const working = (...ids: string[]): Facts => ({ launches: ids.map((id) => launched(id, { session: `s${id}` })), sessions: Object.fromEntries(ids.map((id) => [`s${id}`, 'working' as const])) });
  it.each<[string, string, Facts, string]>([
    ['three rows that write production run, with no pull request yet', PRODUCTION, working('03', '04', '05'), 'writes production: 3 of 3'],
    ['three rows that write production are claimed by hand', PRODUCTION, { claims: ['3', '4', '5'].map((n) => claimed({ issue: `CUL-${n}`, branch: `claude/x-${n}` })) }, 'writes production: 3 of 3'],
    ['a database change runs, with no pull request yet', MIGRATION, working('03'), 'migrations: 1 of 1'],
    ['a database change is claimed by hand', MIGRATION, { claims: [claimed({ issue: 'CUL-3' })] }, 'migrations: 1 of 1'],
    ['a database change has an open pull request, its SQL not pushed yet', MIGRATION, { prs: [pr('03', 'open')] }, 'migrations: 1 of 1'],
  ])('what is under way counts: %s', (_k, note, facts, why) => {
    expect(of(run(noted(note), { go: five, ...facts }), '01').reasons).toEqual([why]);
  });

  it("a pull request on a file production's functions import writes production", () => {
    const writes = (file: string) => run(three, { productionLib: ['lib/day.ts'], prs: [pr('08', 'open', { title: 'Something else', headRef: 'claude/x-1', files: [file] })] }).subLimits.writesProduction;
    expect([writes('lib/day.ts'), writes('lib/night.ts')]).toEqual([1, 0]);
  });

  it('a draft pull request waits on nobody, nor does one whose session still works', () => {
    const waiting = (over: Partial<PrFact>, facts: Facts = {}) => run(three, { prs: [pr('01', 'open', over)], ...facts }).subLimits.waitingOnPm;
    expect([waiting({ draft: true }), waiting({ draft: false }), waiting({})]).toEqual([0, 1, 1]);
    const by = (s0: SessionBucket): Facts => ({ launches: [launched('01')], sessions: { s0 } });
    expect([waiting({}, by('working')), waiting({}, by('review_ready'))]).toEqual([0, 1]);
  });

  it("a session's pull request takes a slot for a day after its last push, or its last touch when no push is given", () => {
    const slots = (over: Partial<PrFact>) => run(three, { prs: [pr('01', 'open', { createdAt: daysAgo(3), lastCommitAt: undefined, ...over })] }).slots;
    expect([slots({ lastCommitAt: AT_2030 }), slots({ updatedAt: AT_2030 })]).toEqual([5, 5]);
    expect([slots({ lastCommitAt: daysAgo(2), updatedAt: AT_2030 }), slots({ updatedAt: daysAgo(2) }), slots({})]).toEqual([6, 6, 6]);
    // One the PM wrote by hand is nobody's session.
    expect(slots({ lastCommitAt: AT_2030, headRef: 'fix/the-reader' })).toBe(6);
  });

  it('the rows the go covers take the slots before a row that needs a word', () => {
    const p = run(page([row('01'), row('03'), row('04')]), { go: go(['03', '04']), cap: 2 });
    expect([p.launch, p.proposal, p.overCap]).toEqual([['03', '04'], [], ['01']]);
  });

  it('a row with no number is nobody\'s to start, and says what stands in its place', () => {
    const p = run(page([row('01'), '| PM | CUL-3 | Rule on the words | — | A |'], {}, '', '01'), { go: go(['01']) });
    expect([p.launch, p.verdicts.map((v) => [v.row, v.reasons])]).toEqual([['01'], [['01', []], ['', ['no PR number (PM)']]]]);
    expect(p.settle).toEqual([]);
  });

  // A go, a merge and every After name a row by its number, so the list waits until it has one.
  const FIRST_TRY = '| 03 (first try) | CUL-6, CUL-8 | Row 03 | — | A |';
  const shut = (...ids: string[]) => issues(...ids.map((id) => issue(id, { state: 'Done' })));
  it.each<[string, string, Facts, { row?: string; what: string }?]>([
    ['nobody can read', FIRST_TRY, {}, { what: `the page's row "03 (first try)" (CUL-6): PR cell unreadable: "03 (first try)". Give it a number of its own, with nothing else in the cell` }],
    ['nobody can read, on a row half done', FIRST_TRY, { issues: shut('CUL-6') }, { what: expect.stringContaining('Give it a number of its own') }],
    ['nobody can read, its second issue not read', FIRST_TRY, { issues: { 'CUL-1': issue('CUL-1'), 'CUL-6': issue('CUL-6', { state: 'Done' }) } }, { what: expect.stringContaining('Give it a number of its own') }],
    ['nobody can read, on a row with no issue', FIRST_TRY.replace('CUL-6, CUL-8', '—'), {}, { what: expect.stringMatching(/^the page's row "03 \(first try\)": PR cell/) }],
    ['nobody can read, on a row that is over', FIRST_TRY, { issues: shut('CUL-6', 'CUL-8') }],
    ['ticked with nothing beside it', row('03 ✓', '—', 'CUL-3'), {}, { row: '03', what: 'the page\'s row "03 ✓" (CUL-3): PR cell has ✓ with no evidence: "03 ✓". Write the pull request that shipped it beside the tick (`✓ #1234`), or take the tick off' }],
    ['ticked with nothing beside it, on two rows', `${row('03 ✓', '—', 'CUL-3')}\n${row('03', '—', 'CUL-4')}`, { issues: shut('CUL-4') }, { row: '03', what: expect.stringMatching(/^the page's row "03 ✓" \(CUL-3\): .*Give it a number of its own/) }],
    ['struck out', row('~~03~~', '—', 'CUL-3'), {}, { what: expect.stringMatching(/^the page's row "~~03~~" \(CUL-3\): .*\. It is struck out: take the row out of the table, and off Done means$/) }],
    // Only its old number is: the row itself is still to build.
    ...['~~03~~ 05', '05 ~~03~~', '~~03~~ → 05'].map((cell): [string, string, Facts, { what: string }] => [`struck out for another: ${cell}`, row(cell, '—', 'CUL-3'), {}, { what: expect.stringContaining('Give it a number of its own') }]),
    ['ticked so, and merged', row('03 ✓', '—', 'CUL-3'), { prs: [pr('03', 'merged')] }],
    ['ticked so, on a row that is over', row('03 ✓', '—', 'CUL-3'), { issues: shut('CUL-3') }],
  ])('a number %s', (_k, line, facts, settle = undefined) => {
    expect(run(page([row('01'), line]), facts).settle).toEqual(settle ? [{ ...settle, beforeOffer: true }] : []);
  });

  // A look or a decision ends with no pull request, and what waits for it would wait for ever.
  it.each<[string, string, string?]>([
    ['its number', 'PR-03'],
    ['its issue', 'CUL-3 merged'],
    ['its issue alone', 'CUL-3'],
    ['its place in a chain', '—', '**Never at the same time:** PR-03 → PR-04\n'],
  ])('a bare tick on a row that is over is dispatch\'s to put right where another waits for it by %s', (_k, after, chain = '') => {
    const at = (item: string, over: Facts = {}) => run(page([row('01'), row('03 ✓', '—', 'CUL-3'), row('04', item)], {}, chain, '01, 04'), { go: go(['01', '04']), issues: shut('CUL-3'), ...over });
    expect(at(after).settle).toContainEqual({ row: '03', what: expect.stringMatching(/, or, if it ended with none, take it out of what PR-04 waits for$/), beforeOffer: true });
    expect(at(after, { prs: [pr('04', 'merged')] }).settle.filter((x) => x.row === '03')).toEqual([]);
    if (/^CUL/.test(after)) expect(at(`${after} ✓`).settle.filter((x) => x.row === '03')).toEqual([]); // that wait is over
  });

  it('a row that names no issue never starts', () => {
    const p = run(page([row('01'), row('03', '—', '—')]), { go: both });
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by: 'dispatch', why: 'it names no issue' }]);
  });

  // The page holds a second note for the row, in a shape no mark opens: its gate would be lost.
  it('a row with a note line nobody read waits for dispatch', () => {
    const p = run(page([row('01'), row('03')], {}, 'PR-03: Merge gate: after the cut tag.\n'), { go: both });
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by: 'dispatch', why: 'its build note was not read: the page names the row at "PR-03: Merge gate: after the cut tag.", which is no note marker (write `**PR-03:**` or `**PR-03 · title.**`)' }]);
  });

  it('a Done means range puts every row in it on the path', () => {
    const p = run(page([row('01'), row('03'), row('04'), row('05')], {}, '', '01 to 04'), { go: go(['01', '03', '04', '05']) });
    expect(p.launch).toEqual(['01', '03', '04']);
    expect(p.goHeld).toEqual([{ row: '05', by: 'you', why: 'it is off the Done means path' }]);
  });

  // ---- what a row waits for: its After cell, and its issue ----
  // A bare number is the row it names, and what the script cannot see end holds, in words.
  const landed: Facts = { prs: [pr('01', 'merged')] };
  const answered: Facts = { issues: issues(issue('CUL-7', { state: 'Done' })) };
  const unseen = (after: string) => `its After says "${after}", which nothing here can see end: name the \`PR-NN\` or \`CUL-NNN merged\` that ends it`;
  const stateOf = (id: string) => `its After waits for ${id}, whose state was not read: add it to \`issues\``;
  const still = (text: string) => `CUL-7 is Done, and its After still says "${text}": read the answer there, and once all of it holds, tick it (\`${text} ✓\`)`;
  // The last column is what dispatch puts right with no word from the PM.
  it.each<[string, string, Facts, string[], string?]>([
    ['01', 'not merged', {}, ['after PR-01, not merged']],
    ['01', 'merged', landed, []],
    ['PR-07', 'a number no row has', {}, ['after PR-07, which is no row of this page'], 'its After names PR-07, which is no row of this page: name the row, or the `CUL-NNN merged`, that ends it'],
    ['PR-01 to PR-03', 'its first row merged', landed, ['could not read After item "PR-01 to PR-03"'], unseen('PR-01 to PR-03')],
    ['PR-01 or PR-03', 'one of them merged', landed, ['could not read After item "PR-01 or PR-03"'], unseen('PR-01 or PR-03')],
    ['PR-01 once the PM has looked', 'its row merged', landed, ['could not read After item "PR-01 once the PM has looked"']],
    ['#1849', 'nothing read of it', {}, ['could not read After item "#1849"'], unseen('#1849')],
    ["PR-01's `day` half", 'its row merged', landed, ['a partial or conditional After: "PR-01\'s `day` half"'], unseen("PR-01's day half")],
    ["the PM's look at PR-01", 'its row merged', landed, ['a partial or conditional After: "the PM\'s look at PR-01"']],
    ['Lane B', 'nothing read of it', {}, ['a lane or group, not a PR: "Lane B"'], unseen('Lane B')],
    ['CUL-7 merged', 'its issue open', {}, ['after CUL-7, not done']],
    ['CUL-7 merged', 'its issue Done', answered, []],
    ['CUL-99 merged', 'its issue not read', {}, ['after CUL-99, whose state was not read'], stateOf('CUL-99')],
    // The ` ✓` is the PM's answer on the page: it frees the row in the same read.
    ['Q-3 ruled (CUL-7)', 'no answer', {}, ['a ruling: "Q-3 ruled (CUL-7)"']],
    ['Q-3 ruled (CUL-7) ✓', 'its answer on the page', {}, []],
    ['Q-3 ruled (CUL-7)', 'its issue Done', answered, ['a ruling: "Q-3 ruled (CUL-7)"'], 'CUL-7 is Done, and its After still waits for Q-3 (CUL-7): read the answer there, and tick it (`Q-3 ruled (CUL-7) ✓`)'],
    ['Q-3 ruled (CUL-99)', 'its issue not read', {}, ['a ruling: "Q-3 ruled (CUL-99)"'], stateOf('CUL-99')],
    // A question may have a name of its own, and the issue beside it holds it.
    ['D3 ruled (CUL-7)', 'its issue open', {}, ['a ruling: "D3 ruled (CUL-7)"']],
    ['D3 ruled (CUL-7)', 'its issue Done', answered, ['a ruling: "D3 ruled (CUL-7)"'], 'CUL-7 is Done, and its After still waits for D3 (CUL-7): read the answer there, and tick it (`D3 ruled (CUL-7) ✓`)'],
    ['PMD-3 ruled (CUL-99)', 'its issue not read', {}, ['a ruling: "PMD-3 ruled (CUL-99)"'], stateOf('CUL-99')],
    ['PMD-3 ruled', 'a question no issue holds', {}, ['a ruling: "PMD-3 ruled"']],
    ['CUL-7 Q3', 'its issue open', {}, ['a PM action: "CUL-7 Q3"']],
    ['CUL-7 Q3', 'its issue Done', answered, []],
    ['CUL-99 Q3', 'its issue not read', {}, ['a PM action: "CUL-99 Q3"'], stateOf('CUL-99')],
    // Any other question asked there, and one of two: the answer is on the issue, for dispatch to read.
    ...['U1 (CUL-7)', 'CUL-7 D3', 'R-4 on CUL-7', 'flag review S1 or your own rule (CUL-7)', 'your D3 (CUL-7)', 'your pick of D3 on CUL-7'].flatMap((q): [string, string, Facts, string[], string?][] => [
      [q, 'its issue open', {}, [`a PM action: "${q}"`]],
      [q, 'its issue Done', answered, [`a PM action: "${q}"`], still(q)],
      [q.replace('CUL-7', 'CUL-99'), 'its issue not read', {}, [`a PM action: "${q.replace('CUL-7', 'CUL-99')}"`], stateOf('CUL-99')],
    ]),
    ...['once', 'after', 'when', 'until', 'before'].map((word): [string, string, Facts, string[]] => [`your check ${word} the reader (CUL-7)`, 'an issue it only waits for, Done', answered, [`a PM action: "your check ${word} the reader (CUL-7)"`]]),
    ['**your look**', 'an action no issue holds', {}, ['a PM action: "**your look**"']],
    ['before GA: the legal read', 'nobody to see it end', {}, ['a GA gate in After: "before GA: the legal read" (move it to the build note)']],
  ])('After "%s", %s', (after, _k, facts, reasons, what = '') => {
    const p = run(page([row('01'), row('04', after)]), { go: go(['01', '04']), ...facts });
    expect(of(p, '04').reasons).toEqual(reasons);
    expect(p.launch.includes('04')).toBe(!reasons.length);
    expect(p.settle).toEqual(what ? [{ row: '04', what }] : []);
  });

  // Done settles the one thing its issue is. Beside a condition of its own, the rest still waits.
  it.each([
    ...['CUL-7', 'CUL-7 Q-3', 'your yes on CUL-7', 'your device check on CUL-7', 'your phone check on CUL-7', 'CUL-7 (your device check)', 'CUL-7 (your ruling)', 'CUL-7 (the PM’s pick)', "CUL-7 (the PM's look)", 'CUL-7 (the device check)', 'Your yes on **CUL-7**', '[CUL-7](https://x.y/a) Q3'].map((after): [string, boolean] => [after, true]),
    ...['CUL-7 and two weeks of use', 'two weeks of use from CUL-7', 'your two weeks on CUL-7', 'CUL-7 (a week of use)', 'CUL-7 (your check: two pets)', 'CUL-7 (your device check in two weeks)', 'CUL-7 (your device check two weeks later)', 'CUL-7 (the second week of use)', 'CUL-7 (your yes with two weeks of use)', 'CUL-7 (the day-one check)'].map((after): [string, boolean] => [after, false]),
    ...['and', 'or', 'plus', 'then', 'if', 'but', 'not'].map((word): [string, boolean] => [`CUL-7 (your look ${word} a week of use)`, false]),
  ])('After "%s", its issue Done, frees the row: %s', (after, frees) => {
    const p = run(page([row('04', after)]), { go: go(['04']), ...answered });
    expect([p.launch, of(p, '04').reasons, p.settle]).toEqual(frees ? [['04'], [], []] : [[], [`a PM action: "${after}"`], [{ row: '04', what: still(plainText(after)) }]]);
  });

  // What only begins once that issue is Done is the PM's from then on, so they are asked for it.
  // So is a question with a name of its own that only mentions the issue.
  it.each(['your D3 with CUL-7', ...['once', 'after', 'when', 'until', 'before'].flatMap((word) => [`your check ${word} CUL-7 ships`, `CUL-7 (your look ${word} a week of use)`])])('After "%s", its issue Done, is asked of the PM', (after) => {
    const p = run(page([row('04', after)]), { go: go(['04']), ...answered });
    expect([p.launch, p.pmHolds.map((h) => h.text), p.settle]).toEqual([[], [after], []]);
  });

  // Linear closes an issue for any merged pull request that names it, and leaves it closed when a
  // merge is undone. Where a row of this page is that issue's work, its merge is what counts.
  describe('a wait for an issue that a row of this page carries', () => {
    const done = issues(issue('CUL-1', { state: 'Done' }));
    const blockedDone = issues(issue('CUL-1', { state: 'Done' }), issue('CUL-4', { blockedBy: [{ id: 'CUL-1', open: false }] }));
    it.each<[string, string, Facts]>([
      ['its After', 'CUL-1 merged', { issues: done }],
      ['its After, by the issue alone', 'CUL-1', { issues: done }],
      ['its issue, which that one blocks', '—', { issues: blockedDone }],
      ['both, said once', 'PR-01', { issues: blockedDone }],
    ])('%s: it holds until that row has merged, and says so', (_k, after, facts) => {
      const at = (over: Facts = {}) => run(page([row('01'), row('04', after)]), { go: go(['01', '04']), ...facts, ...over });
      const running = at({ launches: [launched('01')], sessions: { s0: 'working' } });
      expect([running.launch, of(running, '04').reasons, running.pmHolds]).toEqual([[], ['after PR-01, not merged'], []]);
      expect(at({ prs: [pr('01', 'merged')] }).launch).toEqual(['04']);
    });

    // The merge closed that issue, and the PM has said nothing yet.
    it.each(['CUL-1 (your device check)', 'your device check (CUL-1)', 'your yes on CUL-1'])('After "%s" is the PM\'s from that merge on, until it is ticked', (after) => {
      const at = (item: string, over: Facts) => run(page([row('01'), row('04', item)]), { go: go(['01', '04']), issues: done, ...over });
      const early = at(after, { launches: [launched('01')], sessions: { s0: 'working' } });
      expect([early.launch, of(early, '04').reasons, early.pmHolds]).toEqual([[], ['after PR-01, not merged'], []]);
      const landed = at(after, { prs: [pr('01', 'merged')] });
      expect([landed.launch, landed.pmHolds.map((h) => h.text), landed.settle]).toEqual([[], [after], []]);
      expect(at(`${after} ✓`, { prs: [pr('01', 'merged')] }).launch).toEqual(['04']);
    });

    // Workflow v3's last row waits for a row of Record, whose page is read while it is at work.
    it.each<[string, string, Facts, boolean]>([
      ['has not merged', '01', {}, false],
      ['has merged', '01', { prs: [pr('08', 'merged', { title: 'Lantern PR-01: the lamp', headRef: 'claude/lantern-pr01-10052000' })] }, true],
      ['has a pull request open', '01', { prs: [pr('08', 'open', { title: 'Lantern PR-01: the lamp', headRef: 'claude/lantern-pr01-10052000' })] }, false],
      ['is ticked with its pull request', '01 ✓ #300', {}, true],
      ['is ticked with its title', '01 ✓ The lamp', {}, true],
      ['has a line with no number', 'PM', {}, true],
    ])('nor may it start while its row, on another page that was read, %s', (_k, cell, over, starts) => {
      const others = [{ ...page([row(cell, '—', 'CUL-70')]), name: 'Lantern' }];
      const facts = { go: go(['04']), others, ...over };
      const named = run(page([row('04', 'CUL-70 merged')]), { ...facts, issues: issues(issue('CUL-70', { state: 'Done' })) });
      const blocks = run(page([row('04')]), { ...facts, issues: issues(issue('CUL-70', { state: 'Done' }), issue('CUL-4', { blockedBy: [{ id: 'CUL-70', open: false }] })) });
      for (const p of [named, blocks]) expect([p.launch, of(p, '04').reasons]).toEqual(starts ? [['04'], []] : [[], ['after Lantern PR-01, not merged']]);
    });

    it('either of two rows that share it will do', () => {
      const shared = page([row('01'), row('03', '—', 'CUL-1'), row('04', 'CUL-1 merged')]);
      const at = (...prs: PrFact[]) => of(run(shared, { go: go(['01', '03', '04']), issues: done, prs }), '04').reasons;
      expect([at(), at(pr('03', 'merged'))]).toEqual([['after PR-01 or PR-03, not merged'], []]);
      const blocks = page([row('01'), row('03', '—', 'CUL-1'), row('04')]);
      const blocked = (...prs: PrFact[]) => of(run(blocks, { go: go(['01', '03', '04']), issues: blockedDone, prs }), '04').reasons;
      expect([blocked(), blocked(pr('03', 'merged'))]).toEqual([['after PR-01 or PR-03, not merged'], []]);
    });

    // A line with no number can never be merged, and a row's two issues are one piece of work.
    it.each<[string, string[], Facts]>([
      ['a line with no number has it, in its After', ['| PM | CUL-1 | Rule on the words | — | A |', row('04', 'CUL-1 merged')], { issues: done }],
      ['a line with no number has it, as its blocker', ['| PM | CUL-1 | Rule on the words | — | A |', row('04')], { issues: blockedDone }],
      ['the row has it itself, as its blocker', [row('04', '—', 'CUL-4, CUL-1')], { issues: blockedDone }],
    ])('no other row is waited for when %s', (_k, rows, facts) => {
      expect(of(run(page(rows, {}, '', '04'), { go: go(['04']), ...facts }), '04').reasons).toEqual([]);
    });

    it('its own issue, a closed one no row carries, and one that was called off hold nothing', () => {
      expect(run(page([row('04', 'CUL-4 merged')]), { go: go(['04']), issues: issues(issue('CUL-4', { state: 'Done' })) }).goHeld).toEqual([{ row: '04', by: 'dispatch', why: 'CUL-4 is Done with nothing merged' }]);
      expect(run(page([row('01'), row('04')]), { go: go(['04']), issues: issues(issue('CUL-1', { state: 'Canceled' }), issue('CUL-4', { blockedBy: [{ id: 'CUL-1', open: false }] })) }).launch).toEqual(['04']);
      expect(run(page([row('04')]), { go: go(['04']), issues: issues(issue('CUL-7', { state: 'Done' }), issue('CUL-4', { blockedBy: [{ id: 'CUL-7', open: false }] })) }).launch).toEqual(['04']);
    });
  });

  it('a wait that names the PM is asked of them in plain words, and one whose answer is in is not', () => {
    const asks = (after: string, facts: Facts = {}) => run(page([row('04', after)]), facts).pmHolds.map((h) => h.text);
    expect(asks('**your look** at `day.ts`')).toEqual(['your look at day.ts']);
    expect(asks("the PM's `day` pass")).toEqual(["the PM's day pass"]);
    expect([asks('Q-3 ruled (CUL-7)'), asks('Q-3 ruled (CUL-7)', answered)]).toEqual([['your answer to Q-3 (CUL-7)'], []]);
    expect([asks('U1 (CUL-7)'), asks('U1 (CUL-7)', answered)]).toEqual([['U1 (CUL-7)'], []]);
    // By these words the kickoff tells an answer that is in from work somebody else has to finish.
    expect(of(run(page([row('04', 'U1 (CUL-7)')]), answered), '04').holds).toEqual([{ key: 'CUL-7', kind: 'work', text: 'your answer to U1 (CUL-7)' }]);
    expect(asks('your check once CUL-7 ships', answered)).toEqual(['your check once CUL-7 ships']);
    expect(asks("PR-01's first half")).toEqual([]);
  });

  it.each([
    ['Q-3 ruled (CUL-7)', 'Q-3 (CUL-7)'],
    ['a ruling on the **lamp**', 'the lamp'],
    ['The ruling on [the lamp](https://x.y/a)', 'the lamp'],
    ['Ruling on `day.ts`', 'day.ts'],
    ['the sheet, Ruled', 'the sheet,'],
    ['the overruled sheet', 'the overruled sheet'],
  ])('"%s" asks for "%s"', (text, asks) => {
    expect(questionIn(text)).toBe(asks);
  });

  it("the page's words are printed without its marks", () => {
    expect(plainText(' **PR-03** and [the page](https://x.y/a-b), in `day.ts` ')).toBe('PR-03 and the page, in day.ts');
  });

  it('what a row waits for is nobody\'s to put right once it is under way', () => {
    const p = run(page([row('04', 'PR-07, Q-3 ruled (CUL-99)')]), { launches: [launched('04')], sessions: { s0: 'working' } });
    expect([of(p, '04').reasons.length, p.settle]).toEqual([3, []]);
  });

  it('After one number of a joined row waits for the joined row', () => {
    const p = (facts: Facts = {}) => run(page([row('03 + 04'), row('05', 'PR-04')]), { go: go(['03 + 04', '05']), ...facts });
    expect(of(p(), '05').reasons).toEqual(['after PR-04, not merged']);
    expect(p({ prs: [pr('03', 'merged', { title: 'Tiny PR-03 + 04: x' })] }).launch).toEqual(['05']);
  });

  it.each<[string, Partial<IssueFact>, string[]]>([
    ['is blocked by open work', { blockedBy: [{ id: 'CUL-7', open: true }] }, ['its issue waits: CUL-3 is blocked by CUL-7']],
    ['was blocked by work that has closed', { blockedBy: [{ id: 'CUL-7', open: false }] }, []],
    ['is held by a comment dispatch read', { waits: 'hold until the round is ruled' }, ['its issue says it waits: "hold until the round is ruled"']],
  ])('a row whose issue %s', (_k, over, reasons) => {
    const p = run(three, { go: both, issues: issues(issue('CUL-3', over)) });
    expect([of(p, '03').reasons, p.launch]).toEqual([reasons, reasons.length ? ['01'] : ['01', '03']]);
  });

  // A comment's wait names what ends it, and that may have landed since dispatch wrote it down.
  const merged900 = pr('09', 'merged', { number: 900, title: 'Something else', headRef: 'claude/x-9' });
  it.each<[string, string, Facts, string?]>([
    ['the pull request it names has merged', 'hold until #900 is in', { prs: [merged900] }, '#900 has'],
    ['that one is open still', 'hold until #900 is in', { prs: [{ ...merged900, state: 'open' }] }],
    ['another one has merged', 'hold until #90 is in', { prs: [merged900] }],
    ['the issue it names is Done', 'hold until CUL-7 is in', answered, 'CUL-7 has'],
    ['that one is open', 'hold until CUL-7 is in', {}],
    ['its merge was undone', 'hold until #900 is in', { prs: [merged900], rollbacks: [{ pr: 900 }] }],
    ["that issue's was", 'hold until CUL-7 is in', { ...answered, prs: [{ ...merged900, title: 'Something else (CUL-7)' }], rollbacks: [{ pr: 900 }] }],
    ['both have landed', 'after #900 and CUL-7', { prs: [merged900], ...answered }, '#900 and CUL-7 have'],
    ['it names its own issue alone', 'CUL-3 holds until the round', { issues: issues(issue('CUL-3', { state: 'Done' })) }],
    ['its row is under way', 'hold until CUL-7 is in', { ...answered, launches: [launched('03')], sessions: { s0: 'working' } }],
  ])('a wait in a comment, and %s', (_k, waits, facts, landedNow = '') => {
    const read = facts.issues ?? issues();
    const p = run(three, { go: both, ...facts, issues: { ...read, 'CUL-3': { ...read['CUL-3'], waits } } });
    expect(of(p, '03').reasons).toContain(`its issue says it waits: "${waits}"`);
    expect(p.launch).toEqual(['01']);
    expect(p.settle).toEqual(landedNow ? [{ row: '03', what: `CUL-3 says "${waits}", and ${landedNow} landed: if that was the wait, take \`waits\` off; if not, say in it what is left` }] : []);
  });

  // ---- a row off the Done means path that the path waits for ----
  const blocked = (id: string, by: string, open = true) => issue(id, { blockedBy: [{ id: by, open }] });
  it.each<[string, string[], Facts, Plan['needed'], string?]>([
    ['its After names it', [row('01', 'PR-09'), row('09')], {}, [{ row: '09', by: ['01'] }]],
    ['two rows name it', [row('01', 'PR-09'), row('03', 'PR-09'), row('09')], {}, [{ row: '09', by: ['01', '03'] }]],
    ['it is reached through another', [row('01', 'PR-08'), row('08', 'PR-09'), row('09')], {}, [{ row: '08', by: ['01'] }, { row: '09', by: ['08'] }]],
    ['the two off it wait for each other', [row('01', 'PR-08'), row('08', 'PR-09'), row('09', 'PR-08')], {}, [{ row: '08', by: ['01', '09'] }, { row: '09', by: ['08'] }]],
    ['its After names its issue', [row('01', 'CUL-9 merged'), row('09')], {}, [{ row: '09', by: ['01'] }]],
    ['its issue is blocked by it', [row('01'), row('09')], { issues: issues(blocked('CUL-1', 'CUL-9')) }, [{ row: '09', by: ['01'] }]],
    ['it was, and that is over', [row('01'), row('09')], { issues: issues(blocked('CUL-1', 'CUL-9', false)) }, []],
    ['one of its two issues blocks the other', [row('01', 'PR-09'), row('09', '—', 'CUL-9, CUL-8')], { issues: issues(blocked('CUL-9', 'CUL-8')) }, [{ row: '09', by: ['01'] }]],
    ['it comes before in a strict order', [row('01'), row('03'), row('09')], {}, [{ row: '09', by: ['03'] }], 'PR-09 → PR-03'],
    ['it comes after in one', [row('01'), row('03'), row('09')], {}, [], 'PR-03 → PR-09'],
    ['its After names one number of a joined row', [row('01', 'PR-09'), row('08 + 09')], {}, [{ row: '08 + 09', by: ['01'] }]],
    ['the one that waits is a joined row', [row('01 + 03'), row('09')], {}, [{ row: '09', by: ['01 + 03'] }], 'PR-09 → PR-03'],
    ['it has merged', [row('01', 'PR-09'), row('09')], { prs: [pr('09', 'merged')] }, []],
    ['what waited for it has merged', [row('01', 'PR-09'), row('09')], { prs: [pr('01', 'merged')] }, []],
    ['nothing on the path waits for it', [row('01'), row('08', 'PR-09'), row('09')], {}, []],
    ['what it waits for is on the path', [row('01', 'PR-03'), row('03')], {}, []],
  ])('the rows off the path that it waits for: %s', (_k, rows, facts, needed, chain = '') => {
    const done = rows.map(idOf).filter((id) => !['08', '09'].includes(id)).join(', ');
    expect(run(page(rows, {}, chain ? `**Never at the same time:** ${chain}, strictly in order.\n` : '', done), facts).needed).toEqual(needed);
  });

  // "go 09" would start nothing, so its line is dispatch's to put right.
  it('one of them whose issue is closed is dispatch\'s to settle, once', () => {
    const closed = (over: Facts = {}, state = 'Done') => run(page([row('01', 'PR-09'), row('03', 'PR-09'), row('09')], {}, '', '01, 03'), { issues: issues(issue('CUL-9', { state })), ...over });
    expect(closed().settle).toEqual([{ row: '09', what: 'CUL-9 is Done with nothing merged, and PR-01, PR-03 wait for it: put its line on the page right' }]);
    expect(closed({}, 'Todo').settle).toEqual([]);
    expect(run(page([row('01'), row('09')], {}, '', '01'), { issues: issues(issue('CUL-9', { state: 'Done' })) }).settle).toEqual([]);
    const picked = closed({ picks: { '09': { at: AT_2030, fresh: true } } });
    expect([picked.goHeld.map((h) => h.row), picked.settle]).toEqual([['09'], []]);
  });

  it('two questions on one issue are two asks, and work that is not done asks the PM nothing', () => {
    const p = run(page([row('01', 'Q-1 ruled (CUL-7)'), row('02', 'Q-2 ruled (CUL-7)'), row('03', 'Q-1 ruled (CUL-7), CUL-8 merged'), row('04', 'CUL-8 merged')]));
    expect(p.pmHolds).toEqual([
      { key: 'CUL-7 Q-1', text: 'your answer to Q-1 (CUL-7)', rowsHeld: ['01', '03'], freesOutright: ['01'] },
      { key: 'CUL-7 Q-2', text: 'your answer to Q-2 (CUL-7)', rowsHeld: ['02'], freesOutright: ['02'] },
    ]);
  });

  it('the answer that frees a row by itself is asked for first, and a gate is not asked for', () => {
    const p = run(page([row('01', 'Q-1 ruled (CUL-7), CUL-8 merged'), row('02', 'Q-1 ruled (CUL-7), CUL-8 merged'), row('03', 'Q-2 ruled (CUL-7)'), row('04', 'before GA: the legal read')]));
    expect(p.pmHolds.map((h) => [h.key, h.rowsHeld])).toEqual([['CUL-7 Q-2', ['03']], ['CUL-7 Q-1', ['01', '02']]]);
    expect(p.gateHolds).toEqual([{ key: 'before GA: the legal read', text: 'before GA: the legal read', rowsHeld: ['04'] }]);
  });

  it('a merge gate, and an issue another row shares, are said beside the row', () => {
    const p = run(page([row('01'), row('03', '—', 'CUL-1')], { '01': `Merge gate: after the cut tag. ${NOTE}` }));
    expect([of(p, '01').flags, of(p, '03').flags]).toEqual([['needs a sub-issue', 'merge gate: after the cut tag', 'its note says merge'], ['needs a sub-issue']]);
  });

  // ---- what the page keeps apart ----
  const apart = (rule: string, notes: Record<string, string> = {}, first = row('01')) => page([first, ...['02', '03', '04'].map((id) => row(id))], notes, `**Never at the same time:** ${rule}\n`);
  const four = go(['01', '02', '03', '04']);

  it('a rule holds a row beside one that starts in the same run', () => {
    const p = run(apart('01 and 03, one at a time (both edit the reader).'), { go: four });
    expect([p.launch, of(p, '03').reasons]).toEqual([['01', '02', '04'], ['one at a time with PR-01, which starts first']]);
  });

  it.each<[string, Facts, Project?]>([
    ['its session works', { launches: [launched('01')], sessions: { s0: 'working' } }],
    ['its pull request is open', { prs: [pr('01', 'open')] }],
    ['its pull request waits at its merge gate', { prs: [pr('01', 'open')], launches: [launched('01')], sessions: { s0: 'gone' } }, apart('01 and 03, one at a time.', { '01': `Merge gate: after the cut tag. ${NOTE}` })],
    ['its second issue is claimed', { claims: [claimed({ issue: 'CUL-9' })] }, apart('01 and 03, one at a time.', {}, row('01', '—', 'CUL-1, CUL-9'))],
  ])('and beside one in work: %s', (_k, facts, project = apart('01 and 03, one at a time.')) => {
    const p = run(project, { go: four, ...facts });
    expect([p.launch, of(p, '03').reasons]).toEqual([['02', '04'], ['one at a time with PR-01, which is in flight']]);
  });

  it('a rule that names one number of a joined row keeps the joined row apart', () => {
    const joined = page([row('01'), row('03 + 04')], {}, '**Never at the same time:** PR-01 and PR-04, one at a time.\n');
    const ids = go(['01', '03 + 04']);
    expect(of(run(joined, { go: ids }), '03 + 04').reasons).toEqual(['one at a time with PR-01, which starts first']);
    expect(of(run(joined, { go: ids, launches: [launched('03')], sessions: { s0: 'working' } }), '01').reasons).toEqual(['one at a time with PR-04, which is in flight']);
  });

  it('a row in a strict order waits for every row before it, not only the last', () => {
    const p = run(apart('PR-01 → PR-02 → PR-03, strictly in order.'), { go: four, prs: [pr('02', 'merged')] });
    expect([p.launch, of(p, '03').reasons]).toEqual([['01', '04'], ['after PR-01 in "PR-01 → PR-02 → PR-03, strictly in order" (strictly in order)']]);
  });

  // Another page's row, however it is known to be under way.
  const lantern = (note = NOTE) => ({ ...page([row('08', '—', 'CUL-70')], { '08': note }), name: 'Lantern: another page' });
  const lanternRuns = (over: Partial<Launch> = {}) => launched('08', { project: 'Lantern', issue: 'CUL-70', branch: 'claude/lantern-pr08-10052030', ...over });
  const days = { createdAt: '2026-09-30T20:00:00Z', lastCommitAt: '2026-10-01T20:00:00Z' };
  it.each<[string, Facts]>([
    ['a session at work', { launches: [lanternRuns()], sessions: { s0: 'working' } }],
    ['a live claim on a branch whose open PR does not name it', { claims: [claimed({ issue: 'CUL-70' })], prs: [pr('09', 'open', { title: 'Something else', headRef: 'claude/x-1' })] }],
    ['an open PR, days old, that names it', { prs: [pr('09', 'open', { title: 'The lamp row (CUL-70)', headRef: 'claude/x-1', ...days })] }],
    ['an open PR, days old, of its row', { others: [lantern()], prs: [pr('08', 'open', { title: 'Lantern PR-08: x', headRef: 'claude/lantern-pr08-1', ...days })] }],
  ])('a rule that names another page\'s issue holds while it has %s', (_k, facts) => {
    const rule = apart('PR-03 and Lantern PR-08 (CUL-70), one at a time.');
    expect(run(rule, { go: four }).launch).toEqual(['01', '02', '03', '04']);
    const p = run(rule, { go: four, ...facts });
    expect([p.launch, of(p, '03').reasons]).toEqual([['01', '02', '04'], ['one at a time with CUL-70, which is in flight']]);
  });

  // Its row ended without a pull request, or with one from before this project began, and no fact says so.
  describe("a wait for another page's row whose issue is Done", () => {
    const at = (after: string, blockedBy: IssueFact['blockedBy'], facts: Facts = {}) =>
      run(page([row('01', after), row('03')]), { go: both, others: [lantern()], issues: issues(issue('CUL-70', { state: 'Done' }), issue('CUL-1', { blockedBy })), ...facts });
    const LOOK = { row: '01', what: 'it waits for CUL-70, which is Done, and no merged pull request of Lantern PR-08 was read. Read what closed it: a pull request that built it goes into `prs`, a wait for what needed none is ticked or its `blocked by` taken off, and one closed too early is opened again' };
    const ways: [string, string, IssueFact['blockedBy'], string[]][] = [
      ['named in After', 'CUL-70 merged', [], []],
      ['named there alone', 'CUL-70', [], []],
      ['as what blocks its issue', '—', [{ id: 'CUL-70', open: false }], []],
      ['both, asked once', 'CUL-70 merged', [{ id: 'CUL-70', open: false }], []],
      // The PM's look begins at that merge, so it is asked for then and not before.
      ['as what the PM looks at once it is in', 'your device check (CUL-70)', [], ['a PM action: "your device check (CUL-70)"']],
    ];
    it.each(ways)('is dispatch\'s to look at, %s', (_k, after, blockedBy, then) => {
      const p = at(after, blockedBy);
      expect([p.launch, of(p, '01').reasons, p.settle]).toEqual([['03'], ['after Lantern PR-08, not merged'], [LOOK]]);
      const built = at(after, blockedBy, { prs: [pr('08', 'merged', { title: 'Lantern PR-08: x', headRef: 'claude/lantern-pr08-1' })] });
      expect([built.launch, of(built, '01').reasons, built.settle]).toEqual([then.length ? ['03'] : ['01', '03'], then, []]);
    });
    it('is asked about once for each row that waits, and not for one that has started, whose merge was taken back, or that is on this page', () => {
      expect(run(page([row('01', 'CUL-70'), row('03', 'CUL-70')]), { go: both, others: [lantern()], issues: issues(issue('CUL-70', { state: 'Done' })) }).settle.map((s) => s.row)).toEqual(['01', '03']);
      expect(at('CUL-70 merged', [], { prs: [pr('01', 'open')] }).settle).toEqual([]);
      const back = at('—', [{ id: 'CUL-70', open: false }], { prs: [pr('08', 'merged', { title: 'Lantern PR-08: x (CUL-70)', headRef: 'claude/lantern-pr08-1' })], rollbacks: [{ pr: 508 }] });
      expect([of(back, '01').reasons, back.settle]).toEqual([['after Lantern PR-08, not merged'], []]);
      const own = run(page([row('01', 'CUL-3 merged'), row('03')]), { go: both, issues: issues(issue('CUL-3', { state: 'Done' })) });
      expect([own.settle, own.goHeld]).toEqual([[], [{ row: '03', by: 'dispatch', why: 'CUL-3 is Done with nothing merged' }]]);
    });
  });

  const TWO = "No more than two of this project's rows run at once.";
  it.each<[string, string, Facts, string[], string[], string]>([
    ['the rows that start in one run count', TWO, {}, ['01', '02'], ['03', '04'], 'PR-01, PR-02'],
    ['so does an open pull request', TWO, { prs: [pr('03', 'open')] }, ['01'], ['02', '04'], 'PR-03, PR-01'],
    ['and two of those leave no room', TWO, { prs: [pr('03', 'open'), pr('04', 'open')] }, [], ['01', '02'], 'PR-03, PR-04'],
    ['a rule that names its rows counts those alone', 'No more than two of PR-02, PR-03 and PR-04 at once.', { prs: [pr('01', 'open'), pr('02', 'open')] }, ['03'], ['04'], 'PR-02, PR-03'],
  ])('at most two at once: %s', (_k, rule, facts, launch, wait, first) => {
    const p = run(apart(rule), { go: four, ...facts });
    expect(p.launch).toEqual(launch);
    for (const id of wait) expect(of(p, id).reasons).toEqual([`no more than 2 of this project's rows at once, and ${first} come first`]);
  });

  it('a row over that count is no pick either, and is never over it because of itself', () => {
    // An unfinished note alone leaves a row ready for a typed pick; the page's rule does not.
    const full = run(apart(TWO, { '01': 'Builds x.' }), { go: four, prs: [pr('03', 'open'), pr('04', 'open')] });
    expect([full.goHeld, of(full, '01').ready]).toEqual([[], false]);
    const taken = run(apart(TWO), { go: four, claims: [claimed()], prs: [pr('03', 'open')] });
    expect([taken.launch, of(taken, '01').reasons]).toEqual([[], [`a live claim on CUL-1 (claude/x-1, ${AT_2030})`]]);
  });

  // ---- a fact nobody read (CUL-3367): never "nothing there" ----
  // What the command makes of a plan: go.ts weighs its unread facts, and any one holds every start.
  const startsIn = (project: Project, facts: Facts) => {
    const plan = run(project, { go: four, ...facts });
    const { launches = [], sessions = {}, prs = [] } = facts;
    const state = { go: four, since: four.at, pausedAt: undefined, holds: [], picks: new Map<string, string>() };
    const pauses = pausesOf({
      now: AT_2110, state, plan, launches, sessions, prs, wakes: 'wakes' in facts ? facts.wakes : [],
      mainRuns: [{ status: 'completed', conclusion: 'success', created_at: AT_2030 }], needsAction: Object.fromEntries(launches.map((l) => [l.session, null])),
    });
    return { read: pauses.read, starts: startsNow({ launch: plan.launch, state, pauses, now: AT_2110 }).now };
  };
  const doing = (who: string) => `what these sessions are doing: ${who} (get_session each, into \`sessions\`; "gone" when there is none)`;
  const filesOf = (which: string) => `the changed files of ${which} (into each open PR's \`files\`), which other rows must stay out of`;
  const REWRITE = '(dispatch rewrites it in its closed form, with the same meaning)';
  const upTo04 = (done: string) => page([row('01'), row('03'), row('04')], {}, '', done);

  // The unread fact and its line; then the fact given (the page put right), and what starts.
  it.each<[string, Facts, string, Facts, string[], Project?, Project?]>([
    ['what a session is doing', { launches: [launched('01')] }, doing('s0 (Tiny PR-01)'), { sessions: { s0: 'working' } }, ['03']],
    ['a session filed by its issue', { launches: [launched('CUL-1', { issue: 'CUL-1' })] }, doing('s0 (Tiny CUL-1)'), { sessions: { s0: 'working' } }, ['03']],
    ["another project's sessions", { launches: [lanternRuns(), lanternRuns({ row: 'CUL-71', issue: 'CUL-71', session: 's1', branch: 'claude/y-1' })] }, doing('s0 (Lantern PR-08), s1 (Lantern CUL-71)'), { sessions: { s0: 'gone', s1: 'gone' } }, ['01', '03']],
    ['a session whose claim is two days old', { claims: [claimed({ at: daysAgo(2), session: 's9' })] }, doing('s9 (its claim on CUL-1)'), { sessions: { s9: 'gone' } }, ['01', '03']],
    ['one whose claim is on a part of the issue', { claims: [claimed({ issue: 'CUL-90', at: daysAgo(2), session: 's9' })], issues: issues(issue('CUL-90', { parentId: 'CUL-1' })) }, doing('s9 (its claim on CUL-90)'), { sessions: { s9: 'working' } }, ['03']],
    ["one whose claim is on another page's issue an order rule names", { claims: [claimed({ issue: 'CUL-70', at: daysAgo(2), session: 's9' })] }, doing('s9 (its claim on CUL-70)'), { sessions: { s9: 'working' } }, ['01', '02', '04'], apart('PR-03 and CUL-70, one at a time.')],
    ['a session under a number the page does not have', { launches: [launched('07')], sessions: { s0: 'working' } }, 'which row these sessions build, since the page has no such number: s0 (PR-07) (its row or its issue now, in `launches`)', { launches: [launched('01')] }, ['03']],
    ['whether a session that ended had asked something', { launches: [launched('01', { at: '2026-10-05T19:00:00Z' })], sessions: { s0: 'completed' }, wakes: undefined }, 'whether these sessions stopped with a question before they ended: s0 (PR-01) (the `wakes` fact, an empty list if none sent one)', { wakes: [] }, ['01', '03']],
    ['whether one that failed had', { launches: [launched('01', { at: '2026-10-05T19:00:00Z' })], sessions: { s0: 'failed' }, wakes: undefined }, 'whether these sessions stopped with a question before they ended: s0 (PR-01) (the `wakes` fact, an empty list if none sent one)', { wakes: [] }, ['01', '03']],
    ["an open pull request's files", { prs: [pr('01', 'open', { files: undefined })] }, filesOf('#501'), { prs: [pr('01', 'open')] }, ['03']],
    ["another project's files", { prs: [pr('08', 'open', { title: 'Lantern PR-08: x', headRef: 'claude/lantern-pr08-1', files: undefined }), pr('01', 'open', { files: undefined })] }, filesOf('#508, #501'), { prs: [] }, ['01', '03']],
    ['the page of another project at work here', { launches: [lanternRuns()], sessions: { s0: 'working' } }, 'the page of each project with work in flight here: Lantern PR-08 (add it to `others`)', { others: [lantern()] }, ['01', '03']],
    ['an order rule written its own way', {}, `an order rule on the page: "PR-03 and Lantern PR-08, one at a time (see the page)" ${REWRITE}`, {}, ['01', '02', '03', '04'], apart('PR-03 and Lantern PR-08, one at a time (**see** [the page](https://x.y/a-b)).'), apart('PR-03 and CUL-70, one at a time.')],
    ['a Done means line with words in it', {}, `the page's Done means (rows): line, at "then the PM's device pass" ${REWRITE}`, {}, ['01', '03'], upTo04("01 to 03, then the PM's device pass"), upTo04('01 to 03')],
  ])('%s, not read: it says so and starts nothing', (_k, facts, line, read, then, project = three, righted = project) => {
    expect(startsIn(project, facts)).toEqual({ read: [line], starts: [] });
    expect(startsIn(righted, { ...facts, ...read })).toEqual({ read: [], starts: then });
  });

  it('the row of an unread session says which, and is offered to nobody', () => {
    const p = run(three, { go: all, launches: [launched('01')] });
    expect(of(p, '01').reasons).toEqual([`started ${AT_2030} in s0, and what that session is doing was not read`]);
    expect([p.goHeld, p.proposal, of(p, '01').before]).toEqual([[], [], undefined]);
  });

  it('nobody is sent to read what holds nothing', () => {
    const unread = (project: Project, facts: Facts) => run(project, facts).unread;
    // A session whose pull request answers for it, and a pull request a fortnight old.
    expect(unread(three, { prs: [pr('01', 'merged'), pr('03', 'open')], launches: [launched('01'), launched('03', { session: 's1' })] })).toEqual([]);
    expect(unread(three, { prs: [pr('01', 'open', { files: undefined, createdAt: daysAgo(34), lastCommitAt: daysAgo(33) })] })).toEqual([]);
    // A session under a number the page has dropped, for an issue it still has.
    expect(unread(three, { launches: [launched('07', { issue: 'CUL-3' })], sessions: { s0: 'working' } })).toEqual([]);
    // Another page's old claim; and, with no row left to start, the page's own words and who asked.
    expect(unread(three, { claims: [claimed({ issue: 'CUL-70', at: daysAgo(2), session: 's9' })] })).toEqual([]);
    const done = { prs: ['01', '02', '03', '04'].map((id) => pr(id, 'merged')), launches: [launched('01')], sessions: { s0: 'completed' as const }, wakes: undefined };
    expect(unread(apart('Only what is safe.'), done)).toEqual([]);
  });

  it('a PR that waits for its gate keeps its slot until its session is known to be idle, and its files for good', () => {
    const gated = page([row('01'), row('03')], { '01': `${SHARED} Merge gate: after the cut tag.`, '03': SHARED });
    const at = (sessions: PlanInput['sessions']) => {
      const p = run(gated, { prs: [pr('01', 'open')], launches: [launched('01')], sessions });
      return [p.parked.map((x) => x.label), p.arithmetic, p.unread];
    };
    expect(at({})).toEqual([[], '6 − PR-01 (#501) = 5', [doing('s0 (Tiny PR-01)')]]);
    expect(at({ s0: 'working' })).toEqual([[], '6 − PR-01 (#501) = 5', []]);
    for (const s0 of ['completed', 'review_ready', 'gone'] as const) expect(at({ s0 })).toEqual([['PR-01 (#501, parked)'], '6 − nothing in flight = 6', []]);
    const old = run(gated, { go: both, prs: [pr('01', 'open', { files: ['scripts/shared.ts'], createdAt: daysAgo(21), lastCommitAt: daysAgo(20) })] });
    expect([old.launch, of(old, '01').reasons, of(old, '03').reasons]).toEqual([[], ['an open PR: #501 (parked)'], ['hotspot scripts/shared.ts is held by #501 (PR-01, parked)']]);
  });

  it('a row that names a shared file waits while another page\'s row on it runs', () => {
    const at = (note: string, s0: 'working' | 'gone' = 'working') => run(page([row('01'), row('03')], { '03': SHARED }), { go: both, launches: [lanternRuns()], sessions: { s0 }, others: [lantern(note)] });
    expect(of(at(SHARED), '03').reasons).toEqual(['hotspot scripts/shared.ts is held by Lantern PR-08']);
    expect(at(`${NOTE} Hotspot: \`scripts/other.ts\`.`).launch).toEqual(['01', '03']);
    expect(at(SHARED, 'gone').launch).toEqual(['01', '03']);
  });

  // ---- whose pull request it is: 02 waits for 01, so it starts only on 01's own merge ----
  const short = page([row('01'), row('02', 'PR-01'), row('03')], {}, 'Alias: TP\n');
  const PART = issue('CUL-90', { parentId: 'CUL-1', state: 'Done' }); // a merge closes the issue it names
  const aLamp = (over: Partial<PrFact> = {}) => pr('07', 'merged', { title: 'A lamp (CUL-90)', headRef: 'claude/x-1', ...over });
  it.each<[string, string, boolean, Facts?, string?]>([
    ['Tiny PR-01: the reader', 'feat/x', true],
    ['tiny PR-01: the reader', 'feat/x', true],
    // On a page that gives TP as its short name, either name will do.
    ['TP PR-01: the reader', 'feat/x', true, { project: short }],
    ['Tiny: a test page PR-01: the reader', 'feat/x', true, { project: short }],
    ['The reader', 'claude/tiny-pr01-10052000', true],
    ['The reader', 'claude/tiny-a-test-page-pr01-1', true],
    ['The reader (CUL-1)', 'claude/x-1', true],
    // A part of its issue is not the row, which is then what is left of it, unless its cell says that
    // part is the row: the issue stays open for the other rows' parts.
    ['The reader, first half (CUL-90)', 'claude/x-1', false, { issues: issues(PART) }],
    ['The reader, first half (CUL-90)', 'claude/x-1', true, { issues: issues(PART), project: page([row('01', '—', 'CUL-1 (CUL-90)'), row('02', 'PR-01'), row('03')]) }],
    ['Tiny PR-01: the first half (CUL-90)', 'claude/x-1', true, { issues: issues(PART), project: page([row('01', '—', 'CUL-1 (CUL-90)'), row('02', 'PR-01'), row('03')]) }],
    ['The reader, first half (CUL-90)', 'claude/x-1', true, { issues: issues(PART), project: page([row('01', '—', 'CUL-1 (CUL-90)'), row('02', 'PR-01'), row('03', '—', 'CUL-3'), row('05', '—', 'CUL-1 (CUL-91)')]) }],
    ['The reader, first half (CUL-90)', 'claude/x-1', false, { issues: issues(PART), project: page([row('01', '—', 'CUL-1 (CUL-91)'), row('02', 'PR-01'), row('03')]) }],
    ['The reader, first half (CUL-90)', 'claude/x-1', false, { issues: issues(PART), project: page([row('01', '—', 'CUL-1 (+ CUL-90)'), row('02', 'PR-01'), row('03')]) }],
    // Its own issue is no other row's, whatever that one says in brackets.
    ['The reader (CUL-1)', 'claude/x-1', true, { project: page([row('01'), row('02', 'PR-01'), row('03', '—', 'CUL-3 (CUL-1)')]) }],
    // Nothing in the pull request says it, and the page does: by its number, then by its title.
    ['A new lamp', 'claude/x-1', true, {}, '01 ✓ #700'],
    ['The reader', 'claude/x-1', true, {}, '01 ✓ The reader'],
    // Another project's row, a mention, and a merge that took this one back.
    ['Tiny.1 PR-01: the reader', 'claude/tiny-1-pr01-1', false],
    ['Tiny Two PR-01: the reader', 'claude/y-1', false, { others: [{ ...page([row('01', '—', 'CUL-60')]), name: 'Tiny Two: another page' }] }],
    ['Tidy up after PR-01', 'claude/x-1', false],
    ['Revert "The reader (CUL-1)"', 'revert-600-claude/x-1', false],
  ])('a merged "%s" on %s is row 01\'s: %s', (title, headRef, its, facts = {}, cell = '01') => {
    const p = run(page([row(cell, '—', 'CUL-1'), row('02', 'PR-01'), row('03')]), { go: all, prs: [pr('01', 'merged', { number: 700, title, headRef })], ...facts });
    expect(of(p, '01').state.kind).toBe(its ? 'merged' : 'none');
    expect(p.launch).toEqual(its ? ['02', '03'] : ['01', '03']);
  });

  // A fix that was filed as a part of the row's issue and merged by itself (CUL-3229, 2026-12-28).
  it.each<[string, Facts['prs'], string[], string]>([
    ['one that merged', [aLamp()], ['a part of it has merged: #507'], 'none'],
    ['two of them', [aLamp(), pr('08', 'merged', { title: 'A shade (CUL-90)', headRef: 'claude/x-2' })], ['a part of it has merged: #507, #508'], 'none'],
    ['one still open', [aLamp({ state: 'open' })], [], 'open'],
    ['one still open under its number', [pr('01', 'open', { title: 'Tiny PR-01: the first half (CUL-90)' })], [], 'open'],
  ])("the row says what became of a part of its issue: %s", (_k, prs, flags, state) => {
    const p = run(three, { go: all, issues: issues(PART), prs });
    expect([of(p, '01').flags, of(p, '01').state.kind, p.launch]).toEqual([flags, state, state === 'open' ? ['03'] : ['01', '03']]);
  });

  it.each<[string, PrFact[], string]>([
    ['was closed', [aLamp({ state: 'closed' })], 'its PR #507 was closed without merging'],
    ['was taken back', [aLamp(), pr('08', 'merged', { title: 'Revert "A lamp (CUL-90)"', headRef: 'revert-507-claude/x-1' })], '#507 was rolled back (reverted by #508)'],
  ])('a row whose part %s waits for a word, as one whose own pull request was', (_k, prs, why) => {
    const p = run(three, { go: all, issues: issues(PART), prs });
    expect([p.launch, p.goHeld]).toEqual([['03'], [{ row: '01', by: 'you', why }]]);
  });

  it('one closed with more than one of them merged names each', () => {
    const p = run(three, { go: all, issues: issues(PART, issue('CUL-91', { parentId: 'CUL-1', state: 'Done' }), issue('CUL-1', { state: 'Done' })), prs: [aLamp(), aLamp({ number: 508, title: 'A shade (CUL-91)' })] });
    expect([of(p, '01').closed, p.goHeld]).toEqual(['CUL-1 is Done with parts of the row merged (#507, #508)', [{ row: '01', by: 'dispatch', why: 'CUL-1 is Done with parts of the row merged (#507, #508); if that was all of it, write "✓ #507" beside its number, and if a merge closed it too early, open its issue again' }]]);
  });

  // A row split in three in a week held its own rest for a third follow-up (`alarms.test.ts`).
  it('the parts of a row are no follow-ups of it, a find filed as one is, and so is one that only blocks it', () => {
    const ids = ['CUL-91', 'CUL-92', 'CUL-93'];
    const at = (found: Partial<Candidate> | undefined, read = ids) =>
      run(three, {
        go: all,
        issues: issues(...read.map((id) => issue(id, { parentId: 'CUL-1', createdAt: AT_2030 }))),
        findings: found && ids.map((id) => finding(id, { description: 'The next of three.', relatedTo: [], parentId: 'CUL-1', createdAt: AT_2030, ...found })),
      }).alarms.length;
    expect([at(undefined), at({}), at({}, []), at({ relatedTo: ['CUL-1'] }), at({ parentId: undefined, blocks: ['CUL-1'] }, [])]).toEqual([0, 0, 0, 1, 1]);
  });

  it('nor is one opened again that is done beside another issue of its row that is not', () => {
    const p = run(page([row('01', '—', 'CUL-1, CUL-4'), row('03')]), { go: both, issues: issues(PART, issue('CUL-1', { state: 'Done' })), prs: [aLamp()] });
    expect(p.goHeld).toEqual([{ row: '01', by: 'dispatch', why: 'CUL-1 is Done with a part of the row merged (#507)' }]);
  });

  // Whoever closes the last part closes the whole (CLAUDE.md), and a find filed as a part can be it.
  // One that was canceled was the PM's to cancel, so nobody is told to open it again.
  it.each(['Done', 'Canceled', 'Duplicate'])('a row whose issue is %s with only a part of the row merged is dispatch\'s to look at, and its tick settles it', (state) => {
    const at = (cell: string) => run(page([row(cell, '—', 'CUL-1'), row('02', 'PR-01'), row('03')]), { go: all, issues: issues(PART, issue('CUL-1', { state })), prs: [aLamp()] });
    expect([at('01').launch, of(at('01'), '02').reasons, at('01').goHeld]).toEqual([['03'], ['after PR-01, not merged'], [{ row: '01', by: 'dispatch', why: `CUL-1 is ${state} with a part of the row merged (#507)${state === 'Done' ? '; if that was all of it, write "✓ #507" beside its number, and if a merge closed it too early, open its issue again' : ''}` }]]);
    expect([at('01 ✓ #507').launch, of(at('01 ✓ #507'), '01').state]).toEqual([['02', '03'], { kind: 'merged', pr: 507 }]);
  });

  // One sub-issue for each pull request (CLAUDE.md), so its own session can land a row in two.
  it.each<[string, Facts, string, RowId[], string]>([
    ['its first half', {}, 'none', ['03'], '6 − nothing in flight = 6'],
    ['its first half, and its session builds on', { launches: [launched('01', { branch: 'claude/tiny-pr01-10052000' })], sessions: { s0: 'working' } }, 'running', ['03'], '6 − PR-01 (running) = 5'],
    ['both, with its issue closed', { issues: issues(PART, issue('CUL-1', { state: 'Done' })) }, 'merged', ['02', '03'], '6 − nothing in flight = 6'],
  ])('a merge under the number of the row that names only a part: %s', (_k, facts, state, launch, slots) => {
    const p = run(three, { go: all, issues: issues(PART), prs: [pr('01', 'merged', { title: 'Tiny PR-01: the first half (CUL-90)' })], ...facts });
    const starts = _k === 'its first half' ? ['01', ...launch] : launch; // no session has it, so what is left starts
    expect([of(p, '01').state.kind, p.launch, p.arithmetic]).toEqual([state, starts, slots]);
    if (state !== 'merged') expect(of(p, '01').flags).toEqual(['a part of it has merged: #501']);
  });

  it.each([
    ['its number is a row whose issue another shares', row('01'), row('03', '—', 'CUL-1')],
    ['the rest of its issue is a row of its own', row('01'), row('03', '—', 'CUL-91 (of CUL-1)')],
    ['its own cell names that part, whatever else its title mentions', row('01', '—', 'CUL-1 (CUL-90)'), row('03')],
  ])('a merge that names only a part is the whole row where %s', (_k, first, other) => {
    const title = `Tiny PR-01: the first half${_k.includes('mentions') ? ' of what CUL-3 shows' : ''} (CUL-90)`;
    const p = run(page([first, row('02', 'PR-01'), other]), { go: all, issues: issues(PART, issue('CUL-91', { parentId: 'CUL-1' })), prs: [pr('01', 'merged', { title })] });
    expect([of(p, '01').state.kind, of(p, '01').flags, p.launch.includes('02')]).toEqual(['merged', [], true]);
  });

  it.each<[string, string, Facts, boolean]>([
    ['one of them', 'CUL-1', {}, false],
    ['one of them, the other not read', 'CUL-1', { issues: { 'CUL-1': issue('CUL-1', { state: 'Done' }), 'CUL-2': issue('CUL-2'), 'CUL-3': issue('CUL-3') } }, false],
    ['one of them, the other closed before', 'CUL-1', { issues: issues(issue('CUL-4', { state: 'Done' })) }, true],
    ['both', 'CUL-1, CUL-4', {}, true],
  ])('a row of two issues is built by a merge that names %s', (_k, names, facts, its) => {
    const p = run(page([row('01', '—', 'CUL-1, CUL-4'), row('02', 'PR-01'), row('03')]), { go: all, prs: [aLamp({ title: `A lamp (${names})` })], ...facts });
    expect([of(p, '01').state.kind, p.launch.includes('02')]).toEqual([its ? 'merged' : 'none', its]);
    if (!its) expect(of(p, '01').flags).toEqual(['a part of it has merged: #507']);
  });

  it.each<[string, string, IssueFact['state'], boolean]>([
    ['one of them', 'CUL-90', 'Todo', false],
    ['one of them, the other closed before', 'CUL-90', 'Done', true],
    ['both', 'CUL-90, CUL-91', 'Todo', true],
    ['neither', 'CUL-60', 'Done', false],
  ])('a row whose cell names two parts is built by a merge that names %s', (_k, names, other, its) => {
    const p = run(page([row('01', '—', 'CUL-1 (CUL-90), CUL-4 (CUL-91)'), row('02', 'PR-01'), row('03')]), { go: all, issues: issues(PART, issue('CUL-91', { parentId: 'CUL-4', state: other })), prs: [aLamp({ title: `A lamp (${names})` })] });
    expect([of(p, '01').state.kind, p.launch.includes('02')]).toEqual([its ? 'merged' : 'none', its]);
  });

  // A find filed as a part of a row that had merged, and built later by somebody else, put the finished
  // row back in work. A first half that named the whole of a row had closed its issue just the same,
  // and what was left of that one is on no main while its pull request is open.
  describe('an open pull request for a part of a row whose issue is Done', () => {
    const first = pr('01', 'merged', { mergedAt: '2026-10-05T20:20:00Z' });
    const second = pr('01', 'merged', { number: 505, mergedAt: '2026-10-05T20:50:00Z' });
    const open = pr('08', 'open', { title: 'The label (CUL-90)', headRef: 'claude/x-1' });
    const FIND = finding('CUL-90', { parentId: 'CUL-1' });
    const at = (part: Partial<IssueFact>, prs: PrFact[], row: Partial<IssueFact> = {}, findings: Candidate[] | undefined = [FIND, finding('CUL-91', { parentId: 'CUL-1' }), finding('CUL-1')], on = three) =>
      run(on, { go: all, findings, issues: issues(issue('CUL-90', { parentId: 'CUL-1', createdAt: '2026-10-05T20:40:00Z', ...part }), issue('CUL-91', { parentId: 'CUL-1', createdAt: '2026-10-05T10:00:00Z' }), issue('CUL-1', { state: 'Done', createdAt: '2026-10-01T00:00:00Z', ...row })), prs });
    // By its number or its issue, and in whatever order the two were read.
    const named = { ...first, title: 'The reader (CUL-1)', headRef: 'claude/x-2' };
    it.each([[[first, open]], [[open, named]]])('says nothing of the row where that part was filed after it merged', (prs) => {
      const p = at({}, prs);
      expect([of(p, '01').state, p.launch, p.goHeld]).toEqual([{ kind: 'merged', pr: 501 }, ['02', '03'], []]);
      // Once the page gives that part to the row, it is the row's work, whenever it was filed.
      const given = at({}, prs, {}, undefined, page([row('01', '—', 'CUL-1 (CUL-90)'), row('02', 'PR-01'), row('03')]));
      expect([of(given, '01').state, given.launch]).toEqual([{ kind: 'open', pr: 508 }, ['03']]);
    });
    const EARLIER = '2026-10-05T10:00:00Z';
    it.each<[string, Partial<IssueFact>, PrFact[], Partial<IssueFact>]>([
      ['the part was there before', { createdAt: EARLIER }, [first, open], {}],
      ['or before the last of its merges', {}, [second, first, open], {}],
      ['or one of the two that it names was', {}, [first, { ...open, title: 'The label (CUL-90, CUL-91)' }], {}],
      ['nobody read when the part was filed', { createdAt: undefined }, [first, open], {}],
      ['nor when the row merged', {}, [{ ...first, mergedAt: undefined }, open], {}],
      ['nothing of the row has merged', {}, [open], {}],
      ["the row's issue is open again", {}, [first, open], { state: 'In Progress' }],
      ['it names the row too, whose issue was filed after its merge', {}, [first, { ...open, title: 'The label (CUL-1, CUL-90)' }], { createdAt: '2026-10-05T20:30:00Z' }],
      ['it has the number of the row', {}, [first, { ...open, title: 'Tiny PR-01: the label (CUL-90)' }], {}],
    ])('has the row in work where %s', (_k, part, prs, row) => {
      const p = at(part, prs, row);
      expect([of(p, '01').state, p.launch]).toEqual([{ kind: 'open', pr: 508 }, ['03']]);
    });
    // The rest of a row, written down only once its first half had closed the issue, is filed after it too.
    it.each<[string, Candidate[]]>([
      ['nothing marks it as a find', [{ ...FIND, description: 'What is left of it.', relatedTo: [] }]],
      ['nobody read what it is', []],
    ])('has it in work, filed since or not, where %s', (_k, findings) => {
      const p = at({}, [first, open], {}, findings);
      expect([of(p, '01').state, p.launch]).toEqual([{ kind: 'open', pr: 508 }, ['03']]);
    });
  });

  // One sub-issue for each pull request, and the session that landed one of them is done.
  it.each<[string, PrFact[], IssueFact['state'], 'you' | 'dispatch', string]>([
    ['one part still open', [], 'Todo', 'you', 'only a part of it has merged (#501), and the session that built it is done'],
    ['no part left open', [pr('01', 'merged', { number: 508, title: 'Tiny PR-01: the second half (CUL-91)', headRef: 'claude/x-2' })], 'Done', 'dispatch', 'nothing that was read is left of it (#501, #508 merged), and CUL-1 is still open; if that was all of it, close CUL-1 and write "✓ #501" beside its number, and if not, file what is left as a part of it'],
  ])('a row whose own session landed a part of it, with %s, says so and starts on the PM\'s word', (_k, more, state, by, why) => {
    const facts: Facts = { issues: issues(PART, issue('CUL-91', { parentId: 'CUL-1', state })), launches: [launched('01', { branch: 'claude/tiny-pr01-10052000' })], sessions: { s0: 'completed' }, prs: [pr('01', 'merged', { title: 'Tiny PR-01: the first half (CUL-90)' }), ...more] };
    const p = run(three, { go: all, ...facts });
    expect([p.launch, p.goHeld, of(p, '01').partly]).toEqual([['03'], [{ row: '01', by, why }], ['#501', ...more.map((x) => `#${x.number}`)].join(', ')]);
    expect(run(three, { go: all, picks: { '01': { at: AT_2110, fresh: true } }, ...facts }).launch).toEqual(['01', '03']);
    // A go typed since was typed on a list that says so, and covers what is left of it.
    const since = run(three, { go: { ...all, listedAt: AT_2110 }, ...facts });
    expect([since.launch, since.goHeld]).toEqual(by === 'you' ? [['01', '03'], []] : [['03'], [{ row: '01', by, why }]]);
  });

  // Its own session merged nothing of it, so it may be started once more, as any row may.
  it('a row with a part of it merged, whose own session failed, starts again as any other does', () => {
    const at = (n: number) => run(three, {
      go: all, issues: issues(PART), prs: [aLamp()],
      launches: Array.from({ length: n }, (_, i) => launched('01', { session: `s${i}`, branch: `claude/tiny-pr01-1005203${i}`, at: `2026-10-05T20:3${i}:00Z` })),
      sessions: { s0: 'failed', s1: 'failed' },
    });
    expect([at(1).launch, at(2).launch, at(2).goHeld]).toEqual([['01', '03'], ['03'], [{ row: '01', by: 'you', why: 'started 2 times under this go, and neither session finished' }]]);
  });

  it('what is left of such a row is its own, and no part of another or of one with a row of its own', () => {
    const at = (left: IssueFact, ...more: string[]) => run(page([row('01'), row('03'), ...more]), { go: go(['01', '03']), issues: issues(PART, left), launches: [launched('01', { branch: 'claude/tiny-pr01-10052000' })], sessions: { s0: 'completed' }, prs: [pr('01', 'merged', { title: 'Tiny PR-01: the first half (CUL-90)' })] }).goHeld.map((h) => h.by);
    const of1 = issue('CUL-91', { parentId: 'CUL-1' });
    expect([at(of1), at({ ...of1, parentId: 'CUL-3' }), at(of1, row('04', 'PR-01', 'CUL-91'))]).toEqual([['you'], ['dispatch'], ['dispatch']]);
  });

  // The offer says "ended with nothing merged" of a row that has this. A part somebody else merged says
  // nothing of what the row's own tries came to, nor does one from before the last of them.
  it.each<[string, Facts, PrFact, string | undefined]>([
    ["one of somebody else's, and its session crashed", { sessions: { s0: 'failed' } }, aLamp({ mergedAt: AT_2110 }), 's0'],
    ["one of somebody else's, and its pull request was closed", { launches: [], prs: [pr('01', 'closed', { number: 520, title: 'Tiny PR-01: the reader' })] }, aLamp({ mergedAt: AT_2110 }), '#520'],
    ['its own, by the branch it was launched on', { sessions: { s0: 'completed' } }, aLamp({ headRef: 'claude/tiny-pr01-10052030', mergedAt: AT_2110 }), undefined],
    ['its own, with no time for its merge', { sessions: { s0: 'completed' } }, aLamp({ headRef: 'claude/tiny-pr01-10052030', createdAt: AT_2030 }), undefined],
    ['its own, by its number', { sessions: { s0: 'completed' } }, aLamp({ title: 'Tiny PR-01: the lamp (CUL-90)', mergedAt: AT_2110 }), undefined],
    ['its own, and the session after it crashed', { sessions: { s0: 'failed' } }, aLamp({ title: 'Tiny PR-01: the lamp (CUL-90)', createdAt: daysAgo(2), mergedAt: daysAgo(1) }), 's0'],
    ['its own, and a pull request closed since', { launches: [], prs: [pr('01', 'closed', { number: 520, title: 'Tiny PR-01: the rest (CUL-91)', closedAt: AT_2110 })] }, aLamp({ title: 'Tiny PR-01: the lamp (CUL-90)', mergedAt: AT_2030 }), '#520'],
    ['its own, and a pull request closed before', { launches: [], prs: [pr('01', 'closed', { number: 520, title: 'Tiny PR-01: a first try', closedAt: AT_2030 })] }, aLamp({ title: 'Tiny PR-01: the lamp (CUL-90)', mergedAt: AT_2110 }), undefined],
  ])('a row with a part of it merged was started before where that part is %s', (_k, { prs = [], ...facts }, part, before) => {
    const v = of(run(three, { go: all, issues: issues(PART, issue('CUL-91', { parentId: 'CUL-1' })), launches: [launched('01')], ...facts, prs: [part, ...prs] }), '01');
    expect([v.before, v.partly]).toEqual([before, '#507']);
  });

  it.each(['Todo', 'Done'])("a part that is a row of its own is that row's, whatever it is a part of: the whole %s", (state) => {
    const p = run(page([row('01'), row('02', 'PR-01'), row('03', '—', 'CUL-90'), row('04', 'PR-03')]), { go: go(['01', '02', '03', '04']), issues: issues(PART, issue('CUL-1', { state })), prs: [aLamp()] });
    expect([of(p, '01').state.kind, of(p, '01').flags, of(p, '03').state.kind, p.launch]).toEqual(['none', [], 'merged', state === 'Todo' ? ['01', '04'] : ['04']]);
  });

  it('an open pull request for an issue two rows share does not put the merged one back in work', () => {
    const p = run(page([row('01'), row('02', 'PR-01'), row('03', '—', 'CUL-1')]), { go: all, prs: [pr('01', 'merged'), pr('08', 'open', { title: 'The second half (CUL-1)', headRef: 'claude/x-1' })] });
    expect([of(p, '01').state.kind, of(p, '02').reasons]).toEqual(['merged', []]);
  });

  it.each([
    ['01 ✓', 'PR cell has ✓ with no evidence: "01 ✓"'],
    ['01 ✓ #1234', 'unmatched: the page says shipped (#1234) and no merged PR has that number'],
    ['01 ✓ The reader', 'unmatched: the page says shipped ("The reader") and no merged PR has that title'],
  ])('a row the page marks "%s", with no such merge in the facts, is not built again', (cell, why) => {
    const at = (facts: Facts = {}) => run(page([row(cell, '—', 'CUL-1'), row('03')]), { go: both, ...facts });
    expect([at().launch, of(at(), '01').reasons]).toEqual([['03'], [why]]);
    // An older pull request of the row, closed, is no evidence either.
    expect(at({ prs: [pr('01', 'closed', { createdAt: daysAgo(9), lastCommitAt: daysAgo(9) })] }).launch).toEqual(['03']);
  });

  it.each([
    ['its title gives both numbers', 'Tiny PR-01 + PR-03: both readers', 'claude/tiny-pr01-1'],
    ['its title names both issues', 'Both readers (CUL-1, CUL-3)', 'claude/x-1'],
    ['one of them outside the bracket that ends it', 'The writer that CUL-1 reads from (CUL-3)', 'claude/x-1'],
  ])('an open pull request for two rows holds both: %s', (_k, title, headRef) => {
    const p = run(three, { go: all, prs: [pr('01', 'open', { title, headRef })] });
    expect([p.launch, of(p, '01').reasons, of(p, '03').reasons]).toEqual([[], ['an open PR: #501'], ['an open PR: #501']]);
  });
  it("a merged one that names a part of one row and another row's issue settles neither", () => {
    const p = run(page([row('01'), row('02', 'PR-01'), row('03'), row('04', 'PR-03')]), { go: go(['01', '02', '03', '04']), issues: issues(PART), prs: [aLamp({ title: 'The lamp CUL-3 will show (CUL-90)' })] });
    expect([p.launch, of(p, '04').reasons, of(p, '01').flags, of(p, '03').flags]).toEqual([['01', '03'], ['after PR-03, not merged'], ['a part of it has merged: #507'], []]);
  });
  // The bracket that ends a title names what the merge finished (CLAUDE.md), and the one below was built twice.
  it.each<[string, string, string[]]>([
    ["and a part of another row's", 'The chart (CUL-3, CUL-90)', ['a part of it has merged: #507']],
    ['written another way', 'The chart ([CUL-3] and CUL-90)', ['a part of it has merged: #507']],
    ['with the word for the other', 'The chart (CUL-3, fixes CUL-90)', ['a part of it has merged: #507']],
    ['with a slash', 'The chart (CUL-3 / CUL-90)', ['a part of it has merged: #507']],
    ['beside another issue its title mentions', 'The chart CUL-1 asked for (CUL-3)', []],
  ])("a merged one is the row's whose issue ends its title, %s", (_k, title, flags) => {
    const p = run(page([row('01'), row('02', 'PR-01'), row('03'), row('04', 'PR-03')]), { go: go(['01', '02', '03', '04']), issues: issues(PART), prs: [aLamp({ title })] });
    expect([of(p, '03').state, of(p, '01').state.kind, of(p, '01').flags, p.launch]).toEqual([{ kind: 'merged', pr: 507 }, 'none', flags, ['01', '04']]);
  });
  it.each(['The lamp CUL-90 needs (after CUL-3)', 'The chart (CUL-3) and the lamp CUL-90', 'What CUL-1 and CUL-3 both show (CUL-90)'])('and of no row where that bracket says more, stands elsewhere, or names only a part: %s', (title) => {
    const p = run(page([row('01'), row('03'), row('04', 'PR-03')]), { go: go(['01', '03', '04']), issues: issues(PART), prs: [aLamp({ title })] });
    expect([of(p, '03').state.kind, p.launch]).toEqual(['none', ['01', '03']]);
  });
  it.each<[string, PrFact[], string]>([
    ['was closed', [aLamp({ title: 'The chart (CUL-3, CUL-90)', state: 'closed' })], 'its PR #507 was closed without merging'],
    ['was taken back', [aLamp({ title: 'The chart (CUL-3, CUL-90)' }), pr('08', 'merged', { title: 'Revert "The chart (CUL-3, CUL-90)"', headRef: 'revert-507-claude/x-1' })], '#507 was rolled back (reverted by #508)'],
  ])("and once it %s, that row waits for a word", (_k, prs, why) => {
    const p = run(three, { go: all, issues: issues(PART), prs });
    expect([p.launch, p.goHeld]).toEqual([['01'], [{ row: '03', by: 'you', why }]]);
  });
  it("a closed one that names a part of one row and another row's issue says nothing of either", () => {
    const p = run(three, { go: all, issues: issues(PART), prs: [aLamp({ title: 'The lamp CUL-3 will show (CUL-90)', state: 'closed' })] });
    expect([p.launch, of(p, '01').flags, of(p, '03').flags]).toEqual([['01', '03'], [], []]);
  });
  // Its title may finish one row and only mention the other. The merge closed both issues all the same.
  it("a merged one that names two rows' issues settles neither, and dispatch is told", () => {
    const done = issues(issue('CUL-1', { state: 'Done' }), issue('CUL-3', { state: 'Done' }));
    const p = run(three, { go: all, issues: done, prs: [pr('01', 'merged', { title: 'Both readers (CUL-1, CUL-3)', headRef: 'claude/x-1' })] });
    expect([p.launch, of(p, '02').reasons, of(p, '01').flags, of(p, '03').flags]).toEqual([[], ['after PR-01, not merged'], [], []]);
    expect(p.goHeld).toEqual(['1', '3'].map((n) => ({ row: `0${n}`, by: 'dispatch', why: `CUL-${n} is Done with nothing merged` })));
  });
  it('and a closed one that would have finished both holds both', () => {
    const p = run(three, { go: all, prs: [pr('07', 'closed', { title: 'Both readers (CUL-1, CUL-3)', headRef: 'claude/x-1' })] });
    expect([p.launch, p.goHeld]).toEqual([[], ['01', '03'].map((row) => ({ row, by: 'you', why: 'its PR #507 was closed without merging' }))]);
  });

  // A tick one line off, or a number used twice, would free what waits for a row nobody built.
  const partOf = (id: string, parentId: string) => issues(issue(id, { parentId }));
  it.each<[string, string, Facts, boolean, Project?]>([
    ["another row's issue", 'CUL-3', {}, true],
    ["a part of another row's issue", 'CUL-90', { issues: partOf('CUL-90', 'CUL-3') }, true],
    ["its own issue and another row's", 'CUL-1, CUL-3', {}, false],
    ["an issue that is no row's", 'CUL-60', {}, false],
    ["another row's issue, its own Done", 'CUL-3', { issues: issues(issue('CUL-1', { state: 'Done' })) }, false],
    ["another row's issue, one of its own two Done", 'CUL-3', { issues: issues(issue('CUL-1', { state: 'Done' })) }, false, page([row('01', '—', 'CUL-1, CUL-4'), row('02', 'PR-01'), row('03')])],
    ["another row's issue, its own not read", 'CUL-3', { issues: { 'CUL-2': issue('CUL-2'), 'CUL-3': issue('CUL-3') } }, true],
    ["another row's issue, on a row that has none", 'CUL-3', {}, false, page([row('01', '—', '—'), row('02', 'PR-01'), row('03')])],
  ])('a merge titled PR-01 that names %s', (_k, names, facts, misfiled, project = three) => {
    const p = run(project, { go: all, prs: [pr('01', 'merged', { title: `Tiny PR-01: the reader (${names})` })], ...facts });
    if (!misfiled) return void expect([of(p, '01').state.kind, p.launch, p.settle]).toEqual(['merged', ['02', '03'], []]);
    // Row 03 is what the merge says it is: finished by its own issue, and not by a part of it.
    const whole = names === 'CUL-3';
    expect([p.launch, of(p, '01').reasons, of(p, '02').reasons]).toEqual([whole ? [] : ['03'], [`#501 is filed under its number and names ${names}, not CUL-1`], ['after PR-01, not merged']]);
    expect(p.settle).toEqual([{ row: '01', what: `#501 is filed under PR-01 (CUL-1, ${facts.issues && !facts.issues['CUL-1'] ? 'not read' : 'still open'}) and names ${names}: put the tick or the number right on the page` }]);
    expect(of(p, '03').state.kind).toBe(whole ? 'merged' : 'none');
  });

  it('nor does a tick one line off free what waits for the row it stands on', () => {
    const p = run(page([row('01 ✓ #700', '—', 'CUL-1'), row('02', 'PR-01'), row('03')]), { go: all, prs: [pr('03', 'merged', { number: 700, title: 'The lamp (CUL-3)', headRef: 'claude/x-1' })] });
    expect([p.launch, of(p, '02').reasons, p.settle.map((x) => x.row)]).toEqual([[], ['after PR-01, not merged'], ['01']]);
    // Said as what it is, and never as a merge nobody has.
    expect(of(p, '01').reasons).toEqual(['#700 is filed under its number and names CUL-3, not CUL-1']);
  });

  // Most merged titles name their row and no issue at all.
  it.each<[string, Partial<PrFact>, string | undefined]>([
    ["another row's number in its title", { title: 'Tiny PR-03: the lamp' }, 'PR-03'],
    ["another row's number and issue", { title: 'Tiny PR-03: the lamp (CUL-3)' }, 'CUL-3, PR-03'],
    ["another row's number in its branch alone", { title: 'The lamp', headRef: 'claude/tiny-pr03-10052000' }, 'PR-03'],
    ['its own number', { title: 'Tiny PR-01: the lamp' }, undefined],
    ['its own number and another', { title: 'Tiny PR-01 + 03: the lamp' }, undefined],
    ['a number no row has', { title: 'Tiny PR-08: the lamp' }, undefined],
    ["another project's number", { title: 'Lantern PR-03: the lamp', headRef: 'claude/x-1' }, undefined],
    ['no number at all', { title: 'The lamp', headRef: 'claude/x-1' }, undefined],
  ])('a tick on a merge that names %s', (_k, over, names) => {
    const p = run(page([row('01 ✓ #700', '—', 'CUL-1'), row('02', 'PR-01'), row('03')]), { go: all, prs: [pr('03', 'merged', { number: 700, ...over })] });
    expect([of(p, '01').reasons, of(p, '02').reasons]).toEqual(names ? [[`#700 is filed under its number and names ${names}, not CUL-1`], ['after PR-01, not merged']] : [[], []]);
    expect(p.settle).toEqual(names ? [{ row: '01', what: `#700 is filed under PR-01 (CUL-1, still open) and names ${names}: put the tick or the number right on the page` }] : []);
  });

  it('nor is a merge of the first try the row\'s that has its number now', () => {
    const again = page(['| 07 (first try) | CUL-6 | Row 06 | — | A |', row('07'), row('08', 'PR-07')]);
    const p = run(again, { go: go(['07', '08']), prs: [pr('07', 'merged', { title: 'Tiny PR-07: the reader (CUL-6)' })], issues: issues(issue('CUL-6', { state: 'Done' })) });
    expect([of(p, '07').reasons, of(p, '08').reasons]).toEqual([['#507 is filed under its number and names CUL-6, not CUL-7'], ['after PR-07, not merged']]);
  });

  it('an open pull request is the row\'s its number says, and nobody is sent to put right a row in work', () => {
    const p = run(three, { go: all, prs: [pr('01', 'open', { title: 'Tiny PR-01: the reader (CUL-3)' })] });
    expect([of(p, '01').reasons, of(p, '03').reasons, p.settle]).toEqual([['an open PR: #501'], [], []]);
    const both01 = run(three, { go: all, prs: [pr('01', 'merged', { title: 'Tiny PR-01: the reader (CUL-3)' }), pr('01', 'open', { number: 600 })] });
    expect([of(both01, '01').reasons, both01.settle]).toEqual([['an open PR: #600'], []]);
  });

  it.each<[string, Facts, string | undefined]>([
    ['whose issue is Done, with nothing merged', { issues: shut('CUL-3') }, 'CUL-3 is Done with nothing merged'],
    ['whose second issue is', { issues: shut('CUL-4') }, 'CUL-4 is Done with nothing merged'],
    ['whose issue is open', {}, undefined],
    ['whose issue is Done, its pull request open', { issues: shut('CUL-3'), prs: [pr('03', 'open')] }, undefined],
    ['whose issue is Done, its pull request merged', { issues: shut('CUL-3'), prs: [pr('03', 'merged')] }, undefined],
  ])('a row %s, says what closed it', (_k, facts, closed) => {
    const p = run(second, { go: both, ...facts });
    expect([of(p, '03').closed, p.goHeld.map((h) => h.why)]).toEqual([closed, closed ? [closed] : []]);
  });

  // The offer said dispatch puts its line right first, so no word of the PM's may be asked for it.
  it('a row left off the list because its issue is closed stays dispatch\'s, unless they left it out', () => {
    const p = (over: Facts) => run(three, { go: go(['01', '02']), issues: shut('CUL-3'), ...over });
    expect([p({}).goHeld, p({}).proposal]).toEqual([[{ row: '03', by: 'dispatch', why: 'CUL-3 is Done with nothing merged' }], []]);
    expect(p({ out: ['03'] }).goHeld).toEqual([{ row: '03', by: 'out', why: 'you left it out' }]);
    expect(p({ issues: issues() }).goHeld).toEqual([{ row: '03', by: 'you', why: expect.stringMatching(/not on the list your go answered/) }]);
  });

  it('an open pull request says which database changes it waits for you to apply', () => {
    const sql = ['supabase/migrations/200_day.sql', 'lib/day.ts', 'supabase/migrations/201_night.sql'];
    const applies = (over: Partial<PrFact>, facts: Facts = {}) => {
      const v = of(run(three, { prs: [pr('01', 'open', { files: sql, ...over })], ...facts }), '01');
      return [v.state.kind, v.applies];
    };
    const working: Facts = { launches: [launched('01')], sessions: { s0: 'working' } };
    expect(applies({}, working)).toEqual(['open', ['200', '201']]);
    expect(applies({}, { ...working, sessions: { s0: 'gone' } })).toEqual(['parked', ['200', '201']]);
    expect(applies({}, { ...working, appliedMigrations: ['day'] })).toEqual(['open', ['201']]);
    expect(applies({}, { ...working, appliedMigrations: ['day', 'night'] })).toEqual(['open', undefined]);
    expect(applies({}, { ...working, sessions: { s0: 'gone' }, appliedMigrations: ['day', 'night'] })).toEqual(['open', undefined]); // no word of the PM's is left to wait for
    expect(applies({ state: 'merged' })).toEqual(['merged', undefined]);
  });

  // ---- a merge undone on main ----
  describe('a merge that was rolled back', () => {
    const undone = (over: Facts = {}) => run(three, { go: all, prs: [pr('01', 'merged')], rollbacks: [{ pr: 501, why: 'it broke the build' }], ...over });
    it("is no merge: what waits on it waits, and its row is the PM's to start again", () => {
      const p = undone();
      expect(p.launch).toEqual(['03']);
      expect(of(p, '02').reasons).toEqual(['after PR-01, not merged']);
      expect(of(p, '01').flags).toEqual(['#501 was rolled back (it broke the build)']);
      expect(p.goHeld).toEqual([{ row: '01', by: 'you', why: '#501 was rolled back (it broke the build)' }]);
      expect(p.proposal).toEqual(['01']);
      expect(undone({ rollbacks: [{ pr: 501 }] }).goHeld).toEqual([{ row: '01', by: 'you', why: '#501 was rolled back' }]);
    });
    it('is behind a newer pull request, open or merged', () => {
      const again = (state: 'open' | 'merged') => undone({ prs: [pr('01', 'merged'), pr('01', state, { number: 600, createdAt: AT_2030 })] });
      expect([again('merged').launch, of(again('merged'), '01').flags, again('merged').goHeld]).toEqual([['02', '03'], [], []]);
      expect([again('open').launch, of(again('open'), '01').reasons, of(again('open'), '01').flags]).toEqual([['03'], ['an open PR: #600'], []]);
    });
    it('is in work, and in a slot, while its session is back at it', () => {
      const p = undone({ launches: [launched('01')], sessions: { s0: 'working' } });
      expect([p.launch, of(p, '01').reasons, p.slots]).toEqual([['03'], [`running since ${AT_2030}`], 5]);
    });
    // Landed, taken back, landed again and taken back again: the second time is the one that counts.
    it('of two undone, the newer one is what is said, and a merge between them frees nothing', () => {
      const [first, between, second] = [pr('01', 'merged', { mergedAt: '2026-10-05T17:00:00Z' }), pr('01', 'merged', { number: 550, mergedAt: '2026-10-05T19:30:00Z' }), pr('01', 'merged', { number: 560, mergedAt: '2026-10-05T20:00:00Z' })];
      const rollbacks = [{ pr: 501, at: '2026-10-05T19:00:00Z' }, { pr: 560, at: '2026-10-05T20:10:00Z' }];
      for (const [prs, ledger] of [[[first, between, second], rollbacks], [[second, between, first], [...rollbacks].reverse()]] as const) {
        const p = undone({ prs: [...prs], rollbacks: [...ledger] });
        expect([p.launch, p.goHeld.map((h) => h.why)]).toEqual([['03'], ['#560 was rolled back']]);
      }
    });
    it('leaves every other merge standing, but no older one of the same row', () => {
      expect(undone({ rollbacks: [{ pr: 999 }] }).launch).toEqual(['02', '03']);
      const p = undone({ prs: [pr('01', 'merged', { number: 400, createdAt: daysAgo(2), mergedAt: daysAgo(1) }), pr('01', 'merged', { mergedAt: AT_2030 })] });
      expect([p.launch, of(p, '02').reasons]).toEqual([['03'], ['after PR-01, not merged']]);
    });
    it('holds a row that waits on its issue too, though Linear still says Done', () => {
      const at = (rollbacks: PlanInput['rollbacks']) => run(page([row('01'), row('04', 'CUL-1 merged')]), { go: go(['01', '04']), prs: [pr('01', 'merged')], rollbacks, issues: issues(issue('CUL-1', { state: 'Done' })) });
      expect(at([]).launch).toEqual(['04']);
      const p = at([{ pr: 501 }]);
      // Its own row is held and says so, so the one that waits for it asks nothing.
      expect([p.launch, of(p, '04').reasons, p.goHeld.map((h) => h.row), p.settle]).toEqual([[], ['after CUL-1, and #501, which closed it, was undone on main'], ['01'], []]);
    });
    it('holds it for a pull request no row claims, by the issue in its title', () => {
      const at = (rollbacks: PlanInput['rollbacks']) => run(page([row('01'), row('04', 'CUL-7 merged')]), { go: go(['01', '04']), prs: [pr('08', 'merged', { title: 'The lamp (CUL-7)', headRef: 'claude/x-1' })], rollbacks, ...answered });
      expect([at([]).launch, at([{ pr: 508 }]).launch]).toEqual([['01', '04'], ['01']]);
      expect([at([]).settle, at([{ pr: 508 }]).settle]).toEqual([[], [{ row: '04', what: expect.stringMatching(/^it waits for CUL-7, which is Done, and #508, which closed it, was undone on main\. /) }]]);
    });
    // Whichever way the row waits for it. What the PM said on that issue stands, whatever became of its merge.
    it.each<[string, string, IssueFact['blockedBy'], string[]]>([
      ['its After names the issue alone', 'CUL-7', [], ['after CUL-7, and #508, which closed it, was undone on main']],
      ['the issue blocks its own', '—', [{ id: 'CUL-7', open: false }], ['after CUL-7, and #508, which closed it, was undone on main']],
      ['both, said once', 'CUL-7 merged', [{ id: 'CUL-7', open: false }], ['after CUL-7, and #508, which closed it, was undone on main']],
      ["its After waits for the PM's word there", 'your yes on CUL-7', [], []],
    ])('holds it where %s', (_k, after, blockedBy, held) => {
      const lamp = pr('08', 'merged', { title: 'The lamp (CUL-7)', headRef: 'claude/x-1' });
      const at = (rollbacks: PlanInput['rollbacks'], ...later: PrFact[]) => of(run(page([row('01'), row('04', after)]), { go: go(['01', '04']), prs: [lamp, ...later], rollbacks, issues: issues(issue('CUL-7', { state: 'Done' }), issue('CUL-4', { blockedBy })) }), '04').reasons;
      expect([at([]), at([{ pr: 508 }])]).toEqual([[], held]);
      // Built again under another pull request, it is in; one from before the undone merge says nothing.
      const redone = (when: string) => ({ ...lamp, number: 700, createdAt: when, mergedAt: when });
      expect([at([{ pr: 508 }], redone(AT_2110)), at([{ pr: 508 }], redone(daysAgo(2)))]).toEqual([[], held]);
    });
    // A follow-up that landed before the merge was taken back does not bring its code back.
    it.each<[string, PrFact[], boolean]>([
      ['a follow-up merged before it was taken back', [pr('01', 'merged', { number: 550, mergedAt: '2026-10-05T18:00:00Z' })], false],
      ['a follow-up opened before it was taken back, with no time for its merge', [pr('01', 'merged', { number: 550, createdAt: '2026-10-05T18:00:00Z' })], false],
      ['a part of it merged before it was taken back', [aLamp({ mergedAt: '2026-10-05T18:00:00Z' })], false],
      // The newest merge is the last word, in whatever order the two were opened.
      ...['2026-10-05T17:30:00Z', '2026-10-05T17:50:00Z'].map((createdAt): [string, PrFact[], boolean] => [`one merged before it was taken back and one since, that one opened at ${createdAt}`, [pr('01', 'merged', { number: 550, createdAt, mergedAt: '2026-10-05T20:00:00Z' }), pr('01', 'merged', { number: 560, createdAt: '2026-10-05T17:40:00Z', mergedAt: '2026-10-05T18:00:00Z' })], true]),
      ['it was landed again since', [pr('01', 'merged', { number: 550, mergedAt: '2026-10-05T20:00:00Z' })], true],
    ])('%s', (_k, more, back) => {
      const facts: Facts = { prs: [pr('01', 'merged', { mergedAt: '2026-10-05T17:00:00Z' }), ...more], rollbacks: [{ pr: 501, at: '2026-10-05T19:00:00Z' }] };
      const p = undone({ issues: issues(PART), ...facts });
      expect([p.launch, p.goHeld.map((h) => h.why)]).toEqual(back ? [['02', '03'], []] : [['03'], ['#501 was rolled back']]);
      const waits = run(page([row('04', 'CUL-1 merged')]), { go: go(['04']), issues: issues(issue('CUL-1', { state: 'Done' })), prs: facts.prs!.map((x) => ({ ...x, title: 'The reader (CUL-1)', headRef: 'claude/x-1' })), rollbacks: facts.rollbacks });
      expect(waits.launch).toEqual(back ? ['04'] : []);
    });
    // Whether what was taken back matters to what stands is a reader's to say, and the tick is that word.
    it.each<[string, string, RowId[], RowState, unknown[]]>([
      ['nobody has said so', '01', ['03'], { kind: 'none' }, [{ row: '01', by: 'dispatch', why: 'CUL-1 is Done with #490 rolled back since #501 merged; if #501 was all of it, write "✓ #501" beside its number, and if a merge closed it too early, open its issue again' }]],
      ['the page ticks the one that stands', '01 ✓ #501', ['02', '03'], { kind: 'merged', pr: 501 }, []],
      ['the page ticks the one that was taken back', '01 ✓ #490', ['03'], { kind: 'none' }, [{ row: '01', by: 'dispatch', why: expect.stringMatching(/^CUL-1 is Done with #490 rolled back since #501 merged; /) }]],
    ])('a row with one of its pull requests taken back since the last one merged, where %s', (_k, cell, launch, state, held) => {
      const p = run(page([row(cell, '—', 'CUL-1'), row('02', 'PR-01'), row('03')]), { go: all, issues: issues(issue('CUL-1', { state: 'Done' })), prs: [pr('01', 'merged', { number: 490, mergedAt: '2026-10-05T17:00:00Z' }), pr('01', 'merged', { mergedAt: '2026-10-05T18:00:00Z' })], rollbacks: [{ pr: 490, at: '2026-10-05T19:00:00Z' }] });
      expect([p.launch, of(p, '01').state, p.goHeld]).toEqual([launch, state, held]);
    });
    it('and that tick frees what waits for its issue too, in any of the ways a row can wait for one', () => {
      const prs = [pr('01', 'merged', { number: 490, mergedAt: '2026-10-05T17:00:00Z' }), pr('01', 'merged', { mergedAt: '2026-10-05T18:00:00Z' })];
      const at = (cell: string, ...more: PrFact[]) => run(page([row(cell, '—', 'CUL-1'), row('02', 'PR-01'), row('03'), row('04', 'CUL-1 merged')]), { go: go(['01', '02', '03', '04']), issues: issues(issue('CUL-1', { state: 'Done' }), issue('CUL-2', { blockedBy: [{ id: 'CUL-1', open: false }] })), prs: [...prs, ...more], rollbacks: [{ pr: 490, at: '2026-10-05T19:00:00Z' }] });
      expect([at('01').launch, at('01 ✓ #501').launch]).toEqual([['03'], ['02', '03', '04']]);
      // A later one that stands takes nothing from it.
      expect(at('01 ✓ #501', pr('01', 'merged', { number: 550, mergedAt: '2026-10-05T18:30:00Z' })).launch).toEqual(['02', '03', '04']);
    });
    // Written when the first half merged, it never heard of the second.
    it('but not of one that merged after the pull request it names, until the page says that too', () => {
      const prs = [pr('01', 'merged', { mergedAt: '2026-10-05T17:00:00Z' }), pr('01', 'merged', { number: 550, mergedAt: '2026-10-05T18:00:00Z' })];
      const at = (cell: string) => run(page([row(cell, '—', 'CUL-1'), row('02', 'PR-01'), row('03'), row('04', 'CUL-1 merged')]), { go: go(['01', '02', '03', '04']), issues: issues(issue('CUL-1', { state: 'Done' }), issue('CUL-2', { blockedBy: [{ id: 'CUL-1', open: false }] })), prs, rollbacks: [{ pr: 550, at: '2026-10-05T19:00:00Z' }] });
      for (const cell of ['01', '01 ✓ #501', '01 ✓ #501 (#50 undone)', '01 ✓ #501, #550']) {
        const p = at(cell);
        expect([p.launch, of(p, '01').state.kind, p.settle]).toEqual([['03'], 'none', []]);
        expect(p.goHeld).toEqual([{ row: '01', by: 'dispatch', why: 'CUL-1 is Done with #550 rolled back since #501 merged; if #501 was all of it, write "✓ #501 (#550 undone)" beside its number, and if a merge closed it too early, open its issue again' }]);
      }
      for (const cell of ['01 ✓ #501 (#550 undone)', '01 ✓ [#501](https://github.com/x/y/pull/501) ([#550](https://github.com/x/y/pull/550) undone)']) {
        const p = at(cell);
        expect([p.launch, of(p, '01').state, p.goHeld, p.settle]).toEqual([['02', '03', '04'], { kind: 'merged', pr: 501 }, [], []]);
      }
    });
    // The tick is a word on its own row. The other's merge is on no main.
    it.each(['Tiny PR-02: the lamp (CUL-1)', 'Tiny PR-01 + PR-02: the lamps (CUL-1)'])('but not where another row that carries that issue had its own merge taken back: "%s"', (title) => {
      const at = (cell: string) => run(page([row('01 ✓ #501', '—', 'CUL-1'), row(cell, '—', 'CUL-1'), row('03', 'CUL-1 merged')]), { go: both, issues: issues(issue('CUL-1', { state: 'Done' })), prs: [pr('01', 'merged', { mergedAt: '2026-10-05T17:00:00Z' }), pr('02', 'merged', { mergedAt: '2026-10-05T18:00:00Z' }), pr('02', 'merged', { number: 490, title, mergedAt: '2026-10-05T16:00:00Z' })], rollbacks: [{ pr: 490, at: '2026-10-05T19:00:00Z' }] }).launch;
      expect([at('02'), at('02 ✓ #502')]).toEqual([[], ['03']]);
    });
    it('nor does it say anything of another issue which that one closed', () => {
      const p = run(page([row('01 ✓ #501', '—', 'CUL-1'), row('03', 'CUL-7 merged')]), { go: both, issues: issues(issue('CUL-1', { state: 'Done' }), issue('CUL-7', { state: 'Done' })), prs: [pr('01', 'merged', { mergedAt: '2026-10-05T18:00:00Z' }), pr('01', 'merged', { number: 490, title: 'Tiny PR-01: the lamp (CUL-7)', mergedAt: '2026-10-05T17:00:00Z' })], rollbacks: [{ pr: 490, at: '2026-10-05T19:00:00Z' }] });
      expect([p.launch, of(p, '03').reasons]).toEqual([[], ['after CUL-7, and #490, which closed it, was undone on main']]);
    });
    it('and what stands is the last word over another row\'s that only names its issue', () => {
      const at = (when: string) => run(page([row('01 ✓ #501', '—', 'CUL-1'), row('03'), row('04', 'CUL-1 merged')]), { go: go(['01', '03', '04']), issues: issues(issue('CUL-1', { state: 'Done' })), prs: [pr('01', 'merged', { mergedAt: '2026-10-05T18:00:00Z' }), pr('03', 'merged', { title: 'Tiny PR-03: the chart that reads CUL-1 (CUL-3)', mergedAt: '2026-10-05T17:00:00Z' })], rollbacks: [{ pr: 503, at: when }] }).launch;
      expect([at('2026-10-05T17:30:00Z'), at('2026-10-05T19:00:00Z')]).toEqual([['04'], []]);
    });
    it('on the page of another project as well', () => {
      const prs = [pr('08', 'merged', { number: 490, title: 'Lantern PR-08: the lamp (CUL-70)', headRef: 'claude/x-1', mergedAt: '2026-10-05T17:00:00Z' }), pr('08', 'merged', { title: 'Lantern PR-08: the lamp again (CUL-70)', headRef: 'claude/x-2', mergedAt: '2026-10-05T18:00:00Z' })];
      const at = (cell: string) => run(page([row('01', 'CUL-70 merged'), row('03')]), { go: both, issues: issues(issue('CUL-70', { state: 'Done' })), others: [{ ...page([row(cell, '—', 'CUL-70')]), name: 'Lantern: another page' }], prs, rollbacks: [{ pr: 490, at: '2026-10-05T19:00:00Z' }] }).launch;
      expect([at('08'), at('08 ✓ #508')]).toEqual([['03'], ['01', '03']]);
    });
    // Written when it merged, the tick says nothing of the other half, which was taken back since. Whoever
    // takes a merge back opens the issues it names (rollback-cli.ts).
    describe('a tick counts for nothing beside one that was taken back', () => {
      const [EARLY, LATE] = ['2026-10-05T17:00:00Z', '2026-10-05T18:00:00Z'];
      const at = (title: string, [stood, gone]: string[], state: IssueFact['state'], ...parts: IssueFact[]) =>
        run(page([row('01 ✓ #501', '—', 'CUL-1'), row('02', 'PR-01'), row('03')]), {
          go: all, issues: issues(issue('CUL-1', { state }), ...parts), rollbacks: [{ pr: 508, at: '2026-10-05T19:00:00Z' }],
          prs: [pr('01', 'merged', { mergedAt: stood }), pr('08', 'merged', { title, headRef: 'claude/x-2', mergedAt: gone })],
        });
      const OF_ROW = 'The other half (CUL-1)';
      it.each([['the second half', [EARLY, LATE], ['03']], ['the first', [LATE, EARLY], ['02', '03']]])("while the row's issue is open again, where that was %s", (_k, when, done) => {
        const p = at(OF_ROW, when, 'Todo');
        expect([p.launch, of(p, '01').state.kind, p.goHeld]).toEqual([['03'], 'none', [{ row: '01', by: 'you', why: '#508 was rolled back' }]]);
        expect(at(OF_ROW, when, 'Done').launch).toEqual(done);
      });
      const PART_OF = 'Tiny PR-01: the other half (CUL-91)';
      const half = issue('CUL-91', { parentId: 'CUL-1' });
      it('while a part of it is, and dispatch is told which of the two to put right', () => {
        const p = at(PART_OF, [LATE, EARLY], 'Done', half);
        expect([p.launch, p.goHeld]).toEqual([['03'], [{ row: '01', by: 'dispatch', why: 'CUL-1 is Done with #508 rolled back since #501 merged; if #501 was all of it, close or unlink the part of it that is open, and if a merge closed it too early, open its issue again' }]]);
        const over = { ...half, state: 'Canceled' as const };
        expect([at(PART_OF, [LATE, EARLY], 'Done', over).launch, at(PART_OF, [EARLY, LATE], 'Done', over).launch]).toEqual([['02', '03'], ['03']]);
      });
    });
    // Of a number the page gives twice nobody can say which of the two rows a merge was.
    it('and of a number two rows have, neither is said to stand', () => {
      const prs = [pr('01', 'merged', { number: 490, mergedAt: '2026-10-05T17:00:00Z' }), pr('01', 'merged', { mergedAt: '2026-10-05T18:00:00Z' })];
      const p = run(page([row('01'), row('01', '—', 'CUL-4'), row('03')]), { go: all, issues: issues(issue('CUL-1', { state: 'Done' })), prs, rollbacks: [{ pr: 490, at: '2026-10-05T19:00:00Z' }] });
      expect(p.verdicts.map((v) => v.closed)).toEqual(['CUL-1 is Done with nothing merged', undefined, undefined]);
    });
    // GitHub's Revert button writes no line in the ledger, and quotes the title it takes back.
    it.each(['Tiny PR-01: the reader', 'The reader (CUL-1)'])('is one GitHub\'s own Revert took back too: "%s"', (title) => {
      const waiting = page([row('01'), row('02', 'PR-01'), row('03'), row('04', 'CUL-1 merged')]);
      const at = (...prs: PrFact[]) => run(waiting, { go: go(['01', '02', '03', '04']), prs, issues: issues(issue('CUL-1', { state: 'Done' })) });
      const first = pr('01', 'merged', { title, headRef: 'claude/x-1', mergedAt: '2026-10-05T20:20:00Z' });
      const back = pr('01', 'merged', { number: 600, title: `Revert "${title}"`, headRef: 'revert-501-claude/x-1', createdAt: AT_2030, mergedAt: AT_2030 });
      const p = at(first, back);
      expect([p.launch, of(p, '01').flags]).toEqual([['03'], ['#501 was rolled back (reverted by #600)']]);
      expect([of(p, '02').reasons, of(p, '04').reasons]).toEqual([['after PR-01, not merged'], ['after CUL-1, and #501, which closed it, was undone on main']]);
      // One that was reverted in its turn took nothing back, and the same title landed again is a new merge.
      const forth = pr('01', 'merged', { number: 601, title: `Revert "Revert "${title}""`, headRef: 'revert-600-revert-501-claude/x-1', createdAt: AT_2110, mergedAt: AT_2110 });
      expect(at(first, back, forth).launch).toEqual(['02', '03', '04']);
      expect(at(first, back, { ...first, number: 700, createdAt: AT_2110, mergedAt: AT_2110 }).launch).toEqual(['02', '03', '04']);
    });
    it('is in work again while a Revert that names its issue is open', () => {
      const p = run(three, { go: all, prs: [pr('01', 'merged'), pr('01', 'open', { number: 600, title: 'Revert "The reader (CUL-1)"', headRef: 'revert-501-claude/x-1', createdAt: AT_2030 })] });
      expect([p.launch, of(p, '01').reasons]).toEqual([['03'], ['an open PR: #600']]);
    });
  });

  // ---- who has claimed a row ----
  it.each<[string, Partial<ClaimFact>, Facts, boolean]>([
    ['made this evening', {}, {}, true],
    ['released', { released: true }, {}, false],
    ['two days old, on a session that works', { at: daysAgo(2), session: 's9' }, { sessions: { s9: 'working' } }, true],
    ['two days old, on a session that waits for the PM', { at: daysAgo(2), session: 's9' }, { sessions: { s9: 'review_ready' } }, true],
    ['two days old, on a session that is gone', { at: daysAgo(2), session: 's9' }, { sessions: { s9: 'gone' } }, false],
    ['two days old, on a session nobody knows of', { at: daysAgo(2) }, {}, false],
    ['two days old, on a branch whose open pull request names no row', { at: daysAgo(2) }, { prs: [pr('08', 'open', { title: 'Something else', headRef: 'claude/x-1' })] }, true],
    ['on a part of its issue', { issue: 'CUL-90' }, { issues: issues(issue('CUL-90', { parentId: 'CUL-1' })) }, true],
    ["on a part of its issue that is another row's", { issue: 'CUL-90' }, { issues: issues(issue('CUL-90', { parentId: 'CUL-1' })), launches: [launched('03', { issue: 'CUL-90' })], sessions: { s0: 'failed' } }, false],
  ])('a claim %s', (_k, over, facts, held) => {
    const c = claimed(over);
    const p = run(three, { go: all, claims: [c], ...facts });
    expect(of(p, '01').reasons).toEqual(held ? [`a live claim on CUL-1 (claude/x-1, ${c.at})`] : []);
    expect(p.launch.includes('01')).toBe(!held);
  });

  it("a claim on a row's second issue holds it as well", () => {
    expect(of(run(second, { go: both, claims: [claimed({ issue: 'CUL-4' })] }), '03').reasons).toEqual([`a live claim on CUL-4 (claude/x-1, ${AT_2030})`]);
  });

  // Rows 01 and 03 are two halves of one issue, and the first has merged from claude/x-1.
  it.each<[string, string, string[]]>([
    ['the branch that merged is over', 'claude/x-1', []],
    ['another branch is the second half, being built', 'claude/y-1', [`a live claim on CUL-1 (claude/y-1, ${AT_2030})`]],
  ])('a claim on an issue two rows share, from %s', (_k, branch, reasons) => {
    const halves = page([row('01'), row('03', '—', 'CUL-1')]);
    const p = run(halves, { go: both, claims: [claimed({ branch })], prs: [pr('01', 'merged', { title: 'Tiny PR-01: the first half (CUL-1)', headRef: 'claude/x-1' })] });
    expect([of(p, '03').reasons, p.launch]).toEqual([reasons, reasons.length ? [] : ['03']]);
  });

  describe('a row started before', () => {
    const started = (bucket: SessionBucket, wakes: PlanInput['wakes'] = [], n = 1): Facts => ({
      go: both,
      launches: Array.from({ length: n }, (_, i) => launched('01', { session: `s${i}`, branch: `claude/tiny-pr01-1005200${i}`, at: `2026-10-05T20:0${i + 1}:00Z` })),
      sessions: Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}`, bucket])),
      wakes,
    });
    it('starts again once when its session crashed', () => {
      expect(run(three, started('failed')).launch).toEqual(['01', '03']);
      const twice = run(three, started('failed', [], 2));
      expect(twice.launch).toEqual(['03']);
      expect(twice.goHeld).toEqual([{ row: '01', by: 'you', why: 'started 2 times under this go, and neither session finished' }]);
      expect(twice.proposal).toEqual(['01']);
    });
    it.each<[string, Facts, string]>([
      ['ended saying nothing', started('completed'), 'started before, and s0 ended with no PR and no word'],
      ['stopped with a reason', started('completed', [{ session: 's0', kind: 'done', at: AT_2110 }]), 'started before, and s0 reported and opened no PR'],
      ['had its pull request closed since the go', { prs: [pr('01', 'closed')] }, 'its PR #501 was closed without merging'],
      // A free title on a free branch: only the launch line says whose it was.
      ['crashed, its pull request closed', { launches: [launched('01', { branch: 'claude/x-1' })], sessions: { s0: 'failed' }, prs: [pr('08', 'closed', { title: 'Something else', headRef: 'claude/x-1' })] }, 'started before, and s0 was closed'],
    ])('is the PM\'s to read when it %s', (_k, facts, why) => {
      const p = run(three, { go: both, ...facts });
      expect([p.launch, p.goHeld]).toEqual([['03'], [{ row: '01', by: 'you', why }]]);
    });
    it('starts when its pull request was closed before the go, and that one is named', () => {
      const p = run(three, { go: all, prs: [pr('01', 'closed', { createdAt: daysAgo(3), updatedAt: daysAgo(2) })] });
      expect([p.launch, of(p, '01').before]).toEqual([['01', '03'], '#501']);
    });
    // A child that posts its plan and ends its turn may read `completed`. The PM's answer goes
    // there, so the row is that session's: never started again, never offered as a new pick.
    it('stays with the session that stopped to ask, however the list reads it', () => {
      for (const bucket of ['blocked', 'review_ready', 'completed', 'failed'] as const) {
        const p = run(three, started(bucket, [{ session: 's0', kind: 'done', at: '2026-10-05T20:02:00Z' }, { session: 's0', kind: 'stopped', at: AT_2110 }]));
        expect(of(p, '01').reasons).toEqual(['waiting for your answer in its session (s0, since 2026-10-05T20:01:00Z)']);
        expect([p.launch, p.goHeld, p.proposal]).toEqual([['03'], [], []]);
        // It holds its slot, and counts as one waiting on the PM.
        expect(p.arithmetic).toBe('6 − PR-01 = 5');
        expect(p.subLimits.waitingOnPm).toBe(1);
        // And the files its note names: the next row that edits them waits.
        const held = run(sharing, started(bucket, [{ session: 's0', kind: 'stopped', at: AT_2110 }]));
        expect(held.launch).toEqual([]);
        expect(of(held, '03').reasons).toEqual(['hotspot scripts/shared.ts is held by PR-01']);
      }
      // Its own newest word decides: one that answered since and then ended is not waiting, and
      // another session's question is not its.
      const since = run(three, started('completed', [{ session: 's0', kind: 'stopped', at: '2026-10-05T20:02:00Z' }, { session: 's0', kind: 'done', at: '2026-10-05T20:40:00Z' }, { session: 's9', kind: 'stopped', at: AT_2110 }]));
      expect(of(since, '01').state.kind).toBe('none');
    });
    // `/dispatch CUL-1` files its launch by the issue, and the row looked never started.
    it('is known by its own issue too', () => {
      const byIssue = launched('CUL-1', { issue: 'CUL-1' });
      const p = run(three, { go: all, launches: [byIssue], sessions: { s0: 'working' } });
      expect([p.launch, of(p, '01').reasons, p.arithmetic]).toEqual([['03'], [`running since ${AT_2030}`], '6 − CUL-1 (running) = 5']);
      expect(of(run(sharing, { launches: [byIssue], sessions: { s0: 'working' } }), '03').reasons).toEqual(['hotspot scripts/shared.ts is held by PR-01']);
      const twice = run(three, { go: all, launches: [byIssue, { ...byIssue, session: 's1', branch: 'claude/x-1', at: '2026-10-05T20:40:00Z' }], sessions: { s0: 'failed', s1: 'failed' } });
      expect(twice.goHeld).toEqual([{ row: '01', by: 'you', why: 'started 2 times under this go, and neither session finished' }]);
      // Another row's number beside the issue is that row's launch.
      expect(of(run(three, { launches: [launched('03', { issue: 'CUL-1' })], sessions: { s0: 'failed' } }), '01').before).toBeUndefined();
    });
    it.each<[string, SessionBucket, PlanInput['wakes'], string[]]>([
      ['works', 'working', [], [`running since ${AT_2030}`]],
      ['stopped to ask, and ended', 'completed', [{ session: 's0', kind: 'stopped', at: AT_2110 }], [`waiting for your answer in its session (s0, since ${AT_2030})`]],
      ['is over', 'gone', [], []],
    ])('when two rows share an issue, both are the session\'s that was filed by it: it %s', (_k, s0, wakes, reasons) => {
      const p = run(page([row('01'), row('03', '—', 'CUL-1')]), { go: both, launches: [launched('CUL-1', { issue: 'CUL-1' })], sessions: { s0 }, wakes });
      expect([of(p, '01').reasons, of(p, '03').reasons]).toEqual([reasons, reasons]);
      expect(p.launch).toEqual(reasons.length ? [] : ['01', '03']);
    });
    it('is known by the numbers it was started under', () => {
      const at = (rows: string[], id: string, over: Partial<Launch> = {}) => {
        const p = run(page(rows.map((r) => row(r))), { go: go(rows), launches: [launched(id, over)], sessions: { s0: 'working' } });
        return p.verdicts.filter((v) => v.state.kind === 'running').map((v) => v.row);
      };
      expect(at(['01', '03 + 04'], '04')).toEqual(['03 + 04']);
      expect(at(['01', '03', '04'], '03 + 04', { issue: 'CUL-3' })).toEqual(['03', '04']);
      expect(at(['01', '03a'], '03A', { issue: '' })).toEqual(['03a']);
      // The page has split 03 since: the row that kept its issue is the one being built.
      expect(at(['01', '03a'], '03', { issue: 'CUL-3' })).toEqual(['03a']);
      // One session on two rows: with the first merged it is at the second, and in one slot still.
      const half = run(page([row('01'), row('03'), row('04')]), { go: go(['01', '03', '04']), launches: [launched('03 + 04', { issue: 'CUL-3' })], sessions: { s0: 'working' }, prs: [pr('03', 'merged')] });
      expect([half.launch, half.slots]).toEqual([['01'], 5]);
    });
    it('that ended before the go stands on its list, and the earlier session is named', () => {
      const p = run(three, { go: all, launches: [launched('01', { at: '2026-10-05T19:00:00Z' })], sessions: { s0: 'gone' } });
      expect([p.launch, p.goHeld, of(p, '01').before]).toEqual([['01', '03'], [], 's0']);
      const unnamed = run(three, { launches: [launched('01', { session: undefined })] });
      expect([of(unnamed, '01').before, unnamed.unread]).toEqual(['a session its update does not name', []]);
    });
    // A second session was started on the row and ended; the first is still at it.
    it.each(['gone', 'completed', 'failed'] as const)('is the older session\'s while that one lives, whatever became of a newer one (%s)', (s1) => {
      const at = (s0: SessionBucket, hour: number, wakes: PlanInput['wakes'] = []) =>
        run(sharing, { go: both, launches: [launched('01', { at: `2026-10-05T${hour}:10:00Z` }), launched('01', { session: 's1', branch: 'claude/tiny-pr01-2', at: `2026-10-05T${hour}:40:00Z` })], sessions: { s0, s1 }, wakes });
      // Both before the go (20:00), or both after it.
      for (const hour of [19, 20]) {
        expect([at('working', hour).launch, of(at('working', hour), '01').reasons]).toEqual([[], [`running since 2026-10-05T${hour}:10:00Z`]]);
        const asked = at('completed', hour, [{ session: 's0', kind: 'stopped', at: AT_2110 }]);
        expect([asked.launch, of(asked, '01').reasons]).toEqual([[], [`waiting for your answer in its session (s0, since 2026-10-05T${hour}:10:00Z)`]]);
      }
    });
    it('in two sessions that both live takes two slots and is named with both, the newest first', () => {
      const two = (s0: SessionBucket, over: Facts = {}) =>
        run(three, { go: all, launches: [launched('01'), launched('01', { session: 's1', branch: 'claude/tiny-pr01-10052040', at: '2026-10-05T20:40:00Z' })], sessions: { s0, s1: 'working' }, ...over });
      expect([two('working').doubled, two('working').arithmetic]).toEqual([[{ row: '01', sessions: ['s1', 's0'] }], '6 − PR-01 (running) − PR-01 (running) = 4']);
      expect(two('review_ready').doubled).toEqual([{ row: '01', sessions: ['s1', 's0'] }]);
      expect([two('gone').doubled, two('gone').slots]).toEqual([[], 5]);
      expect([two('working', { cap: 1 }).arithmetic, two('working', { cap: 1 }).slots]).toEqual(['1 − PR-01 (running) − PR-01 (running) = 0', 0]);
      expect(two('working', { prs: [pr('01', 'merged')] }).doubled).toEqual([]);
    });
  });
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
      // One question on the issue is the same gate as the relation to it.
      const question = planDispatch(base({
        project: page('| 01 | CUL-1 | a | Q-2 ruled (CUL-559) | A |'),
        issues: { 'CUL-1': { id: 'CUL-1', state: 'Todo', blockedBy: [{ id: 'CUL-559', open: true, waitingOnPm }] } },
      }));
      expect(question.verdicts[0].reasons).toEqual(['a ruling: "Q-2 ruled (CUL-559)"']);
      expect(question.pmHolds.map((h) => [h.key, h.freesOutright])).toEqual([['CUL-559 Q-2', ['01']]]);
    }
  });
});

// D4 of CUL-2854 (CUL-2877): the cap counts what the PM can act on. Since R6 it is a line on a
// new project's offer (preflight.test.ts) and holds no row.
describe('the PM queue cap (D4)', () => {
  const item = (n: number, labels: string[] = [WAITING_ON_PM], projectStarted?: boolean): QueueItem => ({ id: `CUL-${900 + n}`, labels, projectStarted });
  const queueOf = (n: number, extra: QueueItem[] = []) => [...Array.from({ length: n }, (_, i) => item(i)), ...extra];

  it('is over past 30, not at it', () => {
    expect(queueCount(queueOf(30))).toEqual({ actionable: 30, parked: 0, cap: 30, over: false });
    expect(queueCount(queueOf(31))).toEqual({ actionable: 31, parked: 0, cap: 30, over: true });
  });

  it('a round parked until its track starts comes off the count', () => {
    const parked = [item(50, [WAITING_ON_PM, PARKED_UNTIL_TRACK]), item(51, [WAITING_ON_PM, PARKED_UNTIL_TRACK])];
    expect(queueCount(queueOf(30, parked))).toEqual({ actionable: 30, parked: 2, cap: 30, over: false });
  });

  it('a round in a project that has not started comes off the count; one with no project counts', () => {
    expect(queueCount(queueOf(30, [item(60, [WAITING_ON_PM], false)]))).toEqual({ actionable: 30, parked: 1, cap: 30, over: false });
    expect(queueCount(queueOf(30, [item(61, [WAITING_ON_PM], undefined)]))).toMatchObject({ actionable: 31, over: true });
    expect(queueCount(queueOf(30, [item(62, [WAITING_ON_PM], true)]))).toMatchObject({ actionable: 31, over: true });
  });

  it('an issue listed twice counts once', () => {
    expect(queueCount([...queueOf(31), item(0)])).toMatchObject({ actionable: 31 });
  });

  it('a queue over its cap holds no row of a project under way, and an unread one is said as unread', () => {
    const full = planDispatch(enginesAt2110({ pmQueue: queueOf(31) }));
    expect(full.queue!.over).toBe(true);
    expect(full.proposal).toEqual(['23a', '27b']);
    expect(planDispatch(enginesAt2110()).queue).toBeUndefined();
  });
});
