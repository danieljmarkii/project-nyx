// The kickoff (CUL-2888, rebuilt for CUL-3367 R6), on a fixture project and on three real
// pages: what the project needs from the PM, which notes dispatch finishes first, and the one
// offer a typed `go project` answers. How it names a row held by a claim, a file or a turn is in
// board.test.ts, beside the Board and the update, which say the same.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { offerBlock, readOffer, type OfferInput } from './offer.ts';
import { gateOf, planDispatch, type PlanInput, type QueueItem, type SessionBucket } from './plan.ts';
import { kickoff, readout, renderKickoff } from './preflight.ts';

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
const PATH = ['01', '02', '03', '04', '05', '07']; // 06 is off it
const merged = (n: number, row: string) => ({ number: n, title: `Fixture go PR-${row}: x`, state: 'merged' as const, headRef: `claude/fixture-go-pr${row}-11280000`, createdAt: NOW, mergedAt: NOW });
const open = (n: number, row: string) => ({ ...merged(n, row), state: 'open' as const, mergedAt: undefined });
// The page with these rows' After cells rewritten.
const withAfter = (cells: Record<string, string>, page = PAGE) =>
  Object.entries(cells).reduce((p, [row, cell]) => p.replace(new RegExp(`^(\\| ${row} \\|[^|]*\\|[^|]*\\|)[^|]*`, 'm'), (_m, head: string) => `${head} ${cell} `), page);
const order = (rules: string, page = PAGE) => page.replace('**Critical path:**', `## Never at the same time\n\n* ${rules}\n\n**Critical path:**`);
const done = (line: string, page = PAGE) => page.replace(/^Done means \(rows\):.*$/m, line);
// What Linear says of some of the issues.
const filed = (over: Record<string, Partial<PlanInput['issues'][string]>>): Partial<PlanInput> => ({
  issues: { ...facts().issues, ...Object.fromEntries(Object.entries(over).map(([id, f]) => [id, { id, state: 'Todo', labels: [], ...f }])) },
});
const launched = (row: string, session: string) => ({ project: 'Fixture go', row, issue: `CUL-90${row}`, session, branch: `claude/fixture-go-pr${row}-11270000`, at: '2026-11-27T00:00:00Z' });

describe('the kickoff on the fixture project', () => {
  const k = kicked();

  it('offers every row on the Done means path, the ones that need the PM later included', () => {
    expect(k.offered).toEqual(PATH);
    expect(k.offer.rows[0]).toEqual({ row: '01', what: 'The first printer' });
  });

  it('says which rows come back, and for what', () => {
    expect(k.offer.comesBack).toEqual([{ what: 'A database change (your go on its plan, then "apply 150")', rows: ['04'] }]);
    expect(k.migrations).toEqual([{ row: '04', issue: 'CUL-9004', applies: ['"apply 150"'] }]);
  });

  // A kept row asks nothing before the kickoff (A12, CUL-2997): a fork its plan finds stops it.
  it('asks no question for a kept row', () => {
    expect(k.plan.verdicts.find((v) => v.row === '03')!.gate.kept).toBe('stakes');
    expect(k.asks).toEqual([]);
  });

  it('gives a note that is not finished to dispatch, and still offers its row', () => {
    expect(k.unready).toEqual([{ row: '05', why: ['no `Done when` line in its build note'] }]);
    expect(k.offer.notYet).toEqual(['05']);
    // 05 and 07 share a file with no order between them: the planner starts one, then the other.
    expect(k.why('07')).toEqual([]);
  });

  it('prints what the project needs and its forecast, then an offer that reads back as the rows it lists, last', () => {
    const block = offerBlock(k.offer);
    expect(k.text.split('\n')).toEqual([
      'Database changes, in order: PR-04 ("apply 150")',
      'To finish on the page, each from its own issue, before its row can start (yours, never a question for the PM):',
      ' PR-05 — no `Done when` line in its build note',
      'Forecast: 6 rows · 3 typed inputs (go project, 0 to settle first, then PR-01 0 · PR-02 0 · PR-03 0 · PR-04 2 · PR-05 0 · PR-07 0)',
      'The offer. Print it whole and unchanged as the last thing in your message, with nothing after it:',
      '--- offer ---',
      ...block,
      '--- end offer ---',
    ]);
    expect(readOffer(block.join('\n'))).toEqual({ project: '0a1b2c3d4e5f', alias: 'Fixture go', rows: k.offer.rows, asks: [], last: true });
  });

  it('forecasts the merge of a file production runs, which the PM makes', () => {
    const shared = PAGE.replace('Builds `scripts/dispatch/fixtureB.ts`.', 'Edits `lib/fixtureShared.ts`.');
    const asks = (productionLib?: string[]) => kicked({}, shared, { productionLib }).forecast.perRow['02'];
    expect([asks(), asks(['lib/fixtureShared.ts'])]).toEqual([0, 1]);
  });

  it('a row that merged, or one already going, is not offered again', () => {
    expect(kicked({ prs: [merged(901, '01')] }).offered).toEqual(['02', '03', '04', '05', '07']);
    expect(kicked({ prs: [open(902, '02')] }).offered).toEqual(['01', '03', '04', '05', '07']);
  });

  const ALL = PATH.map((r, i) => merged(910 + i, r));
  const alone = (rows: string[]) => `every row left on the Done means path needs its own word (${rows.map((r) => `"go ${r}"`).join(', ')}): the PM took it out, or its merge was undone.`;
  it.each<[string, string, Partial<PlanInput>, string, Opts?]>([
    ['a page with no Done means line', 'the page has no Done means (rows): line, so nothing says which rows the project is (Unblock kind g).', {}, done('')],
    ['a page whose line names its rows in words', 'the page\'s Done means (rows): line names no row waiting to start, and part of it was not read ("every row but the tidy"): rewrite it as row numbers alone.', {}, done('Done means (rows): every row but the tidy')],
    ['a project whose rows have all merged', 'no row on the Done means path is waiting to start.', { prs: ALL }, PAGE],
    ['facts with no link to the project', 'the facts carry no `project.url` (get_project returns it), so a go could not be tied to this project.', { project: { ...facts().project, url: undefined } }, PAGE],
    // It said no row was waiting to start, which was not so.
    ['a project whose rows the PM took out', alone(PATH), {}, PAGE, { out: PATH }],
    ['a project whose last merge was undone', alone(['07']), { prs: ALL, rollbacks: [{ pr: 915 }] }, PAGE],
    ['a project whose last row is closed with nothing merged', 'what is left on the Done means path is closed (PR-07: CUL-9007 is Done with nothing merged), so put its line on the page right first.', { prs: ALL.slice(0, 5), ...filed({ 'CUL-9007': { state: 'Done' } }) }, PAGE],
    ['one with two such, beside one the PM took out', 'what is left on the Done means path is closed (PR-05: CUL-9005 is Done with nothing merged, PR-07: CUL-9007 is Done with nothing merged), so put those lines on the page right first.', { prs: ALL.slice(0, 3), ...filed({ 'CUL-9005': { state: 'Done' }, 'CUL-9007': { state: 'Done' } }) }, PAGE, { out: ['04'] }],
  ])('%s has no offer, and says why', (_what, why, over, page, opts = {}) => {
    const { text, offered } = kicked(over, page, opts);
    expect(text.split('\n').at(-1)).toBe(`No offer: ${why}`);
    expect(text).not.toContain('--- offer ---');
    // With no row to start there is nothing else to say, and no forecast of none.
    if (!offered.length) expect(text).toBe(`No offer: ${why}`);
  });

  // The list is the one thing the PM answers, so it goes out only when it is right.
  it('has no offer while a fact is unread or a message unsettled, and still says what the project needs', () => {
    const lines = renderKickoff(k, k.plan, ['CUL-9001 was not read']).split('\n');
    expect(lines[0]).toBe('Database changes, in order: PR-04 ("apply 150")');
    expect(lines.at(-1)).toBe('No offer: what is not read or not settled above comes first. Then run plan again.');
  });

  // Dispatch rewords such a line itself, so it is no reason to keep the offer from the PM.
  it.each([
    ['a line about order', order('PR-02 before PR-03, unless the wording changes'), 'one line of the page about order, with the same meaning, so it can follow it.'],
    ['two of them and a finish line', order('PR-02 before PR-03, unless the wording changes\n* PR-05 waits for the tidy', done('Done means (rows): 01, 02, 03, 04, 05, 07 and the wording')), '3 lines of the page about order, with the same meaning, so it can follow them.'],
  ])('offers a page with %s that nobody can read yet, and says dispatch rewords it', (_what, page, words) => {
    const { text, offered } = kicked({}, page);
    expect(offered).toEqual(PATH);
    expect(text).toContain(`\nDispatch first rewords ${words} That needs nothing from you.\n`);
  });

  // The 30 question limit holds back one thing now: starting a new project (R6).
  it('says the queue is over its limit before a project starts, and not after', () => {
    const pmQueue: QueueItem[] = Array.from({ length: 31 }, (_, i) => ({ id: `CUL-${9100 + i}`, labels: ['Waiting on PM'] }));
    expect(kicked({ pmQueue }).text).toMatch(/Your queue holds 31 questions, past its limit of 30, so answering some first is the better order\. "go project" still starts it\./);
    expect(kicked({ pmQueue }, PAGE, { started: true }).text).not.toMatch(/Your queue/);
    expect(kicked({ pmQueue: pmQueue.slice(1) }).text).not.toMatch(/Your queue/);
  });
});

// What only the PM can settle before a row starts. The page holds the answer: dispatch marks the
// question ` ✓` in After, and it leaves this list and frees its rows in the same read.
describe('the questions', () => {
  // Record keeps three questions on one issue. Keyed by the issue, they read as one, that one
  // read as answered ("Q-3 ruled"), and four rows hung on it (2026-12-24).
  const THREE = withAfter({ '02': 'PR-01, Q-1 ruled (CUL-3323)', '03': 'PR-01, Q-2 ruled (CUL-3323)', '04': 'PR-01, Q-3 ruled (CUL-3323)', '05': 'PR-02, Q-3 ruled (CUL-3323)' });

  it('three on one issue are three, each with its own rows, and none reads as answered', () => {
    const k = kicked({}, THREE);
    expect(k.asks).toEqual([
      { key: 'CUL-3323 Q-1', text: 'Q-1 (CUL-3323)', rows: ['02'] },
      { key: 'CUL-3323 Q-2', text: 'Q-2 (CUL-3323)', rows: ['03'] },
      { key: 'CUL-3323 Q-3', text: 'Q-3 (CUL-3323)', rows: ['04', '05'] },
    ]);
    expect(k.text.split('\n').slice(0, 4)).toEqual([
      'Waiting on the PM before their rows can start (write each question as a decision brief, from its issue):',
      ' Q-1 (CUL-3323) · holds PR-02',
      ' Q-2 (CUL-3323) · holds PR-03',
      ' Q-3 (CUL-3323) · holds PR-04, PR-05',
    ]);
    expect(k.text).toContain('(go project, 3 to settle first, then ');
    expect(k.forecast.inputs).toBe(1 + 3 + 2);
    // Said once: what waits for an answer is not named again as held.
    expect(k.text).not.toContain('Also held');
    // On the offer too, which still lists their rows. A blank line under their heading ended the
    // list for the reader, and `go project, Q-1: a` was then no go at all.
    expect(k.offer.waitsOn).toEqual(k.asks.map((a) => ({ what: a.text, rows: a.rows })));
    expect(k.offered).toEqual(PATH);
    expect(readOffer(offerBlock(k.offer).join('\n'))!.asks).toEqual(['Q-1', 'CUL-3323', 'Q-2', 'Q-3']);
  });

  it('an answer on the page frees its own rows, with no second word, and no other question\'s', () => {
    const answered = THREE.replace('Q-2 ruled (CUL-3323)', 'Q-2 ruled (CUL-3323) ✓');
    const ready = (page: string) => kicked({ prs: [merged(901, '01'), merged(902, '02')] }, page).plan.verdicts.filter((v) => v.ready).map((v) => v.row);
    expect(kicked({}, answered).asks.map((a) => a.key)).toEqual(['CUL-3323 Q-1', 'CUL-3323 Q-3']);
    expect(ready(THREE)).toEqual(['06', '07']);
    expect(ready(answered)).toEqual(['03', '06', '07']);
  });

  it.each([
    ['a ruling on PMD-7', 'PMD-7'],
    ['PMD-7 ruled', 'PMD-7'],
    ['the ruling on the second clinical sheet', 'the second clinical sheet'],
    ['your yes on the wording', 'your yes on the wording'],
    ['Q-1 ruled (CUL-3323), a ruling on Q-1 (CUL-3323)', 'Q-1 (CUL-3323)'],
    // Two that name them in other words, and say "ruled" all the same.
    ['a ruling on your export', 'your export'],
    ['**Q-2 ruled**', 'Q-2'],
    // No rule reads these two, so their rows waited for ever and nobody was told. Each names the PM.
    ["two weeks of the PM's use", "two weeks of the PM's use"],
    ['PM sign-off', 'PM sign-off'],
  ])('After "%s" asks the PM for "%s"', (item, text) => {
    const k = kicked(filed({ 'CUL-3323': {} }), withAfter({ '02': `PR-01, ${item}` }));
    expect(k.offer.waitsOn).toEqual([{ what: text, rows: ['02'] }]);
    expect([k.why('02'), k.plan.settle, k.offer.notYet]).toEqual([[], [], ['05']]);
  });

  it.each(['the data export project', "PR-01's flag live", 'Lane B'])('After "%s" is dispatch\'s to name on the page, never a question', (item) => {
    const k = kicked({}, withAfter({ '02': `PR-01, ${item}` }));
    expect(k.asks).toEqual([]);
    expect(k.plan.settle).toEqual([{ row: '02', what: `its After says "${item}", which nothing here can see end: name the \`PR-NN\` or \`CUL-NNN merged\` that ends it` }]);
    // The command prints that list above the kickoff, under its own heading.
    expect([k.why('02'), k.offer.notYet]).toEqual([[], ['02', '05']]);
    expect(k.text).not.toContain('Also held');
    // Of a row the go does not start, the list says nothing.
    const off = kicked({}, withAfter({ '06': item }));
    expect([off.plan.settle.map((s) => s.row), off.offer.notYet]).toEqual([['06'], ['05']]);
  });

  it.each(['before the 1.2.0 cut', 'live only after 1.2.0'])('After "%s" waits for a release, which is named beside the list and asked of nobody', (item) => {
    const k = kicked({}, withAfter({ '02': `PR-01, ${item}` }));
    expect([k.offer.outside, k.asks, k.offer.notYet]).toEqual([[{ what: item, rows: ['02'] }], [], ['05']]);
  });

  // The PM answered on the issue, and only the page still asks.
  it('a question whose issue is Done is dispatch\'s to tick: not asked again, and no wait for something else', () => {
    const k = kicked(filed({ 'CUL-9100': { state: 'Done' } }), withAfter({ '02': 'PR-01, Q-1 ruled (CUL-9100)' }));
    expect({ asks: k.asks, outside: k.offer.outside, notYet: k.offer.notYet, notes: k.unready.map((u) => u.row) }).toEqual({ asks: [], outside: [], notYet: ['02', '05'], notes: ['05'] });
    expect(k.text).not.toContain('Q-1');
  });

  // Five of the nine rows on Siri's page wait on a bare row number.
  it.each(['01', 'PMD-7 ✓ (ruled 9/28)', 'ruled (a) 2026-10-04'])('After "%s" is neither, and nothing is said of it', (item) => {
    const k = kicked({}, withAfter({ '02': `PR-01, ${item}` }));
    expect([k.asks, k.why('02'), k.offer.outside]).toEqual([[], [], []]);
  });

  it('an issue that waits for the PM is asked by its id, once for all it holds; another project\'s is only named', () => {
    const issues = facts().issues;
    issues['CUL-9004'] = { ...issues['CUL-9004'], labels: ['Waiting on PM'] };
    const blocked = (id: string, by: string, waitingOnPm: boolean) => (issues[id] = { ...issues[id], blockedBy: [{ id: by, open: true, waitingOnPm }] });
    blocked('CUL-9002', 'CUL-9500', true);
    blocked('CUL-9003', 'CUL-9500', true);
    blocked('CUL-9007', 'CUL-9501', false);
    const k = kicked({ issues });
    expect(k.asks.map((a) => [a.text, a.rows])).toEqual([['CUL-9500', ['02', '03']], ['your answer on CUL-9004', ['04']]]);
    expect(k.offer.outside).toEqual([{ what: 'CUL-9501 (blocks CUL-9007)', rows: ['07'] }]);
    expect(k.forecast.inputs).toBe(1 + 2 + 2); // each answer once, then PR-04's go and its apply
  });

  // Each was asked and counted: 8 of the 41 questions on the real pages held no other row.
  describe('a row the go does not start asks for nothing, and dispatch finishes nothing for it', () => {
    // PR-05 waits on a question, has no Done when, and changes the database.
    const page = withAfter({ '05': 'PR-02, Q-1 ruled (CUL-3323)' }, PAGE.replace('Builds `scripts/dispatch/fixtureC.ts`.', 'Migration `supabase/migrations/151_third.sql`.'));
    const needs = (k: ReturnType<typeof kick>) => ({ asks: k.asks.map((a) => a.text), notes: k.unready.map((u) => u.row), changes: k.migrations.map((m) => m.row), rows: Object.keys(k.forecast.perRow), inputs: k.forecast.inputs });

    it('though it does before it starts', () => {
      expect(needs(kicked({}, page))).toEqual({ asks: ['Q-1 (CUL-3323)'], notes: ['05'], changes: ['04', '05'], rows: PATH, inputs: 1 + 1 + 2 + 2 });
    });

    it.each<[string, Partial<PlanInput>, string, Opts]>([
      ['one whose session runs', { launches: [launched('05', 's5')], sessions: { s5: 'working' } }, page, {}],
      ['one in review', { prs: [open(905, '05')] }, page, {}],
      ['one off the path', {}, done('Done means (rows): 01, 02, 03, 04, 07', page), {}],
      ['one the PM took out', {}, page, { out: ['05'] }],
      ['one whose merge was undone', { prs: [merged(905, '05')], rollbacks: [{ pr: 905 }] }, page, {}],
    ])('%s', (_what, over, on, opts) => {
      const k = kicked(over, on, opts);
      expect(needs(k)).toEqual({ asks: [], notes: [], changes: ['04'], rows: ['01', '02', '03', '04', '07'], inputs: 1 + 2 });
      expect(k.text).not.toContain('Q-1');
    });

    // It is on the list, and whether it is over is for dispatch to find before anybody is asked.
    it('one whose issue is closed, though it is on the list', () => {
      const k = kicked(filed({ 'CUL-9005': { state: 'Done' } }), page);
      expect(k.offered).toEqual(PATH);
      expect(needs(k)).toEqual({ asks: [], notes: [], changes: ['04'], rows: PATH, inputs: 1 + 2 });
      expect(k.offer).toMatchObject({ waitsOn: [], notYet: [], comesBack: [{ rows: ['04'] }] });
      expect(k.text).not.toContain('Q-1');
    });

    it('a list whose rows are all closed, which is no list', () => {
      const k = kicked(filed(Object.fromEntries(PATH.map((r) => [`CUL-90${r}`, { state: 'Done' }]))), page);
      expect(needs(k)).toEqual({ asks: [], notes: [], changes: [], rows: [], inputs: 1 });
      expect([k.offered, k.offer.finished!.map((f) => f.row)]).toEqual([[], PATH]);
    });
  });
});

// The offer says each row starts by itself, so it says which ones will not, and why.
describe('what the offer says beside its rows', () => {
  it('says once what several rows come back for', () => {
    const k = kicked({}, PAGE.replace('| The second printer |', '| A brief on the second printer |').replace('| The fourth printer |', '| A brief on the fourth printer |'));
    expect(k.offer.comesBack).toEqual([
      { what: 'Something to read and rule on', rows: ['02', '07'] },
      { what: 'A database change (your go on its plan, then "apply 150")', rows: ['04'] },
    ]);
  });

  // By rank these run 05, 03, 04. Record's ran backwards: PR-14 before the PR-01 it follows.
  it('lists the database changes in the page\'s own order', () => {
    const page = PAGE.replace('Edits `scripts/dispatch/fixtureD.ts`', 'Migration `supabase/migrations/151_wording.sql`, and edits').replace('Builds `scripts/dispatch/fixtureC.ts`.', 'Migration `supabase/migrations/152_third.sql`.');
    expect(kicked({}, page).text).toContain('Database changes, in order: PR-03 ("apply 151") · PR-04 ("apply 150") · PR-05 ("apply 152")');
  });

  const HALF = PAGE.replace(/^\| 06 \|/m, '| 06 + 08 |');
  const PAIR = PAGE.replace(/^\| 03 \|.*\n\| 04 \|.*$/m, '| 03 + 04 | CUL-9003 | The wording and its column | PR-01 | A |');
  const EIGHT = PAGE.replace(/^\| 07 \|.*$/m, '$&\n| 08 | CUL-9008 | Another tidy | — | B |');
  const blockedBy6 = (waitingOnPm = false) => filed({ 'CUL-9002': { blockedBy: [{ id: 'CUL-9006', open: true, waitingOnPm }] } });
  it.each<[string, string, Partial<PlanInput>, Opts, OfferInput['behind']]>([
    ['one off the path, in After', withAfter({ '02': 'PR-01, PR-06' }), {}, {}, [{ row: '02', on: '06' }]],
    ['one written as its bare number', withAfter({ '02': '01, 06' }), {}, {}, [{ row: '02', on: '06' }]],
    ['one that ships two, by its second number', withAfter({ '02': 'PR-01, PR-08' }, HALF), {}, {}, [{ row: '02', on: '06 + 08' }]],
    ['one named by its issue', withAfter({ '02': 'PR-01, CUL-9006 merged' }), {}, {}, [{ row: '02', on: '06' }]],
    ['one whose issue blocks its own', PAGE, blockedBy6(), {}, [{ row: '02', on: '06' }]],
    ['one there whose issue waits for the PM', PAGE, blockedBy6(true), {}, [{ row: '02', on: '06' }]],
    ['one off the path that waits for another off it', withAfter({ '02': 'PR-01, PR-06', '06': 'PR-08' }, EIGHT), filed({ 'CUL-9008': {} }), {}, [{ row: '02', on: '06', once: 'PR-08 has merged' }, { row: '06', on: '08' }]],
    ['one that waits for two merges', withAfter({ '02': 'PR-01, PR-06', '06': 'PR-01, PR-03' }), {}, {}, [{ row: '02', on: '06', once: 'PR-01 and PR-03 have merged' }]],
    ['one that waits for a merge and more', withAfter({ '02': 'PR-01, PR-06', '06': 'PR-01, the data export project' }), {}, {}, [{ row: '02', on: '06', once: 'what it waits for is over' }]],
    ['one off the path, in a strict order', order('PR-06 → PR-07 → PR-03'), {}, {}, [{ row: '03', on: '06' }, { row: '07', on: '06' }]],
    ['one there, by its second number', order('PR-08 → PR-03', HALF), {}, {}, [{ row: '03', on: '06 + 08' }]],
    ['one there, for a row that ships two', order('PR-06 → PR-04', PAIR), {}, {}, [{ row: '03 + 04', on: '06' }]],
    ['not one that comes after it there', order('PR-07 → PR-03 → PR-06'), {}, {}, []],
    ['not one it only takes turns with', order('PR-06, PR-02'), {}, {}, []],
    ['one the PM left out', PAGE, {}, { out: ['02'] }, [{ row: '05', on: '02', once: 'PR-01 has merged' }]],
    ['one whose merge was undone', PAGE, { prs: [merged(902, '02')], rollbacks: [{ pr: 902 }] }, {}, [{ row: '05', on: '02', once: 'PR-01 has merged' }]],
    ['not one a row left out waits for', withAfter({ '07': 'PR-06' }), {}, { out: ['07'] }, []],
    ['nor what that one waits for in its turn', withAfter({ '07': 'PR-06', '06': 'PR-08' }, EIGHT), filed({ 'CUL-9008': {} }), { out: ['07'] }, []],
    ['one there whose issue is closed, which no word starts', withAfter({ '02': 'PR-01, PR-06' }), filed({ 'CUL-9006': { state: 'Done' } }), {}, [{ row: '02', on: '06', closed: 'CUL-9006 is Done with nothing merged' }]],
    ['not one whose issue is closed, which is said by itself', PAGE, filed({ 'CUL-9002': { state: 'Done' } }), {}, []],
    ['not one a closed row waits for', PAGE, filed({ 'CUL-9005': { state: 'Done' } }), { out: ['02'] }, []],
    ['nor one off the path that it does', withAfter({ '02': 'PR-01, PR-06' }), filed({ 'CUL-9002': { state: 'Done' } }), {}, []],
    ['not one that is going', withAfter({ '02': 'PR-01, PR-06' }), { prs: [open(906, '06')] }, {}, []],
    ['not one that has merged', withAfter({ '02': 'PR-01, PR-06' }), { prs: [merged(906, '06')] }, {}, []],
  ])('names the row another waits for and this does not start: %s', (_what, page, over, opts, want) => {
    const { offer: { behind, outside }, text } = kicked(over, page, opts);
    expect({ behind, outside }).toEqual({ behind: want, outside: [] });
    expect(text).not.toContain('Also held');
  });

  // PR-02 is on the path, so it is no row the plan says the go lacks: only this list tells of it.
  it.each<[string, string, string]>([
    ['by its bare number', withAfter({ '07': '02' }), '07'],
    ['by its issue', withAfter({ '07': 'CUL-9002 merged' }), '07'],
    ['in a strict order', order('PR-02 → PR-07'), '07'],
    ['there, by a row that ships two', order('PR-02 → PR-04', PAIR), '03 + 04'],
    ['by the second number it ships', withAfter({ '07': 'PR-08' }, PAGE.replace(/^\| 02 \|/m, '| 02 + 08 |')), '07'],
  ])('names a row left out that another waits for %s', (_what, page, row) => {
    const { behind } = kicked({}, page, { out: ['02', '02 + 08'] }).offer;
    expect(behind!.filter((b) => b.row !== '05')).toEqual([{ row, on: expect.stringMatching(/^02/), once: 'PR-01 has merged' }]);
  });

  // A row taken off the page, or given another number: no merge here ever ends the wait for it.
  it('a number no row of the page has is dispatch\'s to put right, and half of a row that ships two is one it has', () => {
    const settle = (page: string) => kicked({}, withAfter({ '07': 'PR-08' }, page)).plan.settle;
    expect(settle(PAGE)).toEqual([{ row: '07', what: 'its After names PR-08, which is no row of this page: name the row, or the `CUL-NNN merged`, that ends it' }]);
    expect(settle(HALF)).toEqual([]);
  });

  // One nobody read is offered with nothing said: the plan names the read and starts nothing.
  it.each<[string, SessionBucket | undefined, string[], boolean]>([
    ['ended', 'completed', ['02'], true],
    ['crashed', 'failed', ['02'], true],
    ['was closed', 'gone', ['02'], true],
    ['works on', 'working', [], false],
    ['was not read', undefined, [], true],
  ])('a row whose earlier session %s', (_what, bucket, again, offered) => {
    const k = kicked({ launches: [launched('02', 's2')], sessions: bucket ? { s2: bucket } : {} });
    expect(k.offer.again).toEqual(again);
    expect(k.offered.includes('02')).toBe(offered);
  });

  // The go then held it, too: the PM's word covers what the list says is left of it.
  it.each<[string, Partial<PlanInput>]>([
    ['by hand', {}],
    ['in a session of its own that is done', { launches: [launched('02', 's2')], sessions: { s2: 'completed' } }],
  ])('a row with a part of it merged %s is on the list, and beside it what is left', (_how, facts) => {
    const part = { ...merged(902, '02'), title: `${merged(902, '02').title} (CUL-9102)` };
    const k = kicked({ ...filed({ 'CUL-9102': { state: 'Done', parentId: 'CUL-9002' }, 'CUL-9103': { state: 'Todo', parentId: 'CUL-9002' } }), prs: [part], ...facts });
    expect(k.offered).toEqual(['01', '02', '03', '04', '05', '07']);
    expect(k.text).toContain('\nA part of PR-02 has merged already (#902). This builds the rest.\n');
    expect(k.text).not.toContain('started before');
    // Closed, whether anything is left to build is what its own line asks.
    const closed = kicked({ ...filed({ 'CUL-9102': { state: 'Done', parentId: 'CUL-9002' }, 'CUL-9002': { state: 'Done' } }), prs: [{ ...part, title: 'The first half (CUL-9102)', headRef: 'claude/x-1' }] });
    expect([closed.offer.partly, closed.offer.finished]).toEqual([[], [{ row: '02', why: 'CUL-9002 is Done with a part of the row merged (#902)' }]]);
    expect(closed.text).not.toContain('This builds the rest');
  });

  // It was offered as one that "ended with nothing merged", and the go then held it.
  it('a row whose merge was undone is named beside the list, with the word that starts it', () => {
    const k = kicked({ prs: [merged(902, '02')], rollbacks: [{ pr: 902, why: 'it broke main' }], launches: [launched('02', 's2')], sessions: { s2: 'completed' } });
    expect(k.offered).toEqual(['01', '03', '04', '05', '07']);
    expect(k.text).toContain('\nPR-02 was undone after it merged (#902 was rolled back (it broke main)), so this does not start it. "go 02" does.\n');
    expect(k.text).not.toContain('started before');
    // Taken out as well: said once, and as the PM's own word.
    const both = kicked({ prs: [merged(902, '02')], rollbacks: [{ pr: 902 }] }, PAGE, { out: ['02'] });
    expect(both.text.match(/^PR-02 .*$/gm)).toEqual(['PR-02 stays out, as you asked. "go 02" starts it.']);
  });

  // Left off it, a row that was not over after all read as new work, and stopped a project at its forecast.
  it.each(['Done', 'Canceled'])('a row whose issue is %s with nothing merged is on the list, and what becomes of it is said beside it', (state) => {
    const closed = filed({ 'CUL-9002': { state } });
    const k = kicked(closed);
    expect([k.offered, k.offer.finished]).toEqual([['01', '02', '03', '04', '05', '07'], [{ row: '02', why: `CUL-9002 is ${state} with nothing merged` }]]);
    expect(k.text).toContain(`\nPR-02: CUL-9002 is ${state} with nothing merged, so dispatch puts its line on the page right first. That needs nothing from you.\n`);
    expect(readOffer(offerBlock(k.offer).join('\n'))!.rows).toEqual(k.offer.rows);
    // Its merge closed the issue, or the PM took the row out: said once, as that.
    const said = (over: Partial<PlanInput>, opts?: Opts) => kicked({ ...closed, ...over }, PAGE, opts).text.match(/^PR-02\b.*$/gm);
    expect(said({}, { out: ['02'] })).toEqual(['PR-02 stays out, as you asked. "go 02" starts it.']);
    expect(said({ prs: [merged(902, '02')], rollbacks: [{ pr: 902 }] })).toEqual(['PR-02 was undone after it merged (#902 was rolled back), so this does not start it. "go 02" does.']);
  });

  // The PM said yes to a number of rows, and this list is where they see it has grown (D3).
  it.each<[string, string, Partial<PlanInput>, Opts, OfferInput['forecast']]>([
    ['past it', '5 rows', {}, {}, { said: 5, now: 6 }],
    ['past it, one row merged since', '5 rows', { prs: [merged(901, '01')] }, {}, { said: 5, now: 6 }],
    ['past it, one row finished on Linear alone', '5 rows', filed({ 'CUL-9002': { state: 'Done' } }), {}, { said: 5, now: 6 }],
    ['at it, with a row off the path', '6 rows', {}, {}, undefined],
    ['at it, with a row left out', '5 rows', {}, { out: ['07'] }, undefined],
    ['with no number on the page', 'a handful', {}, {}, undefined],
  ])('a path %s', (_what, forecast, over, opts, want) => {
    const k = kicked(over, PAGE.replace('Ship bar:', `Forecast: ${forecast}\n\nShip bar:`), opts);
    expect(k.offer.forecast).toEqual(want);
    expect(k.text.match(/^Forecast: .*? typed inputs/m)![0]).toBe(`Forecast: ${k.offered.length} rows${want ? " · the page's own Forecast says 5, and its path holds 6" : ''} · 3 typed inputs`);
    expect(k.text.includes('\nThe page\'s forecast is 5 rows, and it holds 6 now. "go project" is your yes to that.\n')).toBe(!!want);
  });

  it('one row left is one row, and one word to type', () => {
    expect(kicked({ prs: PATH.slice(0, 5).map((r, i) => merged(910 + i, r)) }).text).toContain('Forecast: 1 row · 1 typed input (go project, 0 to settle first, then PR-07 0)');
  });

  // "go project" lifts a pause, and the row they had left out started on it.
  it.each<[string, string, string[], string[], string[]]>([
    ['one', PAGE, ['02'], ['\nPR-02 stays out, as you asked. "go 02" starts it.\n'], ['01', '03', '04', '05', '07']],
    ['a row that ships two', PAIR, ['03 + 04'], ['\nPR-03 + 04 stays out, as you asked. "go 03" starts it.\n'], ['01', '02', '05', '07']],
    ['none that merged or is off the path', PAGE, ['01', '06'], [], ['02', '03', '04', '05', '07']],
  ])('keeps what the PM took out off the list, and says so: %s', (_what, page, out, says, offered) => {
    const k = kicked({ prs: out.includes('01') ? [merged(901, '01')] : [] }, page, { out });
    expect(k.offered).toEqual(offered);
    expect(k.text.match(/\n[^\n]*out, as you asked[^\n]*\n/g) ?? []).toEqual(says);
  });

  it('a number the page gives to two rows is dispatch\'s to put right, and is said once', () => {
    expect(kicked({}, PAGE.replace(/^\| 06 \|/m, '| 02 |')).offer.notYet).toEqual(['02', '05']);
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

  it('one go covers all twelve rows left, and asks the PM nothing first', () => {
    // A wait only the note tells of held nothing: under the go that row would have started.
    expect(k.unready).toEqual([{ row: '10', why: ['its build note says "Also blocked by [CUL-2842] and [CUL-2843] (Home\'s warnings after a visit is corr", and only After holds a row: name there what ends it, or reword it'] }]);
    expect(k.asks).toEqual([]);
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
  it.each([
    ['no verify line', 'Done when: the first table prints. Verify with: the fixture jest suite.', 'Done when: the first table prints.', '01', 'no verify line in its build note', ['01', '05']],
    ['no issue', '| CUL-9007 |', '| — |', '07', 'it names no issue', ['05', '07']],
  ])('a row with %s is dispatch\'s to finish', (_what, from, to, row, why, notYet) => {
    const k = kicked({}, PAGE.replace(from, to));
    expect(k.why(row)).toEqual([why]);
    expect(k.offer.notYet).toEqual(notYet);
  });

  it('a design surface may come back with a question; naming its ratified round clears that', () => {
    const visual = PAGE.replace('Builds `scripts/dispatch/fixtureB.ts`.', 'Builds `scripts/dispatch/fixtureB.ts` with a new layout.');
    expect(kicked({}, visual).back['02']).toBe('A design question, if its plan has one');
    expect(kicked({}, visual).why('02')).toEqual([]);
    const round = (words: string) => kicked({}, visual.replace('with a new layout.', `with a new layout. ${words}`)).back['02'];
    expect(round('Ratified round: R-4.')).toBeUndefined();
    expect(round('Its round is not ratified yet.')).toBe('A design question, if its plan has one');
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
    // Words in angle brackets vanish when a chat draws them.
    expect(gate('you type merge <number>.')).toBe('Its merge waits (you type merge number)');
    expect(gate('none; it gates PR-05.')).toBeUndefined();
    expect(gate('none.')).toBeUndefined();
    // Loud: a gate that only opens like none is still a gate.
    expect(gate('none of the three screens differs from the round.')).toMatch(/^Its merge waits/);
  });

  it('a database change says its own apply once, and whatever else its note asks', () => {
    const schema = (words: string) => kicked({}, PAGE.replace('Done when: the column exists.', `Done when: the column exists. ${words}`)).back['04'];
    const own = 'A database change (your go on its plan, then "apply 150")';
    expect(schema('Merge gate: its `apply 150`.')).toBe(own);
    expect(schema('Hotspot: `supabase/migrations/150_fixture_col.sql`.')).toBe(own);
    expect(schema('Merge gate: 1.2.0 is live.')).toBe(`${own}; Its merge waits (1.2.0 is live)`);
    expect(schema('Fork: one column or two?')).toBe(`${own}; Your go on its plan (its question: one column or two)`);
    expect(schema('Then `supabase/migrations/151_fixture_index.sql`.')).toBe('A database change (your go on its plan, then "apply 150", "apply 151")');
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
    for (const no of ['Done when *TBD*.', 'Done when _TBD_.', 'Done when "TBD".', 'Done when not yet set.', 'Done when to be decided.', 'Done when unknown.', "PR-02's note says: Done when it prints."])
      expect(read(no)).toEqual(['no `Done when` line in its build note']);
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

  // Three of the six are in words no rule reads, and the kickoff said nothing of them.
  it('asks six things of the PM, holds only their rows, and one go covers all 17 before and after', () => {
    expect(pre.asks.map((a) => [a.text, a.rows])).toEqual([
      ['ruling O2', ['04']],
      ["the PM's reaction to PR-05", ['06']],
      ['ruling O1', ['08a']],
      ["the PM's documents (O3)", ['09']],
      ['ruling O2 (Ask)', ['11']],
      ["the PM's reaction to PR-13", ['14']],
    ]);
    expect(pre.offered).toHaveLength(17);
    const answered = vs(VS.replace(/^\| .*$/gm, (l) => l.replace(/ruling O\d(?: \(Ask\))?|the PM's (?:reaction to PR-\d\d|documents \(O3\))/g, '$& ✓')));
    expect(answered.asks).toEqual([]);
    expect(answered.offered).toEqual(pre.offered);
    expect(answered.back['03']).toMatch(/^A database change /);
  });
});
