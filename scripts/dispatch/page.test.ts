// The plan-page reader (CUL-1615): a page's rows, its build notes and the gates they hold, over
// live pages as they were saved and over small made-up ones. What the order section, After, Done
// means and Merge gate mean is in rules.test.ts; what makes a note whole is in ready.test.ts.

import { ENGINES_V3, OUT_OF_BETA } from './fixtures/facts-2026-10-05.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { hotspotsOf, parsePage, slugOf, aliasOf } from './page.ts';
import { gateOf, planDispatch, type PlanInput } from './plan.ts';
import { kickoff } from './preflight.ts';

const ev3 = parsePage(ENGINES_V3.description);
const oob = parsePage(OUT_OF_BETA.description);
const row = (p: typeof ev3, id: string) => p.rows.find((r) => r.id === id)!;
const saved = (name: string) => fs.readFileSync(path.join(__dirname, `fixtures/${name}.page.md`), 'utf8');

// Three rows that wait for nothing, and what the page says under them.
const HEAD = '| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n';
const table = (...rows: string[]) => `${HEAD}${rows.map((r) => `${r}\n`).join('')}\n`;
const THREE = table('| 01 | CUL-1 | x | — | A |', '| 02 | CUL-2 | y | — | A |', '| 03 | CUL-3 | z | — | A |');
const read = (body: string, rows = THREE) => Object.fromEntries(parsePage(rows + body).rows.map((r) => [r.id, r]));
const note = (body: string, id = '01') => read(body)[id].note;
// What a row's note came to: its words, what they hold, and what about it needs a reader.
const came = (body: string, id = '01') => {
  const { note: words, mergeGate, hotspots, noteUnread, noteTangled } = read(body)[id];
  return { note: words, mergeGate, hotspots, noteUnread, noteTangled };
};
const NOTE = 'Mode: BUILD. Done when: it prints. Verify with: the suite.';

describe('rows', () => {
  it('reads every run-order row, and never the Board table', () => {
    expect(ev3.rows.filter((r) => r.id).map((r) => r.id)).toContain('36a');
    expect(oob.rows.filter((r) => r.id)).toHaveLength(53);
    // The Board's own table (`| PR | Issue | State |`) is dispatch's output: never a row.
    expect(oob.rows.filter((r) => r.id === '12')).toHaveLength(1);
    expect(parsePage(`## Board\n\n${table('| 09 | CUL-9 | a copy | — | A |')}`).rows).toEqual([]);
  });

  it('reads a ✓ PR cell as shipped evidence by title, unescaping what Linear escaped', () => {
    expect(row(ev3, '01').shippedTitle).toBe('Speak a read verdict or status this build does not know safely, on phone and server (CUL-1277)');
    expect(row(ev3, '03 + 04').shippedTitle).toContain('analyze-* write-back');
    expect(row(ev3, '04b').bundle).toBe(true);
  });

  // No page is written with ` auto` any more (CUL-3367 R6); one that still has it reads the same.
  it('reads past an old auto mark, and reads sub-issues and parents', () => {
    expect(row(oob, '27b')).toMatchObject({ auto: true, issues: ['CUL-1569'], parents: ['CUL-1217'], named: [] });
    expect(row(oob, '27')).toMatchObject({ issues: ['CUL-1217'], parents: [], named: ['CUL-1568'] });
    expect(row(ev3, '21')).toMatchObject({ issues: ['CUL-1415', 'CUL-1416'], parents: ['CUL-1139', 'CUL-1144'] });
    // `CUL-1133 (+ CUL-819, CUL-531)` annotates; the row's issue is CUL-1133.
    expect(row(ev3, '27')).toMatchObject({ issues: ['CUL-1133'], parents: [], named: [] });
  });

  // Every page writes its ids as links, with the id again in the address (50 of 52 parents went unread).
  it.each([
    ['@9 (of @8)', { issues: ['CUL-9'], parents: ['CUL-8'], named: [] }],
    ['@9 (@7)', { issues: ['CUL-9'], parents: [], named: ['CUL-7'] }],
    // A note about an id is not the row's: only an id that stands alone says which part the row is.
    ...['+ @7, @6', '+ @7', 'less @7, merged', '@7 shipped on its own', 'not @7', '@7, @6'].map((note): [string, object] => [`@9 (${note})`, { issues: ['CUL-9'], parents: [], named: [] }]),
    ['@9, @5 (of @8, @7)', { issues: ['CUL-9', 'CUL-5'], parents: ['CUL-8', 'CUL-7'], named: [] }],
    ['(of @8)', { issues: [], parents: ['CUL-8'], named: [] }],
  ])('reads an issue cell the same with its ids bare or linked: %s', (cell, is) => {
    const linked = (at: string) => cell.replace(/@(\d)/g, `[CUL-$1](${at})`);
    for (const c of [cell.replace(/@/g, 'CUL-'), linked('https://linear.app/x/issue/CUL-$1'), linked('<https://linear.app/x/issue/CUL-$1/the-title>')])
      expect(parsePage(`${HEAD}| 01 | ${c} | x | — | AI |\n`).rows[0]).toMatchObject(is);
  });

  it.each([
    ['01 ✓ #7', { id: '01', shippedNumber: 7 }],
    // The house links every pull request, and Linear puts the repository before a number it links itself.
    ['01 ✓ [#7](https://github.com/o/r/pull/7)', { id: '01', shippedNumber: 7 }],
    ['01 ✓ [o/my-r.x#7](https://linear.app/x/review/the-reader-0a1b)', { id: '01', shippedNumber: 7 }],
    ['01 ✓ [The reader (CUL-1)](https://linear.app/x/review/the-reader-0a1b)', { id: '01', shippedTitle: 'The reader (CUL-1)' }],
    ['01 ✓ The reader, `analyze-\\*` too ([CUL-1](https://linear.app/x/issue/CUL-1))', { id: '01', shippedTitle: 'The reader, `analyze-*` too (CUL-1)' }],
    ['**01**', { id: '01' }],
    ['01 + 02', { id: '01 + 02' }],
    ['—', { id: '' }],
  ])('the PR cell "%s" is read, its issue filed or not', (cell, is) => {
    for (const issue of ['CUL-1', 'to file']) {
      const [only] = parsePage(table(`| ${cell} | ${issue} | x | — | A |`)).rows;
      expect(only).toMatchObject(is);
      expect(only.unreadable).toBeUndefined();
    }
  });

  it.each(['12 maybe', '**12 (on hold)**', '~~12~~', 'PR-12', '1'])('a PR cell it cannot read says so, and its row stays on the plan: %s', (cell) => {
    expect(parsePage(table(`| ${cell} | CUL-1 | x | — | A |`)).rows).toMatchObject([{ id: '', unreadable: `PR cell unreadable: "${cell.replace(/\*\*/g, '')}"` }]);
  });

  it('a tick with nothing to show for it says so', () => {
    expect(read('', table('| 01 ✓ | CUL-1 | x | — | A |'))['01'].unreadable).toBe('PR cell has ✓ with no evidence: "01 ✓"');
  });

  it.each([
    ['in bold with no number and no issue', '| **Wave 2: the reader** | | | | |', 'Wave 2: the reader'],
    ['in bold, with words beside it', '| **Wave 2: the reader** | two rows | | | |', 'Wave 2: the reader'],
    ['bold in part, with nothing beside it', '| **Not now** (PM, 2026-12-20) | | | | |', 'Not now (PM, 2026-12-20)'],
    ['in no bold at all, with dashes beside it', '| Later | — | – | - | |', 'Later'],
  ])("a line %s is a wave's title, for the rows under it", (_what, line, wave) => {
    expect(parsePage(table(line, '| 01 | CUL-1 | x | — | A |')).rows).toMatchObject([{ id: '01', wave }]);
  });

  it('a note for two rows ends the order rules, as one for a single row does', () => {
    const under = (notes: string) => parsePage(`${table('| 01 | CUL-1 | x | — | A |', '| 02 | CUL-2 | y | — | A |')}\n### Never at the same time\n\n* PR-01 → PR-02.\n\n${notes}`).order.map((r) => r.kind);
    for (const notes of ['**PR-01:** prints.\n\n**PR-01 and PR-02:** both edit the reader.\nDone when: they print.', '* **PR-01:** prints.\n\n* **PR-01 and PR-02:** both edit the reader.']) expect([notes, under(notes)]).toEqual([notes, ['chain']]);
    expect(under('**PR-01:** runs last.\n\n* PR-01 and PR-02, one at a time.')).toEqual(['chain', 'unread', 'one-at-a-time']);
  });

  // The line keeps its complaint, and the rows under it still stand with the ones set aside.
  it.each(['| **Not now** (PM, 2026-12-20) | | they asked to park it | | |', '| Not now | — | parked by the PM | | |', '| Later | | | — | A |'])("a title with words beside it is said, and is the wave's too: %s", (line) => {
    const [title, row] = parsePage(table(line, '| 01 | CUL-1 | x | — | A |')).rows;
    expect([title.unreadable !== undefined, row.id, row.wave]).toEqual([true, '01', line.split('|')[1].replace(/\*\*/g, '').trim()]);
  });

  // "TBD" became the title, and the row the PM had parked under "Not now" started.
  it("a cell nobody can read that opens with a number, stands beside an issue, or sets nothing aside is no wave's title", () => {
    for (const line of ['| 2 rows | | the reader | — | A |', '| 08 (later) | | the lamp | — | A |', '| the reader | CUL-2 | y | — | A |', '| Later | CUL-2 | y | — | A |', '| TBD | — | y | — | A |', '| PR-04 | | y | — | A |', '| U1 | — | y | — | — |']) expect(parsePage(table('| **Wave 1** | | | | |', line, '| 01 | CUL-1 | x | — | A |')).rows.map((r) => r.wave)).toEqual(['Wave 1', 'Wave 1']);
  });

  it('a row with nothing beside its number is a row, and a wave ends with its table', () => {
    expect(parsePage(table('| 04 | | | | |')).rows).toMatchObject([{ id: '04', wave: '' }]);
    const two = table('| **Later** | | | | |', '| 01 | CUL-1 | x | — | A |') + table('| 02 | CUL-2 | y | — | A |');
    expect(parsePage(two).rows.map((r) => r.wave)).toEqual(['Later', '']);
  });

  it('a blank line of the table ends no wave', () => {
    expect(parsePage(table('| **Later** | | | | |', '| | | | | |', '| 01 | CUL-1 | x | — | A |')).rows.at(-1)).toMatchObject({ id: '01', wave: 'Later' });
  });

  it('a number the page gives twice is said on both rows, a joined row included', () => {
    const says = (...cells: string[]) => parsePage(table(...cells.map((c) => `| ${c} | CUL-1 | x | — | A |`))).rows.map((r) => r.unreadable);
    expect(says('01', '02', '02')).toEqual([undefined, 'the page gives PR-02 to more than one row', 'the page gives PR-02 to more than one row']);
    expect(says('01 + 02', '02')).toEqual(['the page gives PR-02 to more than one row', 'the page gives PR-02 to more than one row']);
  });

  it('a bare number in After is a row the page has, a half of a joined one included', () => {
    const { after } = read('', table('| 02 + 03 | CUL-2 | y | — | A |', '| 04 | CUL-4 | w | 03, 09 | A |'))['04'];
    expect(after).toEqual([{ kind: 'pr', row: '03', text: '03' }, { kind: 'unknown', text: '09' }]);
  });

  it('a page may have two run-order tables, one with a Status column; a table with other columns is none', () => {
    const other = '| PR | Issue | State | By | Lane |\n|---|---|---|---|---|\n| 09 | CUL-9 | w | — | A |\n\n';
    const status = '| PR | Issue(s) | What it is | After | Lane | Status |\n|---|---|---|---|---|---|\n| 04 | CUL-4 | w | — | A | open |\n';
    expect(parsePage(THREE + other + status).rows.map((r) => r.id)).toEqual(['01', '02', '03', '04']);
  });

  // A page sets rows aside under a heading, or under a line in bold, and ready.ts holds them.
  it.each<[string, string, string[]]>([
    ['its heading', '## Run order\n\nEvery row waits for its own line.\n\n', ['Run order']],
    ['each heading it is inside', '## Later\n\n### Run order\n\n', ['Later', 'Run order']],
    ['and none it has left', '# The plan\n\n## Later\n\n### The log\n\n## Run order\n\n', ['The plan', 'Run order']],
    ['one that names an issue', '## Later, with <issue id="0a1b">CUL-9001</issue>\n\n', ['Later, with CUL-9001']],
    ['a line in bold straight above it', '## Run order\n\n**Later**\n', ['Run order', 'Later']],
    ['one past blank lines, with a colon', '## Run order\n\n**Later**:\n\n\n', ['Run order', 'Later']],
    ['one with a colon, and a paragraph between', '## Run order\n\n**Later**:\n\nThe rest of it.\n\n', ['Run order', 'Later']],
    ['one with a paragraph between', '## Run order\n\n**Later**\n\nThe rest of it.\n\nAnd more.\n\n', ['Run order', 'Later']],
    ['the last of two such lines', '## Run order\n\n**Later**\n\n**Now**\n\n', ['Run order', 'Now']],
    ['none from above its heading', '**Later**\n\n## Run order\n\n', ['Run order']],
    ['the bold words that open the line above it', '## Run order\n\n**Later:** nothing yet.\n\n', ['Run order', 'Later:']],
    ['and no such line further up', '## Run order\n\n**Later:** nothing yet.\n\nThe rest of it.\n\n', ['Run order']],
    ['one of each', '## Run order\n\n**Later**\n\n**Not now (PM, 2027-01-05):** they asked to park it.\n\n', ['Run order', 'Later', 'Not now (PM, 2027-01-05):']],
    ['nothing', '', []],
  ])('a table stands under %s', (_what, above, under) => {
    expect(parsePage(`${above}${table('| 01 | CUL-1 | x | — | A |')}`).rows.map((r) => r.under)).toEqual([under]);
  });

  it('a second table stands under its own heading, and with none under the last one of the page', () => {
    const under = (...parts: string[]) => parsePage(parts.join('')).rows.map((r) => r.under);
    const [one, two] = ['01', '02'].map((id) => table(`| ${id} | CUL-1 | x | — | A |`));
    expect(under('## Run order\n\n', one, '## Later\n\n', two)).toEqual([['Run order'], ['Later']]);
    expect(under('## Run order\n\n', one, '**Later**\n\n', two)).toEqual([['Run order'], ['Run order', 'Later']]);
    expect(under('## Run order\n\n**Later**\n\n', one, two)).toEqual([['Run order', 'Later'], ['Run order']]);
  });

  it.each([
    ['its What says so', '| 01 | CUL-1 | the migration for the column | — | A |', '**PR-01:** the column.', true],
    ['its lane is the schema', '| 01 | CUL-1 | x | — | schema |', '**PR-01:** the column.', true],
    // CUL-2995: Correct the visit's PR-03 read as no migration; each half stands alone.
    ['its lane holds the schema among others', '| 01 | CUL-1 | x | — | Schema + sync |', '**PR-01:** the column.', true],
    ['its note is plan-gated for one', '| 01 | CUL-1 | x | — | A |', '**PR-01:** schema only. Plan-gated: migration, applied after the PM types it.', true],
    ['its note opens with one', '| 01 | CUL-1 | x | — | A |', '**PR-01** (CUL-1 :) note): Migration.', true],
    ['its note names the file', '| 01 | CUL-1 | x | — | A |', '**PR-01:** adds `supabase/migrations/151_a.sql`.', true],
    ['its note only says there is none', '| 01 | CUL-1 | x | — | A |', '**PR-01:** no migration here.', false],
  ])('whether a row changes the database: %s', (_what, line, body, is) => {
    expect(read(body, table(line))['01'].migration).toBe(is);
  });
});

// Under the go these lines are all that keeps two rows apart (CUL-3367).
describe('order rules and critical paths of a page', () => {
  it("reads a live page's rules, and says the three it cannot", () => {
    expect(ev3.order.map((r) => (r.kind === 'unread' ? `not read: ${r.text}` : [r.kind, ...r.rows].join(' ')))).toEqual([
      'not read: `detection.ts`: Lane C (PR-14 → 14b → 14c → 14d → 14e), then PR-19, PR-32, PR-33, one at a time',
      'chain 11a 11b 09 13a',
      'chain 26 28 29',
      'not read: `app/vet-visits/*` and the Signal screen: PR-35 then PR-36',
      'chain 27a 27',
      // Two rows on "different mock pages" may still have to take turns: it never says they run together.
      'not read: Allowed, and named: PR-20 and PR-24 are both discovery but publish to different mock pages; PR-26 and PR-27 run side by side (server vs `components/designV2/`).',
    ]);
  });

  it('a rule in bold is a rule; a build note after a blank line ends the section', () => {
    const rules = (body: string) => parsePage(`${THREE}### Never at the same time\n\n${body}`).order.map((r) => (r.kind === 'unread' ? 'not read' : `${r.kind} ${r.rows.join(' ')}`));
    expect(rules('**PR-03 → PR-02**: both edit the reader.\n\n* **PR-01 and PR-02**, one at a time.\n\n**PR-01, 03:** one screen.')).toEqual(['chain 03 02', 'one-at-a-time 01 02', 'one-at-a-time 01 03']);
    // Straight under a rule, with no blank line between, it is one more line of the section.
    expect(rules('* PR-03 → PR-02.\n* **PR-01:** waits for PR-02.')).toEqual(['chain 03 02', 'not read']);
    for (const next of [`**PR-01:** ${NOTE}`, `**PR-01 · The reader.** Reads what PR-02 prints.`, `**PR-01 and PR-02** · ${NOTE}`]) expect(rules(`* PR-03 → PR-02.\n\n${next}`)).toEqual(['chain 03 02']);
  });

  it('ranks a labelled sub-chain right after its line, and never reads the Board reprint', () => {
    expect(ev3.paths.map((p) => p.steps[0])).toEqual(['11b', '10', '18a', '24', '14d']);
    expect(oob.paths.map((p) => p.label)).not.toContain('Critical paths');
    expect(oob.pathLines.at(-1)).toEqual({ label: 'Critical path to GA', text: 'PR-50 → PR-51 → PR-52 → PR-53 → PR-61' });
    // What runs beside a path ranks after the path itself.
    expect(parsePage(`${THREE}**Critical path:** PR-01 (with PR-03 beside it) → PR-02.`).paths[0].steps).toEqual(['01', '02', '03']);
  });
});

// What it costs that a line could not be read: every start when it is the page's rule or its
// finish line, its own row when it is the row's. The go covers the three rows, nothing is running.
describe('what a go starts', () => {
  const starts = ({ cell = '02', what = 'The reader', after = '—', order = '', done = 'Done means (rows): 01, 02, 03', two = `**PR-02:** ${NOTE}` }) => {
    const description = `${table('| 01 | CUL-1 | The printer | — | A |', `| ${cell} | CUL-2 | ${what} | ${after} | A |`, '| 03 | CUL-3 | The writer | — | A |')}${order}\n\n${done}\n\n## Build notes\n\n**PR-01:** ${NOTE}\n\n${two}\n\n**PR-03:** ${NOTE}\n`;
    const plan = planDispatch({
      now: '2026-10-05T21:10:00Z', project: { name: 'Tiny: a test page', description }, prs: [], claims: [], sessions: {}, launches: [], mainMigrations: [],
      issues: Object.fromEntries(['CUL-1', 'CUL-2', 'CUL-3', 'CUL-800', 'CUL-801'].map((id) => [id, { id, state: id === 'CUL-800' ? 'Done' : 'Todo', labels: [], blockedBy: [] }])),
      go: { session: 's', offer: 'o', go: 'g', at: '2026-10-05T20:00:00Z', listedAt: '2026-10-05T19:55:00Z', rows: [['01', 'The printer'], ['02', what], ['03', 'The writer']].map(([r, w]) => ({ row: r, what: w })) },
    } as PlanInput);
    return plan.unread.length ? 'nothing' : plan.launch.join(' ');
  };

  it.each<[string, Parameters<typeof starts>[0], string]>([
    ['a page with nothing to wait for', {}, '01 02 03'],
    ['a rule in order', { order: '### Never at the same time\n\n* PR-01 → PR-02.' }, '01 03'],
    ['a rule in words', { order: '### Never at the same time\n\n* PR-01 before PR-02.' }, 'nothing'],
    ['an order that also gives leave', { order: '**Never at the same time:** PR-01 → PR-02 and PR-03, which may run together.' }, 'nothing'],
    ['a wait the page has met', { after: 'CUL-800 merged' }, '01 02 03'],
    ['two waits in one item, one of them met', { after: 'your answers on CUL-800 and CUL-801' }, '01 03'],
    ['a tick on a row that has not merged', { after: 'PR-01 (its column) ✓' }, '01 03'],
    ['a wait behind the dash', { after: '— until PR-03 merges' }, '01 03'],
    ['a finish line with an exception', { done: 'Done means (rows): 01 to 03 except 02' }, 'nothing'],
    ['a second finish line', { done: 'Done means (rows): 01, 02\n\nDone means (rows): 03' }, 'nothing'],
    ['a title on hold', { what: 'The reader (on hold)' }, '01 03'],
    ['a struck title', { what: '~~The reader~~' }, '01 03'],
    ['a wait written in the note', { two: `* **PR-02:** ${NOTE}\n  * Waits on Gate 8 of CUL-801.` }, '01 03'],
    ['an empty finish line in the note', { two: '**PR-02:** Mode: BUILD. Done when:\nVerify with: the suite.' }, '01 03'],
    ['a note no marker opens', { two: `### PR-02 the reader\n\n${NOTE}` }, '01 03'],
    ['a gate nobody could read beside the note', { two: `### PR-02 the reader\n\nMerge gate: the look.\n\n**PR-02:** ${NOTE}` }, '01 03'],
    ['a struck number', { cell: '~~02~~', done: 'Done means (rows): 01, 03' }, '01 03'],
    ['a number given twice', { cell: '03', done: 'Done means (rows): 01, 03' }, '01'],
    ['a finish line that names a row the page has not', { cell: '~~02~~' }, 'nothing'],
  ])('%s', (_what, page, rows) => {
    expect(starts(page)).toBe(rows);
  });
});

describe('the files and gates a note names', () => {
  it('reads a merge gate whole, past the dots in a version number', () => {
    expect(row(oob, '60').mergeGate).toBe('1.2.0 is the installed build');
    expect(row(oob, '60').migration).toBe(true);
  });

  it('applies a ranged note to every row in it', () => {
    expect(row(oob, '51').hotspots).toEqual(['lib/appConfig.ts', 'lib/betaFeatures.ts', 'app/settings/beta.tsx', 'CLAUDE.md']);
  });

  it.each([
    ['Hotspot: the mock page.', ['the mock page']],
    ['Hotspot: `./lib/a.ts` and `lib/b.ts` (new).', ['lib/a.ts', 'lib/b.ts']],
    ['Hotspot: `lib/a.ts` and the mock page.', ['lib/a.ts', 'the mock page']],
    // Files every session shares are known anywhere in a note.
    ['edits `generate-signal/pipeline.ts` in the summary step', ['supabase/functions/generate-signal/pipeline.ts']],
    ['Adds a line to STATUS.md.', ['STATUS.md']],
    ['Adds a rule to CLAUDE.md.', ['CLAUDE.md']],
    ['Edits the reader.', []],
  ])('"%s" shares %j', (words, files) => {
    expect(hotspotsOf(words)).toEqual(files);
  });

  it('a joined row has the notes, the files and the gates of both its halves', () => {
    const joined = table('| 01 | CUL-1 | x | — | A |', '| 02 + 03 | CUL-2 | y | — | A |');
    expect(read('**PR-02:** The reader.\n\n**PR-03:** The writer. Merge gate: the look. Hotspot: `lib/a.ts`.', joined)['02 + 03']).toMatchObject({ note: 'The reader. The writer. Merge gate: the look. Hotspot: `lib/a.ts`.', mergeGate: 'the look', hotspots: ['lib/a.ts'] });
    expect(read('**PR-02:** The reader.\n\nPR-03: Merge gate: the look.', joined)['02 + 03'].noteUnread).toBe('PR-03: Merge gate: the look.');
  });
});

// The number the PM said yes to: a go stops for a project that has passed it.
describe('the forecast', () => {
  const says = (line: string) => {
    const { forecast, forecastUnread } = parsePage(`${THREE}${line}\n`);
    return { forecast, forecastUnread };
  };

  it.each<[string, number]>([
    ['Forecast: 8 rows', 8],
    ['**Forecast:** 8 rows (CUL-9001).', 8],
    ['* Forecast: about 12 rows', 12],
    ['Forecast: 8 build rows', 8],
    ['Forecast: 1 row', 1],
    ['Forecast: 8 rows. New forecast: 11 rows, said yes to on 2026-11-20.', 11],
    ['Forecast: 8 rows. The first forecast: 5 rows. At 11 the plan returns.', 8],
    ['Forecast: 8 rows.\n\n* **New forecast:** 11 rows', 11],
    ['New forecast: about 11 rows', 11],
    ['Forecast: 8 rows. New forecast about 11 rows.', 11],
    ['Forecast: a handful; the first forecast: 5 rows.\n\nForecast: 8 rows', 8],
    ['Forecast: 8 rows. New forecast: 11 rows. New forecast 14 rows', 14],
    ['Forecast: 8 rows. At 11 a new forecast is asked for.', 8],
    ['Forecast (PM, 2026-12-20): 14 rows', 14],
    ['Forecast: 8 rows\n\nNew forecast (22 rows)', 22],
    ['Forecast: 8 rows\n\nNew forecast (22 rows), 9 rows of them landed', 22],
    ['Forecast: 8 rows\n\n**New forecast (PM, 2027-01-02):** 22 rows', 22],
    ['Forecast: 8 rows. New forecast (PM, 2027-01-02): 22 rows. New forecast (PM, 2027-01-09): 25 rows', 25],
    ['Forecast: a handful.\n\nForecast: 8 rows', 8],
  ])('"%s" counts %d', (line, forecast) => {
    expect(says(line)).toEqual({ forecast, forecastUnread: undefined });
  });

  it.each(['Forecast: a handful', '**Forecast:** 8 to 10 rows', 'Forecast: 8', 'Forecast: eight rows', 'Forecast: 8 days'])('"%s" gives no number of rows, and is said', (line) => {
    expect(says(line)).toEqual({ forecast: undefined, forecastUnread: line });
  });

  // Read as the old number, the PM's yes to more would have stopped the go at it.
  it.each(['New forecast: a handful', 'New forecast: 11', 'New forecast (PM, 2027-01-02): a handful'])('"%s", after a number, is asked for and never passed over', (line) => {
    for (const between of [' ', '\n\n']) expect(says(`Forecast: 8 rows.${between}${line}`)).toEqual({ forecast: undefined, forecastUnread: line });
  });

  it('a long one is cut where it is said', () => {
    expect(says(`Forecast: ${'as many as it takes, '.repeat(6)}`).forecastUnread).toHaveLength(80);
  });

  it('a line that opens as a new forecast is one, however it goes on', () => {
    for (const line of ['New forecast is twenty rows or so', '**New forecast** agreed with the PM']) expect([line, says(`Forecast: 8 rows\n\n${line}`)]).toEqual([line, { forecast: undefined, forecastUnread: line }]);
  });

  it.each(['## Forecast', '**Forecast:**', 'The first forecast: 5 rows', 'Forecasting is for the brief.', 'No line of the page counts them.', 'We may ask for a new forecast: 5 rows'])('"%s" is no forecast, and nothing is said of it', (line) => {
    expect(says(line)).toEqual({ forecast: undefined, forecastUnread: undefined });
  });
});

it('aliases and slugs', () => {
  expect(aliasOf('Engines v3: the accountable engine')).toBe('Engines v3');
  expect(aliasOf(OUT_OF_BETA.name)).toBe('Out of beta');
  expect(aliasOf('Porch: a page', parsePage('Alias: Lantern\n'))).toBe('Lantern');
  expect(slugOf('Vet visits (phase 2)')).toBe('vet-visits-phase-2');
});

// CUL-2913, CUL-2915: a note that runs onto a second line, past a blank line in a list, or under a
// nested label keeps it, so a kept word there gates the row.
describe('a build note on more than one line', () => {
  const PAGE = saved('preflight-project');
  const PR06 = '**PR-06:** Builds `scripts/dispatch/fixtureE.ts`. Done when: the tidy lands. Verify with: the fixture jest suite.';
  // The kickoff prints what the go covers, and PR-06 is off this page's finish line as saved.
  const ON_PATH = PAGE.replace('Done means (rows): 01, 02, 03, 04, 05, 07', 'Done means (rows): 01, 02, 03, 04, 05, 06, 07');
  const issues: PlanInput['issues'] = {};
  for (let i = 1; i <= 7; i++) issues[`CUL-900${i}`] = { id: `CUL-900${i}`, state: 'Todo', labels: [] };
  const kicked = (description: string) => {
    const f: PlanInput = {
      now: '2026-11-28T12:00:00Z', project: { name: 'Fixture go: a project for the preflight', description, firstDispatch: true },
      prs: [], issues, claims: [], sessions: {}, launches: [], mainMigrations: ['supabase/migrations/149_before.sql'],
    };
    const plan = planDispatch(f);
    return kickoff(plan, { name: f.project.name, alias: plan.alias });
  };
  // Row 06 of the page, once its note reads as given, and proof that the gate and the kickoff saw it.
  const through = (given: string) => {
    const description = ON_PATH.replace(PR06, given);
    const r = row(parsePage(description), '06');
    expect(r.note).toContain('supabase/migrations/151_fixture_tidy.sql');
    expect(r.migration).toBe(true);
    expect(gateOf(r)).toMatchObject({ line: 'plan', planGated: expect.arrayContaining(['migration']) });
    expect(kicked(description).migrations.map((m) => m.row)).toContain('06');
    return r;
  };

  it('the row alone is routine, so each case below is what gates it', () => {
    expect(ON_PATH).not.toBe(PAGE);
    expect(gateOf(row(parsePage(ON_PATH), '06')).line).toBe('routine');
    const { migrations, asks } = kicked(ON_PATH);
    expect([...migrations.map((m) => m.row), ...asks.flatMap((a) => a.rows)]).not.toContain('06');
  });

  it('reads the second line into the note, and stops at a blank line', () => {
    const r = through('**PR-06:** Builds `scripts/dispatch/fixtureE.ts` and its column in\n`supabase/migrations/151_fixture_tidy.sql`. Hotspot: `scripts/dispatch/common.ts`. Merge gate: the column is applied.\nDone when: the tidy lands.\n\nA paragraph after the notes, never part of one.');
    expect(r.hotspots).toEqual(['scripts/dispatch/common.ts']);
    expect(r.mergeGate).toBe('the column is applied');
    expect(r.note).not.toContain('A paragraph after the notes');
  });

  it("reads a list item's indented second paragraph, and stops at the next bullet", () => {
    const r = through('* **PR-06:** Builds `scripts/dispatch/fixtureE.ts`. Done when: the tidy lands.\n\n  Its column lands in `supabase/migrations/151_fixture_tidy.sql`. Merge gate: the column is applied.\n* a sibling bullet');
    expect(r.mergeGate).toBe('the column is applied');
    expect(r.note).not.toContain('sibling');
  });

  it('carries across more than one blank line, and through a third paragraph', () => {
    through('1. **PR-06:** Builds E.\n\n   The tidy.\n\n\n   Its column in `supabase/migrations/151_fixture_tidy.sql`.');
  });

  it('reads a `**PR-NN** (…):` marker nested two levels deep', () => {
    expect(through('**PR-06** (absorbs CUL-9001 (see CUL-9002 (the tidy))): Builds E. Its column in `supabase/migrations/151_fixture_tidy.sql`.').note.startsWith('Builds E.')).toBe(true);
  });

  it('reads a marker on a heading or in a table row, and nothing under either', () => {
    expect(row(oob, '60').note).not.toMatch(/\| PR \|/);
    expect(note('### **PR-01:** a.\nb')).toBe('a.');
    expect(note('### **PR-01:** a.\n\n  indented')).toBe('a.');
    expect(note('| note | **PR-01:** a. |')).toBe('a. |');
  });

  it.each(['## Next\nsecond', '> quoted', '```\ncode\n```', '~~~\ncode\n~~~', '| a | table |', '---'])('a note stops at a new block: %j', (next) => {
    expect(note(`**PR-01:** a.\n${next}`)).toBe('a.');
  });

  it('joins an indented continuation in a bullet, and closes at the next bullet', () => {
    const n = read('* **PR-01:** tidy, its column in\n  `supabase/migrations/151_a.sql`.\n* **PR-02:** Hotspot: the mock page\n* a sibling bullet');
    expect(n['01'].note).toBe('tidy, its column in `supabase/migrations/151_a.sql`.');
    expect(n['02'].hotspots).toEqual(['the mock page']);
  });

  it('a line that opens with another row in bold never folds into the note above', () => {
    const n = read('* **PR-01:** tidy.\n* **PR-02** (CUL-2 part 2): Done when: x. Verify with: y.');
    expect([n['01'].note, n['02'].note]).toEqual(['tidy.', 'Done when: x. Verify with: y.']);
    expect(note('**PR-01:** tidy.\n**PR-02** (the column) waits on the ruling.')).toBe('tidy.');
    expect(row(ev3, '14c').note).not.toContain('safety finding');
    expect(row(ev3, '14d').note).toContain('safety finding');
  });

  // Adversarial pass 2's three: each errs loud now.
  it('a row named in the middle of a note is prose about it, and the note runs on', () => {
    const n = read('* **PR-01:** waits on **PR-03** (the weight migration): Hotspot: `src/a.ts`. Merge gate: the sign off.\n* **PR-02:** builds A,\n  waits on **PR-03** to land; kept: schema change.');
    expect(n['01']).toMatchObject({ hotspots: ['src/a.ts'], mergeGate: 'the sign off' });
    expect(n['02'].note).toContain('kept: schema change');
    expect(n['03'].note).toBe('');
  });

  it('reads a phrase Hotspot per line, so the line joined after it keeps the clash', () => {
    const n = read('* **PR-01:** Hotspot: the mock page\n  Kept: schema change.');
    expect(n['01'].hotspots).toContain('the mock page');
    expect(n['01'].note).toContain('Kept: schema change.');
  });

  it('does not join an unindented paragraph, a paragraph outside a list item, or a new block', () => {
    for (const next of ['Unindented, after the list.', '  ## a heading', '  | a | table |', '  **PR-02:** b.', '* **PR-02:** b.']) expect(note(`* **PR-01:** a.\n\n${next}`)).toBe('a.');
    expect(note('* **PR-01:** a.\n\n  **PR-02:** b.', '02')).toBe('b.');
    expect(note('* **PR-01:** a.\n* a sibling bullet\n\n  the sibling\'s own paragraph')).toBe('a.');
    expect(note('* **PR-01:** a.\n> a quote\n\n  after the quote')).toBe('a.');
  });

  it('reads one level still, and an unbalanced label up to its first `):`', () => {
    expect(note('**PR-01** (absorbs CUL-1 (see CUL-2)): x.')).toBe('x.');
    expect(note('**PR-01** (a (b (c (d)))): x.')).toBe('x.');
    expect(note('**PR-01** (a (b): x.')).toBe('x. (a (b)');
    expect(note('**PR-01** (a) b): x.')).toBe('x. (a) b)');
    expect(note('**PR-01** (closes `)(`): x `supabase/migrations/1_a.sql`.')).toContain('supabase/migrations/1_a.sql');
    // Balanced first: an inner `):` stays in the label.
    expect(note('**PR-01** (a (b): c): x.')).toBe('x.');
    // A leading `**PR-NN** (…)` with no `):` on its line is prose, as before.
    expect(note('**PR-01** (the column) waits on the ruling.')).toBe('');
  });

  it('drops a clean label, unless it may say what the row waits for', () => {
    expect(note('**PR-01** (CUL-1, was PR-04): x.')).toBe('x.');
    for (const label of ['(CUL-1, on hold until the round is ruled)', '(CUL-1, parked)', '(waits for the look)', '(not now)', '(CUL-1, pending the look)', '(CUL-1, awaiting the look)', '(CUL-1, needs your ruling)', '(CUL-1, runs last)', ...['until', 'unless', 'hold', 'waiting', 'before', 'after', 'once', 'when', 'never', 'needs', 'depends', 'start', 'starts', 'second', 'third', 'alone', 'by itself', 'skip', 'held', 'paused', 'blocked'].map((word) => `(CUL-1, ${word} the look)`)]) expect(note(`**PR-01** ${label}: x.`)).toBe(`x. ${label}`);
  });

  // Adversarial pass 2: a note outside a list, a label closed early, a marker in a label.
  it('rejoins an indented paragraph under a note that is not a list item, by a tab too', () => {
    expect(read('**PR-01:** a.\n\n  Merge gate: the PM signs off.')['01'].mergeGate).toBe('the PM signs off');
    expect(note('* **PR-01:** a.\n\n\tb.')).toBe('a. b.');
  });

  it('keeps the words of a label that closes without `:`, and ignores a marker inside a label', () => {
    expect(note('**PR-01** (CUL-1) waits on schema change (see x): rest.')).toContain('waits on schema change');
    const inner = '**PR-01** (see **PR-02:** x): Kept: schema change.';
    expect([note(inner), note(inner, '02')]).toEqual(['Kept: schema change.', '']);
    const fallback = '**PR-01** (a (see **PR-02:** x): Kept: schema change.';
    expect(note(fallback)).toContain('Kept: schema change.');
    expect(note(fallback, '02')).toBe('');
  });

  it("gives a parent item's paragraph to the parent, never to the nested child", () => {
    const nested = '* **PR-02:** b.\n  * **PR-01:** a.\n\n';
    const parent = `${nested}  Parent paragraph.\n\n    Back to nothing deeper.`;
    expect([note(parent), note(parent, '02')]).toEqual(['a.', 'b. Parent paragraph. Back to nothing deeper.']);
    const child = `${nested}    Child paragraph.`;
    expect([note(child), note(child, '02')]).toEqual(['a. Child paragraph.', 'b.']);
  });
});

// CUL-2926: the house's page style writes a build note as a lead sentence, then a bulleted
// list at the left margin that holds its Done when, its verify line, its files and its
// hotspots. That list is the note's.
describe('a build note written as a lead sentence and a bulleted list', () => {
  it('reads the list after a blank line, nested items and a loose list included', () => {
    expect(read('**PR-01:** a migration, so plan-gated.\n\n* One file:\n  * `supabase/migrations/1_a.sql`;\n\n* Merge gate: applied.\n* Hotspot: `lib/session.ts`.\n')['01']).toMatchObject({
      note: 'a migration, so plan-gated. One file: * `supabase/migrations/1_a.sql`; Merge gate: applied. Hotspot: `lib/session.ts`.',
      migration: true, mergeGate: 'applied', hotspots: ['lib/session.ts'],
    });
  });

  it.each([
    ['with no blank line', '**PR-01:** lead.\n* one.\n* two.', 'lead. one. two.'],
    ['numbered', '**PR-01:** lead.\n\n1. one.\n2) two.', 'lead. one. two.'],
    ['under a lead line with no words', '**PR-01:**\n\n* one.\n* two.', 'one. two.'],
    ["with an item's second paragraph", '**PR-01:** lead.\n\n* one.\n\n  more of one.\n* two.', 'lead. one. more of one. two.'],
    ['up to a paragraph at the margin', '**PR-01:** lead.\n\n* one.\n\nThe page again.\n\n* not the note.', 'lead. one.'],
    ['up to a heading', '**PR-01:** lead.\n\n* one.\n\n## Board\n\n* not the note.', 'lead. one.'],
    ['up to a table', '**PR-01:** lead.\n\n* one.\n| a | table |\n* not the note.', 'lead. one.'],
    ['up to a line across the page', '**PR-01:** lead.\n\n* one.\n\n---\n\n* not the note.', 'lead. one.'],
    ['up to a line of stars', '**PR-01:** lead.\n\n* one.\n* * *\n* not the note.', 'lead. one.'],
    ['never under a note on a heading', '### **PR-01:** a.\n\n* not the note.', 'a.'],
    ['never under a note in a list', '* **PR-01:** a.\n* a sibling bullet', 'a.'],
    ['nor under one, past a blank line', '* **PR-01:** a.\n\n* a sibling bullet', 'a.'],
  ])('reads it %s', (_how, body, is) => {
    expect(note(body)).toBe(is);
  });

  it('a marker in the list gives its row its text, and tangles the note above', () => {
    const two = read('**PR-01:** a.\n\n* one.\n\n**PR-02:** b.\n\n* two.');
    expect([two['01'].note, two['02'].note]).toEqual(['a. one.', 'b. two.']);
    // The items after it stay the note's (adversarial pass 2: they may hold its kept words).
    const bullet = read('**PR-01:** a.\n\n* one.\n* **PR-02:** b.\n* two.');
    expect([bullet['01'].note, bullet['02'].note, bullet['01'].noteTangled]).toEqual(['a. one. two.', 'b.', '* **PR-02:** b.']);
    const mid = read('**PR-01:** a.\n\n* see **PR-02:** b.');
    expect([mid['01'].note, mid['02'].note, mid['01'].noteTangled, mid['02'].noteTangled]).toEqual(['a.', 'b.', '* see **PR-02:** b.', undefined]);
  });

  // Adversarial passes 1 and 2: each of these gave a row another's `Done when` and verify
  // line, or cut its own list and lost a kept word. A line that may be another row's now
  // tangles the note: every line kept, and the row marked.
  it.each(['* PR-02 — Done when merged.', '* PR-03a: Done when merged.', '* _PR-02:_ x.', '* `PR-02`: x.', '* (PR-02) x.', '* PR-3 x.', '* CUL-2 — x.', '* PR-02 lands first; this reads its table.'])('a line that opens by naming a row tangles the note it sits in: %s', (named) => {
    const r = read(`**PR-01:** a.\n\n${named}\n* Changes when a vomit log escalates to the vet.`)['01'];
    expect(r.noteTangled).toBe(named);
    expect(r.note).toContain('escalates to the vet');
  });

  it('a row named mid-item tangles nothing; a mistyped marker under a note does', () => {
    expect(came('**PR-01:** a.\n\n* Reads the table **PR-02** writes.')).toEqual({ note: 'a. Reads the table **PR-02** writes.', hotspots: [] });
    expect(read('**PR-01:** a.\n**PR 02:** b.')['01'].noteTangled).toBe('**PR 02:** b.');
  });

  const LIST = '* Done when merged. Verify with: tests.';
  it.each([
    ['a fence', `\`\`\`md\n**PR-02:** b.\n${LIST}\n\`\`\`\n`, 'b.'],
    ['a fence below it', `**PR-02:** b.\n\`\`\`\n${LIST}\n\`\`\``, 'b.'],
    ['a fence inside a longer one', `\`\`\`\`md\n\`\`\`\n**PR-02:** b.\n${LIST}\n\`\`\`\n\`\`\`\`\n`, 'b.'],
    ['a fence inside one of another kind', `\`\`\`\n~~~\n**PR-02:** b.\n${LIST}\n~~~\n\`\`\`\n`, 'b.'],
    ['indented code', `    **PR-02:** b.\n${LIST}`, 'b.'],
    ['a comment', `<!-- **PR-02:** b.\n${LIST}\n-->`, 'b.'],
    ['a comment opened above it', `<!--\nAs it was:\n**PR-02:** b.\n${LIST}\n-->`, 'b.'],
    ['a comment on its own line', `<!-- **PR-02:** b. -->\n${LIST}`, 'b. -->'],
    ['a quote', `> **PR-02:** b.\n\n${LIST}`, 'b.'],
    // After a closed fence or comment, a note reads its list again.
    ['nothing, past a closed fence', `\`\`\`\nx\n\`\`\`\n\n**PR-02:** b.\n${LIST}`, 'b. Done when merged. Verify with: tests.'],
    ['nothing, past a closed comment', `<!-- x -->\n\n**PR-02:** b.\n${LIST}`, 'b. Done when merged. Verify with: tests.'],
  ])('a marker inside %s takes no list with it unless it is real', (_what, body, is) => {
    expect(note(body, '02')).toBe(is);
  });

  it('a mode counts only in a row\'s own note: not in an example, nor on a line two rows share', () => {
    expect(note('**PR-01:** Mode: BUILD.')).toBe('Mode: BUILD.');
    for (const body of ['> **PR-01:** Mode: BUILD.', '```\n**PR-01:** Mode: BUILD.\n```', '**PR-01 and PR-02:** Mode: BUILD.', '**PR-01 to PR-02:** a.\nMode: BUILD.']) expect(note(body)).not.toMatch(/\bMode:/);
  });

  it('reads every row of a copy of a live page (Vet instructions, 2026-11-13, trimmed)', () => {
    const p = parsePage(saved('vet-instructions.2026-11-13'));
    for (const id of ['01', '02', '03', '04', '05', '06', '07', '08']) {
      expect(row(p, id).note).toMatch(/Done when [a-z]/);
      expect(row(p, id).note).toMatch(/Verify with:/);
    }
    expect(row(p, '07').hotspots).toEqual(['lib/session.ts', 'lib/notificationRouting.ts']);
    expect(row(p, '01').hotspots).toEqual(['CLAUDE.md']);
    expect(row(p, '02').note).toContain('RLS:');
  });
});

// CUL-3367: three live pages open their notes `**PR-NN** · words`, and none was read. A line
// added under one, as the missing-note text asks, then read as the whole note: six rows lost
// their merge gate, and each child would have merged its own PR.
describe('how a note opens, and the gate it holds', () => {
  const WORDS = 'Done when: x. Verify with: y. Merge gate: after the cut tag. Hotspot: `lib/a.ts`.';
  const WHOLE = { note: WORDS, mergeGate: 'after the cut tag', hotspots: ['lib/a.ts'] };

  it.each(['**PR-01:**', '**PR-01** (CUL-1):', '**PR-01** ·', '**PR-01 ·**', '**PR-01** —', '**PR-01 —**', '**PR-01** –', '**PR-01** -', '**PR-01**:', '**PR-01 to PR-02:**'])('"%s" opens a note, in a list or not', (mark) => {
    for (const lead of ['', '* ', '1. ']) expect(came(`${lead}${mark} ${WORDS}\n`)).toEqual(WHOLE);
  });

  it('a title inside the bold is the note\'s first words', () => {
    for (const mark of ['**PR-01 · The reader.**', '**PR-01 — The reader**', '**PR-01 The reader:**']) expect(came(`* ${mark} ${WORDS}`)).toEqual({ ...WHOLE, note: expect.stringMatching(/^The reader[.:] Done when/) });
    // Only where it leads the line: past other words it is prose about the row.
    expect(note(`See **PR-01 · The reader.** ${WORDS}`)).toBe('');
  });

  it('a line added under a note leaves its gate and its files standing', () => {
    expect(came(`* **PR-01** · ${WORDS}\n\n**PR-01:** Mode: BUILD.`)).toEqual({ ...WHOLE, note: `${WORDS} Mode: BUILD.` });
    expect(read('**PR-01:** Done when: x. Merge gate: none.\n\n**PR-01:** Merge gate: after the cut tag.')['01'].mergeGate).toBe('after the cut tag');
  });

  // The row has a note, so nothing would say this line was missed but its first words.
  it.each([
    '**PR-01** Merge gate: after the cut tag.', 'PR-01: Merge gate: after the cut tag.', '### PR-01 · Hotspot: `lib/a.ts`.', '*PR-1* Fork: one table or two?', '_PR-01_ Merge gate: after the cut tag.', '> PR-01: Merge gate: after the cut tag.', '> PR-01 Done when: y.',
    'PR-01 Done when: y.', 'PR-01 Verify: y.', 'PR-01 Verify with: y.', 'PR-01 GA gate: y.', 'PR-01 Mode: BUILD.', 'PR-01 Forks: y, z.', 'PR-01 is plan-gated.', 'Merge gate for PR-01: after the cut tag.',
  ])('a second note no mark opens is named beside the one that was read: %s', (line) => {
    expect(came(`**PR-01:** Done when: x.\n\n${line}\n`)).toEqual({ note: 'Done when: x.', hotspots: [], noteUnread: line });
  });

  it.each(['PR-01 and PR-02: Merge gate: after the cut tag.', '* Merge gate on PR-01, 02: after the cut tag.', '**Merge gates:** PR-01 after the cut tag; PR-02 on the look.', '### PR-01 and PR-02 · Merge gate: after the cut tag.', '> PR-01 to PR-02: Merge gate: the look.'])('a gate for several rows is named on each of them, and on no other: %s', (line) => {
    const r = read(`**PR-01:** ${NOTE}\n\n**PR-02:** ${NOTE}\n\nThe gates.\n\n${line}\n`);
    expect(['01', '02', '03'].map((id) => r[id].noteUnread)).toEqual([line.slice(0, 60), line.slice(0, 60), undefined]);
  });

  it('a gate listed for several rows is not said to be missed on a row whose own note states it', () => {
    const r = read(`**PR-01:** ${NOTE} Merge gate: after the cut tag.\n\n**PR-02:** ${NOTE}\n\nThe gates.\n\n* Merge gate on PR-01, 02: after the cut tag. Not PR-03.\n`);
    expect([r['01'].noteUnread, r['02'].noteUnread]).toEqual([undefined, '* Merge gate on PR-01, 02: after the cut tag. Not PR-03.']);
  });

  it.each(['**PR-01/02:**', '**PR-01, 02 · The reader.**', '**PR-01 + PR-02** ·', '**PR-01 and PR-02**:'])('a bold lead that names two rows goes to both, and needs a reader on both: %s', (mark) => {
    const r = read(`${mark} Merge gate: after the cut tag.`);
    for (const id of ['01', '02']) expect(r[id]).toMatchObject({ mergeGate: 'after the cut tag', noteTangled: expect.stringContaining('**PR-01') });
    expect(r['03'].note).toBe('');
  });

  it.each(['PR-01 lands first.', 'Merge gate: PR-01 has landed.', '| PR-01 | Merge gate: x |', '**PR-02** · Merge gate: x.', 'The page: PR-01 waits. Done when it all prints.'])('a line that is no note of the row is not taken for one: %s', (line) => {
    expect(read(`**PR-01:** Done when: x.\n\n${line}\n\nThe rest of the page. Done when: the project is.\n`)['01'].noteUnread).toBeUndefined();
  });

  it('with no note read at all, any line that opens by naming the row is named', () => {
    expect(came('The page.\n\nPR-01 prints the list.')).toEqual({ note: '', hotspots: [], noteUnread: 'PR-01 prints the list.' });
  });

  // The kickoff asks for a `**PR-01:**` line when it finds none. The words above that line, under a
  // title no marker reads, still hold the row's gate.
  it.each([
    ['a heading', '### PR-01 the printer\n\nBuilds it. Merge gate: the look.'],
    ['a heading that names the row last', '### The printer (PR-01)\n\nMerge gate: the look.'],
    ['a heading, past a smaller one', '### PR-01 the printer\n\n#### Gates\n\nMerge gate: the look.'],
    ['a line in bold', '**PR-01 the printer**\n\nBuilds it. Merge gate: the look.'],
    ['a plain line', 'PR-01 the printer\n\nBuilds it. Merge gate: the look.'],
  ])('a gate under %s is not lost when the line is added', (_what, words) => {
    for (const body of [words, `${words}\n\n**PR-01:** ${NOTE}`]) expect(read(body)['01'].noteUnread).toBe(words.split('\n')[0]);
  });

  it.each([
    ['its own note', ''],
    ["the next row's title", '#### PR-02 the reader\n\nMerge gate: the look.\n\n'],
    ['a heading of its weight', '### The rest\n\nMerge gate: the look.\n\n'],
  ])('a title holds the lines under it, and no further than %s', (_what, next) => {
    expect(read(`### PR-01 the printer\n\nBuilds it.\n\n${next}**PR-01:** ${NOTE}`)['01'].noteUnread).toBeUndefined();
  });
});
