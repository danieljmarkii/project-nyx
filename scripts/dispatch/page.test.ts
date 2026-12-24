// The plan-page reader (CUL-1615), over the two live pages as of 2026-10-05.

import { ENGINES_V3, OUT_OF_BETA } from './fixtures/facts-2026-10-05.ts';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { classifyAfter, hotspotsOf, parsePage, slugOf, aliasOf } from './page.ts';
import { gateOf, planDispatch, type PlanInput } from './plan.ts';
import { kickoff } from './preflight.ts';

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
  ])('%s is %s', (text, kind) => {
    expect(classifyAfter(text).kind).toBe(kind);
  });

  it('a group of work is one hold, not three', () => {
    expect(row(ev3, '39').after).toEqual([{ kind: 'group', text: 'EN-8, EN-9, EN-10' }]);
  });
});

describe('order rules and critical paths', () => {
  it('reads a bare id after an arrow, and "then" as order between segments', () => {
    const chain = ev3.order.find((o) => o.kind === 'chain' && o.rows.includes('14b'))!;
    expect(chain.rows).toEqual(['14', '14b', '14c', '14d', '14e', '19', '32', '33']);
    expect(ev3.order.find((o) => o.kind === 'one-at-a-time')!.rows).toEqual(['19', '32', '33']);
    expect(ev3.order.find((o) => o.kind === 'chain' && o.rows[0] === '35')!.rows).toEqual(['35', '36']);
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
    expect(preOf(fixture).open.map((o) => o.key)).not.toContain('PR-06');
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
