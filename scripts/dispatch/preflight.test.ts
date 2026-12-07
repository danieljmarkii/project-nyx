// Project go (CUL-2888) on a fixture project: preflight lists a migration and an unready
// row; `go project` is refused while an After ruling is open; else every eligible row on the
// Done means path is confirmed auto, a kept row included (CUL-2997), and a migration is not.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { gateOf, planDispatch, type PlanInput } from './plan.ts';
import { goProject, preflight, readout, renderPreflight, type PreflightInput } from './preflight.ts';

const PAGE = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
const NOW = '2026-11-28T12:00:00Z';

function facts(over: Partial<PreflightInput> = {}, page = PAGE): PreflightInput {
  const issues: PlanInput['issues'] = {};
  for (let i = 1; i <= 7; i++) issues[`CUL-900${i}`] = { id: `CUL-900${i}`, state: 'Todo', labels: [] };
  return {
    now: NOW,
    project: { name: 'Fixture go: a project for the preflight', description: page, firstDispatch: true },
    prs: [],
    issues,
    claims: [],
    sessions: {},
    launches: [],
    mainMigrations: ['supabase/migrations/149_before.sql'],
    ...over,
  };
}


describe('preflight on the fixture project', () => {
  const pre = preflight(facts());

  // A12, CUL-2997: a kept row is no ruling before kickoff; its fork stops it at its plan.
  it('asks no ruling for a kept row', () => {
    expect(pre.rulings).toEqual([]);
    expect(pre.plan.verdicts.find((v) => v.row === '03')!.gate.kept).toBe('stakes');
  });

  it('lists the migration as an apply to come', () => {
    expect(pre.migrations).toEqual([{ row: '04', issue: 'CUL-9004', applies: ['apply 150'] }]);
  });

  it('lists the unready rows with why: no Done when, and a hotspot two unordered rows share', () => {
    expect(pre.unready).toEqual([
      { row: '05', why: ['no `Done when` line in its build note', 'hotspot scripts/dispatch/common.ts is shared with PR-07, and neither is ordered after the other'] },
      { row: '07', why: ['hotspot scripts/dispatch/common.ts is shared with PR-05, and neither is ordered after the other'] },
    ]);
  });

  it('forecasts the rows and the typed inputs the run will need', () => {
    expect(pre.forecast.rows).toBe(7);
    // 01, 02, 03: nothing once auto (a clinical row asks no plan go, CUL-2995). 04: the pick,
    // its plan go and `apply 150`. 05, 06, 07: the pick each. Plus `go project`.
    expect(pre.forecast.perRow).toEqual({ '01': 0, '02': 0, '03': 0, '04': 3, '05': 1, '06': 1, '07': 1 });
    expect(pre.forecast.inputs).toBe(1 + 0 + 6);
  });

  it('prints every section', () => {
    const t = renderPreflight(pre);
    expect(t).toMatch(/Rulings before kickoff: 0 open of 0/);
    expect(t).toMatch(/PR-04: apply 150 to come/);
    expect(t).toMatch(/PR-05 — no `Done when`/);
    expect(t).toMatch(/withheld PR-04: a migration, held for its plan go and its apply/);
    expect(t).toMatch(/Reply "go project" to confirm them/);
  });
});

describe('go project', () => {
  const go = goProject(preflight(facts()));

  it('confirms auto on every eligible row on the path, a kept row and a first dispatch included', () => {
    expect(go.ok).toBe(true);
    expect(go.ok && go.auto).toEqual(['01', '02', '03']);
    expect(go.ok && go.marks).toEqual(['01', '02', '03']);
  });

  it('never confirms the migration, an unready row or an off-path row', () => {
    if (!go.ok) throw new Error('refused');
    for (const r of ['04', '05', '06', '07']) expect(go.auto).not.toContain(r);
    expect(go.withheld).toEqual([
      { row: '04', why: 'a migration, held for its plan go and its apply' },
      { row: '05', why: 'not agent ready' },
      { row: '07', why: 'not agent ready' },
    ]);
  });

  it('carries the rows already confirmed, minus merged ones, onto the Auto: line', () => {
    const merged = { number: 900, title: 'Fixture go PR-06: tidy', state: 'merged' as const, headRef: 'claude/fixture-go-pr06-11280000', createdAt: NOW, mergedAt: NOW };
    const g = goProject(preflight(facts({ previousAuto: ['06', '07'], prs: [merged] })));
    expect(g.ok && g.auto).toEqual(['07', '01', '02', '03']);
  });

  it('is what the launch check reads: a re-plan with the marks and the Auto: line asks nothing for those rows', () => {
    if (!go.ok) throw new Error('refused');
    const marked = PAGE.replace('| 01 | CUL-9001', '| 01 auto | CUL-9001').replace('| 03 | CUL-9003', '| 03 auto | CUL-9003');
    const p = planDispatch(facts({ previousAuto: go.auto }, marked));
    expect(p.autoRows).toEqual(['01', '02', '03']);
    expect(p.verdicts.find((v) => v.row === '03')!.asks.parts).not.toContain('the pick');
    expect(p.verdicts.find((v) => v.row === '02')!.asks.parts).toContain('the pick');
  });

  it('a row added after the go is not on its Auto: line', () => {
    if (!go.ok) throw new Error('refused');
    const added = PAGE.replace('| 07 | CUL-9007 | The fourth printer | — | B |', '| 07 | CUL-9007 | The fourth printer | — | B |\n| 08 | CUL-9008 | A late printer | — | B |');
    const later = preflight(facts({ previousAuto: go.auto }, added));
    expect(later.plan.autoRows).not.toContain('08');
  });
});

// The Done when of CUL-2997: Correct the visit's page as it stood on 2026-11-29, after PR-01
// (#1568) merged. That day the preflight printed "go project confirms auto on: none" and asked
// 12 rulings; the PM then picked 13 rows and typed 28 plan gos by hand.
describe('the 11-29 rerun on Correct the visit (CUL-2997)', () => {
  const CTV = fs.readFileSync(path.join(__dirname, 'fixtures/correct-the-visit.2026-11-29.page.md'), 'utf8');
  const ISSUES = [2820, 2817, 2931, 2818, 2821, 2822, 2823, 2824, 2928, 2826, 2929, 2930, 2825];
  const PR01 = { number: 1568, title: 'Correct the visit PR-01: the build ready round, spec v1.7 and the 13-row cut (CUL-2820)', state: 'merged' as const, headRef: 'claude/correct-the-visit-pr01-11191609', createdAt: '2026-11-19T16:09:26Z', mergedAt: '2026-11-29T17:55:46Z' };
  const rerun = () => {
    const issues: PlanInput['issues'] = {};
    for (const n of ISSUES) issues[`CUL-${n}`] = { id: `CUL-${n}`, state: 'Todo', labels: [] };
    return preflight({ ...facts({ issues, prs: [PR01], now: '2026-11-29T18:00:00Z' }), project: { name: 'Vet visits: the visit can be corrected', description: CTV, firstDispatch: true } });
  };
  const pre = rerun();

  it('names every ready non-migration row as auto, kept rows included', () => {
    expect(pre.unready).toEqual([]);
    expect(pre.eligible).toEqual(['02', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13']);
    // Every one of them is kept (clinical, privacy or an unread surface): the old predicate's "none".
    for (const r of pre.eligible) expect(pre.plan.verdicts.find((v) => v.row === r)!.gate.kept).not.toBe('none');
    expect(pre.open).toEqual([]);
    expect(goProject(pre)).toMatchObject({ ok: true, auto: pre.eligible });
  });

  it('holds the migration row for its go', () => {
    expect(pre.withheld).toEqual([{ row: '03', why: 'a migration, held for its plan go and its apply' }]);
    expect(pre.migrations).toEqual([{ row: '03', issue: 'CUL-2931', applies: ['apply <NNN> (numbered at build)'] }]);
    expect(pre.plan.verdicts.find((v) => v.row === '03')!.gate.line).toBe('plan');
    expect(pre.forecast.perRow['03']).toBe(3);
  });

  // CUL-2997 review: `kept` was the net for a schema row the page's migration test misses.
  // Without a migrations path, the word "Migration" or a schema lane, its schema words still hold it.
  it('holds a schema row the page does not mark as a migration', () => {
    const hidden = CTV.replace('| Schema: `vet_visits.questions` | PR-01 | schema |', '| Add `vet_visits.questions` | PR-01 | visit page |').replace(
      '**PR-03:** schema only, its own PR. Plan-gated: migration, applied after the PM types `apply <NNN>`.',
      '**PR-03:** adds a column for questions on a visit with no booking.',
    );
    const issues: PlanInput['issues'] = {};
    for (const n of ISSUES) issues[`CUL-${n}`] = { id: `CUL-${n}`, state: 'Todo', labels: [] };
    const p = preflight({ ...facts({ issues, prs: [PR01], now: '2026-11-29T18:00:00Z' }), project: { name: 'Vet visits: the visit can be corrected', description: hidden, firstDispatch: true } });
    expect(p.plan.page.rows.find((r) => r.id === '03')!.migration).toBe(false);
    expect(p.eligible).not.toContain('03');
    expect(p.withheld).toEqual([{ row: '03', why: 'a migration, held for its plan go and its apply' }]);
    expect(p.plan.verdicts.find((v) => v.row === '03')!.gate.line).toBe('plan');
  });

  it('prints the rerun pasted in the PR, rows in page order', () => {
    const t = renderPreflight(pre);
    expect(t).toMatch(/go project confirms auto on: PR-02, PR-04, PR-05, PR-06, PR-07, PR-08, PR-09, PR-10, PR-11, PR-12, PR-13\n {4}withheld PR-03: a migration, held for its plan go and its apply/);
    expect(t).toMatch(/then PR-02 0 · PR-03 3 · PR-04 0 /);
  });
});

describe('what makes a row unready or eligible', () => {
  it('a row ordered after the other by After shares a hotspot without clashing', () => {
    const page = PAGE.replace('| 07 | CUL-9007 | The fourth printer | — | B |', '| 07 | CUL-9007 | The fourth printer | PR-05 | B |');
    const pre = preflight(facts({}, page));
    expect(pre.unready.map((u) => u.row)).toEqual(['05']);
    expect(pre.eligible).toEqual(['01', '02', '03', '07']);
  });

  it('a chain on Never at the same time orders them too', () => {
    const page = PAGE.replace('Done means (rows):', '### Never at the same time\n\n* PR-05 → PR-07\n\n## Rest\n\nDone means (rows):');
    expect(preflight(facts({}, page)).unready.find((u) => u.row === '07')).toBeUndefined();
  });

  it('a row with no verify line is unready', () => {
    const page = PAGE.replace('Done when: the first table prints. Verify with: the fixture jest suite.', 'Done when: the first table prints.');
    const pre = preflight(facts({}, page));
    expect(pre.unready.find((u) => u.row === '01')!.why).toEqual(['no verify line in its build note']);
    expect(pre.eligible).not.toContain('01');
  });

  it('a design surface with no ratified mock round named is unready; naming one clears that reason', () => {
    const visual = PAGE.replace('Builds `scripts/dispatch/fixtureB.ts`.', 'Builds `scripts/dispatch/fixtureB.ts` with a new layout.');
    const pre = preflight(facts({}, visual));
    expect(pre.unready.find((u) => u.row === '02')!.why).toEqual([expect.stringMatching(/^a design surface \(a visual or motion choice\) with no ratified mock round named$/)]);
    const ratified = visual.replace('with a new layout.', 'with a new layout. Ratified round: R-4.');
    expect(preflight(facts({}, ratified)).unready.find((u) => u.row === '02')).toBeUndefined();
  });

  it('an After ruling is a ruling go project waits on', () => {
    const page = PAGE.replace('| 02 | CUL-9002 | The second printer | PR-01 | A |', '| 02 | CUL-9002 | The second printer | PR-01, PMD-7 ruling | A |');
    const pre = preflight(facts({}, page));
    expect(pre.open.map((r) => r.key)).toEqual(['PMD-7']);
    expect(goProject(pre).ok).toBe(false);
    expect(goProject(preflight(facts({ ruled: { 'PMD-7': 'ruled (a)' } }, page))).ok).toBe(true);
  });

  it('an After that waits on an issue merging is a dependency, not a ruling', () => {
    const page = PAGE.replace('| 02 | CUL-9002 | The second printer | PR-01 | A |', '| 02 | CUL-9002 | The second printer | PR-01, CUL-9100 merged | A |');
    expect(preflight(facts({}, page)).open).toEqual([]);
  });

  it('a page with no Done means line has nothing eligible', () => {
    const pre = preflight(facts({}, PAGE.replace('Done means (rows): 01, 02, 03, 04, 05, 07', '')));
    expect(pre.eligible).toEqual([]);
    expect(goProject(pre).ok && (goProject(pre) as { auto: string[] }).auto).toEqual([]);
  });

  // A migration keeps its plan go and its typed apply, whatever else its note carries (A12,
  // CUL-2997). Before A12 a kept reason on it also asked a ruling; adversarial passes 1 and 2 of
  // CUL-2888 found file names and SQL that dodged that ruling, and each still holds here.
  it.each([
    ['a clinical call', 'Migration `supabase/migrations/150_fixture_col.sql` so a vomit log escalates.'],
    ['a clinical file name', 'Migration `supabase/migrations/150_vomit_threshold.sql`.'],
    ['a privacy file name', 'Migration `supabase/migrations/150_pet_photo_tokens.sql`.'],
    ['a name no list places', 'Migration `supabase/migrations/151_rls_policies.sql`.'],
    ['no file named', 'A migration for new fields.'],
    ['a SQL file that is not a migration', 'Migration `supabase/migrations/150_fixture_col.sql`, then `scripts/ops/reset_counts.sql`.'],
    ['an Edge Function', 'Migration `supabase/migrations/150_fixture_col.sql`, and `supabase/functions/fixture/index.ts`.'],
  ])('a migration row with %s is held for its go and listed as an apply', (_what, note) => {
    const pre = preflight(facts({}, PAGE.replace('Migration `supabase/migrations/150_fixture_col.sql`.', note)));
    expect(pre.eligible).not.toContain('04');
    expect(pre.withheld.find((w) => w.row === '04')!.why).toMatch(/^a migration, held for its plan go and its apply/);
    expect(pre.migrations.map((m) => m.row)).toEqual(['04']);
    expect(pre.plan.verdicts.find((v) => v.row === '04')!.gate.line).toBe('plan');
  });

  it('the go marks only the eligible rows whose PR cell lacks auto', () => {
    const go = goProject(preflight(facts({}, PAGE.replace('| 01 | CUL-9001', '| 01 auto | CUL-9001'))));
    expect(go.ok && go.marks).toEqual(['02', '03']);
    expect(go.ok && go.auto).toEqual(['01', '02', '03']);
  });

  it('a merged row is out of the preflight', () => {
    const merged = { number: 901, title: 'Fixture go PR-01: first', state: 'merged' as const, headRef: 'claude/fixture-go-pr01-11280000', createdAt: NOW, mergedAt: NOW };
    const pre = preflight(facts({ prs: [merged] }));
    expect(pre.rows).not.toContain('01');
    expect(pre.eligible).toEqual(['02', '03']);
  });
});

describe('the readout', () => {
  it('tallies rows merged with no input, typed inputs, rollbacks, parked decisions and stops', () => {
    const pr = (n: number, row: string) => ({ number: n, title: `Fixture go PR-${row}: x`, state: 'merged' as const, headRef: `claude/fixture-go-pr${row}-11280000`, createdAt: NOW, mergedAt: NOW });
    const p = planDispatch(facts({ prs: [pr(901, '01'), pr(902, '02'), pr(903, '03')] }));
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
    return preflight({ ...facts({ issues }), project: { name: 'Vet instructions', description: VET, firstDispatch: true } });
  };

  it('reads a Done when and a verify line on every row, and builds rows that name the spec', () => {
    const pre = vet();
    for (const u of pre.unready) for (const w of u.why) expect(w).not.toMatch(/no `Done when`|no verify line/);
    // Only the real reason is left: two design surfaces that name no ratified round.
    expect(pre.unready.map((u) => u.row)).toEqual(['01', '06']);
    const mode = Object.fromEntries(pre.plan.verdicts.filter((v) => v.row).map((v) => [v.row, v.gate.mode]));
    expect(mode).toEqual({ '01': 'DISCOVERY', '02': 'BUILD', '03': 'BUILD', '04': 'BUILD', '05': 'BUILD', '06': 'BUILD', '07': 'BUILD', '08': 'BUILD' });
    // The stakes words in the dropped bullets no longer withhold a row (CUL-2997): only the
    // spec row, the migrations and the unratified design surface wait. PR-03 adds a table to
    // the local schema (`BASE_SCHEMA_SQL`): a schema row with no migration file, and its note's
    // local wipe reads as irreversible. Both hold it, loud.
    expect(pre.withheld.map((w) => `${w.row}: ${w.why}`)).toEqual([
      '01: a privileged verb in its note, a DISCOVERY row, not agent ready',
      '02: a migration, held for its plan go and its apply',
      '03: a migration, held for its plan go and its apply, a privileged verb in its note',
      '06: not agent ready',
    ]);
    expect(pre.eligible).toEqual(['04', '05', '07', '08']);
  });

  it('reads `Done when` with a colon in any case, or opening a sentence with its capital', () => {
    const read = (doneWhen: string) =>
      preflight(facts({}, PAGE.replace('Done when: the first table prints.', doneWhen))).unready.find((u) => u.row === '01')?.why ?? [];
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
    const row01 = (pg: string) => preflight(facts({}, pg)).unready.find((u) => u.row === '01')?.why ?? [];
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
// go confirmed nothing. The page is the fixture, unchanged.
describe('the Visit summary page (CUL-3041)', () => {
  const VS = fs.readFileSync(path.join(__dirname, 'fixtures/visit-summary.2026-12-06.page.md'), 'utf8');
  const ids = ['CUL-1456', ...Array.from({ length: 16 }, (_, i) => `CUL-${3022 + i}`)];
  const issues: PlanInput['issues'] = Object.fromEntries(ids.map((id) => [id, { id, state: 'Todo', labels: [] }]));
  const vs = (page = VS) => preflight({ ...facts({ issues }), project: { name: 'Visit summary: what the vet said', description: page, firstDispatch: true } });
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
    const why = (id: string) => pre.unready.find((u) => u.row === id)?.why ?? [];
    expect(why('01')).toEqual(['no verify line in its build note']);
    expect(why('14')).toEqual(['no `Done when` line in its build note', 'no verify line in its build note']);
  });

  it('a note in a shape no marker reads is said as unread, never as a missing Done when', () => {
    const odd = vs(VS.replace('**PR-07 · updating.**', '### PR-07 updating\n\n'));
    expect(row(odd, '07').note).toBe('');
    expect(odd.unready.find((u) => u.row === '07')!.why).toEqual([expect.stringMatching(/^its build note was not read: the page names the row at "### PR-07 updating"/)]);
    // A row the page never writes a note for keeps the plain reading.
    const none = vs(VS.replace(/^\*\*PR-07 · updating\.\*\*.*$/m, ''));
    expect(none.unready.find((u) => u.row === '07')!.why).toContain('no `Done when` line in its build note');
  });

  it('with no Mode line every mode word counts, as on main, and the row says which word', () => {
    const g = (id: string) => pre.plan.verdicts.find((v) => v.row === id)!.gate;
    expect(g('07').mode).toBe('DISCOVERY'); // "Spec §4.3." is read, not guessed around
    expect(g('07').modeWhy).toMatch(/^"Spec" in "Spec §4\.3\."/);
    expect(g('02').modeWhy).toMatch(/^"Spike|^"brief|^"research/i);
    expect(pre.withheld.find((w) => w.row === '07')!.read).toEqual([expect.stringMatching(/^DISCOVERY: "Spec" in .*a build declares `Mode: BUILD`$/)]);
  });

  it('a declared Mode line wins, either way', () => {
    const built = vs(VS.replace("the clinical brief's fact verdicts.", "the clinical brief's fact verdicts. Mode: BUILD."));
    const g15 = built.plan.verdicts.find((v) => v.row === '15')!.gate;
    expect([g15.mode, g15.modeWhy]).toEqual(['BUILD', 'declared']);
    const disc = vs(VS.replace('**PR-12 · Ask quote opens its source.**', '**PR-12 · Ask quote opens its source.** **Mode:** `DISCOVERY`.'));
    expect(disc.plan.verdicts.find((v) => v.row === '12')!.gate.mode).toBe('DISCOVERY');
  });

  it('the verb scan reads every word: a shared helper, a path and a backticked command all hold', () => {
    const p = (id: string) => pre.plan.verdicts.find((v) => v.row === id)!.gate.privileged;
    expect(p('01')).toEqual([expect.stringMatching(/One shared helper/)]);
    expect(p('08b')).toEqual([expect.stringMatching(/before send/)]);
    expect(pre.withheld.find((w) => w.row === '08b')!.read![0]).toMatch(/^privileged: "Bytes sniffed/);
    const note = (text: string) => gateOf({ what: 'x', note: text, migration: false }).privileged.length;
    // A titled marker mid-line is prose about another row, never a marker of its own.
    const mid = vs(VS.replace('Previous ticks are kept;', '\nSee **PR-06 · the screens.** Previous ticks are kept;'));
    expect(row(mid, '07').note).toMatch(/Previous ticks are kept/);
    expect(row(mid, '06').note).not.toMatch(/Previous ticks are kept/);
    for (const held of [
      'Share the report.',
      'A shared helper under `lib/`.',
      'A shared helper posts the bundle.',
      'The shared module uploads the PDF and returns a signed URL.',
      'Run `deploy/now`.',
      'Then `gh pr merge 12 --repo a/b`.',
      'Edits `lib/tokens/share.ts`.',
      'Call `tools/execute_sql.ts` on it.',
    ])
      expect([held, note(held) > 0]).toEqual([held, true]);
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

  it('a ruled page with verify lines confirms the build rows and still holds the rest', () => {
    const ready = VS.replace(/^(\*\*PR-\d{2}[a-z]? · .*)$/gm, '$1 Verify with: the touched tests.').replace(/^(\*\*PR-(?:07|12|16) · .*)$/gm, '$1 Mode: BUILD.');
    const r = preflight({ ...facts({ issues, ruled: { 'ruling O1': 'pictures', 'ruling O2': 'approve', 'ruling O2 (Ask)': 'approve' } }), project: { name: 'Visit summary: what the vet said', description: ready, firstDispatch: true } });
    expect(r.open).toEqual([]);
    expect(r.eligible).toEqual(['07', '12', '16']);
    expect(r.withheld.find((w) => w.row === '03')!.why).toMatch(/^a migration/);
  });
});
