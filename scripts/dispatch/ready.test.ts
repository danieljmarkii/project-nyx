// Whether a row's build note is whole enough to run alone (CUL-2888, CUL-3367). The kickoff prints
// each gap and the planner holds the row on it. Every note here is read through the page, as a
// person writes it there: the reader joins a note's lines, and a gap can hide in the join.

import { parsePage } from './page.ts';
import { gateOf } from './plan.ts';
import { noteGaps } from './ready.ts';

const DONE = 'no `Done when` line in its build note';
const VERIFY = 'no verify line in its build note';
const gapsOf = (body: string, what = 'The printer') => {
  const table = `| PR | Issue(s) | What it is | After | Lane |\n|---|---|---|---|---|\n| 01 | CUL-1 | ${what} | — | A |\n| 02 | CUL-2 | The reader | — | A |\n`;
  const row = parsePage(`${table}\n${body}\n`).rows[0];
  return noteGaps(row, gateOf(row));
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
  ])('"%s" is said wherever a sentence of the note opens with it', (wait) => {
    for (const note of [`${wait}. ${WHOLE}`, `${WHOLE} ${wait}.`, `${WHOLE}\n\n* **${wait}.**`, `${WHOLE}\n\n* The files; ${wait}.`]) expect(gaps(note)).toEqual([said(wait)]);
    // A bullet inside the note's own list item.
    expect(gapsOf(`* **PR-01:** ${WHOLE}\n  * ${wait}`)).toEqual([said(wait)]);
  });

  it.each(['The reader waits on the server, then prints.', 'A row that is on hold prints a dash.', 'It starts when the app opens.'])('words about what is built are no wait: %s', (words) => {
    expect(gaps(`${WHOLE} ${words}`)).toEqual([]);
  });

  it('a link in it is printed by its words', () => {
    expect(gaps(`${WHOLE} Waits on [CUL-900](https://linear.app/x/issue/CUL-900/the-brief) to be ruled.`)).toEqual([said('Waits on [CUL-900] to be ruled')]);
  });
});

it.each([
  'The printer (on hold)', '~~The printer~~', 'The printer (parked until spring)', 'The printer (held)', 'The printer (Paused)', 'The printer (dropped)', 'The printer (cut from this round)', 'The printer (canceled)', 'The printer (cancelled)',
  'The printer [on hold]', 'The printer (**on hold**)', '(On hold) The printer', 'The printer (blocked)', 'The printer (deferred)', 'The printer (postponed)', 'The printer (waiting on the look)',
])('a title that says the row is held or dropped holds it: %s', (what) => {
  expect(gaps(WHOLE, what)).toEqual(['its title says it is held or dropped: say in After what it waits for, or take it off Done means']);
});

it.each(['A held note prints its reason', 'The cut tag (after the build)', 'The printer (a paper hold)'])('a title that only uses such a word does not: %s', (what) => {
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
