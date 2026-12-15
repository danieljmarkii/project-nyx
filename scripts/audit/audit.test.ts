// /audit's rules (CUL-3187): the reading order, what a finding must hold, the page's order,
// the ledger, and the orchestration's own promises (the refuter sees the claim alone, a
// missing verdict is unverified, the agent count the page prints is the count that ran).

import * as fs from 'node:fs';
import * as path from 'node:path';

import { compare, fingerprint, HYGIENE_CAP, LEAD_CAP, rank, rehydrate, rooted, validate, type Finding, type LedgerEntry } from './findings.ts';
import { coupling, fileStats, hotspots, isSource, MAX_CHANGESET, parseNumstat, slices, SLICE_LINES, SLICE_SIZE, type Commit } from './hotspots.ts';
import { HELD_CHARS, HELD_PER_LENS, renderDetail, renderPage, suggestionBlock, suggestionIndex, suiteSeconds, vitalsTable, type RunFacts, type Vitals } from './report.ts';

let n = 0;
const finding = (over: Partial<Finding> = {}): Finding => ({
  id: `T-${++n}`,
  lens: 'rel',
  cls: 'a-class',
  clsTitle: 'A class of problem',
  title: 'A problem',
  where: ['lib/sync.ts:10'],
  scenario: 'An owner logs a meal offline and it never arrives.',
  feltBy: 'owner',
  harm: 'none',
  payoff: 2,
  effort: 2,
  basis: 'read',
  evidence: 'git grep -n "catch" lib/sync.ts -> lib/sync.ts:10',
  fix: 'Return the error to the caller.',
  fixRisk: 'low',
  verdict: 'CONFIRMED',
  artifact: 'git grep -n "markSynced" lib/sync.ts -> 1 caller',
  changeRank: 4,
  ...over,
});
const TREE = new Set(['lib/sync.ts', 'lib/db.ts', 'lib/utils.ts', 'app/log.tsx', 'supabase/migrations/001_schema.sql', 'components/log/FAB.tsx']);

describe('the reading order comes from git', () => {
  const log = ['--abc1234--2026-12-10', '10\t2\tlib/sync.ts', '5\t0\tlib/sync.test.ts', '-\t-\tassets/icon.png', '', '--def5678--2026-06-01', '1\t1\tlib/sync.ts', '3\t3\tapp/log.tsx'].join('\n');

  it('parses commits, files and binary rows', () => {
    expect(parseNumstat(log)).toEqual([
      { sha: 'abc1234', date: '2026-12-10', files: ['lib/sync.ts', 'lib/sync.test.ts', 'assets/icon.png'] },
      { sha: 'def5678', date: '2026-06-01', files: ['lib/sync.ts', 'app/log.tsx'] },
    ]);
  });

  it('counts source only, never a test, a guard or a file outside the app', () => {
    expect(['lib/sync.ts', 'app/(tabs)/index.tsx', 'supabase/functions/ask/index.ts'].every(isSource)).toBe(true);
    expect(['lib/sync.test.ts', 'guards/x.test.ts', 'scripts/audit/cli.ts', 'docs/a.md', 'lib/__mocks__/db.ts', 'lib/types.d.ts'].some(isSource)).toBe(false);
  });

  it('splits revisions at the window, and leaves out a file the tree no longer holds', () => {
    const stats = fileStats(parseNumstat(log), { 'lib/sync.ts': 100 }, '2026-12-14', 90);
    expect(stats).toEqual([{ path: 'lib/sync.ts', loc: 100, revs: 2, revsRecent: 1, lastChanged: '2026-12-10' }]);
  });

  it('ranks by recent changes times lines, and drops a file nobody is changing', () => {
    const hot = hotspots([
      { path: 'lib/big-quiet.ts', loc: 9000, revs: 40, revsRecent: 2, lastChanged: '2026-08-01' },
      { path: 'lib/small-busy.ts', loc: 100, revs: 30, revsRecent: 30, lastChanged: '2026-12-01' },
      { path: 'lib/big-busy.ts', loc: 2000, revs: 12, revsRecent: 10, lastChanged: '2026-12-01' },
    ]);
    expect(hot.map((h) => [h.path, h.rank])).toEqual([['lib/big-busy.ts', 1], ['lib/small-busy.ts', 2]]);
  });

  const commit = (files: string[], i: number): Commit => ({ sha: `s${i}`, date: '2026-12-01', files });

  it('pairs files that change together, across folders first, and never a file with its test', () => {
    const commits = [
      ...Array.from({ length: 6 }, (_, i) => commit(['lib/signalCopy.ts', 'components/home/InsightCard.tsx', 'lib/signalCopy.test.ts'], i)),
      ...Array.from({ length: 8 }, (_, i) => commit(['lib/a.ts', 'lib/b.ts'], 10 + i)),
    ];
    const { pairs, dropped } = coupling(commits);
    expect(dropped).toBe(0);
    expect(pairs.map((p) => [p.a, p.b, p.crossFolder])).toEqual([
      ['components/home/InsightCard.tsx', 'lib/signalCopy.ts', true],
      ['lib/a.ts', 'lib/b.ts', false],
    ]);
  });

  it('ignores a weak pair and a rarely changed file, and counts every changeset it drops', () => {
    const wide = Array.from({ length: MAX_CHANGESET + 1 }, (_, i) => `lib/wide${i}.ts`);
    const commits = [
      ...Array.from({ length: 10 }, (_, i) => commit(['lib/a.ts'], i)),
      commit(['lib/a.ts', 'lib/b.ts'], 20), // 1 of 10: far under 30%
      ...Array.from({ length: 4 }, (_, i) => commit(['lib/c.ts', 'lib/d.ts'], 30 + i)), // 4 revisions: under the floor
      commit(wide, 40),
    ];
    expect(coupling(commits)).toEqual({ pairs: [], dropped: 1 });
  });

  it('slices every file exactly once, a folder together, no slice over the size', () => {
    const files = [...Array.from({ length: 8 }, (_, i) => `lib/f${i}.ts`), 'app/a.tsx', 'app/b.tsx', 'store/s.ts'];
    const out = slices(files);
    expect(out.flat().sort()).toEqual([...files].sort());
    expect(out.every((s) => s.length <= SLICE_SIZE)).toBe(true);
    expect(out[0]).toEqual(files.slice(0, 6));
  });

  // CUL-3193: the first real pack handed one reader 36,480 lines in five files.
  it('closes a slice at the line budget, and seats a file over it alone', () => {
    const loc = { 'fn/render.ts': 13_672, 'fn/report.ts': 8_845, 'fn/index.ts': 2_381, 'fn/trial.ts': 2_308, 'lib/a.ts': 2_000, 'lib/b.ts': 900 };
    const out = slices(Object.keys(loc), SLICE_SIZE, loc, SLICE_LINES);
    expect(out.flat().sort()).toEqual(Object.keys(loc).sort());
    expect(out[0]).toEqual(['fn/render.ts']);
    expect(out[1]).toEqual(['fn/report.ts']);
    // The folder's short tail takes the next folder's files while both limits hold.
    expect(out[2]).toEqual(['fn/index.ts', 'fn/trial.ts', 'lib/a.ts', 'lib/b.ts']);
    // And not when the lines would not: the same tail, one longer neighbour.
    expect(slices(Object.keys(loc), SLICE_SIZE, { ...loc, 'lib/a.ts': 3_000 }, SLICE_LINES).slice(2)).toEqual([['fn/index.ts', 'fn/trial.ts'], ['lib/a.ts', 'lib/b.ts']]);
    const lines = (s: string[]) => s.reduce((n, f) => n + loc[f as keyof typeof loc], 0);
    expect(out.every((s) => s.length === 1 || lines(s) <= SLICE_LINES)).toBe(true);
  });
});

describe('a finding stands on evidence or it is thrown out', () => {
  it('rejects no file and line, an invented file, a rewrite, and missing evidence', () => {
    const { ok, rejected } = validate(
      [
        finding({ id: 'no-line', where: ['lib/sync.ts'] }),
        finding({ id: 'no-where', where: [] }),
        finding({ id: 'invented', where: ['lib/doesNotExist.ts:3'] }),
        finding({ id: 'rewrite', fix: 'Rewrite the sync engine from scratch.' }),
        finding({ id: 'bare', evidence: '  ' }),
        finding({ id: 'good' }),
      ],
      TREE,
    );
    expect(ok.map((f) => f.id)).toEqual(['good']);
    expect(rejected.map((r) => r.id).sort()).toEqual(['bare', 'invented', 'no-line', 'no-where', 'rewrite']);
    expect(rejected.find((r) => r.id === 'invented')?.why).toContain('lib/doesNotExist.ts');
  });

  it('roots an absolute path at the tree, and still rejects one the tree does not hold', () => {
    const file = [...TREE][0];
    expect(rooted(`/home/user/project-nyx/${file}:4363-4371`, TREE)).toBe(`${file}:4363-4371`);
    expect(rooted(`${file}:12`, TREE)).toBe(`${file}:12`);
    const { ok, rejected } = validate(
      [finding({ id: 'absolute', where: [`/srv/checkout/${file}:9`] }), finding({ id: 'elsewhere', where: ['/etc/doesNotExist.ts:3'] })],
      TREE,
    );
    expect(ok.map((f) => f.where[0])).toEqual([`${file}:9`]);
    expect(rejected.map((r) => r.id)).toEqual(['elsewhere']);
  });

  it('takes the facts from the sources and only the words and bands from the synthesis', () => {
    const a = finding({ id: 'A-1', where: ['lib/sync.ts:10', 'lib/db.ts:4'], symbol: 'pushRows', evidence: 'the long evidence', artifact: 'the run', harm: 'none', verdict: 'PLAUSIBLE' });
    const b = finding({ id: 'B-1', where: ['app/log.tsx:7'], symbol: 'save', evidence: 'other evidence', harm: 'data-loss', verdict: 'CONFIRMED' });
    const c = finding({ id: 'C-1', where: ['lib/utils.ts:2'], symbol: 'fmt' });
    const strip = ({ cls: _c, clsTitle: _t, ...rest }: Finding) => rest;
    // The edit abridges as the first run's did: a short where, no symbol, a stub for evidence.
    const edits = [{ id: 'A-1', merged_from: ['A-1', 'B-1'], cls: 'lost-save', clsTitle: 'Saves that go missing', title: 'Plain title', scenario: 'An owner saves.', fix: 'One check.', payoff: 3 as const, effort: 1 as const, where: ['lib/sync.ts:10'], evidence: 'Abridged; see source id.', harm: 'none' as const }];
    const out = rehydrate(edits, [a, b, c].map(strip));
    expect(out.map((f) => f.id)).toEqual(['A-1', 'C-1']);
    // The confirmed source leads the merge; every place survives; harm is the highest given.
    expect(out[0]).toMatchObject({ symbol: 'save', evidence: 'other evidence', verdict: 'CONFIRMED', harm: 'data-loss', cls: 'lost-save', title: 'Plain title', payoff: 3, effort: 1 });
    expect(out[0].where).toEqual(['app/log.tsx:7', 'lib/sync.ts:10', 'lib/db.ts:4']);
    // A source the synthesis never named is carried, unclassed, never dropped.
    expect(out[1]).toMatchObject({ id: 'C-1', symbol: 'fmt', cls: 'unclassed' });
    // Two findings of one class in one file keep their own fingerprints.
    const twins = rehydrate([{ id: 'A-1', cls: 'x' }, { id: 'D-1', cls: 'x' }], [a, { ...a, id: 'D-1', symbol: 'pullRows' }].map(strip));
    expect(new Set(twins.map(fingerprint)).size).toBe(2);
  });

  it('rejects a rewrite of code, never the word (the four the first run lost)', () => {
    const fixes = [
      "Add one test that every rewrite key still appears in the old report's output for some fixture.",
      'Rewrite the header to list the four real uses.',
      'One migration rewriting the 24 rules in the newer form and adding the index, with the privacy review.',
      'Rewrite the stale comment paragraphs.',
    ];
    expect(validate(fixes.map((fix, i) => finding({ id: `kept-${i}`, fix })), TREE).rejected).toEqual([]);
    const rewrites = ['Rewrite the sync engine.', 'Rebuild the whole report renderer as components.', 'Start over with a new queue.', 'Reimplement this module in SQL.'];
    expect(validate(rewrites.map((fix, i) => finding({ id: `out-${i}`, fix })), TREE).rejected).toHaveLength(rewrites.length);
  });

  it('reads a confirmation with no tool artifact as plausible', () => {
    const { ok, downgraded } = validate([finding({ id: 'agreed', artifact: '' }), finding({ id: 'proved' })], TREE);
    expect(ok.map((f) => [f.id, f.verdict])).toEqual([['agreed', 'PLAUSIBLE'], ['proved', 'CONFIRMED']]);
    expect(downgraded).toEqual(['agreed']);
  });

  it('files a finding nobody can put a person to under tidiness', () => {
    const r = rank([finding({ id: 'tidy', scenario: '', feltBy: 'pm', payoff: 3, effort: 1 })], [], TREE);
    expect(r.hygiene.map((f) => f.id)).toEqual(['tidy']);
    expect(r.fixNow).toEqual([]);
    expect(r.suggestions).toEqual([]);
  });
});

describe('the order is payoff over effort (PM, 2026-12-14)', () => {
  it('ranks no audience first: a cheap win for the PM leads a costly one for an owner', () => {
    const forPm = finding({ id: 'pm', feltBy: 'pm', payoff: 3, effort: 1 });
    const forOwner = finding({ id: 'owner', feltBy: 'owner', payoff: 3, effort: 2 });
    expect([forOwner, forPm].sort(compare).map((f) => f.id)).toEqual(['pm', 'owner']);
  });

  it('breaks a tie on what was reproduced, then measured, then the most changed file', () => {
    const base = { payoff: 2 as const, effort: 1 as const };
    const order = [
      finding({ ...base, id: 'cold', changeRank: undefined }),
      finding({ ...base, id: 'hot', changeRank: 1 }),
      finding({ ...base, id: 'measured', basis: 'measured', changeRank: 9 }),
      finding({ ...base, id: 'plausible', verdict: 'PLAUSIBLE', basis: 'measured', changeRank: 1 }),
    ].sort(compare);
    expect(order.map((f) => f.id)).toEqual(['measured', 'hot', 'cold', 'plausible']);
  });

  it('sorts into fix now, this quarter and do not worry by the ratio', () => {
    const r = rank([finding({ id: 'now', payoff: 2, effort: 1 }), finding({ id: 'quarter', payoff: 3, effort: 3 }), finding({ id: 'skip', payoff: 1, effort: 3 })], [], TREE);
    expect([r.fixNow, r.thisQuarter, r.dontWorry.map((d) => d.finding)].map((s) => s.map((f) => f.id))).toEqual([['now'], ['quarter'], ['skip']]);
  });

  it('leaves alone a cost to change in a file nobody is changing, and keeps what an owner feels', () => {
    const r = rank([finding({ id: 'cold-pm', feltBy: 'pm', payoff: 3, effort: 1, changeRank: undefined }), finding({ id: 'cold-owner', feltBy: 'owner', payoff: 3, effort: 1, changeRank: undefined })], [], TREE);
    expect(r.dontWorry.map((d) => d.finding.id)).toEqual(['cold-pm']);
    expect(r.fixNow.map((f) => f.id)).toEqual(['cold-owner']);
  });

  it('calls a file quiet by its commits, never by its absence from the top 25, and never a process file', () => {
    // Twenty commits in the window and outside the top 25: it is being changed.
    const busy = finding({ id: 'busy', feltBy: 'pm', payoff: 2, effort: 1, changeRank: undefined, recentRevs: 20 });
    const cold = finding({ id: 'cold', feltBy: 'pm', payoff: 2, effort: 1, changeRank: undefined, recentRevs: 2 });
    // A hook or a CI job costs every push, not an edit to it: no commits, and still ranked.
    const hook = finding({ id: 'hook', feltBy: 'pm', payoff: 2, effort: 1, where: ['.githooks/pre-push:12'], recentRevs: 0 });
    const r = rank([busy, cold, hook], [], new Set([...TREE, '.githooks/pre-push']));
    expect(r.fixNow.map((f) => f.id).sort()).toEqual(['busy', 'hook']);
    expect(r.dontWorry.map((d) => d.finding.id)).toEqual(['cold']);
  });
});

describe('harm leads, whatever its ratio and whoever checked it', () => {
  it('puts data loss first even when costly, plausible or unverified', () => {
    const r = rank(
      [
        finding({ id: 'cheap', payoff: 3, effort: 1 }),
        finding({ id: 'loss', harm: 'data-loss', payoff: 1, effort: 3, verdict: 'PLAUSIBLE' }),
        finding({ id: 'leak', harm: 'leak', verdict: 'UNVERIFIED', artifact: '' }),
      ],
      [],
      TREE,
    );
    expect(r.stakes.map((f) => f.id).sort()).toEqual(['leak', 'loss']);
    expect(r.unverified).toEqual([]);
  });

  it('suggests it as the PM\'s to rule, even when the words name nothing kept', () => {
    const r = rank([finding({ id: 'loss', harm: 'data-loss', cls: 'lost-write', title: 'A write that vanishes', scenario: 'An entry disappears.', fix: 'Await the call.', where: ['lib/utils.ts:5'], verdict: 'PLAUSIBLE' })], [], TREE);
    expect(r.suggestions).toHaveLength(1);
    expect(r.suggestions[0]).toMatchObject({ section: 'stakes', state: 'Todo', priority: 2 });
    expect(r.suggestions[0].kept).not.toBe('none');
  });

  it('never lets a refuted finding onto the page or into an issue', () => {
    const r = rank([finding({ id: 'gone', harm: 'data-loss', verdict: 'REFUTED' })], [], TREE);
    expect(r.refuted.map((f) => f.id)).toEqual(['gone']);
    expect([...r.stakes, ...r.fixNow, ...r.thisQuarter]).toEqual([]);
    expect(r.suggestions).toEqual([]);
  });
});

describe('suggested issues', () => {
  it('files a class, never an instance, and only what a refuter reproduced', () => {
    const r = rank(
      [
        finding({ id: 'a', cls: 'swallowed', clsTitle: 'Failed saves that tell nobody', payoff: 3, effort: 1 }),
        finding({ id: 'b', cls: 'swallowed', clsTitle: 'Failed saves that tell nobody', where: ['lib/db.ts:40'], payoff: 2, effort: 1 }),
        finding({ id: 'c', cls: 'guess', verdict: 'PLAUSIBLE', payoff: 3, effort: 1 }),
        finding({ id: 'd', cls: 'unchecked', verdict: 'UNVERIFIED', artifact: '', payoff: 3, effort: 1 }),
      ],
      [],
      TREE,
    );
    expect(r.suggestions.map((s) => [s.cls, s.instances.map((f) => f.id), s.state])).toEqual([['swallowed', ['a', 'b'], 'Backlog']]);
    expect(r.unverified.map((f) => f.id)).toEqual(['d']);
  });

  it('marks a schema fix as the PM\'s through the one kept list', () => {
    const r = rank([finding({ cls: 'missing-index', clsTitle: 'A slow query with no index', where: ['supabase/migrations/001_schema.sql:12'], fix: 'Add an index in a new migration.', payoff: 3, effort: 1 })], [], TREE);
    expect(r.suggestions[0].kept).toBe('stakes');
  });
});

describe('the ledger', () => {
  const f = finding({ id: 'seen', cls: 'swallowed', where: ['lib/sync.ts:10'], symbol: 'flush', payoff: 3, effort: 1 });
  const entry = (status: LedgerEntry['status']): LedgerEntry => ({ fp: fingerprint(f), status, issue: 'CUL-9999', note: 'The caller retries.', date: '2026-12-20' });

  it('fingerprints the class, file and symbol, never the line', () => {
    expect(fingerprint({ ...f, where: ['lib/sync.ts:999'] })).toBe(fingerprint(f));
    expect(fingerprint({ ...f, where: ['lib/db.ts:10'] })).not.toBe(fingerprint(f));
  });

  it.each(['fine', 'wontfix', 'filed'] as const)('carries what was ruled %s and does not raise it again', (status) => {
    const r = rank([{ ...f }], [entry(status)], TREE);
    expect(r.carried.map((c) => c.finding.id)).toEqual(['seen']);
    expect([...r.fixNow, ...r.stakes]).toEqual([]);
    expect(r.suggestions).toEqual([]);
  });

  it('says so, and raises it, when something the ledger calls fixed comes back', () => {
    const r = rank([{ ...f }], [entry('fixed')], TREE);
    expect(r.regressed.map((c) => c.finding.id)).toEqual(['seen']);
    expect(r.fixNow.map((x) => x.id)).toEqual(['seen']);
  });
});

describe('the page', () => {
  const vitals: Vitals = { date: '2026-12-14', sha: 'abc1234', sourceLines: 1000, testLines: 900, sourceFiles: 10, testFiles: 9, filesOver1000: 2, largestFile: 'lib/sync.ts', largestLines: 6434, migrations: 131, dependencies: 41, anyCasts: 8, emptyCatches: 3, discardedPromises: 63, consoleCalls: 900, unusedFiles: 4, unusedExports: 1500, duplicationPct: 0.4, hookDependencyWarnings: 42, importCycles: 0, productionVulnerabilities: 19, ciMinutes: 8.3, advisorFindings: null };
  const facts: RunFacts = { date: '2026-12-14', sha: 'abc1234', depth: 'full', lenses: ['hot', 'rel'], agents: 9, notMeasured: ['slow tests'], droppedLenses: [], held: ['Reliability: tried a kill mid flush in lib/sync.ts:200; the queue replays.'] };

  it('prints a tool that did not run as not measured, never as zero', () => {
    const row = vitalsTable(vitals).split('\n').find((l) => l.includes('Supabase advisor'));
    expect(row).toBe('| Supabase advisor findings | not measured |');
  });

  // CUL-3193: Jest's --json output carries startTime and endTime and no perfStats, so the
  // first real pack listed every suite at 0s: a zero that read as a measurement.
  it('times a suite from the fields Jest writes, and says nothing when there are none', () => {
    expect(suiteSeconds({ startTime: 1_000, endTime: 5_250 })).toBe(4.3);
    expect(suiteSeconds({ perfStats: { runtime: 1_940 } })).toBe(1.9);
    expect(suiteSeconds({})).toBeNull();
  });

  it('prints each number beside the last run, with the change', () => {
    const table = vitalsTable({ ...vitals, sourceLines: 1100, emptyCatches: 1 }, vitals);
    expect(table).toContain('| Source lines | 1,100 | 1,000 | +100 |');
    expect(table).toContain('| Empty catch blocks | 1 | 3 | −2 |');
    expect(table).toContain('| Migrations | 131 | 131 | same |');
    expect(table).toContain('| Supabase advisor findings | not measured | not measured |  |');
  });

  const SECTIONS = ['## Needs your ruling', '## Fix now', '## Fix this quarter', '## Do not worry about it', '## Looked bad, is fine', '## The numbers', '## Suggested issues', '## Appendix'];

  it('keeps every section, in order, on an empty run', () => {
    const page = renderPage(rank([], [], TREE), vitals, { ...facts, held: [] });
    const at = SECTIONS.map((s) => page.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(page).toContain('Treat that as a gap in the run');
    expect(page).toContain('Not measured this run: slow tests.');
  });

  it('leads with at most the cap, names the rest, counts what tidiness it cut, and files nothing', () => {
    const many = Array.from({ length: LEAD_CAP + 2 }, (_, i) => finding({ id: `L-${i}`, title: `Lead ${i}`, cls: `c${i}`, payoff: 3, effort: 1 }));
    const tidy = Array.from({ length: HYGIENE_CAP + 3 }, (_, i) => finding({ id: `H-${i}`, scenario: '' }));
    const page = renderPage(rank([...many, ...tidy], [], TREE), vitals, facts);
    const fixNow = page.slice(page.indexOf('## Fix now'), page.indexOf('## Fix this quarter'));
    expect(fixNow.match(/^- \*\*/gm)).toHaveLength(LEAD_CAP);
    expect(fixNow).toContain('Also worth it, 2 more:');
    expect(page).toContain(`(${HYGIENE_CAP} shown, 3 more cut)`);
    expect(page).toContain('Nothing below is filed.');
    expect(page).toContain('Reliability: tried a kill mid flush');
    // The PM reads this page: no em dash anywhere in it.
    expect(page).not.toContain('—');
  });

  // CUL-3193: the first baseline put 53 findings in this band and 249 held lines on the
  // page, which ran to 850 lines. Only the stakes section is never capped.
  it('caps every band but the stakes, and counts what it cut', () => {
    const quarter = Array.from({ length: LEAD_CAP + 4 }, (_, i) => finding({ id: `Q-${i}`, title: `Quarter ${i}`, cls: `q${i}`, payoff: 2, effort: 2 }));
    const stakes = Array.from({ length: LEAD_CAP + 3 }, (_, i) => finding({ id: `S-${i}`, title: `Stake ${i}`, cls: i % 2 ? 'odd' : 'even', clsTitle: i % 2 ? 'Odd ones' : 'Even ones', harm: 'data-loss' }));
    const held = ['Reliability: a', 'Reliability: b', 'Reliability: c', 'Reliability: d', `Structure: ${'long words '.repeat(60)}`];
    const page = renderPage(rank([...quarter, ...stakes], [], TREE), vitals, { ...facts, held });
    const band = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to));
    const inQuarter = band('## Fix this quarter', '## Do not worry');
    expect(inQuarter.match(/^- \*\*/gm)).toHaveLength(LEAD_CAP);
    expect(inQuarter).toContain('Also in this band, 4 more:');
    const inStakes = band('## Needs your ruling', '## Fix now');
    expect(inStakes.match(/^- \*\*/gm)).toHaveLength(LEAD_CAP + 3);
    expect(inStakes.match(/^### .+ \(\d+\)$/gm)).toEqual(['### Even ones (4)', '### Odd ones (4)']);
    const inHeld = band('## Looked bad, is fine', '## The numbers');
    expect(inHeld.match(/^- /gm)).toHaveLength(HELD_PER_LENS + 1);
    expect(inHeld).toContain('2 more attempts that held, each in full, in `docs/audits/2026-12-checkup-detail.md`.');
    expect(Math.max(...inHeld.split('\n').map((l) => l.length))).toBeLessThanOrEqual(HELD_CHARS + 3);
  });

  it('lists every suggestion in one table, and says why one is kept in two reasons, not twelve', () => {
    const r = rank([finding({ id: 'A', cls: 'a', clsTitle: 'Class A', payoff: 3, effort: 1 }), finding({ id: 'B', cls: 'b', clsTitle: 'Class B', harm: 'leak' })], [], TREE);
    expect(suggestionIndex(r.suggestions).split('\n').slice(2)).toEqual(['| 1 | Class B | High | 1 |', '| 2 | Class A | Medium | 1 |']);
    const block = suggestionBlock({ ...r.suggestions[0], kept: 'stakes', keptWhy: ['stakes: one', 'stakes: two', 'taste: three'] }, 1);
    expect(block).toContain('**Yours to rule before work starts** (stakes: one; stakes: two).');
  });

  it('keeps every word in the detail file: each finding once, the cut tidiness, every held line', () => {
    const tidy = Array.from({ length: HYGIENE_CAP + 2 }, (_, i) => finding({ id: `H-${i}`, scenario: '' }));
    const r = rank([finding({ id: 'S-1', harm: 'leak', evidence: 'EVIDENCE-OF-S1', artifact: 'grep PROOF-OF-S1', refuter_why: 'Holds, but the count is two, not three.', where: ['lib/sync.ts:10', 'lib/db.ts:20'] }), ...tidy], [], TREE);
    expect(r.hygieneRest).toHaveLength(2);
    const detail = renderDetail(r, { ...facts, held: ['Reliability: one', 'Reliability: two', 'Reliability: three'] });
    for (const f of [...tidy, { id: 'S-1' }]) expect(detail.split(`### ${f.id} · `)).toHaveLength(2);
    for (const word of ['EVIDENCE-OF-S1', 'grep PROOF-OF-S1', '`lib/sync.ts:10`, `lib/db.ts:20`', 'needs a ruling · reproduced · harm leak', '**The refuter said:** Holds, but the count is two, not three.', '- Reliability: three']) expect(detail).toContain(word);
    expect(detail).not.toContain('—');
  });
});

// ── The orchestration, run against a fake agent ───────────────────────────────────

const WORKFLOW = fs.readFileSync(path.resolve(__dirname, '..', '..', '.claude', 'workflows', 'codebase-audit.js'), 'utf8');
const META_END = WORKFLOW.indexOf('\n}\n') + 3;
const meta = new Function(`return ${WORKFLOW.slice(WORKFLOW.indexOf('{'), META_END)}`)() as { phases: { title: string }[] };
// Built from text at run time: babel would compile an `async` in this file away, and the
// script's top level `await` and `return` need a real async function around them.
const body = new Function(`return async function (args, agent, parallel, pipeline, phase, log) {${WORKFLOW.slice(META_END)}\n}`)() as (...a: unknown[]) => Promise<Record<string, unknown>>;

type Call = { prompt: string; label: string; phase: string };
type Fake = { skipVerdictFor?: string; refuterHarm?: string; gaps?: number };

const SECRET = { evidence: 'EVIDENCE-SENTINEL', scenario: 'SCENARIO-SENTINEL', fix: 'FIX-SENTINEL' };

async function run(args: Record<string, unknown>, fake: Fake = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const phases: string[] = [];
  const idsIn = (prompt: string) => [...prompt.slice(prompt.lastIndexOf('(JSON):')).matchAll(/"id": "([^"]+)"/g)].map((m) => m[1]);
  const agent = async (prompt: string, opts: { label: string; phase: string }) => {
    calls.push({ prompt, label: opts.label, phase: opts.phase });
    const [kind, key, slice] = opts.label.split(':');
    if (kind === 'read' || kind === 'followup') {
      const id = `${key}-${slice}${kind === 'followup' ? 'F' : ''}`;
      return { findings: [{ id, title: `Finding ${id}`, where: ['lib/sync.ts:10'], claim: `Claim ${id}`, ...SECRET, feltBy: 'owner', harm: key === 'rel' ? 'data-loss' : 'none', payoff: 2, effort: 1, basis: 'read', fixRisk: 'low' }], held: [`held by ${id}`], files_read: ['lib/sync.ts'] };
    }
    if (kind === 'refute') return { results: idsIn(prompt).filter((id) => id !== fake.skipVerdictFor).map((id) => ({ id, verdict: 'CONFIRMED', artifact: `grep ${id}`, why: 'reproduced', harm: fake.refuterHarm ?? 'none' })) };
    if (kind === 'completeness-critic') return { gaps: Array.from({ length: fake.gaps ?? 0 }, (_, i) => ({ what: `gap ${i}`, why_it_matters: 'it matters', lens: 'hot', files: ['lib/db.ts'], question: 'what?' })) };
    // synthesize / final-synthesis: hand back every finding it was given, classed.
    const given = JSON.parse(prompt.slice(prompt.lastIndexOf('(JSON):') + 7)) as Record<string, unknown>[];
    const FU = 'THE FOLLOW-UP FINDINGS, WITH VERDICTS (JSON):';
    const folded = kind === 'final-synthesis' ? (JSON.parse(prompt.slice(prompt.indexOf(FU) + FU.length, prompt.lastIndexOf('THE FINDINGS (JSON):'))) as Record<string, unknown>[]) : [];
    return { findings: [...given, ...folded].map((f) => ({ ...f, cls: 'k', clsTitle: 'K', artifact: f.artifact ?? '', merged_from: [] })), conflicts: [], one_thing: 'One thing.' };
  };
  const parallel = (thunks: (() => Promise<unknown>)[]) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const pipeline = (items: unknown[], ...stages: ((prev: unknown, item: unknown, i: number) => unknown)[]) =>
    Promise.all(items.map(async (item, i) => {
      let prev: unknown = item;
      for (const stage of stages) prev = await stage(prev, item, i);
      return prev;
    }));
  const result = await body(args, agent, parallel, pipeline, (t: string) => phases.push(t), (m: string) => logs.push(m));
  return { result, calls, logs, phases };
}

const ARGS = { issue: 'CUL-3187', date: '2026-12-14', scratch: '/tmp/s', pack: '/tmp/s/pack', lenses: [{ key: 'hot', slices: [['lib/sync.ts'], ['lib/db.ts']] }, { key: 'rel', slices: [['lib/sync.ts']] }, { key: 'dead' }] };
const findingsOf = (r: Record<string, unknown>) => (r.final as { findings: (Finding & { reader_harm?: string })[] }).findings;

describe('the workflow', () => {
  it('names every phase it runs in its meta block', async () => {
    const { phases, calls } = await run({ ...ARGS, depth: 'full' }, { gaps: 1 });
    const titles = meta.phases.map((p) => p.title);
    expect(phases.every((p) => titles.includes(p))).toBe(true);
    expect(calls.every((c) => titles.includes(c.phase))).toBe(true);
  });

  it('refuses to run without its pack', async () => {
    await expect(run({ ...ARGS, pack: undefined })).rejects.toThrow(/needs issue, date, scratch, pack/);
  });

  it('hands the refuter the claim and the place, never the reader\'s evidence, scenario or fix', async () => {
    for (const depth of ['light', 'full']) {
      const { calls } = await run({ ...ARGS, depth }, { gaps: 1 });
      const refuters = calls.filter((c) => c.label.startsWith('refute:'));
      expect(refuters.length).toBeGreaterThan(0);
      for (const r of refuters) {
        expect(r.prompt).toContain('Claim ');
        for (const secret of Object.values(SECRET)) expect(r.prompt).not.toContain(secret);
      }
    }
  });

  it('runs one reader per slice, and one refuter over every claim at light depth', async () => {
    const { calls, result } = await run({ ...ARGS, depth: 'light' });
    expect(calls.map((c) => c.label).sort()).toEqual(['read:dead:1', 'read:hot:1', 'read:hot:2', 'read:rel:1', 'refute:all', 'synthesize']);
    expect(result.agents).toBe(calls.length);
  });

  it('reads a finding the refuter skipped as unverified', async () => {
    const { result } = await run({ ...ARGS, depth: 'light' }, { skipVerdictFor: 'hot-2' });
    expect(findingsOf(result).map((f) => [f.id, f.verdict])).toEqual(expect.arrayContaining([['hot-2', 'UNVERIFIED'], ['hot-1', 'CONFIRMED']]));
  });

  it('keeps a reader\'s harm when the refuter says none, and takes a harm the refuter adds', async () => {
    const kept = findingsOf((await run({ ...ARGS, depth: 'light' }, { refuterHarm: 'none' })).result);
    expect(kept.find((f) => f.id === 'rel-1')).toMatchObject({ harm: 'data-loss', reader_harm: 'data-loss' });
    const added = findingsOf((await run({ ...ARGS, depth: 'light' }, { refuterHarm: 'leak' })).result);
    expect(added.find((f) => f.id === 'hot-1')?.harm).toBe('leak');
  });

  it('logs a slice file its reader never opened', async () => {
    const { logs, result } = await run({ ...ARGS, depth: 'light' });
    expect(result.unread).toEqual(['hot: lib/db.ts']);
    expect(logs.join('\n')).toContain('hot: lib/db.ts');
  });

  it('at full depth refutes each lens, follows at most four gaps, refutes those too, and counts its agents', async () => {
    const { calls, logs, result } = await run({ ...ARGS, depth: 'full' }, { gaps: 6 });
    const labels = calls.map((c) => c.label);
    expect(labels.filter((l) => l.startsWith('refute:')).sort()).toEqual(['refute:dead', 'refute:followups', 'refute:hot', 'refute:rel']);
    expect(labels.filter((l) => l.startsWith('followup:'))).toHaveLength(4);
    expect(logs.join('\n')).toContain('Critic raised 6 gaps; following up the first 4');
    expect(labels).toContain('final-synthesis');
    expect(findingsOf(result).some((f) => f.id.endsWith('F'))).toBe(true);
    expect(result.agents).toBe(calls.length);
    expect((result.held as string[]).length).toBe(4 + 4);
  });

  it('skips the final pass when the critic finds nothing, and still counts right', async () => {
    const { calls, result } = await run({ ...ARGS, depth: 'full' }, { gaps: 0 });
    expect(calls.map((c) => c.label)).not.toContain('final-synthesis');
    expect(result.agents).toBe(calls.length);
  });
});
