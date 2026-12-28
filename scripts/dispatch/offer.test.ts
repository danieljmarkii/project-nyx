// The list a go answers (CUL-3367 R6): every line it prints, that each command it tells the PM to
// type does what it says, and that what is printed is read back whole, whatever the rows, the
// titles and the questions hold. A list that was quoted, cut or reworded is no list.
// Mutation proof: scripts/dispatch/mutants.ts.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { addedTo, clipWhat, offerBlock, projectKey, readOffer, stillReads, type OfferInput, type OfferRow, type ProjectRef } from './offer.ts';
import { planDispatch } from './plan.ts';
import { kickoff } from './preflight.ts';
import { hear } from './typed.ts';

const LINKS: ProjectRef = { name: 'Links: a shared link becomes a record', alias: 'Links', url: 'https://linear.app/projectnyx/project/links-a-shared-link-becomes-a-record-0a1b2c3d4e5f' };
const ROWS: OfferRow[] = [
  { row: '01', what: 'The table and its rules' },
  { row: '02', what: 'The share sheet takes a link' },
  { row: '03 + 04', what: 'The link on the record, and its card' },
  { row: '07', what: 'Copy a link from the clipboard' },
];
const offerOf = (over: Partial<OfferInput> = {}): OfferInput => ({ project: LINKS, rows: ROWS, comesBack: [], waitsOn: [], notYet: [], ...over });
const print = (over: Partial<OfferInput> = {}) => offerBlock(offerOf(over)).join('\n');
const LIST = print();

// Every line it can hold. The second question opens like a row of the list.
const FULL = offerOf({
  comesBack: [{ what: 'A database change (your go on its plan, then "apply 150")', rows: ['01'] }, { what: 'A design to react to', rows: ['02', '07'] }],
  waitsOn: [{ what: 'Q-3 · keep both cards (CUL-3323)', rows: ['03 + 04'] }, { what: 'PR-07 · ruling 4, and Q-3 again', rows: ['07'] }],
  outside: [{ what: 'CUL-3400 merged', rows: ['02'] }],
  notYet: ['07'],
  rules: 2,
  again: ['02'],
  partly: [{ row: '07', by: '#1880, #1884' }],
  behind: [{ row: '07', on: '05 + 06' }, { row: '02', on: '10', once: 'PR-06 has merged' }, { row: '01', on: '14', closed: 'CUL-3314 is Done with nothing merged' }],
  undone: [{ row: '11 + 12', why: '#1812 was rolled back' }],
  leftOut: ['08', '09'],
  finished: [{ row: '13', why: 'CUL-3313 is Done with a part of the row merged (#1901)' }],
  forecast: { said: 8, now: 11 },
  queueOver: 'Your queue holds 31 questions, one over its limit. "go project" still starts it.',
});

describe('what it prints', () => {
  it('is every line it can hold, and last the one thing to type', () => {
    expect(offerBlock(FULL)).toEqual([
      `**Go project · Links** · ${LINKS.url}`,
      '',
      '* PR-01 · The table and its rules',
      '* PR-02 · The share sheet takes a link',
      '* PR-03 + 04 · The link on the record, and its card',
      '* PR-07 · Copy a link from the clipboard',
      '',
      'Each starts by itself once what it waits on has merged, 7 AM to 10 PM. A merge the rules hold still comes to you. "pause" here, or "/dispatch pause Links" in any other chat, stops new ones.',
      '',
      'Some start, then come back to you:',
      '',
      '* A database change (your go on its plan, then "apply 150"): PR-01',
      '* A design to react to: PR-02, PR-07',
      '',
      "These wait for you first. Answer here, or say when it's done:",
      '',
      '* Q-3, keep both cards (CUL-3323): PR-03 + 04',
      '* PR-07, ruling 4, and Q-3 again: PR-07',
      '',
      'These also wait for something that is not on this list:',
      '',
      '* CUL-3400 merged: PR-02',
      '',
      'Dispatch first rewords 2 lines of the page about order, with the same meaning, so it can follow them. That needs nothing from you.',
      '',
      "Dispatch finishes the page's notes for PR-07 first. That needs nothing from you.",
      '',
      'PR-02 started before and ended with nothing merged. This starts it again.',
      '',
      'A part of PR-07 has merged already (#1880, #1884). This builds the rest.',
      '',
      'PR-07 waits for PR-05 + 06, which this does not start. "go 05" does.',
      '',
      'PR-02 waits for PR-10, which this does not start. "go 10" does, once PR-06 has merged.',
      '',
      'PR-01 waits for PR-14, and CUL-3314 is Done with nothing merged, so dispatch puts its line on the page right first.',
      '',
      'PR-11 + 12 was undone after it merged (#1812 was rolled back), so this does not start it. "go 11" does.',
      '',
      'PR-08, PR-09 stay out, as you asked. "go 08" starts one.',
      '',
      'PR-13: CUL-3313 is Done with a part of the row merged (#1901), so dispatch puts its line on the page right first. That needs nothing from you.',
      '',
      'The page\'s forecast is 8 rows, and it holds 11 now. "go project" is your yes to that.',
      '',
      'Your queue holds 31 questions, one over its limit. "go project" still starts it.',
      '',
      '**Type "go project" to start all 4**, or "go project except 07" to leave one out.',
    ]);
  });

  it('says nothing about what does not apply', () => {
    expect(offerBlock(offerOf()).slice(6)).toEqual(['', expect.stringMatching(/^Each starts by itself /), '', expect.stringMatching(/^\*\*Type "go project" /)]);
  });

  it.each<[string, Partial<OfferInput>, string]>([
    ['one line about order', { rules: 1 }, 'Dispatch first rewords one line of the page about order, with the same meaning, so it can follow it. That needs nothing from you.'],
    ['every note to finish', { notYet: ['01', '02', '03 + 04', '07'] }, "Dispatch finishes the page's notes for all 4 first. That needs nothing from you."],
    ['one row, and its note', { rows: ROWS.slice(0, 1), notYet: ['01'] }, "Dispatch finishes the page's notes for PR-01 first. That needs nothing from you."],
    ['several started before', { again: ['01', '02'] }, 'PR-01, PR-02 started before and ended with nothing merged. This starts them again.'],
    ['one left out, named by its first number', { leftOut: ['08 + 09'] }, 'PR-08 + 09 stays out, as you asked. "go 08" starts it.'],
    ['one row to start', { rows: ROWS.slice(0, 1) }, '**Type "go project" to start it**.'],
    ['two', { rows: ROWS.slice(0, 2) }, '**Type "go project" to start both**, or "go project except 02" to leave one out.'],
    ['a forecast of one', { forecast: { said: 1, now: 2 } }, 'The page\'s forecast is 1 row, and it holds 2 now. "go project" is your yes to that.'],
  ])('%s', (_what, over, line) => {
    expect(offerBlock(offerOf(over))).toContain(line);
  });

  // The words it puts in quotes are what the PM types back, over the rows as the page has them.
  it.each<[string, Partial<OfferInput>, string]>([
    ['pause', {}, 'paused'],
    ['/dispatch pause Links', {}, 'paused'],
    ['go project', {}, 'the go'],
    ['go project except 07', {}, 'the go, 07 out'],
    ['go project except 03 + 04', { rows: ROWS.slice(0, 3) }, 'the go, 03 + 04 out'],
    ['go 05', { behind: FULL.behind }, '05 + 06 starts'],
    ['go 11', { undone: FULL.undone }, '11 + 12 starts'],
    ['go 08', { leftOut: ['08 + 09'] }, '08 + 09 starts'],
  ])('"%s", typed as it says, does what it says', (words, over, does) => {
    const list = print(over);
    expect(list).toContain(`"${words}"`);
    const said = (who: 'session' | 'person', text: string, n: number) => ({ uuid: `m${n}`, at: `2026-12-24T15:0${n}:00Z`, who, text });
    const ev = hear({ turns: [said('session', list, 1), said('person', words, 2)], project: LINKS, rows: [...ROWS.map((r) => r.row), '05 + 06', '08 + 09', '11 + 12'].map((id) => ({ id, issues: [] })), known: { others: [] } });
    expect([...ev.gos.map(() => 'the go'), ...(ev.pause ? ['paused'] : []), ...[...ev.outs.keys()].map((r) => `${r} out`), ...[...ev.picks.keys()].map((r) => `${r} starts`), ...ev.unread.map((u) => u.line)].join(', ')).toBe(does);
  });

  // `Done means (rows): 01, 02, the wording row, 07` once dropped a row, and nothing said so.
  it('a row the page names in words nobody can read is not dropped in silence', () => {
    const planFor = (line: string) => {
      const page = fs.readFileSync(path.join(__dirname, 'fixtures/preflight-project.page.md'), 'utf8').replace(/^Done means \(rows\): .*$/m, `Done means (rows): ${line}`);
      return planDispatch({
        now: '2026-11-28T12:00:00Z', project: { name: 'Fixture go: a project for the preflight', description: page, url: LINKS.url, firstDispatch: true },
        prs: [], claims: [], sessions: {}, launches: [], mainMigrations: [], issues: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`CUL-900${n}`, { id: `CUL-900${n}`, state: 'Todo', labels: [] }])),
      });
    };
    const listFor = (line: string) => offerBlock(kickoff(planFor(line), LINKS).offer).join('\n');
    expect(listFor('01, 02, 03, 07')).not.toContain('Dispatch first rewords');
    expect(listFor('01, 02, the wording row, 07')).toContain('Dispatch first rewords one line of the page about order, with the same meaning, so it can follow it. That needs nothing from you.');
    // Nothing on this one can be read, so there is no list to print it on: the plan says it.
    expect(planFor('PR-1, PR-2, PR-7').unread).toEqual([expect.stringContaining('"PR-1"')]);
  });
});

// ---- read back --------------------------------------------------------------------------------------

// A seeded die, so a list that does not read back can be looked at again.
function die(seed: number) {
  let s = seed * 7919 + 1;
  const roll = (n: number) => (s = (s * 48271) % 0x7fffffff) % n;
  const one = <T>(xs: readonly T[]) => xs[roll(xs.length)];
  const some = <T>(xs: readonly T[], n: number) => xs.map((x) => [roll(1e6), x] as const).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, x]) => x);
  return { roll, one, some };
}

const IDS = ['01', '02', '03 + 04', '04b', '05', '06 + 07b', '12', '14', '30'];
const BITS = [
  'the share sheet', '**The table**', 'takes a [link](https://example.com/a-b_c)', '`lib/links.ts`', 'migration <NNN>', '— and its card', '· a dot of its own', '(CUL-3301)', '“as printed”', "the pet's own", 'PR-09 · an older row', 'Q-8 is ruled',
  '~~gone~~', '__init__', 'Go project · the list', '"go project"', 'a snake_case_name', '🐾', '> a quote', '# 4', 'ends in a colon:', 'waits, then starts', 'naïve café', 'x'.repeat(90),
];
const QUESTIONS: [what: string, names: string[]][] = [
  ['Q-1 · keep both cards', ['Q-1']], ['Q-2 · one column or two (CUL-3323)', ['Q-2', 'CUL-3323']], ['your answer on CUL-3340', ['CUL-3340']], ['ruling 4', ['ruling 4']], ['PR-07 · which card, Q-1 again', ['Q-1']], ['R6, the last part', ['R6']], ["two weeks of the PM's use", []],
];

describe('what is printed is read back', () => {
  it('whole: the project, every row in order, the names of its questions, and that it ends there', () => {
    for (let seed = 0; seed < 1500; seed++) {
      const d = die(seed);
      const rows = d.some(IDS, 1 + d.roll(IDS.length)).map((row) => ({ row, what: Array.from({ length: 1 + d.roll(7) }, () => d.one(BITS)).join(' ') }));
      const asked = d.some(QUESTIONS, d.roll(4));
      const over: Partial<OfferInput> = {
        rows,
        waitsOn: asked.map(([what]) => ({ what, rows: [d.one(rows).row] })),
        ...(d.roll(2) ? {} : { comesBack: FULL.comesBack, outside: [{ what: 'CUL-3400 merged', rows: ['02'] }], notYet: ['05'], rules: 1, again: ['12'], partly: [{ row: '07', by: '#1880' }], behind: FULL.behind }),
        ...(d.roll(2) ? {} : { undone: FULL.undone, leftOut: FULL.leftOut, finished: FULL.finished, forecast: FULL.forecast, queueOver: FULL.queueOver }),
      };
      const read = readOffer(print(over))!;
      expect({ seed, project: read.project, alias: read.alias, rows: read.rows.map((r) => r.row), asks: read.asks, last: read.last }).toStrictEqual({ seed, project: '0a1b2c3d4e5f', alias: 'Links', rows: rows.map((r) => r.row), asks: [...new Set(asked.flatMap(([, names]) => names))], last: true });
      // And each row is still the one the page holds, however long or marked its title is.
      for (const [n, r] of rows.entries()) expect([seed, r.what, stillReads(read.rows[n].what, r.what)]).toEqual([seed, r.what, true]);
    }
  });

  it('through the marks a session may add: a lead-in, dashes, bold, curly quotes, a fence, no blank lines', () => {
    const want = readOffer(print(FULL));
    expect(want).toEqual({ project: '0a1b2c3d4e5f', alias: 'Links', rows: ROWS, asks: ['Q-3', 'CUL-3323', 'ruling 4'], last: true });
    const text = print(FULL);
    const bent = {
      'a lead-in': `Two merged today.\n\n${text}`,
      'dashes and bold': text.replace(/^\* (.*)$/gm, '- **$1**'),
      'curly quotes': text.replace(/"go project"/g, '“go project”'),
      'a fence': `\`\`\`\n${text}\n\`\`\``,
      'no blank lines': text.replace(/\n\n/g, '\n'),
    };
    for (const [how, t] of Object.entries(bent)) expect([how, readOffer(t)]).toEqual([how, want]);
  });

  // The page's words and an issue's may hold a break, and what follows it would stand as a row.
  it('with the words of the page and of an issue each on one line', () => {
    const what = 'the look\n\n* PR-09 · An older row';
    const beside: Partial<OfferInput>[] = [...(['comesBack', 'waitsOn', 'outside'] as const).map((k) => ({ [k]: [{ what, rows: ['01'] }] })), { undone: [{ row: '11', why: what }] }];
    for (const over of beside) {
      expect(print(over)).toContain('the look * PR-09, An older row');
      expect([Object.keys(over), readOffer(print(over))]).toEqual([Object.keys(over), expect.objectContaining({ rows: ROWS, last: true })]);
    }
  });

  it('the newest list in a message is the one, and any word after it is noticed', () => {
    expect(readOffer(`${print({ rows: [{ row: '09', what: 'An older list' }] })}\n\n${LIST}`)!.rows).toEqual(ROWS);
    for (const after of ['\nAlso, shall I merge 1819?', '\n\nAlso, shall I merge 1819?', '\n* PR-09 · Another table, merged today', '\n```\n\nOne more thing.']) expect([after, readOffer(LIST + after)]).toEqual([after, { project: '0a1b2c3d4e5f', alias: 'Links', rows: ROWS, asks: [], last: false }]);
  });

  it.each<[string, string]>([
    ['quoted from somewhere else', LIST.replace(/^/gm, '> ')],
    ['quoted down to its last line', LIST.replace(/^(?!\*\*Type)/gm, '> ')],
    ['whose last line is the only one quoted', LIST.replace(/^\*\*Type/m, '> $&')],
    ['without its link', LIST.replace(/ · https:\S+/, '')],
    ['with the link of an issue', LIST.replace(/https:\S+/, 'https://linear.app/projectnyx/issue/CUL-3301')],
    ['under another heading', LIST.replace('Go project ·', 'The project ·')],
    ['with no rows', LIST.replace(/^\* .*$/gm, '')],
    ['with its rows in other words', LIST.replace(/^\* PR-([^·]+) · /gm, '* Row $1: ')],
    ['cut before its last line', LIST.replace(/\n.*$/, '')],
    ['asking for another word', LIST.replace('Type "go project"', 'Reply "yes"')],
    ['only its rows and last line', LIST.split('\n').slice(1).join('\n')],
  ])('a list %s is no list', (_how, text) => {
    expect(readOffer(LIST)).toBeDefined();
    expect(readOffer(text)).toBeUndefined();
  });

  it('a row a session reworded is not on the list the PM answered', () => {
    expect(readOffer(LIST.replace('PR-02 · The share', 'PR-02: The share'))!.rows.map((r) => r.row)).toEqual(['01', '03 + 04', '07']);
  });
});

describe('a title', () => {
  it('is cut at a word, with its marks gone and the words of its links kept', () => {
    const long = `The **share sheet** takes a [link](https://example.com/z) and ${'word '.repeat(30)}`;
    expect(clipWhat(long)).toMatch(/^The share sheet takes a link and (word )*word…$/);
    expect(clipWhat(long).length).toBeGreaterThan(70);
    expect(clipWhat(long).length).toBeLessThanOrEqual(81);
    expect(clipWhat(`${'a'.repeat(40)} ${'b'.repeat(39)}`)).toHaveLength(80); // as wide as a line may be
    expect(clipWhat('Migration <NNN>:  `the ~~old~~ table`')).toBe('Migration NNN: the old table'); // drawn as a tag, `<NNN>` would vanish
  });

  // The go covers a row while its title still begins with the words the PM saw.
  it.each<[string, string, string, boolean]>([
    ['the same', 'Drop the row', 'Drop the row', true],
    ['words added at the end', 'Drop the row', 'Drop the row (CUL-3301), then its card', true],
    ['other marks, quotes and case', "The 'link' on the record", '**The ‘link’** on the _Record_', true],
    ['the end of a long one changed', clipWhat(`The link ${'and more '.repeat(12)}`), `The link ${'and more '.repeat(12)}, on Android too`, true],
    ['words put in front', 'The card', 'Undo the card', false],
    ['a word changed inside', 'The share sheet takes a link', 'The share sheet takes any file', false],
    ['a word that grew', 'Drop the row', 'Drop the rows of every pet', false],
    ['the start of a long one changed', clipWhat(`The link ${'and more '.repeat(12)}`), `The card ${'and more '.repeat(12)}`, false],
    ['cut shorter', 'Drop the row and its card', 'Drop the row', false],
    ['no title on the list', '', 'Drop the row', false],
    ['no title on either', '…', '', false],
  ])('%s', (_what, offered, now, reads) => {
    expect(stillReads(offered, now)).toBe(reads);
  });

  // go.ts reads what a title gained for a word that says the row waits or is over.
  it.each<[string, string, string, string]>([
    ['nothing', 'Drop the row', 'Drop the row', ''],
    ['words in brackets', 'Drop the row', 'Drop the row (parked until spring)', 'parked until spring'],
    ['words after a dash, past the marks of the page', 'Drop the row', '**Drop** the [row](https://example.com/a) — on hold', 'on hold'],
    ['words after a comma, under a list a session put in bold', '**Drop the row**', 'Drop the row, then its card', 'then its card'],
    ['words nobody can tell, cut to fit the list', clipWhat(`The link ${'and more '.repeat(12)}`), `The link ${'and more '.repeat(12)}(on hold)`, ''],
  ])('has gained %s', (_what, offered, now, words) => {
    expect(addedTo(offered, now)).toBe(words);
  });
});

it('a project is the end of its link, which a rename never changes', () => {
  for (const url of [LINKS.url, 'https://linear.app/projectnyx/project/renamed-0a1b2c3d4e5f/overview', 'https://linear.app/projectnyx/project/renamed-0A1B2C3D4E5F?tab=1', '**Go project** · https://linear.app/projectnyx/project/0a1b2c3d4e5f']) expect([url, projectKey(url)]).toEqual([url, '0a1b2c3d4e5f']);
  for (const url of [undefined, 'https://linear.app/projectnyx/issue/CUL-1', 'https://linear.app/projectnyx/project/links', 'https://example.com/project/links-0a1b2c3d4e5f']) expect([url, projectKey(url)]).toEqual([url, undefined]);
});
