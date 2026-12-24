// The planner (CUL-1615) replayed on 2026-10-05: the 21:10Z Engines v3 slot arithmetic,
// the 084 clash, and the rules the prose kept dropping.

import * as fs from 'node:fs';
import * as path from 'node:path';

import type { Go } from './go.ts';
import { parsePage } from './page.ts';
import * as F from './fixtures/facts-2026-10-05.ts';
import { PARKED_UNTIL_TRACK, gateOf, pathsIn, planDispatch, planVerdict, queueCount, type PlanInput, type QueueItem } from './plan.ts';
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
  const page = (rows: string[], notes: Record<string, string> = {}, extra = '') => ({
    name: 'Tiny: a test page',
    description: [
      '| PR | Issue(s) | What it is | After | Lane |',
      '| -- | -- | -- | -- | -- |',
      ...rows,
      '',
      ...rows.map((r) => r.slice(2, 5).replace(' ', '')).flatMap((id) => [`**PR-${id}:** \`scripts/x${id}.ts\`. ${notes[id] ?? NOTE}`, '']),
      extra,
      `Done means (rows): ${rows.map((r) => r.slice(2, 5).replace(' ', '')).filter((id) => id !== '09').join(', ')}`,
      '',
    ].join('\n'),
  });
  const SESSION = 'session_01Dispatcher';
  const go = (ids: string[], over: Partial<Go> = {}): Go => ({ session: SESSION, offer: 'o', go: 'g', at: '2026-10-05T20:00:00Z', rows: ids.map((id) => ({ row: id, what: `Row ${id}` })), except: [], ...over });
  const run = (project: ReturnType<typeof page>, over: Partial<PlanInput> = {}) => {
    const issues: PlanInput['issues'] = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`CUL-${i + 1}`, { id: `CUL-${i + 1}`, state: 'Todo', labels: [] }]));
    return planDispatch({ now: AT_2110, project, prs: [], issues, claims: [], sessions: {}, launches: [], mainMigrations: [], ...over });
  };
  const pr = (id: string, state: 'open' | 'merged') => ({ number: 500 + Number(id), title: `Tiny PR-${id}: x`, state, headRef: `claude/tiny-pr${id}-10052000`, createdAt: '2026-10-05T20:10:00Z', lastCommitAt: AT_2110 });
  const three = page([row('01'), row('02', 'PR-01'), row('03')]);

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
    ['an issue that was not read', { go: go(['01', '03']), issues: { 'CUL-1': { id: 'CUL-1', state: 'Todo' } } }, 'dispatch', /CUL-3 was not read/],
    ['an issue that is closed', { go: go(['01', '03']), issues: { 'CUL-1': { id: 'CUL-1', state: 'Todo' }, 'CUL-3': { id: 'CUL-3', state: 'Done' } } }, 'dispatch', /CUL-3 is Done/],
    ['an issue that waits for the PM', { go: go(['01', '03']), issues: { 'CUL-1': { id: 'CUL-1', state: 'Todo' }, 'CUL-3': { id: 'CUL-3', state: 'Todo', labels: [WAITING_ON_PM] } } }, 'you', /CUL-3 waits for your answer/],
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
  });

  it('two rows sharing a file never start in the same run', () => {
    const both = page([row('01'), row('03')], { '01': `${NOTE} Hotspot: \`scripts/shared.ts\`.`, '03': `${NOTE} Hotspot: \`scripts/shared.ts\`.` });
    const p = run(both, { go: go(['01', '03']) });
    expect(p.launch).toEqual(['01']);
    expect(p.verdicts.find((v) => v.row === '03')!.reasons).toEqual(['hotspot scripts/shared.ts goes to PR-01, which starts first']);
    // A folder holds what is inside it, either way round.
    const folder = page([row('01'), row('03')], { '01': `${NOTE} Hotspot: \`scripts/shared/\`.`, '03': `${NOTE} Hotspot: \`scripts/shared/a.ts\`.` });
    expect(run(folder, { go: go(['01', '03']) }).launch).toEqual(['01']);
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

  describe('a row started before', () => {
    const started = (bucket: 'failed' | 'completed', wakes: PlanInput['wakes'] = [], n = 1): Partial<PlanInput> => ({
      go: go(['01', '03']),
      launches: Array.from({ length: n }, (_, i) => ({ project: 'Tiny', row: '01', issue: 'CUL-1', session: `s${i}`, branch: `claude/tiny-pr01-1005200${i}`, at: `2026-10-05T20:0${i + 1}:00Z`, how: 'go' as const })),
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
        const both = page([row('01'), row('03')], { '01': `${NOTE} Hotspot: \`scripts/shared.ts\`.`, '03': `${NOTE} Hotspot: \`scripts/shared.ts\`.` });
        const held = run(both, started(bucket as 'failed', [{ session: 's0', kind: 'stopped', at: AT_2110 }]));
        expect(held.launch).toEqual([]);
        expect(held.verdicts.find((v) => v.row === '03')!.reasons).toEqual(['hotspot scripts/shared.ts is held by PR-01']);
      }
      // Its newest word decides: one that answered since and then ended is not waiting.
      const since = run(three, started('completed', [{ session: 's0', kind: 'stopped', at: '2026-10-05T20:02:00Z' }, { session: 's0', kind: 'done', at: AT_2110 }]));
      expect(since.verdicts.find((v) => v.row === '01')!.state.kind).toBe('none');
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
