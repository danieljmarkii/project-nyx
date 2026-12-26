// The planner (CUL-1615) replayed on 2026-10-05: the 21:10Z Engines v3 slot arithmetic,
// the 084 clash, and the rules the prose kept dropping.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { pausesOf, type Go } from './go.ts';
import { parsePage } from './page.ts';
import * as F from './fixtures/facts-2026-10-05.ts';
import { PARKED_UNTIL_TRACK, gateOf, pathsIn, planDispatch, planVerdict, queueCount, type IssueFact, type Launch, type Plan, type PlanInput, type PrFact, type QueueItem } from './plan.ts';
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
    ['a title that names the work', { what: 'The requirements spec', note: 'Per spec §3.' }, 'DISCOVERY', false],
    ['a lane alone that names it', { what: 'The day', note: 'Per the round.', lane: 'mock' }, 'DISCOVERY', true],
    ['a title and a lane that name it', { what: 'The mock round', note: 'Per the round.', lane: 'mock' }, 'DISCOVERY', false],
    ['both declared', { what: 'The day', note: 'Mode: BUILD. Mode: DISCOVERY.' }, 'DISCOVERY', true],
    ['no mode word at all', { what: 'The day', note: '`lib/day.ts`.' }, 'BUILD', false],
  ])('%s', (_k, row, mode, modeGuessed) => {
    expect(gateOf({ ...row, migration: false })).toMatchObject({ mode, modeGuessed });
  });

  // CUL-2997 adversarial pass 2: worded as schema work with no migration file, each is one.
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
  const SESSION = 'session_01Dispatcher';
  const go = (ids: string[], over: Partial<Go> = {}): Go => ({ session: SESSION, offer: 'o', go: 'g', at: '2026-10-05T20:00:00Z', rows: ids.map((id) => ({ row: id, what: `Row ${id}` })), except: [], ...over });
  // An issue as a whole read brings it back; `issues` is the nine of them, with `changed` in place.
  const issue = (id: string, over: Partial<IssueFact> = {}): IssueFact => ({ id, state: 'Todo', labels: [], blockedBy: [], ...over });
  const issues = (...changed: IssueFact[]): PlanInput['issues'] => Object.fromEntries([...Array.from({ length: 9 }, (_, i) => issue(`CUL-${i + 1}`)), ...changed].map((f) => [f.id, f]));
  const run = (project: ReturnType<typeof page>, over: Partial<PlanInput> = {}) =>
    planDispatch({ now: AT_2110, project, prs: [], issues: issues(), claims: [], sessions: {}, launches: [], mainMigrations: [], ...over });
  const pr = (id: string, state: 'open' | 'merged', over: Partial<PrFact> = {}): PrFact => ({ number: 500 + Number(id), title: `Tiny PR-${id}: x`, state, headRef: `claude/tiny-pr${id}-10052000`, createdAt: '2026-10-05T20:10:00Z', lastCommitAt: AT_2110, files: [], ...over });
  const AT_2030 = '2026-10-05T20:30:00Z';
  const launched = (id: string, over: Partial<Launch> = {}): Launch => ({ project: 'Tiny', row: id, issue: `CUL-${Number(id)}`, session: 's0', branch: `claude/tiny-pr${id}-10052030`, at: AT_2030, how: 'go', ...over });
  const of = (p: Plan, id: string) => p.verdicts.find((v) => v.row === id)!;
  const three = page([row('01'), row('02', 'PR-01'), row('03')]);
  const SHARED = `${NOTE} Hotspot: \`scripts/shared.ts\`.`;
  const sharing = page([row('01'), row('03')], { '01': SHARED, '03': SHARED });
  const all = go(['01', '02', '03']);

  it('with no go nothing starts by itself, and with one every ready row does', () => {
    expect(run(three)).toMatchObject({ launch: [], proposal: ['01', '03'], goHeld: [] });
    expect(run(three, { go: go(['01', '02', '03']) })).toMatchObject({ launch: ['01', '03'], proposal: [], goHeld: [] });
  });

  it('the next row starts when what it waits on has merged, with no second word', () => {
    expect(run(three, { go: go(['01', '02', '03']), prs: [pr('01', 'merged'), pr('03', 'open')] }).launch).toEqual(['02']);
  });

  it('a go lifts the first run\'s one slot', () => {
    const first = { ...page([row('01'), row('03')]), firstDispatch: true };
    expect(run(first).slots).toBe(1);
    expect(run(first, { go: go(['01', '03']) }).launch).toEqual(['01', '03']);
  });

  it('never starts past the slots', () => {
    const p = run(three, { go: go(['01', '02', '03']), cap: 1 });
    expect(p.launch).toEqual(['01']);
    expect(p.overCap).toEqual(['03']);
  });

  it.each<[string, Partial<PlanInput>, 'you' | 'dispatch' | 'out', RegExp]>([
    ['a row that was not on the list', { go: go(['01']) }, 'you', /not on the list your go answered/],
    ['a row the PM left out', { go: go(['01', '03'], { except: ['03'] }) }, 'out', /you left it out/],
    ['a row whose title changed', { go: go(['01', '03'], { rows: [{ row: '01', what: 'Row 01' }, { row: '03', what: 'Something else' }] }) }, 'you', /its title changed/],
    ['an issue that was not read', { go: go(['01', '03']), issues: { 'CUL-1': issue('CUL-1') } }, 'dispatch', /^CUL-3 was not read$/],
    // A list of issues brings back neither, and a label or a blocker is what would hold the row.
    ['an issue whose labels were not read', { go: go(['01', '03']), issues: issues(issue('CUL-3', { labels: undefined })) }, 'dispatch', /^CUL-3's labels and what blocks it were not read \(its `labels` and `blockedBy`, an empty list for none\)$/],
    ['an issue whose blockers were not read', { go: go(['01', '03']), issues: issues(issue('CUL-3', { blockedBy: undefined })) }, 'dispatch', /^CUL-3's labels and what blocks it were not read/],
    ['an issue that is closed', { go: go(['01', '03']), issues: issues(issue('CUL-3', { state: 'Done' })) }, 'dispatch', /^CUL-3 is Done and no PR of this row has merged$/],
    ['an issue that waits for the PM', { go: go(['01', '03']), issues: issues(issue('CUL-3', { labels: [WAITING_ON_PM] })) }, 'you', /^CUL-3 waits for your answer$/],
  ])('%s does not start', (_k, over, by, why) => {
    const p = run(three, over);
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by, why: expect.stringMatching(why) }]);
    // What needs a word is offered as a pick; what does not is never asked for.
    expect(p.proposal).toEqual(by === 'you' ? ['03'] : []);
    expect(p.verdicts.find((v) => v.row === '03')!.ready).toBe(true);
  });

  it('a row with a gap in its note waits for dispatch, not for the PM', () => {
    const p = run(page([row('01'), row('03')], { '03': 'Per spec §2.' }), { go: go(['01', '03']) });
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

  it('two rows sharing a file never start in the same run', () => {
    const p = run(sharing, { go: go(['01', '03']) });
    expect(p.launch).toEqual(['01']);
    expect(p.verdicts.find((v) => v.row === '03')!.reasons).toEqual(['hotspot scripts/shared.ts goes to PR-01, which starts first']);
    // A folder holds what is inside it, either way round.
    const folder = page([row('01'), row('03')], { '01': `${NOTE} Hotspot: \`scripts/shared/\`.`, '03': `${NOTE} Hotspot: \`scripts/shared/a.ts\`.` });
    expect(run(folder, { go: go(['01', '03']) }).launch).toEqual(['01']);
  });

  it.each([
    ['the file it names', 'scripts/shared.ts', 'scripts/shared.ts'],
    ['a file in the folder it names', 'scripts/shared/', 'scripts/shared/a.ts'],
  ])('nor does a row beside an open pull request that changes %s, whoever opened it', (_k, hotspot, file) => {
    const p = run(page([row('01'), row('03')], { '03': `${NOTE} Hotspot: \`${hotspot}\`.` }), { go: go(['01', '03']), prs: [pr('08', 'open', { title: 'Something else', headRef: 'claude/x-1', files: [file] })] });
    expect([p.launch, of(p, '03').reasons]).toEqual([['01'], [`hotspot ${hotspot} is held by #508`]]);
  });

  it('nor two rows the page runs one at a time', () => {
    const p = run(page([row('01'), row('03')], {}, '### Never at the same time\n\n* PR-01 and PR-03, one at a time.\n\n## Rest\n'), { go: go(['01', '03']) });
    expect(p.launch).toEqual(['01']);
    expect(p.verdicts.find((v) => v.row === '03')!.reasons).toEqual(['one at a time with PR-01, which starts first']);
  });

  // The sub-limits still hold, and the rows starting in this run count against them.
  const five = ['01', '03', '04', '05', '06'];
  it('no more than three rows that will stop for the PM start in one run', () => {
    const p = run(page(five.map((id) => row(id)), Object.fromEntries(five.map((id) => [id, `Fork: one table or two? ${NOTE}`]))), { go: go(five) });
    expect(p.launch).toEqual(['01', '03', '04']);
    expect(p.verdicts.find((v) => v.row === '05')!.reasons).toEqual(['waiting on the PM: 3 of 3']);
  });

  it('nor more than three that write production', () => {
    const p = run(page(five.map((id) => row(id)), Object.fromEntries(five.map((id) => [id, `Edits \`supabase/functions/f${id}/index.ts\`. ${NOTE}`]))), { go: go(five) });
    expect(p.launch).toEqual(['01', '03', '04']);
    expect(p.verdicts.find((v) => v.row === '05')!.reasons).toEqual(['writes production: 3 of 3']);
  });

  it('a draft pull request waits on nobody', () => {
    const waiting = (draft?: boolean) => run(three, { prs: [{ ...pr('01', 'open'), draft }] }).subLimits.waitingOnPm;
    expect([waiting(true), waiting(false), waiting()]).toEqual([0, 1, 1]);
  });

  it('the rows the go covers take the slots before a row that needs a word', () => {
    const p = run(page([row('01'), row('03'), row('04')]), { go: go(['03', '04']), cap: 2 });
    expect([p.launch, p.proposal, p.overCap]).toEqual([['03', '04'], [], ['01']]);
  });

  it('a row that names no issue never starts', () => {
    const p = run(page([row('01'), row('03', '—', '—')]), { go: go(['01', '03']) });
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by: 'dispatch', why: 'it names no issue' }]);
  });

  it('two database changes never start in the same run', () => {
    const p = run(page([row('01'), row('03')], { '01': `Migration \`supabase/migrations/200_a.sql\`. ${NOTE}`, '03': `Migration \`supabase/migrations/201_b.sql\`. ${NOTE}` }), { go: go(['01', '03']) });
    expect(p.launch).toEqual(['01']);
    expect(p.verdicts.find((v) => v.row === '03')!.reasons).toEqual(['migrations: 1 of 1']);
  });

  // The page holds a second note for the row, in a shape no mark opens: its gate would be lost.
  it('a row with a note line nobody read waits for dispatch', () => {
    const p = run(page([row('01'), row('03')], {}, 'PR-03: Merge gate: after the cut tag.\n'), { go: go(['01', '03']) });
    expect(p.launch).toEqual(['01']);
    expect(p.goHeld).toEqual([{ row: '03', by: 'dispatch', why: 'its build note was not read: the page names the row at "PR-03: Merge gate: after the cut tag.", which is no note marker (write `**PR-03:**` or `**PR-03 · title.**`)' }]);
  });

  it('a Done means range puts every row in it on the path', () => {
    const p = run(page([row('01'), row('03'), row('04'), row('05')], {}, '', "01 to 04, then the PM's device pass"), { go: go(['01', '03', '04', '05']) });
    expect(p.launch).toEqual(['01', '03', '04']);
    expect(p.goHeld).toEqual([{ row: '05', by: 'you', why: 'it is off the Done means path' }]);
  });

  // A bare number is the row it names, and what the script cannot see end holds, in words.
  const landed: Partial<PlanInput> = { prs: [pr('01', 'merged')] };
  const answered: Partial<PlanInput> = { issues: issues(issue('CUL-7', { state: 'Done' })) };
  it.each<[string, string, Partial<PlanInput>, string[]]>([
    ['01', 'not merged', {}, ['after PR-01, not merged']],
    ['01', 'merged', landed, []],
    ['PR-01 to PR-03', 'its first row merged', landed, ['could not read After item "PR-01 to PR-03"']],
    ['PR-01 or PR-03', 'one of them merged', landed, ['could not read After item "PR-01 or PR-03"']],
    ['#1849', 'nothing read of it', {}, ['could not read After item "#1849"']],
    ['CUL-7 merged', 'its issue open', {}, ['after CUL-7, not done']],
    ['CUL-7 merged', 'its issue Done', answered, []],
    ['CUL-99 merged', 'its issue not read', {}, ['after CUL-99, not done']],
    // The ` ✓` is the PM's answer on the page: it frees the row in the same read.
    ['Q-3 ruled (CUL-7)', 'no answer', {}, ['a ruling: "Q-3 ruled (CUL-7)"']],
    ['Q-3 ruled (CUL-7) ✓', 'its answer on the page', {}, []],
    ['CUL-7 Q3', 'its issue open', {}, ['a PM action: "CUL-7 Q3"']],
    ['CUL-7 Q3', 'its issue Done', answered, []],
  ])('After "%s", %s', (after, _k, facts, reasons) => {
    const p = run(page([row('01'), row('04', after)]), { go: go(['01', '04']), ...facts });
    expect(of(p, '04').reasons).toEqual(reasons);
    expect(p.launch.includes('04')).toBe(!reasons.length);
  });

  it('two questions on one issue are two asks, and work that is not done asks the PM nothing', () => {
    const p = run(page([row('01', 'Q-1 ruled (CUL-7)'), row('02', 'Q-2 ruled (CUL-7)'), row('03', 'Q-1 ruled (CUL-7), CUL-8 merged'), row('04', 'CUL-8 merged')]));
    expect(p.pmHolds).toEqual([
      { key: 'CUL-7 Q-1', text: 'Q-1 ruled (CUL-7)', rowsHeld: ['01', '03'], freesOutright: ['01'] },
      { key: 'CUL-7 Q-2', text: 'Q-2 ruled (CUL-7)', rowsHeld: ['02'], freesOutright: ['02'] },
    ]);
  });

  // ---- what the page keeps apart ----
  const apart = (rule: string, notes: Record<string, string> = {}) => page(['01', '02', '03', '04'].map((id) => row(id)), notes, `**Never at the same time:** ${rule}\n`);
  const four = go(['01', '02', '03', '04']);

  it('a rule on the bold line holds a row beside one that runs, and beside one that starts', () => {
    const rule = apart('01 and 03, one at a time (both edit the reader).');
    const together = run(rule, { go: four });
    expect([together.launch, of(together, '03').reasons]).toEqual([['01', '02', '04'], ['one at a time with PR-01, which starts first']]);
    const beside = run(rule, { go: four, launches: [launched('01')], sessions: { s0: 'working' } });
    expect([beside.launch, of(beside, '03').reasons]).toEqual([['02', '04'], ['one at a time with PR-01, which is in flight']]);
  });

  // Another page's row, however it is known to be under way.
  const lantern = (note = NOTE) => ({ ...page([row('08', '—', 'CUL-70')], { '08': note }), name: 'Lantern: another page' });
  const lanternRuns = (over: Partial<Launch> = {}) => launched('08', { project: 'Lantern', issue: 'CUL-70', branch: 'claude/lantern-pr08-10052030', ...over });
  const days = { createdAt: '2026-09-30T20:00:00Z', lastCommitAt: '2026-10-01T20:00:00Z' };
  it.each<[string, Partial<PlanInput>]>([
    ['a session at work', { launches: [lanternRuns()], sessions: { s0: 'working' } }],
    ['a live claim on a branch whose open PR does not name it', { claims: [{ issue: 'CUL-70', branch: 'claude/x-1', at: AT_2030 }], prs: [pr('09', 'open', { title: 'Something else', headRef: 'claude/x-1' })] }],
    ['an open PR, days old, that names it', { prs: [pr('09', 'open', { title: 'The lamp row (CUL-70)', headRef: 'claude/x-1', ...days })] }],
    ['an open PR, days old, of its row', { others: [lantern()], prs: [pr('08', 'open', { title: 'Lantern PR-08: x', headRef: 'claude/lantern-pr08-1', ...days })] }],
  ])('a rule that names another page\'s issue holds while it has %s', (_k, facts) => {
    const rule = apart('PR-03 and Lantern PR-08 (CUL-70), one at a time.');
    expect(run(rule, { go: four }).launch).toEqual(['01', '02', '03', '04']);
    const p = run(rule, { go: four, ...facts });
    expect([p.launch, of(p, '03').reasons]).toEqual([['01', '02', '04'], ['one at a time with CUL-70, which is in flight']]);
  });

  const TWO = "No more than two of this project's rows run at once.";
  it.each<[string, string, Partial<PlanInput>, string[], string[], string]>([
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
    const claimed = run(apart(TWO), { go: four, claims: [{ issue: 'CUL-1', branch: 'claude/x-1', at: AT_2030 }], prs: [pr('03', 'open')] });
    expect([claimed.launch, of(claimed, '01').reasons]).toEqual([[], [`a live claim on CUL-1 (claude/x-1, ${AT_2030})`]]);
  });

  it('a rule nobody could read is said beside its row', () => {
    const p = run(apart('PR-03 and Lantern PR-08, one at a time (**see** [the page](https://x.y/a-b)).'), { go: four });
    expect([of(p, '01').flags, of(p, '03').flags]).toEqual([[], ['an order rule nobody could read: "PR-03 and Lantern PR-08, one at a time (see the page)"']]);
  });

  // ---- a fact nobody read (CUL-3367): never "nothing there" ----
  // What the shell does with the plan: go.ts weighs its unread facts, and any one holds every start.
  const weigh = (facts: Partial<PlanInput>) => {
    const plan = run(three, { go: all, ...facts });
    const { launches = [], sessions = {}, prs = [], wakes = [] } = facts;
    const { stop, read } = pausesOf({
      now: AT_2110, go: all, plan, launches, sessions, prs, wakes, updates: [],
      mainRuns: [{ status: 'completed', conclusion: 'success', created_at: AT_2030 }], needsAction: Object.fromEntries(launches.map((l) => [l.session, null])),
    });
    return { read, starts: stop.length || read.length ? [] : plan.launch };
  };
  const doing = (who: string) => `what these sessions are doing: ${who} (get_session each, into \`sessions\`; "gone" when there is none)`;
  const filesOf = (which: string) => `the changed files of ${which} (into each open PR's \`files\`), which other rows must stay out of`;

  it.each<[string, Partial<PlanInput>, string, Partial<PlanInput>, string[]]>([
    ['what a session is doing', { launches: [launched('01')] }, doing('s0 (Tiny PR-01)'), { sessions: { s0: 'working' } }, ['03']],
    ['a session filed by its issue', { launches: [launched('CUL-1', { issue: 'CUL-1' })] }, doing('s0 (Tiny CUL-1)'), { sessions: { s0: 'working' } }, ['03']],
    ["another project's sessions", { launches: [lanternRuns(), lanternRuns({ row: 'CUL-71', issue: 'CUL-71', session: 's1', branch: 'claude/y-1' })] }, doing('s0 (Lantern PR-08), s1 (Lantern CUL-71)'), { sessions: { s0: 'gone', s1: 'gone' } }, ['01', '03']],
    ["an open pull request's files", { prs: [pr('01', 'open', { files: undefined })] }, filesOf('#501'), { prs: [pr('01', 'open')] }, ['03']],
    ["another project's files", { prs: [pr('08', 'open', { title: 'Lantern PR-08: x', headRef: 'claude/lantern-pr08-1', files: undefined }), pr('01', 'open', { files: undefined })] }, filesOf('#508, #501'), { prs: [] }, ['01', '03']],
  ])('%s, not read: it says so and starts nothing', (_k, facts, line, read, then) => {
    expect(weigh(facts)).toEqual({ read: [line], starts: [] });
    expect(weigh({ ...facts, ...read })).toEqual({ read: [], starts: then });
  });

  it('the row of an unread session says which, and is offered to nobody', () => {
    const p = run(three, { go: all, launches: [launched('01')] });
    expect(of(p, '01').reasons).toEqual([`started ${AT_2030} in s0, and what that session is doing was not read`]);
    expect([p.goHeld, p.proposal, of(p, '01').before]).toEqual([[], [], undefined]);
  });

  it('nobody is sent to read what holds nothing: a session whose PR answers for it, a PR a fortnight old', () => {
    expect(run(three, { prs: [pr('01', 'merged'), pr('03', 'open')], launches: [launched('01'), launched('03', { session: 's1' })] }).unread).toEqual([]);
    expect(run(three, { prs: [pr('01', 'open', { files: undefined, createdAt: '2026-09-01T20:00:00Z', lastCommitAt: '2026-09-02T20:00:00Z' })] }).unread).toEqual([]);
  });

  it('a PR that waits for its gate keeps its slot until its session is known to be idle', () => {
    const gated = page([row('01'), row('03')], { '01': `${NOTE} Merge gate: after the cut tag.` });
    const at = (sessions: PlanInput['sessions']) => {
      const p = run(gated, { prs: [pr('01', 'open')], launches: [launched('01')], sessions });
      return [p.parked.map((x) => x.label), p.arithmetic, p.unread];
    };
    expect(at({})).toEqual([[], '6 − PR-01 (#501) = 5', [doing('s0 (Tiny PR-01)')]]);
    expect(at({ s0: 'working' })).toEqual([[], '6 − PR-01 (#501) = 5', []]);
    for (const s0 of ['completed', 'review_ready', 'gone'] as const) expect(at({ s0 })).toEqual([['PR-01 (#501, parked)'], '6 − nothing in flight = 6', []]);
  });

  it('a row that names a shared file waits while another project runs a row whose page was not read', () => {
    const shared = page([row('01'), row('03')], { '03': SHARED });
    const at = (over: Partial<PlanInput> = {}) => run(shared, { go: go(['01', '03']), launches: [lanternRuns()], sessions: { s0: 'working' }, ...over });
    expect([at().launch, at().goHeld]).toEqual([['01'], [{ row: '03', by: 'dispatch', why: "its files may be held by Lantern PR-08, and that project's page was not read (add it to `others`)" }]]);
    // Read, the page says whether the files meet; a session that has gone holds none.
    expect(of(at({ others: [lantern(SHARED)] }), '03').reasons).toEqual(['hotspot scripts/shared.ts is held by Lantern PR-08']);
    expect(at({ others: [lantern(`${NOTE} Hotspot: \`scripts/other.ts\`.`)] }).launch).toEqual(['01', '03']);
    expect(at({ sessions: { s0: 'gone' } }).launch).toEqual(['01', '03']);
  });

  // ---- a merge undone on main ----
  describe('a merge that was rolled back', () => {
    const undone = (over: Partial<PlanInput> = {}) => run(three, { go: all, prs: [pr('01', 'merged')], rollbacks: [{ pr: 501, why: 'it broke the build' }], ...over });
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
    it('leaves every other merge standing', () => {
      expect(undone({ rollbacks: [{ pr: 999 }] }).launch).toEqual(['02', '03']);
    });
  });

  describe('a row started before', () => {
    const started = (bucket: 'failed' | 'completed', wakes: PlanInput['wakes'] = [], n = 1): Partial<PlanInput> => ({
      go: go(['01', '03']),
      launches: Array.from({ length: n }, (_, i) => launched('01', { session: `s${i}`, branch: `claude/tiny-pr01-1005200${i}`, at: `2026-10-05T20:0${i + 1}:00Z` })),
      sessions: Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}`, bucket])),
      wakes,
    });
    it('starts again once when its session crashed', () => {
      expect(run(three, started('failed')).launch).toEqual(['01', '03']);
      const twice = run(three, started('failed', [], 2));
      expect(twice.launch).toEqual(['03']);
      expect(twice.goHeld).toEqual([{ row: '01', by: 'you', why: 'its session crashed 2 times under this go' }]);
      expect(twice.proposal).toEqual(['01']);
    });
    it('is the PM\'s to read when it ended saying nothing, or stopped with a reason', () => {
      expect(run(three, started('completed')).goHeld[0]).toMatchObject({ row: '01', by: 'you', why: expect.stringMatching(/ended with no PR and no word/) });
      expect(run(three, started('completed', [{ session: 's0', kind: 'done', at: AT_2110 }])).goHeld[0]).toMatchObject({ row: '01', by: 'you', why: expect.stringMatching(/reported and opened no PR/) });
    });
    // A child that posts its plan and ends its turn may read `completed`. The PM's answer goes
    // there, so the row is that session's: never started again, never offered as a new pick.
    it('stays with the session that stopped to ask, however the list reads it', () => {
      for (const bucket of ['blocked', 'review_ready', 'completed', 'failed'] as const) {
        const p = run(three, started(bucket as 'failed', [{ session: 's0', kind: 'done', at: '2026-10-05T20:02:00Z' }, { session: 's0', kind: 'stopped', at: AT_2110 }]));
        expect(p.verdicts.find((v) => v.row === '01')!.reasons).toEqual(['waiting for your answer in its session (s0, since 2026-10-05T20:01:00Z)']);
        expect([p.launch, p.goHeld, p.proposal]).toEqual([['03'], [], []]);
        // It holds its slot, and counts as one waiting on the PM.
        expect(p.arithmetic).toBe('6 − PR-01 = 5');
        expect(p.subLimits.waitingOnPm).toBe(1);
        // And the files its note names: the next row that edits them waits.
        const held = run(sharing, started(bucket as 'failed', [{ session: 's0', kind: 'stopped', at: AT_2110 }]));
        expect(held.launch).toEqual([]);
        expect(held.verdicts.find((v) => v.row === '03')!.reasons).toEqual(['hotspot scripts/shared.ts is held by PR-01']);
      }
      // Its newest word decides: one that answered since and then ended is not waiting.
      const since = run(three, started('completed', [{ session: 's0', kind: 'stopped', at: '2026-10-05T20:02:00Z' }, { session: 's0', kind: 'done', at: AT_2110 }]));
      expect(since.verdicts.find((v) => v.row === '01')!.state.kind).toBe('none');
    });
    // `/dispatch CUL-1` files its launch by the issue, and the row looked never started.
    it('is known by its own issue too, unless two rows share it', () => {
      const byIssue = launched('CUL-1', { issue: 'CUL-1' });
      const p = run(three, { go: all, launches: [byIssue], sessions: { s0: 'working' } });
      expect([p.launch, of(p, '01').reasons]).toEqual([['03'], [`running since ${AT_2030}`]]);
      expect(of(run(sharing, { launches: [byIssue], sessions: { s0: 'working' } }), '03').reasons).toEqual(['hotspot scripts/shared.ts is held by PR-01']);
      const twice = run(three, { go: all, launches: [byIssue, { ...byIssue, session: 's1', branch: 'claude/x-1', at: '2026-10-05T20:40:00Z' }], sessions: { s0: 'failed', s1: 'failed' }, wakes: [] });
      expect(twice.goHeld).toEqual([{ row: '01', by: 'you', why: 'its session crashed 2 times under this go' }]);
      const shared = run(page([row('01'), row('03', '—', 'CUL-1')]), { launches: [byIssue], sessions: { s0: 'failed' } });
      expect([of(shared, '01').before, of(shared, '03').before]).toEqual([undefined, undefined]);
      // Another row's number beside the issue is that row's launch.
      expect(of(run(three, { launches: [launched('03', { issue: 'CUL-1' })], sessions: { s0: 'failed' } }), '01').before).toBeUndefined();
    });
    it('is known by either number of a joined row', () => {
      const p = run(page([row('01'), row('03 + 04')]), { go: go(['01', '03 + 04']), launches: [launched('04', { issue: 'CUL-3' })], sessions: { s0: 'working' } });
      expect([p.launch, of(p, '03 + 04').reasons]).toEqual([['01'], [`running since ${AT_2030}`]]);
    });
    it('that ended before the go stands on its list, and the earlier session is named', () => {
      const p = run(three, { go: all, launches: [launched('01', { at: '2026-10-05T19:00:00Z' })], sessions: { s0: 'gone' } });
      expect([p.launch, p.goHeld, of(p, '01').before]).toEqual([['01', '03'], [], 's0']);
      const unnamed = run(three, { launches: [launched('01', { session: undefined })] });
      expect([of(unnamed, '01').before, unnamed.unread]).toEqual(['a session its update does not name', []]);
    });
    it('in two sessions that both live is named with both, the newest first', () => {
      const two = (s0: 'working' | 'review_ready' | 'gone', over: Partial<PlanInput> = {}) =>
        run(three, { go: all, launches: [launched('01'), launched('01', { session: 's1', branch: 'claude/tiny-pr01-10052040', at: '2026-10-05T20:40:00Z' })], sessions: { s0, s1: 'working' }, ...over });
      expect(two('working').doubled).toEqual([{ row: '01', sessions: ['s1', 's0'] }]);
      expect(two('review_ready').doubled).toEqual([{ row: '01', sessions: ['s1', 's0'] }]);
      expect(two('gone').doubled).toEqual([]);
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

  it('a blocker After does not name still holds the row', () => {
    const p = planDispatch(base({
      issues: { 'CUL-1': { id: 'CUL-1', state: 'Todo', blockedBy: [{ id: 'CUL-7', open: true }] } },
    }));
    expect(p.verdicts.find((x) => x.row === '01')!.reasons).toEqual(['its issue waits: CUL-1 is blocked by CUL-7']);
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
