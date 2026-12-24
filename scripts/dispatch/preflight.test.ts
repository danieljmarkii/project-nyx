// The kickoff (CUL-2888, rebuilt for CUL-3367 R6), on a fixture project and on three real
// pages: what the project needs from the PM, which notes dispatch finishes first, and the one
// offer a typed `go project` answers.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { readOffer } from './go.ts';
import { gateOf, planDispatch, type PlanInput, type QueueItem } from './plan.ts';
import { kickoff, readout, renderKickoff } from './preflight.ts';
import { WAITING_ON_PM } from './sort.ts';

const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
const NOW = '2026-11-28T12:00:00Z';
const URL = 'https://linear.app/projectnyx/project/fixture-go-0a1b2c3d4e5f';

function facts(over: Partial<PlanInput> = {}, page = PAGE): PlanInput {
  const issues: PlanInput['issues'] = {};
  for (let i = 1; i <= 7; i++) issues[`CUL-900${i}`] = { id: `CUL-900${i}`, state: 'Todo', labels: [] };
  return {
    now: NOW,
    project: { name: 'Fixture go: a project for the preflight', description: page, url: URL, firstDispatch: true },
    prs: [],
    issues,
    claims: [],
    sessions: {},
    launches: [],
    mainMigrations: ['supabase/migrations/149_before.sql'],
    ...over,
  };
}

type Opts = Parameters<typeof kickoff>[2];
function kick(input: PlanInput, opts: Opts = {}) {
  const plan = planDispatch(input);
  const k = kickoff(plan, { name: input.project.name, alias: plan.alias, url: input.project.url }, opts);
  const offered = k.offer.rows.map((r) => r.row);
  const back: Record<string, string> = {};
  for (const c of k.offer.comesBack) for (const r of c.rows) back[r] = [back[r], c.what].filter(Boolean).join('; ');
  return { ...k, plan, offered, back, text: renderKickoff(k, plan), why: (row: string) => k.unready.find((u) => u.row === row)?.why ?? [] };
}
const kicked = (over: Partial<PlanInput> = {}, page = PAGE, opts: Opts = {}) => kick(facts(over, page), opts);
const merged = (n: number, row: string) => ({ number: n, title: `Fixture go PR-${row}: x`, state: 'merged' as const, headRef: `claude/fixture-go-pr${row}-11280000`, createdAt: NOW, mergedAt: NOW });

describe('the kickoff on the fixture project', () => {
  const k = kicked();

  it('offers every row on the Done means path, the ones that need the PM later included', () => {
    expect(k.offered).toEqual(['01', '02', '03', '04', '05', '07']); // 06 is off the path
    expect(k.offer.rows[0]).toEqual({ row: '01', what: 'The first printer' });
  });

  it('says which rows come back, and for what', () => {
    expect(k.offer.comesBack).toEqual([{ what: 'A database change (your go on its plan, then "apply 150")', rows: ['04'] }]);
    expect(k.migrations).toEqual([{ row: '04', issue: 'CUL-9004', applies: ['"apply 150"'] }]);
  });

  // A kept row asks nothing before the kickoff (A12, CUL-2997): a fork its plan finds stops it.
  it('asks no question for a kept row', () => {
    expect(k.plan.verdicts.find((v) => v.row === '03')!.gate.kept).toBe('stakes');
    expect(k.rulings).toEqual([]);
  });

  it('gives a note that is not finished to dispatch, and still offers its row', () => {
    expect(k.unready).toEqual([{ row: '05', why: ['no `Done when` line in its build note'] }]);
    expect(k.offer.notYet).toEqual(['05']);
    // 05 and 07 share a file with no order between them: the planner starts one, then the other.
    expect(k.why('07')).toEqual([]);
  });

  it('forecasts the typed inputs: the go, and what each row asks on its own', () => {
    expect(k.forecast).toEqual({ rows: 7, inputs: 1 + 2 + 1, perRow: { '01': 0, '02': 0, '03': 0, '04': 2, '05': 0, '06': 1, '07': 0 } });
  });

  it('prints an offer that reads back as the rows it lists, last', () => {
    const lines = k.text.split('\n');
    const block = lines.slice(lines.indexOf('--- offer ---') + 1, lines.indexOf('--- end offer ---')).join('\n');
    expect(readOffer(block)).toEqual({ project: '0a1b2c3d4e5f', last: true, rows: k.offer.rows });
    expect(lines.at(-1)).toBe('--- end offer ---');
    expect(k.text).toContain('Database changes, in order: PR-04 ("apply 150")');
    expect(k.text).toContain(' PR-05 — no `Done when` line in its build note');
    expect(k.text).toContain('Forecast: 7 rows · 4 typed inputs (go project, 0 open questions, then PR-01 0 · ');
  });

  it('a row that merged, or one already going, is not offered again', () => {
    expect(kicked({ prs: [merged(901, '01')] }).offered).toEqual(['02', '03', '04', '05', '07']);
    const open = { ...merged(902, '02'), state: 'open' as const, mergedAt: undefined };
    expect(kicked({ prs: [open] }).offered).toEqual(['01', '03', '04', '05', '07']);
  });

  it.each([
    ['a page with no Done means line', () => kicked({}, PAGE.replace('Done means (rows): 01, 02, 03, 04, 05, 07', '')), /^No offer: the page has no Done means \(rows\): line/m],
    ['a project whose rows have all merged', () => kicked({ prs: ['01', '02', '03', '04', '05', '07'].map((r, i) => merged(910 + i, r)) }), /^No offer: no row on the Done means path is waiting to start/m],
    ['facts with no link to the project', () => kicked({ project: { ...facts().project, url: undefined } }), /^No offer: the facts carry no `project\.url`/m],
  ])('%s has no offer, and says why', (_what, of, why) => {
    const { text } = of();
    expect(text).toMatch(why);
    expect(text).not.toContain('--- offer ---');
  });

  // The 30 question limit holds back one thing now: starting a new project (R6).
  it('says the queue is over its limit before a project starts, and not after', () => {
    const pmQueue: QueueItem[] = Array.from({ length: 31 }, (_, i) => ({ id: `CUL-${9100 + i}`, labels: [WAITING_ON_PM] }));
    expect(kicked({ pmQueue }).text).toMatch(/Your queue holds 31 questions, past its limit of 30, so answering some first is the better order\. "go project" still starts it\./);
    expect(kicked({ pmQueue }, PAGE, { started: true }).text).not.toMatch(/Your queue/);
    expect(kicked({ pmQueue: pmQueue.slice(1) }).text).not.toMatch(/Your queue/);
  });
});

// Correct the visit as it stood on 2026-11-29, after PR-01 (#1568) merged. That day the
// preflight confirmed none of its rows and asked 12 rulings; the PM then typed 13 picks and 28
// plan gos by hand (CUL-2997).
describe('the 11-29 rerun on Correct the visit', () => {
  const CTV = fs.readFileSync(path.join(__dirname, 'fixtures/correct-the-visit.2026-11-29.page.md'), 'utf8');
  const PR01 = { number: 1568, title: 'Correct the visit PR-01: the build ready round, spec v1.7 and the 13-row cut (CUL-2820)', state: 'merged' as const, headRef: 'claude/correct-the-visit-pr01-11191609', createdAt: '2026-11-19T16:09:26Z', mergedAt: '2026-11-29T17:55:46Z' };
  const rerun = (description = CTV) => {
    const issues: PlanInput['issues'] = {};
    for (const n of [2820, 2817, 2931, 2818, 2821, 2822, 2823, 2824, 2928, 2826, 2929, 2930, 2825]) issues[`CUL-${n}`] = { id: `CUL-${n}`, state: 'Todo', labels: [] };
    return kick({ ...facts({ issues, prs: [PR01], now: '2026-11-29T18:00:00Z' }), project: { name: 'Vet visits: the visit can be corrected', description, url: URL, firstDispatch: true } });
  };
  const k = rerun();

  it('one go covers all twelve rows left, and asks nothing first', () => {
    expect(k.unready).toEqual([]);
    expect(k.open).toEqual([]);
    expect(k.offered).toEqual(['02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13']);
    // Every one of them is kept (clinical, privacy or an unread surface), which holds nothing.
    for (const r of k.offered) expect(k.plan.verdicts.find((v) => v.row === r)!.gate.kept).not.toBe('none');
  });

  it('the migration row starts, then comes back for its go and its apply', () => {
    expect(k.back['03']).toBe('A database change (your go on its plan, then "apply" and its number)');
    expect(k.forecast.perRow['03']).toBe(2);
    expect(k.plan.verdicts.find((v) => v.row === '03')!.gate.line).toBe('plan');
  });

  // CUL-2997 review: without a migrations path, the word "Migration" or a schema lane, a row's
  // schema words still make it a database change.
  it('reads a schema row the page does not mark as a migration', () => {
    const hidden = rerun(
      CTV.replace('| Schema: `vet_visits.questions` | PR-01 | schema |', '| Add `vet_visits.questions` | PR-01 | visit page |').replace(
        '**PR-03:** schema only, its own PR. Plan-gated: migration, applied after the PM types `apply <NNN>`.',
        '**PR-03:** adds a column for questions on a visit with no booking.',
      ),
    );
    expect(hidden.plan.page.rows.find((r) => r.id === '03')!.migration).toBe(false);
    expect(hidden.back['03']).toMatch(/^A database change /);
    expect(hidden.plan.verdicts.find((v) => v.row === '03')!.gate.line).toBe('plan');
  });
});

describe('what a row needs, and whose move it is', () => {
  it('a row with no verify line is dispatch\'s to finish', () => {
    const k = kicked({}, PAGE.replace('Done when: the first table prints. Verify with: the fixture jest suite.', 'Done when: the first table prints.'));
    expect(k.why('01')).toEqual(['no verify line in its build note']);
    expect(k.offer.notYet).toEqual(['01', '05']);
  });

  it('a design surface may come back with a question; naming its ratified round clears that', () => {
    const visual = PAGE.replace('Builds `scripts/dispatch/fixtureB.ts`.', 'Builds `scripts/dispatch/fixtureB.ts` with a new layout.');
    expect(kicked({}, visual).back['02']).toBe('A design question, if its plan has one');
    expect(kicked({}, visual).why('02')).toEqual([]);
    const ratified = visual.replace('with a new layout.', 'with a new layout. Ratified round: R-4.');
    expect(kicked({}, ratified).back['02']).toBeUndefined();
  });

  it.each([
    ['a mock', 'Mock round for the second printer', 'A design to react to'],
    ['a brief', 'A brief on the second printer', 'Something to read and rule on'],
  ])('%s comes back to be read, and its answer is counted', (_what, title, want) => {
    const k = kicked({}, PAGE.replace('| The second printer |', `| ${title} |`));
    expect(k.back['02']).toBe(want);
    expect(k.forecast.perRow['02']).toBe(1);
  });

  // 54 of 552 real rows read as research only because their note cites a spec (2026-12-24).
  // Under one go each would have come back with a brief in place of its change.
  it('a mode that is only guessed is dispatch\'s to settle, and is never told to the PM as research', () => {
    const cites = PAGE.replace('Builds `scripts/dispatch/fixtureB.ts`.', 'Builds `scripts/dispatch/fixtureB.ts`, per spec §3.');
    const k = kicked({}, cites);
    expect(k.why('02')).toEqual([expect.stringMatching(/^its mode is a guess \("spec" in ".*per spec §3\."\): write `Mode: BUILD` or `Mode: DISCOVERY`$/)]);
    expect(k.back['02']).toBeUndefined();
    expect(k.offer.notYet).toEqual(['02', '05']);
    expect(k.forecast.perRow['02']).toBe(0);
    const said = (mode: string) => kicked({}, cites.replace('per spec §3.', `per spec §3. Mode: ${mode}.`));
    expect(said('BUILD').why('02')).toEqual([]);
    expect(said('BUILD').back['02']).toBeUndefined();
    expect(said('DISCOVERY').why('02')).toEqual([]);
    expect(said('DISCOVERY').back['02']).toBe('Something to read and rule on');
    expect(kicked({}, cites.replace('per spec §3.', 'per spec §3. Mode: BUILD. Mode: DISCOVERY.')).why('02')).toEqual([expect.stringMatching(/its note declares both modes/)]);
  });

  it.each([
    ['a server secret', 'Adds the PRINTER_KEY secret.', /^Your go on its plan \(a server secret\)$/],
    ['sharing', 'Edits the share links page.', /^Your go on its plan \(sharing\)$/],
    ['a question its note names', 'Fork: one table or two?', /^Your go on its plan \(its question: one table or two\)$/],
  ])('%s comes back for a go on its plan', (_what, words, want) => {
    expect(kicked({}, PAGE.replace('Builds `scripts/dispatch/fixtureB.ts`.', `Builds \`scripts/dispatch/fixtureB.ts\`. ${words}`)).back['02']).toMatch(want);
  });

  it('a merge gate is said, and "none" is no gate', () => {
    const gate = (words: string) => kicked({}, PAGE.replace('Done when: the second table prints.', `Done when: the second table prints. Merge gate: ${words}`)).back['02'];
    expect(gate('1.2.0 is live.')).toBe('Its merge waits (1.2.0 is live)');
    expect(gate('none; it gates PR-05.')).toBeUndefined();
    expect(gate('none.')).toBeUndefined();
    // Loud: a gate that only opens like none is still a gate.
    expect(gate('none of the three screens differs from the round.')).toMatch(/^Its merge waits/);
  });

  it('a database change says its own apply once; any other gate on it is said too', () => {
    const schema = (words: string) => kicked({}, PAGE.replace('Done when: the column exists.', `Done when: the column exists. Merge gate: ${words}`)).back['04'];
    const own = 'A database change (your go on its plan, then "apply 150")';
    expect(schema('its `apply 150`.')).toBe(own);
    expect(schema('1.2.0 is live.')).toBe(`${own}; Its merge waits (1.2.0 is live)`);
  });

  it('an open question is asked with its brief, holds only its own rows, and leaves them on the offer', () => {
    const page = PAGE.replace('| 02 | CUL-9002 | The second printer | PR-01 | A |', '| 02 | CUL-9002 | The second printer | PR-01, PMD-7 ruling | A |');
    const k = kicked({}, page);
    expect(k.open.map((r) => r.key)).toEqual(['PMD-7']);
    expect(k.offered).toContain('02');
    expect(k.offer.waitsOn).toEqual([expect.stringMatching(/PMD-7.*\(PR-02\)$/)]);
    expect(k.text).toMatch(/^Questions this project needs: 1 open of 1$/m);
    expect(k.text).toMatch(/recommended: its rows then start in order/);
    const ruled = kicked({}, page, { ruled: { 'PMD-7': 'ruled (a)' } });
    expect(ruled.open).toEqual([]);
    expect(ruled.offer.waitsOn).toEqual([]);
    expect(ruled.text).toContain('PMD-7 ✓ ruled: ruled (a)');
  });

  it('an After that waits on an issue merging is a dependency, not a question', () => {
    const page = PAGE.replace('| 02 | CUL-9002 | The second printer | PR-01 | A |', '| 02 | CUL-9002 | The second printer | PR-01, CUL-9100 merged | A |');
    expect(kicked({}, page).rulings).toEqual([]);
  });

  // A migration keeps its plan go and its typed apply, whatever else its note carries (A12,
  // CUL-2997): adversarial passes 1 and 2 of CUL-2888 found file names and SQL that dodged an
  // earlier rule, and each still comes back here.
  it.each([
    ['a clinical call', 'Migration `supabase/migrations/150_fixture_col.sql` so a vomit log escalates.'],
    ['a clinical file name', 'Migration `supabase/migrations/150_vomit_threshold.sql`.'],
    ['a privacy file name', 'Migration `supabase/migrations/150_pet_photo_tokens.sql`.'],
    ['a name no list places', 'Migration `supabase/migrations/151_rls_policies.sql`.'],
    ['no file named', 'A migration for new fields.'],
    ['a SQL file that is not a migration', 'Migration `supabase/migrations/150_fixture_col.sql`, then `scripts/ops/reset_counts.sql`.'],
    ['an Edge Function', 'Migration `supabase/migrations/150_fixture_col.sql`, and `supabase/functions/fixture/index.ts`.'],
  ])('a migration row with %s comes back for its go and its apply', (_what, note) => {
    const k = kicked({}, PAGE.replace('Migration `supabase/migrations/150_fixture_col.sql`.', note));
    expect(k.back['04']).toMatch(/^A database change \(your go on its plan, then "apply/);
    expect(k.migrations.map((m) => m.row)).toEqual(['04']);
    expect(k.plan.verdicts.find((v) => v.row === '04')!.gate.line).toBe('plan');
  });
});

describe('the readout', () => {
  it('tallies rows merged with no input, typed inputs, rollbacks, parked decisions and stops', () => {
    const p = planDispatch(facts({ prs: [merged(901, '01'), merged(902, '02'), merged(903, '03')] }));
    const t = readout(p, {
      inputs: [
        { at: NOW, text: 'go project' },
        { at: NOW, text: 'rule PR-03' },
        { at: NOW, text: 'go 03', row: '03' },
      ],
      rollbacks: [{ row: '02', pr: 904 }],
      parked: [{ row: '03', text: 'copy tone (CUL-9200)' }],
      stops: [{ row: '04', reason: 'apply 150' }],
    });
    expect(t.split('\n')).toEqual([
      'Readout · Fixture go',
      'Merged with no input: PR-01, PR-02 (2 of 3 merged)',
      'Typed inputs: 3 in total · the run 2 · PR-03 1',
      'Rollbacks: PR-02 (#904)',
      'Parked decisions: PR-03: copy tone (CUL-9200)',
      'What stopped: PR-04: apply 150',
    ]);
  });
});

// CUL-2926: pages write `Done when merged.` with no colon, and a note as a lead sentence
// over a bulleted list. A copy of Vet instructions read every row unready before this.
describe('a page in the house style', () => {
  const VET = fs.readFileSync(path.join(__dirname, 'fixtures/vet-instructions.2026-11-13.page.md'), 'utf8');
  const vet = () => {
    const issues: PlanInput['issues'] = {};
    for (let i = 2740; i <= 2747; i++) issues[`CUL-${i}`] = { id: `CUL-${i}`, state: 'Todo', labels: [] };
    return kick({ ...facts({ issues }), project: { name: 'Vet instructions', description: VET, url: URL, firstDispatch: true } });
  };

  it('reads a Done when and a verify line on every row, and builds rows that name the spec', () => {
    const k = vet();
    expect(k.unready).toEqual([]);
    const mode = Object.fromEntries(k.plan.verdicts.filter((v) => v.row).map((v) => [v.row, v.gate.mode]));
    expect(mode).toEqual({ '01': 'DISCOVERY', '02': 'BUILD', '03': 'BUILD', '04': 'BUILD', '05': 'BUILD', '06': 'BUILD', '07': 'BUILD', '08': 'BUILD' });
    expect(k.offered).toEqual(['01', '02', '03', '04', '05', '06', '07', '08']);
    // PR-03 adds a table to the local schema (`BASE_SCHEMA_SQL`): schema words with no migration
    // file still come back, loud. PR-06 is a design surface with no round named.
    expect(Object.keys(k.back)).toEqual(['01', '02', '03', '06']);
    expect(k.back['01']).toBe('A design to react to');
    for (const r of ['02', '03']) expect(k.back[r]).toMatch(/^A database change /);
    expect(k.back['06']).toBe('A design question, if its plan has one');
  });

  it('reads `Done when` with a colon in any case, or opening a sentence with its capital', () => {
    const read = (doneWhen: string) => kicked({}, PAGE.replace('Done when: the first table prints.', doneWhen)).why('01');
    expect(read('Done when merged.')).toEqual([]);
    expect(read('Done when applied, and the advisors are clean.')).toEqual([]);
    expect(read('done when: the first table prints.')).toEqual([]);
    expect(read('It is done when the table prints.')).toEqual(['no `Done when` line in its build note']);
    expect(read('Done when.')).toEqual(['no `Done when` line in its build note']);
    // Adversarial pass 1: a negated or placeholder mention is no line.
    for (const no of ['No Done when yet; the PM adds it.', 'Done when TBD.', 'The PM will add Done when criteria.'])
      expect(read(no)).toEqual(['no `Done when` line in its build note']);
    expect(read('Done when `npm test` passes.')).toEqual([]);
    expect(read('DONE WHEN: merged.')).toEqual([]);
    expect(read('**Done when** merged.')).toEqual([]);
    expect(read('Done when nothing on the board moves.')).toEqual([]);
    // Adversarial pass 2: a dressed or worded placeholder, in either form, and a quoted one.
    for (const no of ['Done when *TBD*.', 'Done when _TBD_.', 'Done when "TBD".', 'Done when not yet set.', 'Done when to be decided.', 'Done when unknown.', 'Done when: TBD.', "PR-02's note says: Done when it prints."])
      expect(read(no)).toEqual(['no `Done when` line in its build note']);
  });

  it('reads a placeholder verify line as none, and a tangled note as unready', () => {
    const row01 = (pg: string) => kicked({}, pg).why('01');
    expect(row01(PAGE.replace('Verify with: the fixture jest suite.', 'Verify with: TBD.'))).toEqual(['no verify line in its build note']);
    const tangledPage = PAGE.replace('Verify with: the fixture jest suite.', 'Verify with: the fixture jest suite.\n* PR-02 — the table it reads.');
    expect(row01(tangledPage)).toEqual([expect.stringMatching(/^its build note runs into another row's line \("\* PR-02 — the table it reads\."\)/)]);
  });

  it('keeps a row DISCOVERY when its deliverable names a possessive outside its Done when', () => {
    const mode = (what: string, note: string) => gateOf({ what, note, migration: false }).mode;
    expect(mode('Answer the spec\'s open question 3', 'Measure with `scripts/dispatch/bench.ts`. Done when posted. Verify with: the numbers.')).toBe('DISCOVERY');
    expect(mode('The capture row', '`lib/a.ts`. Done when the spec\'s ACs hold. Verify with: tests.')).toBe('BUILD');
    expect(mode('The capture row', '`lib/a.ts`. Done when the brief is posted.')).toBe('DISCOVERY');
    // Adversarial pass 2: the verb "verify" opens no clause; only "the spec's … ACs" is skipped.
    expect(mode('The ACs', 'Write and verify the spec\'s ACs in `lib/a.ts`.')).toBe('DISCOVERY');
    expect(mode('Measure the cold start', '`lib/a.ts`. Done when the spec\'s open question 3 is answered.')).toBe('DISCOVERY');
    expect(mode('The capture row', 'Done when `lib/a.ts` exports the spec\'s rules.')).toBe('BUILD');
  });
});

// CUL-3041: Visit summary's page, as it stood at its first dispatch (2026-12-06). Its notes
// open `**PR-01 · title.**`; none was read, every row printed "no Done when", and a project
// go covered nothing. The page is the fixture, unchanged.
describe('the Visit summary page (CUL-3041)', () => {
  const VS = fs.readFileSync(path.join(__dirname, 'fixtures/visit-summary.2026-12-06.page.md'), 'utf8');
  const ids = ['CUL-1456', ...Array.from({ length: 16 }, (_, i) => `CUL-${3022 + i}`)];
  const issues: PlanInput['issues'] = Object.fromEntries(ids.map((id) => [id, { id, state: 'Todo', labels: [] }]));
  const vs = (page = VS, opts: Opts = {}) => kick({ ...facts({ issues }), project: { name: 'Visit summary: what the vet said', description: page, url: URL, firstDispatch: true } }, opts);
  const pre = vs();
  const row = (p: ReturnType<typeof vs>, id: string) => p.plan.page.rows.find((r) => r.id === id)!;

  it('reads all 17 notes under the titled marker, title included', () => {
    const live = pre.plan.page.rows.filter((r) => r.id);
    expect(live).toHaveLength(17);
    expect(live.filter((r) => !r.note.trim()).map((r) => r.id)).toEqual([]);
    expect(row(pre, '01').note).toMatch(/^storage key shape check\. The issue is the plan\./);
    expect(row(pre, '01').hotspots).toEqual(['_shared/incident-analysis.ts']);
    expect(row(pre, '03').mergeGate).toMatch(/apply/);
  });

  it('holds the rows the page truly leaves short, and says which line is missing', () => {
    expect(pre.why('01')).toEqual(['no verify line in its build note']);
    expect(pre.why('14').slice(0, 2)).toEqual(['no `Done when` line in its build note', 'no verify line in its build note']);
  });

  it('a note in a shape no marker reads is said as unread, never as a missing Done when', () => {
    const odd = vs(VS.replace('**PR-07 · updating.**', '### PR-07 updating\n\n'));
    expect(row(odd, '07').note).toBe('');
    expect(odd.why('07')).toEqual([expect.stringMatching(/^its build note was not read: the page names the row at "### PR-07 updating"/)]);
    // A row the page never writes a note for keeps the plain reading.
    const none = vs(VS.replace(/^\*\*PR-07 · updating\.\*\*.*$/m, ''));
    expect(none.why('07')).toContain('no `Done when` line in its build note');
  });

  it('with no Mode line every mode word counts, as on main, and the row says which word', () => {
    const g = (id: string) => pre.plan.verdicts.find((v) => v.row === id)!.gate;
    expect(g('07').mode).toBe('DISCOVERY'); // "Spec §4.3." is read, not guessed around
    expect(g('07').modeWhy).toMatch(/^"Spec" in "Spec §4\.3\."/);
    expect(g('02').modeWhy).toMatch(/^"Spike|^"brief|^"research/i);
    expect(pre.why('07')).toContainEqual(expect.stringMatching(/^its mode is a guess \("Spec" in "Spec §4\.3\."/));
    expect(pre.back['07']).toBeUndefined();
  });

  it('a declared Mode line wins, either way', () => {
    const built = vs(VS.replace("the clinical brief's fact verdicts.", "the clinical brief's fact verdicts. Mode: BUILD."));
    const g15 = built.plan.verdicts.find((v) => v.row === '15')!.gate;
    expect([g15.mode, g15.modeWhy]).toEqual(['BUILD', 'declared']);
    const disc = vs(VS.replace('**PR-12 · Ask quote opens its source.**', '**PR-12 · Ask quote opens its source.** **Mode:** `DISCOVERY`.'));
    expect(disc.plan.verdicts.find((v) => v.row === '12')!.gate.mode).toBe('DISCOVERY');
  });

  it('a titled marker inside a line is prose about another row, never a marker of its own', () => {
    const mid = vs(VS.replace('Previous ticks are kept;', '\nSee **PR-06 · the screens.** Previous ticks are kept;'));
    expect(row(mid, '07').note).toMatch(/Previous ticks are kept/);
    expect(row(mid, '06').note).not.toMatch(/Previous ticks are kept/);
  });

  it('only an exact sentence declares a mode, and a declared BUILD cannot make a mock a build', () => {
    const mode = (what: string, text: string, lane = 'ui') => gateOf({ what, note: text, migration: false, lane }).mode;
    expect(mode('The toggle', 'In dark mode: build the toggle. Write the research note.')).toBe('DISCOVERY');
    expect(mode('The panel', 'Done when: the panel shows Mode: BUILD for a build row. A research spike on PDF.')).toBe('DISCOVERY');
    expect(mode('The note', 'The research brief says "Mode: build". Write the research brief.')).toBe('DISCOVERY');
    expect(mode('The round', 'Mode: BUILD or DISCOVERY, the PM decides. Draw the mock.')).toBe('DISCOVERY');
    expect(mode('The round', '**Mode:** `BUILD` once the round is ratified. Draw the mock.')).toBe('DISCOVERY');
    expect(mode('The panel', 'Write the research note. The panel then shows Mode: BUILD.')).toBe('DISCOVERY');
    expect(mode('The row', 'Mode: BUILD. Mode: DISCOVERY. Edits `lib/x.ts`.')).toBe('DISCOVERY');
    expect(mode('Mock round for Save', 'Mode: BUILD.')).toBe('DISCOVERY');
    expect(mode('The frames', 'Mode: BUILD.', 'mock')).toBe('DISCOVERY');
    expect(mode('The function', "Reads the clinical brief's verdicts. Mode: BUILD.")).toBe('BUILD');
    expect(mode('The function', "Reads the clinical brief's verdicts. **Mode:** `BUILD`.")).toBe('BUILD');
  });

  it('no citation, path or verb makes a mode word not count; only a declared Mode does', () => {
    const mode = (what: string, text: string) => gateOf({ what, note: text, migration: false }).mode;
    for (const [what, text] of [
      ['Updating a summary', 'Spec §4.3. Server decides.'],
      ['The reader', 'Read `docs/research/2026-12-x.md` §4.1.'],
      ['Extend spec §4 with the meal states', 'Edits `lib/x.ts`.'],
      ['The row', 'Research §2: compare three vendors.'],
      ['Round 7 of `design/mock/visit.html`', 'Republished.'],
    ])
      expect([what, text, mode(what, text)]).toEqual([what, text, 'DISCOVERY']);
    expect(mode('Updating a summary', 'Spec §4.3. Server decides. Mode: BUILD.')).toBe('BUILD');
    expect(mode('Mock §2 visit summary frames', 'Mode: BUILD.')).toBe('DISCOVERY');
    expect(mode('Spec §4 meal states', 'Mode: BUILD.')).toBe('DISCOVERY');
  });

  it('a Mode field in an example, a quote or a line that goes to two rows is not read', () => {
    const base = VS.replace('**PR-12 · Ask quote opens its source.** Spec §5.', '**PR-12 · Ask quote opens its source.** Spec §5. Mode: BUILD.');
    const m = (page: string, id = '12') => vs(page).plan.verdicts.find((v) => v.row === id)!.gate.mode;
    expect(m(base)).toBe('BUILD');
    const after = (add: string) => VS.replace('opens the marked sentence from an Ask answer.', `opens the marked sentence from an Ask answer.${add}`);
    expect(m(VS)).toBe('DISCOVERY');
    expect(m(after('\n\n> **PR-12:** Mode: BUILD.\n'))).toBe('DISCOVERY');
    expect(m(after('\n\n```\n**PR-12:** Mode: BUILD.\n```\n'))).toBe('DISCOVERY');
    expect(m(VS.replace('**PR-16 · confirm.**', '**PR-16 · confirm, after PR-12.** Mode: BUILD.'))).toBe('DISCOVERY');
  });

  it('a bold lead naming two rows goes to both and tangles both; a ranged title reaches its range', () => {
    const both = vs(VS.replace('**PR-12 · Ask quote opens its source.**', '**PR-11 and PR-12**: both read the caller\'s client.\n\n**PR-12 · Ask quote opens its source.**'));
    expect(row(both, '11').note).toMatch(/both read the caller's client/);
    expect(row(both, '12').note).toMatch(/both read the caller's client/);
    expect(row(both, '12').noteTangled).toMatch(/PR-11 and PR-12/);
    const ranged = vs(VS.replace('**PR-12 · Ask quote opens its source.**', '**PR-11 to PR-12 · the Ask pair.** Kept apart from the screens.\n\n**pr-12 · Ask quote opens its source.**'));
    expect(row(ranged, '11').note).toMatch(/Kept apart from the screens/);
    expect(row(ranged, '12').note).toMatch(/Kept apart from the screens.*Reuses PR-06's source screens/);
  });

  it('its two open questions hold their own rows, and one go covers all 17 once they are ruled', () => {
    expect(pre.open.length).toBeGreaterThan(0);
    expect(pre.offered).toHaveLength(17);
    const ready = VS.replace(/^(\*\*PR-\d{2}[a-z]? · .*)$/gm, '$1 Verify with: the touched tests.');
    const r = vs(ready, { ruled: { 'ruling O1': 'pictures', 'ruling O2': 'approve', 'ruling O2 (Ask)': 'approve' } });
    expect(r.open).toEqual([]);
    expect(r.offered).toEqual(pre.offered);
    expect(r.back['03']).toMatch(/^A database change /);
  });
});
