// The plan-page reader (CUL-1615), over the two live pages as of 2026-10-05.

import { ENGINES_V3, OUT_OF_BETA } from './fixtures/facts-2026-10-05.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { hotspotsOf, parsePage, slugOf, aliasOf, type AfterItem, type OrderRule } from './page.ts';
import { gateOf, planDispatch, type PlanInput } from './plan.ts';
import { kickoff } from './preflight.ts';
import { classifyAfter } from './rules.ts';

const ev3 = parsePage(ENGINES_V3.description);
const oob = parsePage(OUT_OF_BETA.description);
const row = (p: typeof ev3, id: string) => p.rows.find((r) => r.id === id)!;
const kicked = (f: PlanInput) => {
  const plan = planDispatch(f);
  return kickoff(plan, { name: f.project.name, alias: plan.alias });
};

describe('rows', () => {
  it('reads every run-order row, and never the Board table', () => {
    expect(ev3.rows.filter((r) => r.id).map((r) => r.id)).toContain('36a');
    expect(oob.rows.filter((r) => r.id)).toHaveLength(53);
    // The Board's own table (`| PR | Issue | State |`) is dispatch's output: never a row.
    expect(oob.rows.filter((r) => r.id === '12')).toHaveLength(1);
  });

  it('reads a ✓ PR cell as shipped evidence by title, unescaping what Linear escaped', () => {
    expect(row(ev3, '01').shippedTitle).toBe('Speak a read verdict or status this build does not know safely, on phone and server (CUL-1277)');
    expect(row(ev3, '03 + 04').shippedTitle).toContain('analyze-* write-back');
    expect(row(ev3, '04b').bundle).toBe(true);
  });

  // No page is written with ` auto` any more (CUL-3367 R6); one that still has it reads the same.
  it('reads past an old auto mark, and reads sub-issues and parents', () => {
    expect(row(oob, '27b')).toMatchObject({ auto: true, issues: ['CUL-1569'], parents: ['CUL-1217'] });
    expect(row(ev3, '21')).toMatchObject({ issues: ['CUL-1415', 'CUL-1416'], parents: ['CUL-1139', 'CUL-1144'] });
    // `CUL-1133 (+ CUL-819, CUL-531)` annotates; the row's issue is CUL-1133.
    expect(row(ev3, '27').issues).toEqual(['CUL-1133']);
  });

  it('a cell it cannot read says so, never guesses', () => {
    const p = parsePage('| PR | Issue(s) | What it is | After | Lane |\n| -- | -- | -- | -- | -- |\n| 12 maybe | CUL-1 | x | — | A |\n');
    expect(p.rows[0]).toMatchObject({ id: '', unreadable: 'PR cell unreadable: "12 maybe"' });
  });
});

describe('After', () => {
  it.each([
    ['PR-11b ✓ (ships on its diff)', 'pr'],
    ['PMD-4 ✓ (ruled 9/28)', 'satisfied'],
    ['PMD-21 ruled (a) 2026-10-04', 'satisfied'],
    ['rides the first build after 1.2.0', 'release'],
    ['before Wave 4 goes live', 'ga'],
    ["PR-11a's corpus format (null scenarios can be written now)", 'partial'],
    ['**your evaluation key**', 'pm'],
    ['CUL-1313', 'pm'],
    ['D2', 'ruling'],
    ['CUL-1519 merged (PR One Home language mock)', 'issue-merged'],
    ['the inbox row (CUL-900) merged', 'issue-merged'],
    // The page marks a question answered with a ` ✓`, and its rows are free in the same read.
    ['Q-3 ruled (CUL-900) ✓', 'satisfied'],
    // The house links every issue, and a slug can hold any word: only the cell's own words count.
    ['[CUL-900](https://linear.app/x/issue/CUL-900/rule-the-second-ruling-sheet)', 'pm'],
    ['[CUL-900](https://linear.app/x/issue/CUL-900/goes-live-soon) merged', 'issue-merged'],
  ])('%s is %s', (text, kind) => {
    expect(classifyAfter(text).kind).toBe(kind);
  });

  // One issue can hold many questions, so an answer to one is never an answer to the rest.
  it.each([
    ['Q-3 ruled (CUL-900)', 'ruling', 'CUL-900 Q-3'],
    ['CUL-900 Q2', 'pm', 'CUL-900 Q2'],
    ['CUL-900 ruling 5', 'ruling', 'CUL-900 ruling 5'],
    ['CUL-900', 'pm', 'CUL-900'],
    // A decision's own number is one question already.
    ['PMD-4 ruled (Q-2 of its brief)', 'ruling', 'PMD-4'],
    ['your word on both sheets', 'pm', 'your word on both sheets'],
  ])('%s is a hold of its own', (text, kind, key) => {
    expect(classifyAfter(text)).toEqual({ kind, text, key });
  });

  // Under the go a row starts once its cell is met, so the cell is read whole. A number is a
  // row only where the page has that row (one live page wrote all nine of its waits so).
  const cell = (after: string) =>
    parsePage(`| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n${['01', '05', '02', '03a'].map((id) => `| ${id} | CUL-1 | x | ${id === '05' ? after : '—'} | A |`).join('\n')}\n`).rows.find((r) => r.id === '05')!.after;
  const pr = (row: string, text = `PR-${row}`): AfterItem => ({ kind: 'pr', row, text });
  it.each<[string, AfterItem[]]>([
    ['01', [pr('01', '01')]],
    ['01, 03a', [pr('01', '01'), pr('03a', '03a')]],
    ['03a ✓ · PR-02', [pr('03a', '03a ✓'), pr('02')]],
    ['02 (its column)', [pr('02', '02 (its column)')]],
    ['PR-02 (or PR-01)', [pr('02', 'PR-02 (or PR-01)')]],
    ['PR-01, then your look', [pr('01'), { kind: 'pm', text: 'then your look', key: 'then your look' }]],
    ['Lantern PR-01, PR-02', [{ kind: 'unknown', text: 'Lantern PR-01' }, pr('02')]],
    ['—', []],
    ['— (runs beside PR-02)', []],
  ])('the cell "%s" is read item by item', (after, items) => {
    expect(cell(after)).toEqual(items);
  });

  it.each([
    'PR-01 to PR-03a', 'PR-01–PR-03a', '01 to 02', 'every row above', 'PR-01 or PR-02', 'PR-01 / PR-02', 'PR-01 + PR-02',
    'Lantern PR-01', '99', '#1849', '2026-12-28', 'after the holidays', 'PR-01 deployed', 'spec v3.1 merged', 'the data export project',
  ])('"%s" ends in nothing the script can see, so it is one unread item', (after) => {
    expect(cell(after)).toEqual([{ kind: 'unknown', text: after }]);
  });

  it('a group of work is one hold, not three', () => {
    expect(row(ev3, '39').after).toEqual([{ kind: 'group', text: 'EN-8, EN-9, EN-10' }]);
  });
});

describe('order rules and critical paths', () => {
  it('reads a bare id after an arrow, and "then" as order between segments', () => {
    expect(ev3.order.map(said)).toEqual(['?']);
  });

  // Under the go these rules are all that keeps two rows apart (CUL-3367): 14 of 27 live pages
  // wrote them under a bold line, and none was read.
  const SIX = `| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n${['01', '02', '03', '04', '05', '06'].map((id) => `| ${id} | CUL-${Number(id)} | x | — | A |`).join('\n')}\n\n`;
  // One rule in one line: its kind, its rows, `+` the issues of other pages, `(n)` the most at once.
  const said = (o: OrderRule) => o.kind === 'unread' ? `unread: ${o.text}` : [o.kind, ...o.rows, ...(o.kind === 'one-at-a-time' && o.issues.length ? ['+', ...o.issues] : []), ...(o.kind === 'at-most' ? [`(${o.most})`] : [])].join(' ');
  const rulesOf = (section: string, table = SIX) => parsePage(table + section).order.map(said);

  it.each([
    ['a heading, then a bullet', '## Never at the same time\n\n* PR-05 and PR-06, one at a time: both edit the reader.'],
    ['a deeper heading, then a dash', '#### Never at the same time\n- PR-05 and PR-06, one at a time.'],
    ['a heading, then a sentence', '### Never at the same time\n\nPR-05 and PR-06, one at a time.'],
    ['a bold line, then a bullet', '**Never at the same time:**\n\n+ PR-05 and PR-06, one at a time.'],
    ['a bold line with bare numbers on it', '**Never at the same time:** 05, 06, one at a time (both edit the reader).'],
    ['a bold line with no colon', '**Never at the same time** PR-05 and PR-06.'],
    ['a bold line with the colon outside', '**Never at the same time**: PR-05 and PR-06.'],
  ])('reads the rule under %s', (_k, section) => {
    expect(rulesOf(section)).toEqual(['one-at-a-time 05 06']);
  });

  it.each([
    ['the next heading', '### Never at the same time\n\n* PR-01 and PR-02.\n\n### The rest\n\n* PR-05 and PR-06.'],
    ['another field, under a heading', '### Never at the same time\n\n* PR-01 and PR-02.\n\nShip bar: PR-05 and PR-06 are merged.\n* PR-05 and PR-06.'],
    ['another field in bold, under a heading', '### Never at the same time\n\n* PR-01 and PR-02.\n\n**Ship bar:** PR-05 and PR-06 are merged.\n* PR-05 and PR-06.'],
    ['another field, under a bold line', '**Never at the same time:**\n\n* PR-01 and PR-02.\n\n**Ship bar:** PR-05 and PR-06 are merged.\n* PR-05 and PR-06.'],
  ])('stops at %s', (_k, section) => {
    expect(rulesOf(section)).toEqual(['one-at-a-time 01 02']);
  });

  it('keeps the words of a rule, for the line that prints it', () => {
    expect(parsePage(`${SIX}**Never at the same time:** 05, 06 (the reader).`).order).toEqual([{ kind: 'one-at-a-time', rows: ['05', '06'], issues: [], text: '05, 06 (the reader)' }]);
  });

  it.each<[string, string[]]>([
    // In order: an arrow, "then", or both, with a bare number after either.
    ['PR-05 → 06', ['chain 05 06']],
    ['01 then 02 then 03', ['chain 01 02 03']],
    ['PR-01 → 02 (the reader), then PR-03', ['chain 01 02 03']],
    ['Lane A (PR-01 → 02 → 03), then PR-04, PR-05, PR-06, one at a time', ['one-at-a-time 04 05 06', 'chain 01 02 03 04 05 06']],
    ['PR-01 → PR-02, then CUL-900', ['chain 01 02', 'one-at-a-time 01 02 + CUL-900']],
    // Apart: a list of rows is a rule by itself. A stop or `;` splits it, outside parentheses.
    ['PR-05 and PR-06: both edit the reader', ['one-at-a-time 05 06']],
    ['PR-01 and PR-02; PR-03 and PR-04 (the reader. both; all). 05 & 06', ['one-at-a-time 01 02', 'one-at-a-time 03 04', 'one-at-a-time 05 06']],
    ['PR-05 and PR-06 (the reader. PR-01 and PR-02 only print it; so do the rest)', ['one-at-a-time 05 06']],
    ['PR-05 edits `scripts/x.ts` and so does PR-06', ['one-at-a-time 05 06']],
    ['PR-05 and PR-06, 28 files between them', ['one-at-a-time 05 06']],
    ['PR-05 and PR-06, 03-01 at the latest', ['one-at-a-time 05 06']],
    ['PR-05 and PR-06 (PR-01 may start at once)', ['one-at-a-time 05 06']],
    ['PR-04 runs alone', ['01', '02', '03', '05', '06'].map((x) => `one-at-a-time 04 ${x}`)],
    // Another page's work, by its issue: its number is no row of this page, a link's words are none.
    ['PR-02 and CUL-900, one at a time', ['one-at-a-time 02 + CUL-900']],
    ['PR-02 and Lantern PR-03 (CUL-900), one at a time', ['one-at-a-time 02 + CUL-900']],
    ['PR-02 and [CUL-900](https://linear.app/x/issue/CUL-900/pr-03-the-note), one at a time', ['one-at-a-time 02 + CUL-900']],
    ['PR-02 and PR-03 (CUL-3), one at a time', ['one-at-a-time 02 03']],
    ['PR-02 and CUL-5, one at a time', ['one-at-a-time 02 05']],
    // How many at once, of the page or of the rows it names.
    ["No more than two of this project's rows run at once (R6)", ['at-most (2)']],
    ['No more than 3 of PR-03, PR-05 and PR-06 at once', ['at-most 03 05 06 (3)']],
    // Leave to run together holds nobody; the same words with a "never" in them do.
    ['PR-05 and PR-06 may run together: different files', ['allowed 05 06']],
    ['PR-05 and PR-06 may start at once', ['allowed 05 06']],
    ['PR-05 can run beside PR-06', ['allowed 05 06']],
    ['PR-05 runs alongside PR-06', ['allowed 05 06']],
    ['PR-05 and PR-06 run side by side', ['allowed 05 06']],
    ['PR-05 and PR-06 may not run together', ['one-at-a-time 05 06']],
    ['PR-05 must never run beside PR-06', ['one-at-a-time 05 06']],
    ["PR-05 and PR-06 edit one screen, so don't run them side by side", ['one-at-a-time 05 06']],
    ['There is no day PR-05 and PR-06 can run together', ['one-at-a-time 05 06']],
    // A rule the PM lifted stays on the page as history.
    ['Lifted 2026-12-01: PR-05 and PR-06, one at a time', []],
    // One row and nothing the script can keep it from: said, never dropped.
    ['PR-05 owns the notes file', ['unread 05']],
    ['PR-05 and Lantern PR-20, one at a time', ['unread 05']],
  ])('"%s" under either form', (rule, rules) => {
    for (const lead of ['### Never at the same time\n\n* ', '**Never at the same time:** ']) expect(rulesOf(`${lead}${rule}.`)).toEqual(rules);
  });

  it('an issue two rows share names both, and the one row it stands beside', () => {
    const shared = SIX.replace('| 04 | CUL-4 |', '| 04 | CUL-3 |');
    expect(rulesOf('**Never at the same time:** PR-02 and CUL-3. PR-02 and PR-03 (CUL-3).', shared)).toEqual(['one-at-a-time 02 03 04', 'one-at-a-time 02 03']);
  });

  it('a sentence that opens on a linked issue is a rule, not another field of the page', () => {
    expect(rulesOf('### Never at the same time\n\nPR-05 and [CUL-900](https://linear.app/x/issue/CUL-900/the-note), one at a time.')).toEqual(['one-at-a-time 05 + CUL-900']);
  });

  // Three live pages' shapes, small and made up.
  it.each<[string, string, string[]]>([
    [
      'a bold line, then bullets that name rows of other pages',
      '**Never at the same time:**\n\n* PR-01, Lantern PR-02 ([CUL-900](https://linear.app/x/issue/CUL-900/a)) and Lantern PR-03 ([CUL-901](https://linear.app/x/issue/CUL-901/b)): all edit the settings screen.\n* PR-03 and PR-04, one at a time: each paints the header.\n',
      ['one-at-a-time 01 + CUL-900 CUL-901', 'one-at-a-time 03 04'],
    ],
    [
      'a bold line that holds every rule, in bare numbers',
      '**Never at the same time:** 01 → 02 (the column first). 03, 04, 06, one at a time (all edit the reader).\n\n**Allowed, and named:** PR-01 and PR-05 may start at once.\n',
      ['chain 01 02', 'one-at-a-time 03 04 06', 'allowed 01 05'],
    ],
    [
      'a heading, a chain, a sentence about another page and what is allowed',
      '### Never at the same time\n\n* Lane A (PR-01 → 02 → 03), then PR-04, PR-05, one at a time: the reader.\n\nOf the Lantern project, [CUL-900](https://linear.app/x/issue/CUL-900/a) (the lamp row) paints the same header as PR-01 and PR-06.\n\n**Allowed, and named:** PR-02 beside PR-06.\n',
      ['one-at-a-time 04 05', 'chain 01 02 03 04 05', 'one-at-a-time 01 06 + CUL-900', 'allowed 02 06'],
    ],
  ])('reads %s', (_k, section, rules) => {
    expect(rulesOf(section)).toEqual(rules);
  });

  it('ranks a labelled sub-chain right after its line, and never reads the Board reprint', () => {
    expect(ev3.paths.map((p) => p.steps[0])).toEqual(['11b', '10', '18a', '24', '14d']);
    expect(oob.paths.map((p) => p.label)).not.toContain('Critical paths');
    expect(oob.pathLines.at(-1)).toEqual({ label: 'Critical path to GA', text: 'PR-50 → PR-51 → PR-52 → PR-53 → PR-61' });
  });
});

describe('build notes', () => {
  it('reads a merge gate whole, past the dots in a version number', () => {
    expect(row(oob, '60').mergeGate).toBe('1.2.0 is the installed build');
    expect(row(oob, '60').migration).toBe(true);
  });

  it('applies a ranged note to every row in it', () => {
    expect(row(oob, '51').hotspots).toEqual(['lib/appConfig.ts', 'lib/betaFeatures.ts', 'app/settings/beta.tsx', 'CLAUDE.md']);
  });

  it('names hotspots from the Hotspot line and the always-shared files anywhere', () => {
    expect(hotspotsOf('Hotspot: the mock page.')).toEqual(['the mock page']);
    expect(hotspotsOf('edits `generate-signal/pipeline.ts` in the summary step')).toEqual(['supabase/functions/generate-signal/pipeline.ts']);
  });
});

// Off this line a row is off the path, and the go never covers it. `01 to 05` read as row 01
// alone, so a page of five offered one (CUL-3367).
describe('the Done means line', () => {
  // The page's order is not the numbers': a range runs down the table.
  const done = (line: string) => {
    const { doneMeans, doneMeansUnread } = parsePage(`| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n${['01', '14', '14b', '03 + 04', '02'].map((id) => `| ${id} | CUL-1 | x | — | A |`).join('\n')}\n\n${line}\n`);
    return { doneMeans, doneMeansUnread };
  };
  it.each<[string, string[]]>([
    ['01, PR-14 · 02', ['01', '14', '02']],
    ['03 + 04; 01', ['03', '04', '01']],
    ["01 to 02, then the PM's device pass", ['01', '14', '14b', '03', '04', '02']],
    ['PR-14 through PR-04 and 01', ['14', '14b', '03', '04', '01']],
    ['14–04', ['14', '14b', '03', '04']],
    ['14 — 04', ['14', '14b', '03', '04']],
    ['14 - 04', ['14', '14b', '03', '04']],
    ['14 … 04', ['14', '14b', '03', '04']],
  ])('"%s"', (rows, doneMeans) => {
    for (const lead of ['Done means (rows):', '**Done means (rows):**']) expect(done(`${lead} ${rows}`)).toEqual({ doneMeans });
  });

  it('a range it cannot walk is said, and the rows beside it are still read', () => {
    expect(done('Done means (rows): 02 to 14, 01')).toEqual({ doneMeans: ['01'], doneMeansUnread: '02 to 14' });
    expect(done('Done means (rows): 01, 14 to 09, 08 to 02')).toEqual({ doneMeans: ['01'], doneMeansUnread: '14 to 09' });
  });

  it('no line is no path, never an empty one', () => {
    expect(done('Nothing here.')).toEqual({});
  });
});

it('aliases and slugs', () => {
  expect(aliasOf('Engines v3: the accountable engine')).toBe('Engines v3');
  expect(aliasOf(OUT_OF_BETA.name)).toBe('Out of beta');
  expect(slugOf('The workflow audit')).toBe('the-workflow-audit');
});

// CUL-2913: a note that runs onto a second line keeps it, so a kept word there gates the
// row. Mutation proof: scripts/dispatch/mutants.ts.
describe('a build note on two lines', () => {
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
  const two = fixture.replace(
    '**PR-06:** Builds `scripts/dispatch/fixtureE.ts`. Done when: the tidy lands. Verify with: the fixture jest suite.',
    '**PR-06:** Builds `scripts/dispatch/fixtureE.ts` and its column in\n`supabase/migrations/151_fixture_tidy.sql`. Hotspot: `scripts/dispatch/common.ts`. Merge gate: the column is applied.\nDone when: the tidy lands.\n\nA paragraph after the notes, never part of one.\n## Notes heading',
  );
  const page = parsePage(two);
  const r = page.rows.find((x) => x.id === '06')!;

  it('reads the second line into the note, through the gate and the kickoff', () => {
    expect(r.note).toContain('supabase/migrations/151_fixture_tidy.sql');
    expect(r.migration).toBe(true);
    expect(r.hotspots).toEqual(['scripts/dispatch/common.ts']);
    expect(r.mergeGate).toBe('the column is applied');
    expect(gateOf(r).planGated).toContain('migration');
    expect(gateOf(r).line).toBe('plan');
    const issues: PlanInput['issues'] = {};
    for (let i = 1; i <= 7; i++) issues[`CUL-900${i}`] = { id: `CUL-900${i}`, state: 'Todo', labels: [] };
    const pre = kicked({
      now: '2026-11-28T12:00:00Z',
      project: { name: 'Fixture go: a project for the preflight', description: two, firstDispatch: true },
      prs: [], issues, claims: [], sessions: {}, launches: [],
      mainMigrations: ['supabase/migrations/149_before.sql'],
    });
    expect(pre.migrations.map((m) => m.row)).toContain('06');
  });

  it('stops at a blank line, a heading and a table row', () => {
    expect(r.note).not.toContain('A paragraph after the notes');
    expect(row(oob, '60').note).not.toMatch(/\| PR \|/);
    const n = parsePage('| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n\n**PR-01:** first.\n## Next\nsecond');
    expect(n.rows[0].note).toBe('first.');
  });

  const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n| 02 | CUL-2 | y | — | A |\n';
  const notesOf = (body: string) => Object.fromEntries(parsePage(TABLE + '\n' + body).rows.map((x) => [x.id, x]));

  it('still reads a marker on a heading or table-row line', () => {
    expect(notesOf('### **PR-01:** Migration `supabase/migrations/151_a.sql`.')['01'].migration).toBe(true);
    expect(notesOf('| note | **PR-01:** Migration `supabase/migrations/151_a.sql`. |')['01'].migration).toBe(true);
  });

  // CUL-2995: Correct the visit's PR-03 read as no migration; each half stands alone.
  it('a schema lane, or a note saying plan-gated: migration, is a migration', () => {
    const schemaLane = parsePage(TABLE.replace('| 01 | CUL-1 | x | — | A |', '| 01 | CUL-1 | x | — | schema |') + '\n**PR-01:** the column.')
      .rows.find((r) => r.id === '01')!;
    expect(schemaLane.migration).toBe(true);
    const mixedLane = parsePage(TABLE.replace('| 01 | CUL-1 | x | — | A |', '| 01 | CUL-1 | x | — | Schema + sync |') + '\n**PR-01:** the column.')
      .rows.find((r) => r.id === '01')!;
    expect(mixedLane.migration).toBe(true);
    expect(notesOf('**PR-01:** schema only. Plan-gated: migration, applied after the PM types it.')['01'].migration).toBe(true);
    expect(notesOf('**PR-01:** no migration here.')['01'].migration).toBe(false);
  });

  it('joins an indented continuation in a bullet, and closes at the next bullet', () => {
    const n = notesOf('* **PR-01:** tidy, its column in\n  `supabase/migrations/151_a.sql`.\n* **PR-02:** Hotspot: the mock page\n* a sibling bullet');
    expect(n['01'].migration).toBe(true);
    expect(n['01'].note).not.toContain('*');
    expect(n['02'].hotspots).toEqual(['the mock page']);
  });

  it('reads the `**PR-NN** (CUL-NNN …):` marker, and never folds it into the row above', () => {
    const n = notesOf('* **PR-01:** tidy.\n* **PR-02** (CUL-2 part 2): Done when: x. Verify with: y.');
    expect(n['01'].note).toBe('tidy.');
    expect(n['02'].note).toBe('Done when: x. Verify with: y.');
    expect(notesOf('**PR-01:** tidy.\n**PR-02** (the column) waits on the ruling.')['01'].note).toBe('tidy.');
    expect(row(ev3, '14c').note).not.toContain('safety finding');
    expect(row(ev3, '14d').note).toContain('safety finding');
  });

  // Adversarial pass 2's three: each errs loud now.
  const T3 = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 12 | CUL-1 | x | — | A |\n| 14 | CUL-2 | y | — | A |\n| 18 | CUL-3 | z | — | A |\n\n';
  const of3 = (body: string) => Object.fromEntries(parsePage(T3 + body).rows.map((x) => [x.id, x]));

  it('reads a mid-note `**PR-NN** (…):` as prose, never as a marker', () => {
    const n = of3('* **PR-12:** waits on **PR-18** (the weight migration): Hotspot: `src/a.ts`. Merge gate: the sign off.\n* **PR-14:** Hotspot: `src/a.ts`.');
    expect(n['12'].hotspots).toEqual(['src/a.ts']);
    expect(n['12'].mergeGate).toBe('the sign off');
    expect(n['18'].note).toBe('');
  });

  it('reads a phrase Hotspot per line, so the line joined after it keeps the clash', () => {
    const n = of3('* **PR-12:** Hotspot: the mock page\n  Kept: schema change.\n* **PR-14:** Hotspot: the mock page.');
    expect(n['12'].hotspots).toContain('the mock page');
    expect(n['12'].note).toContain('Kept: schema change.');
  });

  it('joins a second line that names another row mid-line', () => {
    expect(of3('* **PR-12:** builds A,\n  waits on **PR-18** to land; kept: schema change.')['12'].note).toContain('kept: schema change');
  });

  it('stops at a quote mark and a fence', () => {
    expect(of3('**PR-12:** a.\n> quoted\n```\ncode\n```')['12'].note).toBe('a.');
  });
});

// CUL-2915: a list item's second paragraph, and a `**PR-NN** (…):` label nested two deep,
// are each read, so a kept word in either gates the row. Mutation proof: scripts/dispatch/mutants.ts.
describe('a build note past a blank line, and a deeply nested marker', () => {
  const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8');
  const PR06 = '**PR-06:** Builds `scripts/dispatch/fixtureE.ts`. Done when: the tidy lands. Verify with: the fixture jest suite.';
  const issues: PlanInput['issues'] = {};
  for (let i = 1; i <= 7; i++) issues[`CUL-900${i}`] = { id: `CUL-900${i}`, state: 'Todo', labels: [] };
  const preOf = (description: string) =>
    kicked({
      now: '2026-11-28T12:00:00Z',
      project: { name: 'Fixture go: a project for the preflight', description, firstDispatch: true },
      prs: [], issues, claims: [], sessions: {}, launches: [],
      mainMigrations: ['supabase/migrations/149_before.sql'],
    });
  const through = (description: string) => {
    const r = parsePage(description).rows.find((x) => x.id === '06')!;
    expect(r.note).toContain('supabase/migrations/151_fixture_tidy.sql');
    expect(r.migration).toBe(true);
    expect(gateOf(r).planGated).toContain('migration');
    expect(gateOf(r).line).toBe('plan');
    expect(preOf(description).migrations.map((m) => m.row)).toContain('06');
    return r;
  };

  it('the fixture row alone is routine, so each case below is what gates it', () => {
    const r = parsePage(fixture).rows.find((x) => x.id === '06')!;
    expect(gateOf(r).line).toBe('routine');
    const { migrations, asks } = preOf(fixture);
    expect([...migrations.map((m) => m.row), ...asks.flatMap((a) => a.rows)]).not.toContain('06');
  });

  it("reads a list item's indented second paragraph, through the gate and the kickoff", () => {
    const r = through(
      fixture.replace(PR06, '* **PR-06:** Builds `scripts/dispatch/fixtureE.ts`. Done when: the tidy lands.\n\n  Its column lands in `supabase/migrations/151_fixture_tidy.sql`. Merge gate: the column is applied.\n* a sibling bullet'),
    );
    expect(r.mergeGate).toBe('the column is applied');
    expect(r.note).not.toContain('sibling');
  });

  it('carries across more than one blank line, and through a third paragraph', () => {
    through(fixture.replace(PR06, '1. **PR-06:** Builds E.\n\n   The tidy.\n\n\n   Its column in `supabase/migrations/151_fixture_tidy.sql`.'));
  });

  it('does not join an unindented paragraph, a paragraph outside a list item, or a new block', () => {
    const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n| 02 | CUL-2 | y | — | A |\n\n';
    const note = (body: string, id = '01') => parsePage(TABLE + body).rows.find((x) => x.id === id)!.note;
    expect(note('* **PR-01:** a.\n\nUnindented, after the list.')).toBe('a.');
    expect(note('* **PR-01:** a.\n\n  ## a heading')).toBe('a.');
    expect(note('* **PR-01:** a.\n\n  | a | table |')).toBe('a.');
    expect(note('* **PR-01:** a.\n\n  **PR-02:** b.')).toBe('a.');
    expect(note('* **PR-01:** a.\n\n  **PR-02:** b.', '02')).toBe('b.');
    expect(note('* **PR-01:** a.\n\n* **PR-02:** b.')).toBe('a.');
    expect(note('* **PR-01:** a.\n* a sibling bullet\n\n  the sibling\'s own paragraph')).toBe('a.');
    expect(note('* **PR-01:** a.\n> a quote\n\n  after the quote')).toBe('a.');
  });

  it('reads a `**PR-NN** (…):` marker nested two levels deep, through the gate and the kickoff', () => {
    const r = through(
      fixture.replace(PR06, '**PR-06** (absorbs CUL-9001 (see CUL-9002 (the tidy))): Builds E. Its column in `supabase/migrations/151_fixture_tidy.sql`.'),
    );
    expect(r.note.startsWith('Builds E.')).toBe(true);
  });

  it('reads one level still, and an unbalanced label up to its first `):`', () => {
    const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 12 | CUL-1 | x | — | A |\n\n';
    const note = (body: string) => parsePage(TABLE + body).rows[0].note;
    expect(note('**PR-12** (absorbs CUL-1 (see CUL-2)): x.')).toBe('x.');
    expect(note('**PR-12** (a (b (c (d)))): x.')).toBe('x.');
    expect(note('**PR-12** (a (b): x.')).toBe('x. (a (b)');
    expect(note('**PR-12** (a) b): x.')).toBe('x. (a) b)');
    expect(note('**PR-12** (closes `)(`): x `supabase/migrations/1_a.sql`.')).toContain('supabase/migrations/1_a.sql');
    expect(parsePage(TABLE + '**PR-12** (CUL-1 :) note): Migration.').rows[0].migration).toBe(true);
    // Balanced first: an inner `):` stays in the label.
    expect(note('**PR-12** (a (b): c): x.')).toBe('x.');
    // A leading `**PR-NN** (…)` with no `):` on its line is prose, as before.
    expect(note('**PR-12** (the column) waits on the ruling.')).toBe('');
  });

  // Adversarial pass 2: a note outside a list, a label closed early, a marker in a label.
  it("rejoins an indented paragraph under a note that is not a list item, never after a heading", () => {
    const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n\n';
    const r = parsePage(TABLE + '**PR-01:** a.\n\n  Merge gate: the PM signs off.').rows[0];
    expect(r.mergeGate).toBe('the PM signs off');
    expect(parsePage(TABLE + '### **PR-01:** a.\n\n  indented').rows[0].note).toBe('a.');
  });

  it('keeps the words of a label that closes without `:`, and ignores a marker inside a label', () => {
    const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n| 02 | CUL-2 | y | — | A |\n\n';
    const n = (body: string) => Object.fromEntries(parsePage(TABLE + body).rows.map((x) => [x.id, x.note]));
    expect(n('**PR-01** (CUL-1) waits on schema change (see x): rest.')['01']).toContain('waits on schema change');
    const inner = n('**PR-01** (see **PR-02:** x): Kept: schema change.');
    expect(inner['01']).toBe('Kept: schema change.');
    expect(inner['02']).toBe('');
    const fallback = n('**PR-01** (a (see **PR-02:** x): Kept: schema change.');
    expect(fallback['01']).toContain('Kept: schema change.');
    expect(fallback['02']).toBe('');
  });

  // Adversarial pass 1 on this diff: a tab indent, and a nested item's parent paragraph.
  it('rejoins a tab-indented paragraph', () => {
    const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n\n';
    expect(parsePage(TABLE + '* **PR-01:** a.\n\n\tIts column in `supabase/migrations/1_a.sql`.').rows[0].migration).toBe(true);
  });

  it("gives a parent item's paragraph to the parent, never to the nested child", () => {
    const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n| 02 | CUL-2 | y | — | A |\n\n';
    const n = Object.fromEntries(
      parsePage(TABLE + '* **PR-02:** b.\n  * **PR-01:** a.\n\n  Parent para `supabase/migrations/1_a.sql`.\n\n    Back to nothing deeper.').rows.map((x) => [x.id, x]),
    );
    expect(n['01'].note).toBe('a.');
    expect(n['02'].migration).toBe(true);
    const deep = Object.fromEntries(
      parsePage(TABLE + '* **PR-02:** b.\n  * **PR-01:** a.\n\n    Child para `supabase/migrations/1_a.sql`.').rows.map((x) => [x.id, x]),
    );
    expect(deep['01'].migration).toBe(true);
    expect(deep['02'].note).toBe('b.');
  });
});

// CUL-2926: the house's page style writes a build note as a lead sentence, then a bulleted
// list at the left margin that holds its Done when, its verify line, its files and its
// hotspots. That list is the note's.
describe('a build note written as a lead sentence and a bulleted list', () => {
  const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n| 02 | CUL-2 | y | — | A |\n\n';
  const rows = (body: string) => Object.fromEntries(parsePage(TABLE + body).rows.map((x) => [x.id, x]));
  const note = (body: string, id = '01') => rows(body)[id].note;

  it('reads the list after a blank line, nested items and a loose list included', () => {
    const r = rows('**PR-01:** a migration, so plan-gated.\n\n* One file:\n  * `supabase/migrations/1_a.sql`;\n\n* Merge gate: applied.\n* Hotspot: `lib/session.ts`.\n')['01'];
    expect(r.note).toBe('a migration, so plan-gated. One file: * `supabase/migrations/1_a.sql`; Merge gate: applied. Hotspot: `lib/session.ts`.');
    expect(r.migration).toBe(true);
    expect(r.mergeGate).toBe('applied');
    expect(r.hotspots).toEqual(['lib/session.ts']);
  });

  it('reads the list with no blank line, a numbered list, and a lead line with no words', () => {
    expect(note('**PR-01:** lead.\n* one.\n* two.')).toBe('lead. one. two.');
    expect(note('**PR-01:** lead.\n\n1. one.\n2) two.')).toBe('lead. one. two.');
    expect(note('**PR-01:**\n\n* one.\n* two.')).toBe('one. two.');
  });

  it("reads an item's indented second paragraph", () => {
    expect(note('**PR-01:** lead.\n\n* one.\n\n  more of one.\n* two.')).toBe('lead. one. more of one. two.');
  });

  it('ends the list at a paragraph at the margin, a new block or the next marker', () => {
    expect(note('**PR-01:** lead.\n\n* one.\n\nThe page again.\n\n* not the note.')).toBe('lead. one.');
    expect(note('**PR-01:** lead.\n\n* one.\n\n## Board\n\n* not the note.')).toBe('lead. one.');
    expect(note('**PR-01:** lead.\n\n* one.\n| a | table |\n* not the note.')).toBe('lead. one.');
    expect(note('**PR-01:** lead.\n\n* one.\n\n---\n\n* not the note.')).toBe('lead. one.');
    expect(note('**PR-01:** lead.\n\n* one.\n* * *\n* not the note.')).toBe('lead. one.');
    const two = rows('**PR-01:** a.\n\n* one.\n\n**PR-02:** b.\n\n* two.');
    expect([two['01'].note, two['02'].note]).toEqual(['a. one.', 'b. two.']);
    // A marker inside the list gives its row its text, and tangles the note above, which
    // keeps the items after it (adversarial pass 2: they may hold its kept words).
    const bullet = rows('**PR-01:** a.\n\n* one.\n* **PR-02:** b.\n* two.');
    expect([bullet['01'].note, bullet['02'].note, bullet['01'].noteTangled]).toEqual(['a. one. two.', 'b.', '* **PR-02:** b.']);
    const mid = rows('**PR-01:** a.\n\n* see **PR-02:** b.');
    expect([mid['01'].note, mid['02'].note, mid['02'].noteTangled]).toEqual(['a.', 'b.', undefined]);
    expect(mid['01'].noteTangled).toBe('* see **PR-02:** b.');
  });

  it('never gives a list to a note on a heading, a table row or a list item', () => {
    expect(note('### **PR-01:** a.\n\n* not the note.')).toBe('a.');
    expect(note('* **PR-01:** a.\n* a sibling bullet')).toBe('a.');
    expect(note('* **PR-01:** a.\n\n* a sibling bullet')).toBe('a.');
  });

  // Adversarial passes 1 and 2: each of these gave a row another's `Done when` and verify
  // line, or cut its own list and lost a kept word. A line that may be another row's now
  // tangles the note: every line kept, and the row marked.
  it('tangles a note that runs into a line naming a row, and keeps its later items', () => {
    const DW = '* Done when merged. Verify with: tests.';
    const CLIN = '* Changes when a vomit log escalates to the vet.';
    for (const named of ['* PR-02 — Done when merged.', '* PR-03a: Done when merged.', '* _PR-02:_ x.', '* `PR-02`: x.', '* (PR-02) x.', '* PR-3 x.', '* CUL-2 — x.', '* PR-02 lands first; this reads its table.']) {
      const r = rows(`**PR-01:** a.\n\n${named}\n${CLIN}\n${DW}`)['01'];
      expect(r.noteTangled).toBe(named);
      expect(r.note).toContain('escalates to the vet');
    }
    // A row named mid-item is prose about it: absorbed, not tangled.
    const mention = rows(`**PR-01:** a.\n\n* Reads the table **PR-02** writes.\n${CLIN}`)['01'];
    expect([mention.noteTangled, mention.note]).toEqual([undefined, 'a. Reads the table **PR-02** writes. Changes when a vomit log escalates to the vet.']);
    // A mistyped marker continuing a note (CUL-2913's continuation) tangles it too.
    expect(rows(`**PR-01:** a.\n**PR 02:** b.\n${DW}`)['01'].noteTangled).toBe('**PR 02:** b.');
    expect(rows('**PR-01:** a.\n\n* one.')['01'].noteTangled).toBeUndefined();
  });

  it('opens no list from a marker in a fence, an HTML comment, indented code or a quote', () => {
    const DW = '* Done when merged. Verify with: tests.';
    expect(note(`\`\`\`md\n**PR-02:** example\n${DW}\n\`\`\`\n`, '02')).toBe('example');
    expect(note(`**PR-02:** example\n\`\`\`\n${DW}\n\`\`\``, '02')).toBe('example');
    expect(note(`\`\`\`\`md\n\`\`\`\n**PR-02:** example.\n${DW}\n\`\`\`\n\`\`\`\`\n`, '02')).toBe('example.');
    expect(note(`\`\`\`\n~~~\n**PR-02:** example.\n${DW}\n~~~\n\`\`\`\n`, '02')).toBe('example.');
    expect(note(`    **PR-02:** example.\n${DW}`, '02')).toBe('example.');
    expect(note(`<!-- **PR-02:** draft.\n${DW}\n-->`, '02')).toBe('draft.');
    expect(note(`<!--\n**PR-02:** draft.\n${DW}\n-->`, '02')).toBe('draft.');
    expect(note(`<!-- **PR-02:** draft. -->\n${DW}`, '02')).toBe('draft. -->');
    expect(note(`> **PR-02:** superseded.\n\n${DW}`, '02')).toBe('superseded.');
    // After a closed fence or comment, a note reads its list again.
    expect(note(`\`\`\`\nx\n\`\`\`\n\n**PR-02:** b.\n${DW}`, '02')).toBe('b. Done when merged. Verify with: tests.');
    expect(note(`<!-- x -->\n\n**PR-02:** b.\n${DW}`, '02')).toBe('b. Done when merged. Verify with: tests.');
  });

  it('reads every row of a copy of a live page (Vet instructions, 2026-11-13, trimmed)', () => {
    const p = parsePage(fs.readFileSync(path.join(__dirname, 'fixtures/vet-instructions.2026-11-13.page.md'), 'utf8'));
    const n = Object.fromEntries(p.rows.map((x) => [x.id, x]));
    for (const id of ['01', '02', '03', '04', '05', '06', '07', '08']) {
      expect(n[id].note).toMatch(/Done when [a-z]/);
      expect(n[id].note).toMatch(/Verify with:/);
    }
    expect(n['07'].hotspots).toEqual(['lib/session.ts', 'lib/notificationRouting.ts']);
    expect(n['01'].hotspots).toEqual(['CLAUDE.md']);
    expect(n['02'].note).toContain('RLS:');
  });
});

// CUL-3367: three live pages open their notes `**PR-NN** · words`, and none was read. A line
// added under one, as the missing-note text asks, then read as the whole note: six rows lost
// their merge gate, and each child would have merged its own PR.
describe('how a note opens, and the gate it holds', () => {
  const TABLE = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | x | — | A |\n| 02 | CUL-2 | y | — | A |\n\n';
  const read = (body: string) => {
    const { note, mergeGate, hotspots, noteUnread } = parsePage(TABLE + body).rows[0];
    return { note, mergeGate, hotspots, noteUnread };
  };
  const WORDS = 'Done when: x. Verify with: y. Merge gate: after the cut tag. Hotspot: `lib/a.ts`.';
  const WHOLE = { note: WORDS, mergeGate: 'after the cut tag', hotspots: ['lib/a.ts'] };

  it.each(['**PR-01:**', '**PR-01** (CUL-1):', '**PR-01** ·', '**PR-01 ·**', '**PR-01** —', '**PR-01 —**', '**PR-01** –', '**PR-01** -', '**PR-01**:', '**PR-01 to PR-02:**'])('"%s" opens a note, in a list or not', (mark) => {
    for (const lead of ['', '* ', '1. ']) expect(read(`${lead}${mark} ${WORDS}\n`)).toEqual(WHOLE);
  });

  it('a title inside the bold is the note\'s first words', () => {
    for (const mark of ['**PR-01 · The reader.**', '**PR-01 — The reader**', '**PR-01 The reader:**']) expect(read(`* ${mark} ${WORDS}`)).toMatchObject({ mergeGate: 'after the cut tag', hotspots: ['lib/a.ts'], noteUnread: undefined });
    expect(read(`**PR-01 · The reader** ${WORDS}`).note).toBe(`The reader. ${WORDS}`);
  });

  it('a line added under a note leaves its gate and its files standing', () => {
    expect(read(`* **PR-01** · ${WORDS}\n\n**PR-01:** Mode: BUILD.`)).toEqual({ ...WHOLE, note: `${WORDS} Mode: BUILD.` });
  });

  // The row has a note, so nothing would say this line was missed but its first words.
  it.each([
    '**PR-01** Merge gate: after the cut tag.', 'PR-01: Merge gate: after the cut tag.', '### PR-01 · Hotspot: `lib/a.ts`.', '*PR-1* Fork: one table or two?',
    'PR-01 Done when: y.', 'PR-01 Verify: y.', 'PR-01 Verify with: y.', 'PR-01 GA gate: y.', 'PR-01 Mode: BUILD.', 'PR-01 Forks: y, z.', 'PR-01 is plan-gated.',
  ])('a second note no mark opens is named beside the one that was read: %s', (line) => {
    expect(read(`**PR-01:** Done when: x.\n\n${line}\n`)).toEqual({ note: 'Done when: x.', mergeGate: undefined, hotspots: [], noteUnread: line });
  });

  it.each(['PR-01 lands first.', 'Merge gate: PR-01 has landed.', '| PR-01 | Merge gate: x |', '**PR-02** · Merge gate: x.'])('a line that is no note of the row is not taken for one: %s', (line) => {
    expect(read(`**PR-01:** Done when: x.\n\n${line}\n`).noteUnread).toBeUndefined();
  });

  it.each([
    ['none', undefined], ['None', undefined], ['none; the reaction gates PR-02', undefined], ['none (see the round)', undefined], ['n/a', undefined], ['—', undefined],
    ['none of the others may be open', 'none of the others may be open'],
  ])('"Merge gate: %s."', (gate, mergeGate) => {
    expect(read(`**PR-01:** Done when: x. Merge gate: ${gate}.`).mergeGate).toBe(mergeGate);
  });
});
