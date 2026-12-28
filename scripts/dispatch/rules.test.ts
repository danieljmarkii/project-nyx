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
    `_Never at the same time_\n\n* ${RULE}`,
    `**_Never at the same time_**\n\n* ${RULE}`,
  ])('the section is found under any dress of its title: %j', (section) => {
    expect(rulesOf(section)).toEqual(['one at a time: 05 06']);
  });

  const HEAD = '### Never at the same time\n\n* PR-01 and PR-02.';
  const BOLD = '**Never at the same time:** PR-01 and PR-02.';
  it('a longer word is no such title', () => {
    expect(rulesOf(`### Never at the same timeline\n\n* ${RULE}`)).toEqual([]);
  });

  it('a bracket after the title that names rows is said, never dropped with it', () => {
    for (const title of ['### Never at the same time (PR-05 and PR-06)', '**Never at the same time (PR-05 and PR-06)**']) expect(rulesOf(title)).toEqual(['not read: (PR-05 and PR-06)']);
  });

  // A rule under it was once dropped in silence, and both rows started.
  it('it goes on below a line across the page, and past a table of its own, whose lines that name a row nobody can read', () => {
    const AFTER_A_LINE = ['one at a time: 01 02', 'one at a time: 05 06'];
    for (const title of [HEAD, BOLD]) {
      for (const line of ['---', '***', '___', '_ _ _', '- - -']) expect([line, rulesOf(`${title}\n\n${line}\n\n* PR-05 and PR-06.`)]).toEqual([line, AFTER_A_LINE]);
      const table = '| Rows | Why |\n| -- | -- |\n| PR-05 and PR-06 | both edit the reader |\n| PR-05 | one screen |\n| 2026-12-05 | v1.06 of it |\n| 2026-12-05 | 2026-12-06 |\n| CUL-900 | one screen |\n| `pr-05` | `pr-06` |\n| v1.05 | v1.06 |\n| 5.1 | 6.2 |\n| 10.5 h | 12.5 h |\n| #12 | #13 |\n| 05% | 06% |';
      expect(rulesOf(`${title}\n\n${table}\n\n* PR-05 and PR-06.`)).toEqual(['one at a time: 01 02', 'not read: | PR-05 and PR-06 | both edit the reader |', 'not read: | PR-05 | one screen |', 'not read: | CUL-900 | one screen |', 'one at a time: 05 06']);
      for (const line of ['| 05 | 06 |', '| PR 5 | PR 6 |', '| PR5 | PR6 |', '| CUL-900 and CUL-901 |', '| 05-06 | one reader |', '| PR-05/06 | one reader |']) expect(rulesOf(`${title}\n\n${line}`)).toEqual(['one at a time: 01 02', `not read: ${line}`]);
      // Opened as the page's own table is, with columns of its own.
      expect(rulesOf(`${title}\n\n| PR | Issue | Waits for |\n|---|---|---|\n| PR-05 | CUL-5 | PR-06 |`)).toEqual(['one at a time: 01 02', 'not read: | PR-05 | CUL-5 | PR-06 |']);
    }
  });

  it.each([
    ['a heading of its own weight', '### The rest\n\n* PR-05 and PR-06.'],
    ['a larger heading', '## The rest\n\n* PR-05 and PR-06.'],
    ['another field of the page', 'Ship bar: PR-05 and PR-06 are merged.\n* PR-05 and PR-06.'],
    ['another field in bold', '**Done means (rows):** 05, 06\n* PR-05 and PR-06.'],
    ["the page's own table", '| PR | Issue(s) | What it is | After | Lane |\n* PR-05 and PR-06.'],
    ['one headed as a page once did', '| PR | Issue | What it is | After | Lane |\n* PR-05 and PR-06.'],
    ['the forecast', '**Forecast:** 8 rows\n* PR-05 and PR-06.'],
    ['the short name', 'Alias: Reader\n* PR-05 and PR-06.'],
    ['the critical path', '**Critical path to it:** PR-05 → PR-06\n* PR-05 and PR-06.'],
  ])('it ends at %s', (_what, next) => {
    for (const title of [HEAD, BOLD]) expect(rulesOf(`${title}\n\n${next}`)).toEqual(['one at a time: 01 02']);
  });

  it('it ends at a build note after a blank line, and a note straight under a rule is one more line of it', () => {
    const NOTE = '**PR-05:** builds the reader.';
    const read = (section: string) => parseOrder(section, ROWS, (line) => line.startsWith('**PR-')).map(said);
    expect(read(`${HEAD}\n\n${NOTE}`)).toEqual(['one at a time: 01 02']);
    expect(read(`${HEAD}\n${NOTE}`)).toEqual(['one at a time: 01 02', 'not read: PR-05: builds the reader']);
  });

  // A bold line about one row stood between the heading and its rules, and none of them was read.
  it.each(['**PR-05:** runs last and alone.', '**PR-05 · runs last and alone.**'])('a line that looks like a build note ends it only when no rule follows: %j', (line) => {
    const read = (section: string) => parseOrder(section, ROWS, (l) => /^(?:\* )?\*\*PR-/.test(l)).map(said);
    const unread = `not read: ${line.replace(/\*\*/g, '').replace(/\.$/, '')}`;
    for (const rule of ['* PR-01 → PR-02.', '* PR-01 -> PR-02.', '- PR-01 → PR-02.', '1. PR-01 → PR-02.', '* **Migrations:** PR-01 → PR-02.', 'PR-01 → PR-02.']) expect([rule, read(`### Never at the same time\n\n${line}\n\n${rule}`)]).toEqual([rule, [unread, 'in order: 01 02']]);
    expect(read(`### Never at the same time\n\n${line}\n\n* PR-01 and PR-02, one at a time.`)).toEqual([unread, 'one at a time: 01 02']);
    for (const rest of ['It prints a → b.\n\n* **PR-06:** goes a → b.', '**PR-05 and PR-06:** both edit the reader.', '**Critical path:** PR-05 → PR-06.', 'Lanes: PR-05, PR-06.\n\n* PR-05 → PR-06.', '### The rest\n\n* PR-05 → PR-06.']) expect([rest, read(`${HEAD}\n\n${line}\n\n${rest}`)]).toEqual([rest, ['one at a time: 01 02']]);
  });

  it("only the page's own table ends it, and not one whose fourth column is another", () => {
    const table = (fourth: string) => rulesOf(`${HEAD}\n\n| PR | Issue(s) | What it is | ${fourth} |\n|---|---|---|---|\n| PR-05 | CUL-5 | the reader | PR-06 |\n\n* PR-05 and PR-06.`);
    expect(table('After')).toEqual(['one at a time: 01 02']);
    expect(table('Waits for')).toEqual(['one at a time: 01 02', 'not read: | PR-05 | CUL-5 | the reader | PR-06 |', 'one at a time: 05 06']);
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
    ['PR-05 and PR-06: both edit the reader in order to print', 'one at a time: 05 06'],
    // Words that also say a stop, where they say none.
    ['PR-05 → PR-06 (both hold `app/event/[id].tsx`)', 'in order: 05 06'],
    ['PR-05 and PR-06, one at a time: whichever lands later keeps the values of the others', 'one at a time: 05 06'],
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
    // A look, a pause or a week between two rows is no reason for their order.
    ...['your look between them', 'you pick which', 'the PM checks the phone', '02 is parked', '02 is paused', 'on hold', 'one lane for now', 'a week between them'].flatMap((why) => [`PR-01 → PR-02 (two migrations; ${why})`, `PR-01 and PR-02, one at a time: ${why}`]),
    // Nor is a stop on one of them, however it is said: it was dropped with the reason, and the row started.
    ...['02 held for the ruling', '02 blocked on the ruling', '02 pending the ruling', '02 awaits the ruling', '02 awaiting the ruling', '02 gated on the ruling', 'hold 02 for the phone check', 'hold PR-02 for the phone check', '02 holds for the ruling', '02 later', 'PR-02 later', '02 needs the words ruled', 'both need the words ruled'].flatMap((why) => [`PR-01 → PR-02 (two migrations; ${why})`, `PR-01 and PR-02, one at a time: ${why}`]),
    // And a reason that gives an order makes one of a rule that only keeps them apart.
    ...['strictly ordered', 'in the order listed', '02 builds on 01', '02 depends on 01', '02 needs 01', '02 needs PR-01'].map((why) => `PR-01, PR-02 (migrations, ${why})`),
    ...['strict order', 'number order', 'row order', 'page order', '01 leads', '01 to lead', '01 ahead', 'in turn', 'in sequence'].map((why) => `PR-01 and PR-02 (migrations, ${why})`),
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
    ['something else of a third row', 'PR-05 and PR-06 run together, PR-03 is another matter.'],
    ['something else of a row, in a clause of its own', 'PR-05 and PR-06 run together. PR-03 stays with the reviewer.'],
    ['something of two rows, and never that they run together', 'PR-05 and PR-06 are both discovery and publish to different pages.'],
    ['something else of a row, behind a semicolon', 'PR-05 and PR-06 run together; PR-03 is another matter.'],
    ['something else of a row, by its bare number', 'PR-05 and PR-06 run together. 03 stays with the reviewer.'],
    ['nothing of its rows but their names', 'PR-05, PR-06.'],
    ['something else of a row, before what another owns', 'PR-05 and PR-06 run together. PR-03 is another matter: PR-05 owns `lib/a.ts`.'],
    ["something of another page's work, before what a row owns", 'PR-05 and PR-06 run together. CUL-900 is another matter: PR-05 owns `lib/a.ts`.'],
    ['what a row owns, and another it stands behind', 'PR-05 and PR-06 run together, PR-03 owns the reader PR-05 prints.'],
    // The leave of one clause covered whatever else stood in it.
    ['something else of a row, in the same breath', 'PR-05 and PR-06 run together and PR-03 is another matter.'],
    ['something of another page\'s work, in the same breath', 'PR-05 and PR-06 run together and CUL-900 is another matter.'],
    ['something else of a row, before the leave', 'PR-03 is another matter and PR-05 runs beside PR-06.'],
    ['something of an issue', 'PR-05 and PR-06 run together. CUL-900 is a brief.'],
    ...['goes to', 'is for', 'stays with', 'needs a hand from', 'comes from', 'runs by', 'starts with', 'lands with', 'ships with', 'merges with', 'belongs to', 'gets'].map((verb): [string, string] => [`what a row owns, and that it ${verb} someone`, `PR-05 and PR-06 run together, PR-03 owns the cut and ${verb} the reviewer.`]),
    ['what a row owns, and what those are', 'PR-05 and PR-06 run together, PR-03 owns the tables and they are the hard part.'],
    ['something else of a row, after "each other"', 'PR-05 and PR-06 run beside each other and PR-03 is another matter.'],
    ['something else of a row that runs beside anything', 'PR-05 runs beside everything and goes to the reviewer.'],
    ['something else of a row that runs beside a project', 'PR-05 runs beside every other row of Record and goes to the reviewer.'],
    ['nothing of its rows but an issue and a name', 'PR-05, CUL-900.'],
    // An exception behind "every other row of", which was read as the project's name.
    ...['but', 'bar', 'save', 'minus', 'less', 'without', 'excluding'].flatMap((word) => ['CUL-900', 'the cut'].map((what): [string, string] => [`which row it may not run beside, by "${word} ${what}"`, `PR-05 runs beside every other row of Record ${word} ${what}.`])),
    ...['PR-03', 'CUL-900', '03'].map((what): [string, string] => [`"${what}" behind a project's name`, `PR-05 runs beside every other row of Record ${what}.`]),
    ['a ban on everything', 'PR-05 and PR-06 run together. Nothing starts before noon.'],
    ['what a row owns, and another it stands behind, by its bare number', 'PR-05 and PR-06 run together, PR-03 owns the reader 05 prints.'],
    ['what a row owns, and another page\'s work', 'PR-05 and PR-06 run together, PR-03 owns the reader CUL-900 prints.'],
    ['something else of a row, in brackets', 'PR-05 and PR-06 run together (PR-03 is another matter).'],
    ['who does it', 'PR-05 and PR-06 run together: you start them.'],
    ['that the PM does', 'PR-05 and PR-06 run together, on the PM.'],
    ['whose call it is', 'PR-05 and PR-06 run together: the reader is your call.'],
    ['what a row owns, and what it holds for', 'PR-05 and PR-06 run together, PR-03 owns the reader and holds for the ruling.'],
    ['what a row owns, by a file name with a dot in it, and where that goes', 'PR-05 and PR-06 run together. PR-03 owns theme.ts and goes to the reviewer.'],
    ['something else of a row, in few words, after a project it runs beside', 'PR-05 runs beside every other row of Record and stays put.'],
    ...['later', 'for now', 'on hold', 'held', 'parked', 'paused'].map((word): [string, string] => [`"${word}"`, `PR-05 and PR-06 run together: the reader is ${word}.`]),
  ])('a line of leave that also says %s is not read', (_, says) => {
    const line = `Allowed, and named: ${says}`;
    expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${says}`)).toEqual([`not read: ${line}`]);
  });

  // Each of these is leave but for the few words that hold a row back.
  it.each([
    'pending the ruling', 'provided it is ruled', 'till the cut', 'subject to the ruling', 'blocked by the cut', 'with nothing else', 'with nobody else', 'with no one else', 'behind the cut',
    'once the cut is in', '→ PR-02', 'until the cut', 'unless the cut moves', 'if the cut is in', 'when the cut is in', 'while the cut is open', 'as soon as the cut is in', 'only this week', 'except on Friday', 'and never on Friday', 'and avoid the cut', 'with no more than two sessions', 'with no other row', 'alone', 'one at a time',
    'and wait for the cut', 'and need PR-02', 'the reader first', 'the reader last', 'before the cut', 'after the cut', 'then the cut', 'and follow the cut', 'in sequential waves', 'and PR-06 goes second', 'and PR-06 goes third', 'the reader goes second', 'the reader goes third', 'the table → the reader', 'in order', 'in this order', 'in that order',
    'awaiting the ruling', 'and await the ruling', 'gated on the ruling', 'two at a time', 'and hold for the ruling', 'the reader holds for the ruling', 'the reader needs the words ruled', 'apart from the note cue', 'strictly ordered', 'in the order listed',
  ])('leave for two rows "%s" is not read', (words) => {
    // Behind a colon too, where a reason stands and only the word itself says it is none.
    for (const says of [`PR-05 and PR-06 run together ${words}.`, `PR-05 and PR-06 run together: ${words}.`]) expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${says}`)).toEqual([`not read: Allowed, and named: ${says}`]);
  });

  it.each(['run together', 'can go side by side', 'run alongside each other', 'may start at once', 'may start at the same time', 'run in parallel', 'may launch together', 'build together', 'are open at once', 'may be open together', 'both run together', 'may each start at once', 'together'])('leave may say that two rows "%s"', (words) => {
    expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** PR-05 and PR-06 ${words}.`)).toEqual(['leave']);
  });

  it.each(['PR-05 runs beside', 'PR-05 starts alongside', 'PR-05 goes beside', 'PR-05 beside'].flatMap((row) => ['PR-06', 'PR-05 and PR-06', 'each of them', 'both', 'all of these', 'any of them', 'either', 'anything', 'everything else', 'every other row of Record', 'any other row', 'each other row of the cat page', 'all other rows'].map((what) => `${row} ${what}`)))('and what one of them runs beside: "%s"', (says) => {
    expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${says}.`)).toEqual(['leave']);
  });

  it.each(['PR-05 beside PR-06', 'PR-02, PR-05 and PR-06 may run together (different files)'])('a word that changes the leave "%s" leaves it not read', (says) => {
    // "beside PR-05 or PR-06" is leave for both, so that one word changes nothing here.
    const lines = turned(says, TURNS.filter((t) => t !== 'or'));
    expect(lines.filter((x) => rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${x}.`).join() !== `not read: Allowed, and named: ${x}.`)).toEqual([]);
  });

  it('a reason, or a file whose name holds such a word, leaves the line as leave', () => {
    for (const says of ['PR-05 beside PR-06: different files, different lanes.', 'PR-02, PR-05 and PR-06 may all start at once.', 'PR-05 and PR-06 run together: PR-05 owns `after.tsx`, PR-06 owns `once.ts`.', 'PR-05 and PR-06 may run together. They share the lane but not a file: PR-05 owns `after.tsx` and the new screen; PR-06 owns `once.ts`.', 'PR-02, PR-05 and PR-06 may run together; PR-01 runs beside each of them.', 'PR-01 beside PR-02 or PR-03: one lane, but not a file, and they do not share a table.', 'PR-05 and PR-06 run together. PR-05 edits `lib/a.ts`, and PR-06 touches `lib/b.ts`; PR-05 adds `lib/c.ts`.', 'PR-05 runs beside PR-06: both are on 1.2, on the branch `pr-05`, read on 2026-12-05.', 'PR-05 and CUL-900 run together.', 'PR-05 (CUL-5) runs beside PR-06 (CUL-6, CUL-900).', 'PR-05 runs beside PR-06 (PR-05 owns `lib/a.ts`), and PR-02 can start alongside anything.', 'PR-05 beside PR-06 (both touch app/(tabs)/index.tsx, and the second brings main in).'])
      expect(rulesOf(`### Never at the same time\n\n**Allowed, and named:** ${says}`)).toEqual(['leave']);
  });

  it('a line that opens "Allowed, and named" and goes on is leave; the bare label is not', () => {
    for (const label of ['**Allowed, and named:**', '**Allowed, and named**']) expect(rulesOf(`### Never at the same time\n\n${label} PR-02 beside PR-06.`)).toEqual(['leave']);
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
    ["CUL-900 (the PM's look)", 'the PM: CUL-900'],
    ['PMD-4 ruled (Q-2 of its brief)', 'a ruling: PMD-4'],
    ['your word on both sheets', 'the PM: your word on both sheets'],
    ['**the evaluation key**', 'the PM: **the evaluation key**'],
    // The house links every issue, and a slug can hold any word: only the cell's own words count.
    ['[CUL-900](https://linear.app/x/issue/CUL-900/ruled-and-merged-then-goes-live)', 'the PM: CUL-900'],
    ['rides the first build after 1.2.0', 'a release'],
    ['before Wave 4 goes live', 'a go live'],
    ["PR-11a's corpus format (null scenarios can be written now)", 'a part'],
    ["PR-11a's corpus format", 'a part'],
    ['PR-11a’s corpus format', 'a part'],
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
    // `none` with words beside it that say who, or when.
    ['Merge gate: none, PM looks first.', 'none, PM looks first'],
    ['Merge gate: none; once the cut tag is pushed.', 'none; once the cut tag is pushed'],
    ['Merge gate: none (you read it first).', 'none (you read it first)'],
    ['Merge gate: none; its reviewer approves it.', 'none; its reviewer approves it'],
    ['Merge gate: none, see the round.', 'none, see the round'],
    ['Merge gate: none; your look, and the reaction gates PR-06.', 'none; your look, and the reaction gates PR-06'],
    // The other row's gate, behind what somebody does with this one.
    ['Merge gate: none; the PM merges it and gates PR-06.', 'none; the PM merges it and gates PR-06'],
    ['Merge gate: none; the PM approves the words and that gates PR-06.', 'none; the PM approves the words and that gates PR-06'],
    ['Merge gate: none; the PM approves these words which gates PR-06.', 'none; the PM approves these words which gates PR-06'],
    ['Merge gate: none; the PM merges and gates PR-06.', 'none; the PM merges and gates PR-06'],
    ['Merge gate: none; the change the PM signs by hand gates PR-06.', 'none; the change the PM signs by hand gates PR-06'],
    ['Merge gate: none; a look at the change the PM signs by hand gates PR-06.', 'none; a look at the change the PM signs by hand gates PR-06'],
    ["Merge gate: none; the PM's reaction gates PR-06, and your look this one.", "none; the PM's reaction gates PR-06, and your look this one"],
  ])('"%s" is the gate "%s"', (words, says) => {
    expect(gate(words)).toBe(says);
  });

  it.each([
    ...['once', 'until', 'unless', 'except', 'but', 'before', 'after', 'when', 'if', 'only', 'or', 'not'].flatMap((w) => [`${w} the cut tag is pushed`, `${w} the PM's reaction gates PR-06`]),
    'as soon as the cut is in', 'while the cut is open', 'following the cut', 'must be pushed', 'Dr Chen signs', 'the reviewer has it',
    'you read it', 'your call', 'the PM merges it', 'read first', 'on a look', 'approved by hand', 'approval on the page', 'reviewed by hand', 'it waits', 'it holds',
  ])('"none; %s" is a gate', (words) => {
    expect(gate(`Merge gate: none; ${words}.`)).toBe(`none; ${words}`);
  });

  const NONE = ['none', 'none; the reaction gates PR-06', "none; the PM's reaction gates PR-05 to PR-06", 'none (see the round)', "none; the PM's reaction to the round gates PR-06", 'none; the look at the mock round gates PR-06', 'none; a word on the words gates PR-06', 'none; docs and tests', 'none (routine, no migration)', 'none; a small change, and it merges itself', 'none; tooling', 'none (copy)', 'none (code)'];
  it.each([...NONE.map((x) => `Merge gate: ${x}.`), '**Merge gate:** none.', 'Merge gate: **none**.', 'Merge gate: None.', 'Merge gate: n/a.', 'Merge gate: —.', 'No merge gate.'])('"%s" is no gate', (words) => {
    expect(gate(words)).toBeUndefined();
  });

  it.each(NONE)('a word that changes "%s" leaves a gate', (none) => {
    expect(turned(none).filter((x) => !gate(`Merge gate: ${x}.`))).toEqual([]);
  });
});
