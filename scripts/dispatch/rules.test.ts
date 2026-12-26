// The closed forms of a plan page (CUL-3367): what each one means, and what is close to one and is
// NOT READ. Every line here is written as a person writes it on a page, never taken from the
// reader's own patterns: a test that shares the script's list cannot see what the list misses.
// What a line that is not read costs (every start, or its own row) is in page.test.ts, through the
// planner.

import { classifyAfter, mergeGateOf, parseAfter, parseDoneMeans, parseOrder, type OrderRule } from './rules.ts';

// Six rows, each with its own issue (PR-01 is CUL-1, and so on). CUL-900 is another page's.
const ROWS = ['01', '02', '03', '04', '05', '06'].map((id) => ({ id, issues: [`CUL-${Number(id)}`] }));
const IDS = new Set(ROWS.map((r) => r.id));

// Each of these turns a rule into another one. None may leave a line that still reads as a rule.
const TURNS = ['except', 'unless', 'or', 'until', 'only if', 'not'];
const turned = (line: string, turns = TURNS) => {
  const words = line.split(' ');
  return turns.flatMap((t) => [...words, ''].map((_, i) => [...words.slice(0, i), t, ...words.slice(i)].join(' ')));
};

describe('Never at the same time', () => {
  const said = (r: OrderRule) => {
    if (r.kind === 'unread') return `not read: ${r.text}`;
    if (r.kind === 'allowed') return 'leave';
    if (r.kind === 'chain') return `in order: ${r.rows.join(' ')}`;
    if (r.kind === 'at-most') return `at most ${r.most} of ${r.rows.join(' ') || 'the page'}`;
    return `one at a time: ${[...r.rows, ...r.issues].join(' ')}`;
  };
  const rulesOf = (section: string, rows = ROWS) => parseOrder(section, rows).map(said);
  const under = (rule: string) => rulesOf(`### Never at the same time\n\n* ${rule}.`);

  const RULE = 'PR-05 and PR-06, one at a time.';
  it.each([
    `# Never at the same time\n\n* ${RULE}`,
    `#### Never at the same time\n- ${RULE}`,
    `### **Never at the same time**\n\n${RULE}`,
    `### 4. Never at the same time\n\n1. ${RULE}`,
    `### The order: never at the same time\n\n* ${RULE}`,
    `### Never run at the same time\n\n* ${RULE}`,
    `### Never at the same time: ${RULE}`,
    `**Never at the same time:**\n\n+ ${RULE}`,
    `**Never at the same time:**\n\n${RULE}`,
    `**Never at the same time:**\n\n  * ${RULE}`,
    `**Never at the same time:** ${RULE}`,
    `**Never at the same time** ${RULE}`,
    `**Never at the same time**: ${RULE}`,
    `* **Never at the same time:** ${RULE}`,
    `**Never at the same time (files):**\n\n* ${RULE}`,
    `*Never at the same time:* ${RULE}`,
    `> **Never at the same time:** ${RULE}`,
  ])('the section is found under any dress of its title: %j', (section) => {
    expect(rulesOf(section)).toEqual(['one at a time: 05 06']);
  });

  const HEAD = '### Never at the same time\n\n* PR-01 and PR-02.';
  const BOLD = '**Never at the same time:** PR-01 and PR-02.';
  it('a bracket after the title that names rows is said, never dropped with it', () => {
    for (const title of ['### Never at the same time (PR-05 and PR-06)', '**Never at the same time (PR-05 and PR-06)**']) expect(rulesOf(title)).toEqual(['not read: (PR-05 and PR-06)']);
  });

  it.each([
    ['a heading of its own weight', '### The rest\n\n* PR-05 and PR-06.'],
    ['a larger heading', '## The rest\n\n* PR-05 and PR-06.'],
    ['another field of the page', 'Ship bar: PR-05 and PR-06 are merged.\n* PR-05 and PR-06.'],
    ['another field in bold', '**Done means (rows):** 05, 06\n* PR-05 and PR-06.'],
    ['a table', '| PR-05 | PR-06 |\n* PR-05 and PR-06.'],
    ['a line across the page', '---\n\n* PR-05 and PR-06.'],
  ])('it ends at %s', (_what, next) => {
    for (const title of [HEAD, BOLD]) expect(rulesOf(`${title}\n\n${next}`)).toEqual(['one at a time: 01 02']);
  });

  it.each(['#### The reader\n\n* PR-05 and PR-06.', '#### PR-05 and PR-06'])('a smaller heading labels what is under it, and ends only a bold line: %j', (next) => {
    expect(rulesOf(`${HEAD}\n\n${next}`)).toEqual(['one at a time: 01 02', 'one at a time: 05 06']);
    expect(rulesOf(`${BOLD}\n\n${next}`)).toEqual(['one at a time: 01 02']);
  });

  it.each([
    ['a sentence with a colon in it', 'PR-05 and PR-06: both edit the reader.'],
    ['a sentence that opens on a link', '[CUL-5](https://linear.app/x/issue/CUL-5/ship-bar) and PR-06, one at a time.'],
    ['a line of leave', '**Allowed, and named:** PR-02 beside PR-03.\n\n* PR-05 and PR-06.'],
  ])('it runs on past %s', (_what, next) => {
    for (const title of [HEAD, BOLD]) expect(rulesOf(`${title}\n\n${next}`).filter((r) => r !== 'leave')).toEqual(['one at a time: 01 02', 'one at a time: 05 06']);
  });

  const FORMS: [string, string][] = [
    // In order.
    ['PR-05 → 06', 'in order: 05 06'],
    ['PR-01 -> PR-02 -> PR-03, strictly in order', 'in order: 01 02 03'],
    ['PR-02 → PR-01 (the column first)', 'in order: 02 01'],
    ['PR-01 → PR-02: the table, then what reads it', 'in order: 01 02'],
    // Apart, whichever goes first.
    ['PR-05 and PR-06, one at a time', 'one at a time: 05 06'],
    ['03, 04, 06, one at a time (all edit the reader)', 'one at a time: 03 04 06'],
    ['PR-05, PR-06: both edit `lib/a.ts`', 'one at a time: 05 06'],
    ['PR-05 and PR-06 (both edit the reader)', 'one at a time: 05 06'],
    ['PR-05 and PR-06, one at a time: both edit lib/a.ts', 'one at a time: 05 06'],
    // A reason may name the rule's own rows and issues, a date and a measure.
    ['PR-02 and CUL-900, one at a time (PR-02, CUL-2 and CUL-900 edit the reader)', 'one at a time: 02 CUL-900'],
    ['PR-01 and PR-02 (timed 2026-10-05, 06 minutes each)', 'one at a time: 01 02'],
    ['PR-03 + PR-04 and PR-06, one at a time', 'one at a time: 03 04 06'],
    // Another page's work, by its issue: its row number is no row of this page, whatever it is.
    ['PR-02 and CUL-900, one at a time', 'one at a time: 02 CUL-900'],
    ['PR-02 and Lantern PR-03 (CUL-900), one at a time', 'one at a time: 02 CUL-900'],
    ['PR-02 and [CUL-900](https://linear.app/x/issue/CUL-900/pr-03-is-not-first), one at a time', 'one at a time: 02 CUL-900'],
    ['PR-02 and PR-03 (CUL-3), one at a time', 'one at a time: 02 03'],
    ['PR-02 and CUL-5, one at a time', 'one at a time: 02 05'],
    ["PR-02 and CUL-900's migration, one at a time", 'one at a time: 02 CUL-900'],
    // How many at once, of the page or of the rows it names.
    ["No more than two of this project's rows run at once (they share one queue)", 'at most 2 of the page'],
    ['No more than 3 of PR-03, PR-05 and PR-06 at once', 'at most 3 of 03 05 06'],
    // A label says what the rule is about. A word inside a file's name is no word of the rule.
    ['Migrations: PR-01 → PR-02', 'in order: 01 02'],
    ['`app/only/not.ts`: PR-05 and PR-06, one at a time', 'one at a time: 05 06'],
  ];
  it.each(FORMS)('"%s" is %s', (line, rule) => {
    expect(under(line)).toEqual([rule]);
  });

  it.each(FORMS.map(([line]) => line))('a word that changes "%s" leaves it not read, and never another rule', (line) => {
    expect(turned(line).filter((x) => under(x).join() !== `not read: ${x.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')}`)).toEqual([]);
  });

  it.each([
    // An order, or a ban, that also gives leave.
    'PR-01 → PR-02 and PR-03, which may run together',
    'PR-01 and PR-02, one at a time, though PR-03 may run beside either',
    'PR-01 → PR-02 → PR-03, no more than two at once',
    // Leave in its own words, and a ban worded like it.
    'PR-05 and PR-06 may run together: different files',
    'PR-05 runs alongside PR-06',
    'Allowed: PR-05 and PR-06',
    "PR-05 and PR-06 can't run at once",
    'PR-05 cannot run beside PR-06',
    'Only one of PR-05 and PR-06 can run at once',
    'Neither PR-05 nor PR-06 may start beside the other',
    'PR-05 runs beside PR-06 only once PR-06 has merged',
    // An order said in words.
    'PR-01 then PR-02',
    'PR-01 → PR-02, then PR-03',
    'PR-02, then PR-01 (CUL-1), one at a time',
    'PR-01 waits for PR-02',
    'PR-02 before PR-01',
    'PR-01 after PR-02',
    'PR-01 and PR-02, one at a time: 02 first',
    'PR-01 still waits on CUL-900',
    'CUL-900 → PR-01',
    'PR-01 → PR-02 → CUL-900',
    // Rows named another way.
    'All rows, one at a time',
    'The migration rows run one at a time',
    'Rows 01 and 02, one at a time',
    'PR 01 and PR 02, one at a time',
    'PR-1 and PR-2, one at a time',
    'PR-01 to PR-04, one at a time',
    'PR-01 & PR-02, one at a time',
    // A row the page does not have, and another page's row with no issue beside it.
    'PR-01, PR-02 and PR-07, one at a time',
    'PR-03 + PR-09 and PR-06, one at a time',
    'PR-02 and PR-03 (CUL-5), one at a time',
    'Lantern PR-20 → PR-02',
    'Lantern PR-03 → PR-02',
    'PR-01 and Lantern PR-03, one at a time',
    'PR-01 and Lantern PR-20 / PR-03 (CUL-900), one at a time',
    // A limit on some rows is no limit on every row.
    'No more than one migration at once',
    'No more than one of the migration rows at once',
    'No more than one of PR-01 and CUL-900 at once',
    'No more than two of these rows at once, PR-03 first',
    'At most two of these rows run at once',
    // When a rule counts, who else it binds and what ends it are rules of their own.
    'PR-01, PR-02: hold both until the round is ruled',
    'After the cut: PR-01 and PR-02, one at a time',
    'PR-01 and PR-02, one at a time (after the cut)',
    'PR-01 and PR-02, one at a time: both edit the reader, but PR-02 goes ahead',
    'PR-01 and PR-02 (PR-03 may start at once)',
    'PR-05 and PR-06 (the reader PR-01 prints)',
    'PR-05 and PR-06, one at a time on the phone',
    'PR-05 and PR-06, one at a time (the reader) on the phone',
    'Lifted 2026-12-01: PR-01 and PR-02, one at a time',
    'Never beside another row: PR-01 and PR-02, one at a time',
    // One row alone, a file nobody else is named for, a sentence about another page.
    'PR-04, one at a time',
    'PR-04: edits the reader',
    'PR-04 →',
    'PR-04 runs alone',
    'PR-05 owns the notes file',
    'PR-05 edits `lib/a.ts` and so does PR-06',
    'Lantern (its own page) edits the same files',
    'None',
  ])('"%s" is close to a form and is not read', (line) => {
    expect(under(line)).toEqual([`not read: ${line}`]);
  });

  it('a stop or a semicolon splits two rules, outside brackets and code marks', () => {
    expect(under('PR-01, PR-02: both print `a; b. c`')).toEqual(['one at a time: 01 02']);
    expect(under('PR-01 and PR-02; PR-03 and PR-04 (the reader. both; all). PR-05 → PR-06')).toEqual(['one at a time: 01 02', 'one at a time: 03 04', 'in order: 05 06']);
  });

  it('what is not read on a line is said once, beside the rule that was read', () => {
    expect(under('PR-05 → PR-06. The rest wait. PR-01 goes last')).toEqual(['in order: 05 06', 'not read: The rest wait. PR-01 goes last']);
  });

  it('a rule that wraps is read to the end of its line, and the rest of it is said', () => {
    expect(rulesOf('### Never at the same time\n\n* PR-05 and PR-06, one at a time:\n  both edit the reader.\n* PR-01 and PR-03.')).toEqual(['one at a time: 05 06', 'not read: both edit the reader', 'one at a time: 01 03']);
  });

  it.each([
    ['a row that waits for another', 'PR-02, PR-05 and PR-06 can start together, with PR-06 waiting for PR-02.'],
    ['a merge first', 'once PR-02 merges, PR-05 and PR-06 may run together.'],
    ['an order', 'PR-05 and PR-06 may run together after PR-02: they share no file.'],
    ['an end', 'PR-05 and PR-06 may run together until the cut.'],
    ['a turn', 'PR-02 and PR-05 are two migrations, applied one at a time.'],
    ['a wait in brackets', 'PR-05 beside PR-06 (PR-06 only when PR-02 is in).'],
    ['an order by arrow', 'PR-05 beside PR-06; PR-01 → PR-02.'],
    ['a condition', 'PR-05 beside PR-06 if PR-02 is in.'],
    ['a need', 'PR-05 beside PR-06; PR-03 needs PR-02.'],
    ['a ban', 'PR-05 beside PR-06, but not beside PR-03.'],
    ['a ban on a row', "PR-05 beside PR-06; PR-03 can't run beside either."],
    ['a limit', 'PR-02, PR-05 and PR-06 may run together, no more than two at once.'],
  ])('a line of leave that also says %s is not read', (_, says) => {
    const line = `Allowed, and named: ${says}`;
    expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${says}`)).toEqual([`not read: ${line}`]);
  });

  it.each(['PR-05 beside PR-06', 'PR-02, PR-05 and PR-06 may run together (different files)'])('a word that changes the leave "%s" leaves it not read', (says) => {
    // "beside PR-05 or PR-06" is leave for both, so that one word changes nothing here.
    const lines = turned(says, TURNS.filter((t) => t !== 'or'));
    expect(lines.filter((x) => rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${x}.`).join() !== `not read: Allowed, and named: ${x}.`)).toEqual([]);
  });

  it('a reason, or a file whose name holds such a word, leaves the line as leave', () => {
    for (const says of ['PR-05 beside PR-06: different files, different lanes.', 'PR-02, PR-05 and PR-06 may all start at once.', 'PR-05 and PR-06 run together: PR-05 owns `after.tsx`, PR-06 owns `once.ts`.', 'PR-01 beside PR-02 or PR-03: one lane, but not a file, and they do not share a table.'])
      expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${says}`)).toEqual(['leave']);
  });

  it('a line that opens "Allowed, and named" and goes on is leave; the bare label is not', () => {
    expect(rulesOf('### Never at the same time\n\n**Allowed, and named:** PR-02 beside PR-06.')).toEqual(['leave']);
    expect(rulesOf('### Never at the same time\n\n**Allowed, and named:**\n\n* PR-02 and PR-06.')[0]).toBe('not read: Allowed, and named:');
    expect(rulesOf('### Never at the same time\n\n#### Allowed\n\n* PR-02 and PR-06.')[0]).toBe('not read: Allowed');
  });

  it('an issue two rows share names both, and beside a row it names that row', () => {
    const shared = ROWS.map((r) => (r.id === '04' ? { ...r, issues: ['CUL-3'] } : r));
    expect(rulesOf('**Never at the same time:** PR-02 and CUL-3. PR-02 and PR-03 (CUL-3).', shared)).toEqual(['one at a time: 02 03 04', 'one at a time: 02 03']);
  });

  it('a rule keeps its words, for the line that prints it', () => {
    expect(parseOrder('**Never at the same time:** 05, 06 (the reader).', ROWS)[0].text).toBe('05, 06 (the reader)');
  });
});

describe('After', () => {
  // What each item of the cell waits for, in words.
  const waits = (cell: string) =>
    parseAfter(cell, IDS).map((a) => {
      if (a.kind === 'pr') return `PR-${a.row}`;
      if (a.kind === 'issue-merged') return `${a.issue} to merge`;
      if (a.kind === 'pm' || a.kind === 'ruling') return `${a.kind === 'pm' ? 'the PM' : 'a ruling'}: ${a.key}`;
      return { release: 'a release', ga: 'a go live', partial: 'a part', group: 'a group', satisfied: 'nothing', unknown: `not read: ${a.text}` }[a.kind];
    });

  // The forms a merge, a date or a tick settles with nobody asked.
  const FORMS: [string, string][] = [
    ['PR-03', 'PR-03'],
    ['03', 'PR-03'],
    ['PR-03 (CUL-3)', 'PR-03'],
    ['CUL-900 merged', 'CUL-900 to merge'],
    ['PMD-4 ✓ (ruled 9/28)', 'nothing'],
    ['Q-3 ruled (CUL-900) ✓', 'nothing'],
    ["the PM's reaction to PR-06 ✓", 'nothing'],
    ['ruled (a) 2026-10-04', 'nothing'],
    ['PMD-21 ruled (a) 2026-10-04', 'nothing'],
  ];
  it.each(FORMS)('"%s" waits for %s', (cell, wait) => {
    expect(waits(cell)).toEqual([wait]);
  });

  it.each(FORMS.map(([cell]) => cell))('a word that changes "%s" never leaves it free, nor waiting on one row or one merge', (cell) => {
    expect(turned(cell).filter((x) => /^nothing$|^PR-|to merge$/.test(waits(x).join()))).toEqual([]);
  });

  it.each([
    ['—', []],
    ['', []],
    ['01, 03', ['PR-01', 'PR-03']],
    ['PR-01; CUL-900 merged · 03', ['PR-01', 'CUL-900 to merge', 'PR-03']],
    ['PR-01, then your look', ['PR-01', 'the PM: then your look']],
    ['PR-01, PR-02; CUL-900 ruling 5 ✓', ['PR-01', 'PR-02', 'nothing']],
    ['EN-8, EN-9, EN-10', ['a group']],
  ])('the cell "%s" is read item by item', (cell, items) => {
    expect(waits(cell)).toEqual(items);
  });

  // One issue can hold many questions, so an answer to one is never an answer to the rest.
  it.each([
    ['Q-3 ruled (CUL-900)', 'a ruling: CUL-900 Q-3'],
    ['CUL-900 Q2', 'the PM: CUL-900 Q2'],
    ['CUL-900 ruling 5', 'a ruling: CUL-900 ruling 5'],
    ['CUL-900', 'the PM: CUL-900'],
    ['PMD-4 ruled (Q-2 of its brief)', 'a ruling: PMD-4'],
    ['your word on both sheets', 'the PM: your word on both sheets'],
    ['**the evaluation key**', 'the PM: **the evaluation key**'],
    // The house links every issue, and a slug can hold any word: only the cell's own words count.
    ['[CUL-900](https://linear.app/x/issue/CUL-900/ruled-and-merged-then-goes-live)', 'the PM: CUL-900'],
    ['rides the first build after 1.2.0', 'a release'],
    ['before Wave 4 goes live', 'a go live'],
    ["PR-11a's corpus format (null scenarios can be written now)", 'a part'],
  ])('"%s" is one hold, on %s', (cell, wait) => {
    expect(waits(cell)).toEqual([wait]);
  });

  it.each([
    // Two waits in one item: settling the first would read as settling both.
    'PR-01 and PR-03', 'PR-01 / PR-03', 'PR-01 + PR-03', 'PR-01 (and PR-03)', 'PR-01 (and your answer on CUL-900)', 'PR-01 (once CUL-900 is ruled)',
    'CUL-900 merged and CUL-901 merged', 'your answers on CUL-900 and CUL-901', 'D2 and D3', 'Q-3 and Q-4 of the brief', 'PR-01 (the reader, the writer)',
    // A tick settles one thing, and never a row of the page: that is read from its merge.
    'PR-01 ✓ and PR-03', 'PR-01 + PR-03 ✓', 'PR-01 ✓ (and PR-03)', 'Q-3 ✓ (Q-4 is still open)', 'Q-3 ruled (CUL-900) ✓ and Q-4 ruled (CUL-901)',
    'PR-03 (its column) ✓', '03 (its column) ✓', 'PR-03 merged ✓', 'Q-3 / Q-4 ✓', 'CUL-900 with CUL-901 ✓',
    // Words behind the dash that says "nothing", and beside a row's number.
    '— until PR-03 merges', '— (runs beside PR-03)', 'PR-01 (not before 2027-01-05)', 'PR-01 deployed', 'the inbox row (CUL-900) merged', 'CUL-900 merged (its first half)',
    // Rows named another way, another page's row, and what ends in nothing the script can see.
    'PR-01 to PR-03', '01 to 02', 'every row above', 'PR-1', '99', 'Lantern PR-01', '#1849', '2026-12-28', 'after the holidays', 'spec v3.1 merged', 'none',
  ])('"%s" is one item nobody can read, whole', (cell) => {
    expect(waits(cell)).toEqual([`not read: ${cell}`]);
  });

  it('a wait behind the dash and a comma is kept', () => {
    expect(waits('—, but not before PR-03')).toContain('not read: but not before PR-03');
  });

  it('a ticked row still waits for its merge, and keeps its words for the line that prints it', () => {
    expect(classifyAfter('PR-03 ✓ (ships on its diff)')).toEqual({ kind: 'pr', row: '03', text: 'PR-03 ✓ (ships on its diff)' });
  });
});

// Off this line a row is off the path, and the go never covers it.
describe('Done means (rows)', () => {
  // The page's order is not the numbers': a range runs down the table.
  const done = (line: string) => parseDoneMeans(`Before.\n\n${line}\n\nAfter.`, ['01', '14', '14b', '03 + 04', '02']);

  const FORMS: [string, string][] = [
    ['01, PR-14 · 02', '01 14 02'],
    ['01, 14 and 02', '01 14 02'],
    ['03 + 04; 01', '03 04 01'],
    ['01 to 02', '01 14 14b 03 04 02'],
    ['PR-14 through PR-04 and 01', '14 14b 03 04 01'],
    ['14–04', '14 14b 03 04'],
    ['14 - 04', '14 14b 03 04'],
    ['14 … 04', '14 14b 03 04'],
  ];
  it.each(FORMS)('"%s" is %s', (line, rows) => {
    for (const lead of ['Done means (rows):', '**Done means (rows):**', '**Done means (rows)**:']) expect(done(`${lead} ${line}.`)).toEqual({ doneMeans: rows.split(' ') });
  });

  it.each(FORMS.map(([line]) => line))('a word that changes "%s" is named, never passed over', (line) => {
    expect(turned(line).filter((x) => !done(`Done means (rows): ${x}.`).doneMeansUnread)).toEqual([]);
  });

  it.each([
    ['01 to 02 except 14', '', '01 to 02 except 14'],
    ['all but 02', '', 'all but 02'],
    ['every row', '', 'every row'],
    ['1, 2, 3', '', '1'],
    ['01 ✓, 02', '02', '01 ✓'],
    ["01, 02, then the PM's device pass", '01 02', "then the PM's device pass"],
    ['01, 99', '01', '99'],
    ['02 to 14, 01', '01', '02 to 14'],
    ['01 to 99', '', '01 to 99'],
    ['08 to 02', '', '08 to 02'],
    ['TBD', '', 'TBD'],
    ['', '', 'nothing'],
  ])('"%s" puts "%s" on the path and says it could not read "%s"', (line, rows, unread) => {
    expect(done(`Done means (rows): ${line}`)).toEqual({ doneMeans: rows.split(' ').filter(Boolean), doneMeansUnread: unread });
  });

  it.each([
    ['a second line that says something else', 'Done means (rows): 01, 02\n\nDone means (rows): 03, 04', '03, 04'],
    ['a line that breaks off after a comma', 'Done means (rows): 01, 02,\n03, 04', '02,'],
    ['the label in the middle of a line', 'So far. Done means (rows): 01, 02', 'So far. Done means (rows): 01, 02'],
  ])('%s is said', (_what, lines, unread) => {
    expect(done(lines).doneMeansUnread).toBe(unread);
  });

  it('the same line twice is one line, and no line is no path, never an empty one', () => {
    expect(done('Done means (rows): 01\nDone means (rows): 01')).toEqual({ doneMeans: ['01'] });
    expect(done('The page has no `Done means (rows):` line yet.')).toEqual({});
  });
});

describe('Merge gate', () => {
  const gate = (words: string) => mergeGateOf(`Done when: it prints. ${words} Verify with: the suite.`);

  it.each([
    ['Merge gate: after the cut tag.', 'after the cut tag'],
    ['**Merge gate:** after the cut tag.', 'after the cut tag'],
    ['**Merge gate**: after the cut tag.', 'after the cut tag'],
    ['Merge gate: 1.2.0 is the installed build.', '1.2.0 is the installed build'],
    ['Merge gate: the cut tag. Its file is new. Merge gate: the look.', 'the cut tag; the look'],
    ['Merge gate: none. Merge gate: after the cut tag.', 'after the cut tag'],
    ["Merge gated on the PM's look.", "on the PM's look"],
    ['No merge gate until the cut tag.', 'until the cut tag'],
    ['Merge gate: none of the others may be open.', 'none of the others may be open'],
    ['Merge gate:.', 'a gate it does not name'],
  ])('"%s" is the gate "%s"', (words, says) => {
    expect(gate(words)).toBe(says);
  });

  const NONE = ['none', 'none; the reaction gates PR-06', 'none (see the round)'];
  it.each([...NONE.map((x) => `Merge gate: ${x}.`), '**Merge gate:** none.', 'Merge gate: **none**.', 'Merge gate: None.', 'Merge gate: n/a.', 'Merge gate: —.', 'No merge gate.'])('"%s" is no gate', (words) => {
    expect(gate(words)).toBeUndefined();
  });

  it.each(NONE)('a word that changes "%s" leaves a gate', (none) => {
    expect(turned(none).filter((x) => !gate(`Merge gate: ${x}.`))).toEqual([]);
  });
});
