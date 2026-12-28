// Whether a row's build note is whole enough to run alone (CUL-2888, CUL-3367). The kickoff prints
// each gap and the planner holds the row on it. Every note here is read through the page, as a
// person writes it there: the reader joins a note's lines, and a gap can hide in the join.

import { parsePage } from './page.ts';
import { gateOf } from './plan.ts';
import { noteGaps } from './ready.ts';

const DONE = 'no `Done when` line in its build note';
const VERIFY = 'no verify line in its build note';
const gapsOf = (body: string, what = 'The printer', { after = '—', over = '', wave = '', onPath }: { after?: string; over?: string; wave?: string; onPath?: boolean } = {}) => {
  const table = `${over}| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n${wave}| 01 | CUL-1 | ${what} | ${after} | A |\n| 02 | CUL-2 | The reader | — | A |\n`;
  const row = parsePage(`${table}\n${body}\n`).rows[0];
  return noteGaps(row, gateOf(row), onPath);
};
const gaps = (note: string, what?: string) => gapsOf(`**PR-01:** ${note}`, what);
const WHOLE = 'Mode: BUILD. Done when: it prints. Verify with: the suite.';

it.each([
  WHOLE,
  'Mode: BUILD. Done when it prints. Verify: the suite.',
  'Mode: BUILD.\n**Done when:** `lib/a.ts` prints.\n**Verify with:** the suite.',
  'Mode: BUILD.\n\n* Done when: it prints.\n* Verify with: the suite.',
])('a note with its mode, its finish line and its check has no gap: %j', (note) => {
  expect(gaps(note)).toEqual([]);
});

it.each([
  ['no finish line', 'Mode: BUILD. Verify with: the suite.', [DONE]],
  ['no check', 'Mode: BUILD. Done when: it prints.', [VERIFY]],
  ['neither', 'Mode: BUILD. Builds the printer.', [DONE, VERIFY]],
  ['the label only spoken of', 'Mode: BUILD. No Done when yet; add Done when criteria. Its issue says: Done when it prints. Verify with: the suite.', [DONE]],
])('a note with %s says so', (_what, note, why) => {
  expect(gaps(note)).toEqual(why);
});

it.each([
  'TBD', 'tbd.', '(tbd)', '**TBD**', '`TBD`', 'TBC', 'TODO', 'todo: ask', '?', '???', '…', '...', '-', '—', 'none', 'None yet.', 'n/a', 'N/A', 'later', 'pending', 'pending the round', 'unknown', 'not yet set', 'not decided', 'yet to come', 'to be written',
  // An empty label, whatever the next line opens with.
  '', '**', '\nHotspot: `lib/a.ts`.', '\n**Merge gate:** none.', '\nMode: BUILD.', '\nFiles: `lib/a.ts`.', '\nSpec: the brief.', '\nMigration: none.',
])('%j after a label is a line still to write', (nothing) => {
  expect(gaps(`Mode: BUILD. Verify with: the suite. Done when: ${nothing}`)).toEqual([DONE]);
  expect(gaps(`Mode: BUILD. Done when: it prints. Verify with: ${nothing}`)).toEqual([VERIFY]);
  expect(gaps(`Mode: BUILD. Done when: ${nothing}\nVerify with: the suite.`)).toEqual([DONE]);
});

describe('a wait nothing else reads', () => {
  const said = (words: string) => `its build note says "${words}", and only After holds a row: name there what ends it, or reword it`;

  it.each([
    'On hold until the round is ruled', 'Do not start before PR-02', "Don't start this one yet", 'Waits on Gate 8 of CUL-900', 'Wait for the look', 'Waits until spring',
    'Starts when PR-02 merges', 'Starts only after the cut', 'Start once the key is in', 'Not before 2027-01-05', 'Not until the look', 'Parked until spring',
    'Must wait for PR-02', 'Runs after the cut', 'Comes after the look', 'Only after PR-02', 'After PR-02, because the printer reads it', 'Once PR-02 merges', 'After CUL-900 merges', 'Once CUL-900 merges', 'Once [CUL-900] merges', 'Runs last', 'Goes second', 'Lands alone', 'Comes third', 'Runs by itself',
    'Never beside PR-02', 'Never before the cut', 'Never alongside another row of this lane', 'Not yet', 'Do not start this one', "Can't start before the key", 'Cannot start this week',
    'Blocked by CUL-900', 'Also blocked by [CUL-900]', 'Blocked on the ruling', 'Blocked until the round is ruled', 'Blocked till the cut', 'Blocked for the look', 'Held for the look', 'Held until the look', 'Depends on the brief', 'Needs PR-02', 'Needs CUL-900 first', 'Needs your ruling', 'Needs the ruling on CUL-900', 'Needs a ruling', 'Needs your look', 'Hold for the look', 'Hold until the look', 'Never with PR-02', 'Never until the look', 'Don’t start this one yet', 'Can’t start before the key', 'Paused', 'Skip for now',
  ])('"%s" is said wherever a sentence of the note opens with it', (wait) => {
    for (const note of [`${wait}. ${WHOLE}`, `${WHOLE} ${wait}.`, `${WHOLE}\n\n* **${wait}.**`, `${WHOLE} _${wait}_.`, `${WHOLE}\n\n* The files; ${wait}.`]) expect(gaps(note)).toEqual([said(wait)]);
    // A bullet inside the note's own list item.
    expect(gapsOf(`* **PR-01:** ${WHOLE}\n  * ${wait}`)).toEqual([said(wait)]);
  });

  it.each(['The reader waits on the server, then prints.', 'A row that is on hold prints a dash.', 'It starts when the app opens.', 'paused_at is set when the app closes.'])('words about what is built are no wait: %s', (words) => {
    expect(gaps(`${WHOLE} ${words}`)).toEqual([]);
  });

  // Where it does not open the sentence: behind a bracket, a symbol, the mode or a comma.
  it.each<[string, string]>([
    [`(On hold until the round is ruled.) ${WHOLE}`, 'On hold until the round is ruled'],
    [`${WHOLE} (CUL-900, parked until spring)`, 'parked until spring)'],
    [`${WHOLE} (CUL-900, waits for the look)`, 'waits for the look)'],
    [`${WHOLE} ([CUL-900], waits for the look)`, 'waits for the look)'],
    [`${WHOLE} _On hold_ until the look.`, 'On hold until the look'],
    [`${WHOLE} Waits on the reader_state_ row.`, 'Waits on the reader_state row'],
    [`${WHOLE} ⏸ Parked until spring.`, 'Parked until spring'],
    [`${WHOLE} → waits for the look.`, 'waits for the look'],
    ['Mode: BUILD, on hold until the round is ruled. Done when: it prints. Verify with: the suite.', 'on hold until the round is ruled'],
    ['Mode: BUILD, blocked on the ruling. Done when: it prints. Verify with: the suite.', 'blocked on the ruling'],
    [`${WHOLE} Edits the reader, blocked until the round is ruled.`, 'blocked until the round is ruled'],
    [`${WHOLE} Edits the reader, parked for now.`, 'parked for now'],
    [`${WHOLE} Edits the reader, paused.`, 'paused'],
    [`${WHOLE} After **CUL-900** merges.`, 'After **CUL-900** merges'],
    [`${WHOLE} After 02, because both edit the reader.`, 'After 02, because both edit the reader'],
    ...['Once 02 merges', 'After 02 ships', 'After 02 is in', 'Once 02 has merged', 'Once 02 closes', 'After 02 or 03', 'Once 02 and 03 are in', 'After 02 lands', 'After 02 because both edit the reader', 'After 02 so the reader is there', 'After 02 since both edit the reader', 'After 02, if they have merged', 'After PR 02 merges'].map((w): [string, string] => [`${WHOLE} ${w}.`, w]),
    ...['_02_', '__02__'].map((n): [string, string] => [`${WHOLE} After ${n} merges.`, 'After 02 merges']),
    [`${WHOLE} Needs 02.`, 'Needs 02'],
  ])('%j says it too', (note, wait) => {
    expect(gaps(note)).toEqual([said(wait)]);
  });

  it('behind a mode it cannot be sure of too', () => {
    for (const mode of ['Mode: DISCOVERY', '**Mode: DISCOVERY**', '**BUILD**']) expect(gaps(`${mode}, waits for the look. Done when: it prints. Verify with: the suite.`)).toContain(said('waits for the look'));
  });

  it.each([
    'After 24 hours it prints again.', 'After 10 PM it prints a dash.', 'Once 80% are in, it prints.', 'After 10:30 it prints a dash.', 'After 1.5 hours it prints.', 'After 10.5 hours it prints.', 'Waits one second and prints.', 'Needs 12 columns.',
    'The reader prints a dash (after PR-02 it printed nothing).', 'The reader prints it (once CUL-900 merged it).', 'It prints rows, paused rows too.', 'It prints a row - not a table.', 'The on hold mark, parked rows and all.',
  ])('and %j holds nothing', (words) => {
    expect(gaps(`${WHOLE} ${words}`)).toEqual([]);
  });

  // The brackets of the note's own marker hold the issue, and are dropped when that is all.
  it("one in the brackets of the note's own marker is said, and an issue there is not", () => {
    expect(gapsOf(`**PR-01** (CUL-900, on hold until the round is ruled): ${WHOLE}`)).toEqual([said('on hold until the round is ruled)')]);
    expect(gapsOf(`**PR-01 (on hold until the round is ruled):** ${WHOLE}`)).toEqual([said('on hold until the round is ruled): Mode: BUILD')]);
    for (const wait of ['needs your ruling', 'depends on the ruling', 'runs last', 'runs second', 'runs third', 'runs alone', 'skip for now', 'never before the cut', 'starts when it is ruled', "don't start this one"]) expect([wait, gapsOf(`**PR-01** (CUL-900, ${wait}): ${WHOLE}`)]).toEqual([wait, [said(`${wait})`)]]);
    for (const label of ['(CUL-900)', '(CUL-900, was PR-02)', '(absorbs CUL-900 (see CUL-901))']) expect([label, gapsOf(`**PR-01** ${label}: ${WHOLE}`)]).toEqual([label, []]);
  });

  // One that only repeats After once hid the next.
  it.each<[string, string]>([
    ['Runs after PR-02 (both edit the reader). Parked until the words are ruled.', 'Parked until the words are ruled'],
    ['After PR-02, because both edit the reader. Not before the PM has read the words.', 'Not before the PM has read the words'],
    ['Starts after PR-02 (both edit the reader), and only once the PM has read the words.', 'Starts after PR-02 (both edit the reader), and only once the PM has read the words'],
    ['After PR-02, because the PM reads the words first.', 'After PR-02, because the PM reads the words first'],
    ['After PR-02 (it needs your look).', 'After PR-02 (it needs your look)'],
    ['After PR-02, since it prints the reader, and then the cut.', 'After PR-02, since it prints the reader, and then the cut'],
    ...['the PM', 'you', 'your', 'once', 'only', 'until', 'till', 'when', 'before', 'after', 'also', 'unless', 'if', 'not', 'needs', 'waits', 'waiting', 'hold', 'ruled', 'ruling', 'on hold', 'held', 'parked', 'paused', 'blocked', 'pending', 'awaiting'].flatMap((word): [string, string][] => [`After PR-02, because both edit it, ${word} the words`, `Runs after PR-02 (both edit it, ${word} the words)`].map((w) => [`${w}.`, w])),
  ])('"%s", with After PR-02, still says what After does not', (words, wait) => {
    expect(gapsOf(`**PR-01:** ${WHOLE} ${words}`, undefined, { after: 'PR-02' })).toEqual([said(wait.slice(0, 80))]);
  });

  // Its After holds the row on the same thing, and the note only says why.
  it.each<[string, string, boolean]>([
    ['After PR-02, because both edit the reader', 'PR-02', true],
    ['Runs after PR-02 (both edit the reader)', 'PR-02', true],
    ['Starts after PR-02 and CUL-900, since both edit the reader', 'PR-02, CUL-900 merged', true],
    ['After PR-02', 'PR-02', true],
    ['After 02, because both edit the reader', 'PR-02', true],
    ['After **PR-02**, because both edit the reader', 'PR-02', true],
    ['After PR 02, because both edit the reader', 'PR-02', true],
    ['After _02_, because both edit the reader', 'PR-02', true],
    ['After 03, because both edit the reader', 'PR-02', false],
    ['After PR-02, CUL-900', 'PR-02, CUL-900 merged', true],
    ['Comes after PR-02, so the reader is there', 'PR-02', true],
    ...['all three edit it', 'they share a file', 'it prints the reader'].map((why): [string, string, boolean] => [`After PR-02 (${why})`, 'PR-02', true]),
    ['After PR-02 (and the cut tag)', 'PR-02', false],
    ['After PR-02 (both edit the reader) and the cut tag', 'PR-02', false],
    ['Runs after CUL-900, because both edit the reader', '—', false],
    ['After PR-02, because both edit the reader', '—', false],
    ['After PR-02 and CUL-900', 'PR-02', false],
    ['After PR-02, once the PM has looked', 'PR-02', false],
    ['After PR-02 and the cut tag', 'PR-02', false],
  ])('"%s" with After "%s" repeats it: %s', (words, after, repeats) => {
    expect(gapsOf(`**PR-01:** ${WHOLE} ${words}.`, undefined, { after })).toEqual(repeats ? [] : [said(words)]);
  });

  it('a label with nothing behind it hides no wait', () => {
    expect(gaps('Mode: BUILD. Verify with: the suite. Done when: not yet; waits on the cut.')).toEqual([DONE, said('waits on the cut')]);
  });

  it('a link in it is printed by its words', () => {
    expect(gapsOf(`**PR-01:** ${WHOLE} Runs after [CUL-900](https://linear.app/x/issue/CUL-900/the-brief), because both edit the reader.`, undefined, { after: 'CUL-900 merged' })).toEqual([]);
    expect(gaps(`${WHOLE} Waits on [CUL-900](https://linear.app/x/issue/CUL-900/the-brief) to be ruled.`)).toEqual([said('Waits on [CUL-900] to be ruled')]);
  });
});

it.each([
  'The printer (on hold)', '~~The printer~~', 'The printer (parked until spring)', 'The printer (held)', 'The printer (Paused)', 'The printer (dropped)', 'The printer (cut from this round)', 'The printer (canceled)', 'The printer (cancelled)',
  'The printer (not now)', 'The printer (later)', 'The printer (after the cut tag)', 'The printer (until the round is ruled)', 'The printer (skipped)', 'The printer (removed)', 'The printer (superseded by 03)', 'The printer (merged as #1900)', 'The printer (done)', 'The printer. **Moved to Record**', 'The printer. **Folded into 01**',
  'The printer [on hold]', 'The printer (**on hold**)', 'The printer (*on hold*)', 'The printer (_on hold_)', 'The printer (__held__)', '(On hold) The printer', 'The printer (blocked)', 'The printer (deferred)', 'The printer (postponed)', 'The printer (waiting on the look)',
  'The printer (waits for the look)', 'The printer. **Waits for the look**', 'The printer (wait for the look)', 'The printer (awaiting the look)', 'The printer (needs you)', 'The printer (needs your ruling)', 'The printer (needs the PM)', 'The printer (needs the ruling on CUL-900)', 'The printer (needs a ruling)', 'The printer (on your yes)', 'The printer (on your word)', 'The printer (on your go)', 'The printer (on your call)',
  'The printer (PM, 2026-12-20: not now)', 'The printer (PM 2026-12-20, parked)', 'The printer (the PM, 2026-12-20: held)', 'The printer (after your look)',
  'The printer (hold)', 'The printer. **Hold.**', 'The printer (not yet)', 'The printer (do not start yet)', 'The printer (not needed any more)', 'The printer (no longer wanted)', 'The printer (next week)', 'The printer (only with 02)', 'The printer (only when 02 lands)', 'The printer (only after the look)', 'The printer (only once it is ruled)',
  'The printer (when PR-02 lands)', 'The printer (when CUL-900 lands)', 'The printer (when [CUL-900] lands)', 'The printer (stop)', 'The printer (stopped)', 'The printer (out of scope)', 'The printer (killed)', 'The printer (closed)', 'The printer (obsolete)', 'The printer (pending the look)', 'The printer (TBD)', 'The printer (replaced by 02)', 'The printer (rolled into 02)', 'The printer (merges into 02)', 'The printer (merge with 02)', 'The printer (shipped)',
])('a title that says the row is held or dropped holds it: %s', (what) => {
  expect(gaps(WHOLE, what)).toEqual(['its title says it is held or dropped: say in After what it waits for, or take it off Done means']);
});

// A page sets rows aside under a heading or a wave's title, and the row's own line says nothing.
describe('a row that stands with the ones set aside', () => {
  const aside = (title: string) => `it stands under "${title}", which reads as set aside: say in After what it waits for, take it off Done means, or reword the title`;
  const NOTE = `**PR-01:** ${WHOLE}`;
  it.each(['Later', '_Later_', '_Parked_ until spring', 'Not now', 'Parked', 'On hold', 'Cut from this round', 'Deferred to spring', 'After your device look', 'Wave 3: after the PM rules', 'Waits for the ruling', 'Waits on the key', 'Paused', 'Dropped', 'Off the run order',
    'Waiting on the PM', 'Waiting for the look', 'Held for the PM', 'Blocked', 'Postponed', 'Canceled', 'Cancelled', 'Wave 3 · Later', 'Wave 3: later, two weeks in', 'Wave 3 (later)', 'Wave 3 — later', 'Wave 3, later', 'Wave 3 — cut', 'Wave 3 - Cut (the PM, 2027-01-05)', 'Rows cut 2027-01-05', 'Maybe later', 'Pending the ruling', 'Awaiting the look', 'Needs the ruling on CUL-900', 'Kept for later', 'Cut for now', 'Cut', 'Removed from this round', 'Not yet', 'Someday', 'Backlog', 'Skipped', 'Out of scope', 'Needs the PM', 'Needs your look', 'Needs you', 'Need a ruling', 'On your yes', 'On your word', 'On your go', 'On your call', 'Removed for now'])('"%s" over it holds it, as a heading or a wave', (title) => {
    expect(gapsOf(NOTE, undefined, { over: `### ${title}\n\n` })).toEqual([aside(title)]);
    expect(gapsOf(NOTE, undefined, { wave: `| **${title}** | | | | |\n` })).toEqual([aside(title)]);
    // Off the Done means path no go reaches it, and the PM's own word starts it.
    expect(gapsOf(NOTE, undefined, { over: `### ${title}\n\n`, onPath: false })).toEqual([]);
  });

  // The house's words for other things too.
  it.each(['Run order', 'Wave 2: the reader', 'What we build', 'After the reader lands', 'Run order (re-cut 2026-12-26)', 'Wave 1 · Before the 1.2.0 cut', 'What follows the cut', 'Now and later', 'Wave 4: the later-stage rows', 'Later-stage rows', 'What the reader needs', 'Based on your brief'])('"%s" over it does not', (title) => {
    expect(gapsOf(NOTE, undefined, { over: `### ${title}\n\n`, wave: `| **${title}** | | | | |\n` })).toEqual([]);
  });

  it('a heading counts for the rows of each wave under it', () => {
    expect(gapsOf(NOTE, undefined, { over: '### Later\n\n', wave: '| **Wave 2: the reader** | | | | |\n' })).toEqual([aside('Later')]);
  });

  it('each heading over the table counts, and not only the nearest', () => {
    expect(gapsOf(NOTE, undefined, { over: '## Later\n\n### The reader\n\n' })).toEqual([aside('Later')]);
  });

  it('a long title is cut, and the row under the next heading is free of it', () => {
    const long = 'Parked until the export is signed off by everyone who reads it, and then some more';
    expect(gapsOf(NOTE, undefined, { over: `### ${long}\n\n` })).toEqual([aside(long.slice(0, 60))]);
    expect(gapsOf(NOTE, undefined, { over: '### Parked\n\nNothing.\n\n### Run order\n\n' })).toEqual([]);
  });
});

it.each(['The banner (when offline)', 'The stopwatch', 'A held note prints its reason', 'The cut tag, after the build', 'The printer (a paper hold)', 'The reminder (on your phone)', 'The table (needs 12 columns)', 'The printer (PM, 2026-12-20: the small one)', 'The waiting room (PM, 2026-12-20)'])('a title that only uses such a word does not: %s', (what) => {
  expect(gaps(WHOLE, what)).toEqual([]);
});

it.each([
  ['Research which printer fits.', '"Research" in "Research which printer fits."'],
  ['Mode: BUILD. Mode: DISCOVERY.', 'its note declares both modes'],
])('a mode that is a guess says which line to write: %s', (words, why) => {
  expect(gaps(`${words} Done when: it prints. Verify with: the suite.`)).toEqual([`its mode is a guess (${why}): write \`Mode: BUILD\` or \`Mode: DISCOVERY\``]);
});

it('a note that runs into another row\'s line needs a reader', () => {
  expect(gaps(`${WHOLE}\n\n* PR-02 lands first.`)).toEqual(['its build note runs into another row\'s line ("* PR-02 lands first."), so which lines are its own needs a reader']);
});

it('a note no marker opens is said as that, never as a note with nothing in it', () => {
  expect(gapsOf(`### PR-01 the printer\n\n${WHOLE}`)).toEqual(['its build note was not read: the page names the row at "### PR-01 the printer", which is no note marker (write `**PR-01:**` or `**PR-01 · title.**`)']);
});
