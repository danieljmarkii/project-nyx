// Every message typed in this session, as dated events (CUL-3367): which list it answers, when it
// counts from, what `heard` may make of it, and what is left of it once an update has carried it.
// How a sentence reads is words.test.ts's; here the sentences are the plain forms. Which word wins
// in the end is go.ts's, which adds what the updates carry. Mutation proof: scripts/dispatch/mutants.ts.

import { offerBlock, type ProjectRef } from './offer.ts';
import type { Turn } from './record.ts';
import { hear, readTyped, type Events, type HearInput, type PageRows } from './typed.ts';

// Invented projects. "it", "all" and "hold" are words of the other two's names.
const LINKS: ProjectRef = { name: 'Links: a shared link becomes a record', alias: 'Links', url: 'https://linear.app/projectnyx/project/links-a-shared-link-becomes-a-record-0a1b2c3d4e5f' };
const MEALS: ProjectRef = { name: 'Meals: log it once, see it all', alias: 'Meals', url: 'https://linear.app/projectnyx/project/meals-log-it-once-see-it-all-ffeeddccbbaa' };
const OTHERS = [MEALS.name, MEALS.alias, 'Nights: what a quiet hour can hold', 'Nights'];

const PAGE: PageRows = [
  { id: '01', issues: ['CUL-3301'] },
  { id: '02', issues: ['CUL-3302', 'CUL-3399'] },
  { id: '03 + 04', issues: ['CUL-3303', 'CUL-3304'] },
  { id: '07', issues: ['CUL-3307', 'CUL-3399'] },
];
const listFor = (project: ProjectRef, ask: string, rows = ['01', '02', '03 + 04', '07']) =>
  offerBlock({ project, rows: rows.map((row) => ({ row, what: `Row ${row}` })), comesBack: [], waitsOn: [{ what: ask, rows: ['07'] }], notYet: [] }).join('\n');
const LIST = listFor(LINKS, 'Q-3 · keep both cards');
const OTHER = listFor(MEALS, 'Q-9 · one meal or two');

// One message a minute from 15:00, `m1`, `m2` …: what the session said, and what the PM typed.
type Line = Pick<Turn, 'who' | 'text'> & Partial<Turn>;
const cc = (text: string): Line => ({ who: 'session', text });
const pm = (text: string, over: Partial<Turn> = {}): Line => ({ who: 'person', text, ...over });
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 15, minute)).toISOString().replace('.000Z', 'Z');
const talk = (lines: Line[]): Turn[] => lines.map((l, n) => ({ uuid: `m${n + 1}`, at: at(n), ...l }));
const heard = (lines: Line[], over: Partial<HearInput> = {}) => hear({ turns: talk(lines), project: LINKS, rows: PAGE, known: { others: OTHERS }, ...over });

// What came out, a line each: the outcome, without the shape it is kept in.
const hour = (iso: string) => iso.slice(11, 16);
const told = (ev: Events) => [
  ...ev.gos.map((g) => `${g.go} is the go for list ${g.offer}`),
  ...(ev.pause ? [`paused ${hour(ev.pause)}`] : []),
  ...(ev.takeOver ? [`takes over ${hour(ev.takeOver.at)}`] : []),
  ...[...ev.outs].map(([row, when]) => `${row} out ${hour(when)}`),
  ...[...ev.picks].map(([row, p]) => `${row} starts ${hour(p.at)}`),
  ...ev.unread.map((u) => `not read: ${u.line}`),
];
const notRead = (text: string, minute: number, why: string) => `not read: "${text}" (${at(minute)}): ${why}`;
const AFTER_IT = 'something was said after the list, so a plain "go" could answer that. Say which rows it starts';
const NO_LIST = "no list of this project's rows was printed above it";

describe('the go, and the list it answers', () => {
  it.each<[string, Line[], string[]]>([
    ['a plain go right under the list', [cc(LIST), pm('go')], ['m2 is the go for list m1']],
    ['and after another word of the PM', [cc(LIST), pm('merge 1819'), pm('go')], ['m3 is the go for list m1']],
    ['a plain go to something said since', [cc(LIST), cc('1819 is green. Merge it?'), pm('go')], [notRead('go', 2, AFTER_IT)]],
    ['a plain go to the line under the list', [cc(`${LIST}\n\nAnd shall I merge 1819?`), pm('go')], [notRead('go', 1, AFTER_IT)]],
    ['a plain go with no list', [pm('go')], [notRead('go', 0, 'no list was printed above it, so a plain "go" could answer that. Say which rows it starts')]],
    ['go project, across other talk', [cc(LIST), cc('PR-01 merged.'), pm('go project')], ['m3 is the go for list m1']],
    ['go project, to the newer of two lists', [cc(LIST), pm('merge 1819'), cc(LIST), pm('go project')], ['m4 is the go for list m3']],
    ['go project with the count of that list', [cc(LIST), pm('go project all four')], ['m2 is the go for list m1']],
    ['go project with an answer to a question the list asks', [cc(LIST), pm('go project, Q-3: a')], ['m2 is the go for list m1']],
    ['a plain go with one', [cc(LIST), pm('go. Q-3 a')], [notRead('go. Q-3 a', 1, 'a plain "go" beside other words could be about any of them')]],
    ['go project with no list', [pm('go project')], [notRead('go project', 0, NO_LIST)]],
    ['a list the PM pasted is no list', [pm(LIST), pm('go project')], [notRead(LIST.replace(/\s+/g, ' ').slice(0, 80), 0, 'it holds a link'), notRead('go project', 1, NO_LIST)]],
    ['and nothing a session says is a go', [cc(LIST), cc('go project')], []],
    ['a go, and one more that cannot be read', [cc(LIST), pm('go project'), pm('go project when 02 lands')], ['m2 is the go for list m1', notRead('go project when 02 lands', 2, '"when" is not a word it reads there')]],
    ['a row left out of a go that did not count stays out', [pm('go project except 7')], ['07 out 15:00', notRead('go project except 7', 0, NO_LIST)]],
  ])('%s', (_what, lines, want) => {
    expect(told(heard(lines))).toEqual(want);
  });

  it('a list the platform dates after the go is not the one it answers', () => {
    expect(told(heard([cc(LIST), cc(LIST), pm('go project')], { late: new Set(['m2']) }))).toEqual(['m3 is the go for list m1']);
  });

  // Only the PM can settle a go typed with no list above it, so it never holds the next list back.
  it('names each message it asks about, for `heard`, and marks the one only a new list settles', () => {
    expect(heard([pm('go project'), pm('hmm,\n  let me   see')]).unread).toEqual([
      { id: 'm1', at: at(0), line: `"go project" (${at(0)}): ${NO_LIST}`, again: true },
      { id: 'm2', at: at(1), line: `"hmm, let me see" (${at(1)}): "hmm" is not a word it reads there` },
    ]);
  });
});

describe('the newest word about a row', () => {
  it.each<[string[], string[]]>([
    [['skip 7', 'go 7'], ['07 out 15:01', '07 starts 15:02']],
    [['go 7', 'skip 7'], ['07 out 15:02', '07 starts 15:01']],
    [['skip 7', 'skip 7'], ['07 out 15:02']],
    [['go 7', 'go 7'], ['07 starts 15:02']],
    [['pause', 'pause. Skip 7'], ['paused 15:02', '07 out 15:02']],
    [['take over', 'take over'], ['takes over 15:02']],
    [['skip 2 and 7', 'go 02, not 07'], ['02 out 15:01', '07 out 15:02', '02 starts 15:02']],
    // A question once put the row back in.
    [['skip 7', 'go 07?'], ['07 out 15:01', notRead('go 07?', 2, 'it asks something')]],
    [['go project except 07', 'go 07. Thanks!'], ['m2 is the go for list m1', '07 out 15:01', '07 starts 15:02']],
  ])('%j keeps each with its time', (says, want) => {
    expect(told(heard([cc(LIST), ...says.map((s) => pm(s))]))).toEqual(want);
  });

  it('is still there sixty messages later', () => {
    expect(told(heard([cc(LIST), pm('skip 7'), ...Array.from({ length: 60 }, (_, n) => pm(`merge ${1800 + n}`))]))).toEqual(['07 out 15:01']);
  });
});

describe('the rows a message names', () => {
  it.each<[string, string[]]>([
    ['go 3', ['03 + 04 starts 15:01']],
    ['skip 4', ['03 + 04 out 15:01']],
    ['skip 3 + 4', ['03 + 04 out 15:01']],
    ['go CUL-3304', ['03 + 04 starts 15:01']],
    ['go project, skip CUL-3307', ['m2 is the go for list m1', '07 out 15:01']],
    // An issue no row carries stands for itself; one that two rows carry is both of them, or neither.
    ['go CUL-88, skip CUL-89', ['CUL-89 out 15:01', 'CUL-88 starts 15:01']],
    ['skip CUL-3399', ['02 out 15:01', '07 out 15:01']],
    ['go CUL-3399', [notRead('go CUL-3399', 1, 'CUL-3399 is on PR-02 and PR-07, so it names no one row')]],
    ['go 9', [notRead('go 9', 1, 'the page has no PR-09')]],
    ['skip 7 and 9', [notRead('skip 7 and 9', 1, 'the page has no PR-09')]],
    ['go project except 9', [notRead('go project except 9', 1, 'the page has no PR-09')]],
    // One session builds 03 and 04, so it cannot start the one and leave the other.
    ['go 3, skip 4', [notRead('go 3, skip 4', 1, 'it starts PR-03 + 04 and leaves it out')]],
    ['go 7, skip CUL-3307', [notRead('go 7, skip CUL-3307', 1, 'it starts PR-07 and leaves it out')]],
  ])('%s', (text, want) => {
    expect(told(heard([cc(LIST), pm(text)]))).toEqual(want);
  });

  it('a row of the list that has left the page has nothing to hold, and cannot start', () => {
    const list = cc(listFor(LINKS, 'Q-3 · keep both cards', ['01', '08 + 09']));
    expect(told(heard([list, pm('go project except 9')]))).toEqual(['m2 is the go for list m1']);
    expect(told(heard([list, pm('go 9')]))).toEqual([notRead('go 9', 1, 'the page has no PR-09')]);
  });
});

describe('what `heard` makes of a message', () => {
  it.each<[string, string, string[]]>([
    ['skip the clipboard one', 'skip 07', ['07 out 15:01']],
    ['not tonight', 'pause', ['paused 15:01']],
    ['the first two please', 'go 01 02', ['01 starts 15:01', '02 starts 15:01']],
    ['this one is yours now', 'take over', ['takes over 15:01']],
    ['how is 03 doing?', 'nothing', []],
    // It corrects what the script read, the go included.
    ['go project', 'pause', ['paused 15:01']],
    ['go project', 'nothing', []],
    ['go 7', 'skip 07', ['07 out 15:01']],
    ['/dispatch pause', 'nothing', []],
    // And it makes a message the go only where the PM typed that go.
    ['go project, the clipboard one is mine', 'go project except 07', ['m2 is the go for list m1', '07 out 15:01']],
    ['go projcet', 'go project', ['m2 is the go for list m1']],
    ['go Links', 'go project except 07', ['m2 is the go for list m1', '07 out 15:01']],
    ['do all of it', 'go project', [notRead('do all of it', 1, '`heard` calls it the go, and the PM never typed "go project" in it. Print the offer and ask for those words')]],
    ['go project tomorrow', 'go', [notRead('go project tomorrow', 1, '`heard` says a plain "go" for it. Write the rows it starts')]],
    // Any other value is asked for again: `out` once settled a message and left nothing out.
    ['skip the clipboard one', 'out', [notRead('skip the clipboard one', 1, '`heard` says "out" for it: "out" is not a word it reads there')]],
    ['skip the clipboard one', 'skip the clipboard one', [notRead('skip the clipboard one', 1, '`heard` says "skip the clipboard one" for it: "skip" is not a word it reads there')]],
    ['skip the clipboard one', 'skip 09', [notRead('skip the clipboard one', 1, 'the page has no PR-09')]],
  ])('%j heard as %j', (text, means, want) => {
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: means } }))).toEqual(want);
  });

  it('is printed for the PM to see, and only for the message it names', () => {
    const ev = heard([cc(LIST), pm('skip the clipboard one'), pm('how is 03 doing?'), pm('skip 1')], { heard: { m2: 'skip 7', m3: 'nothing', m9: 'pause' } });
    expect(ev.took).toEqual([`"skip the clipboard one" (${at(1)}) as skip 07`, `"how is 03 doing?" (${at(2)}) as nothing`]);
    expect(told(ev)).toEqual(['07 out 15:01', '01 out 15:03']);
  });
});

describe('a message an update has taken in', () => {
  const typed = [cc(LIST), pm('go project except 7'), pm('go 2'), pm('pause'), pm('take over'), pm('not today')];
  const allTaken = ['paused 15:03', '07 out 15:01'];

  it.each<[string, HearInput['readTo'], string[]]>([
    ['can still stop something and start nothing, and is never asked about again', { id: 'm6', at: at(5) }, allTaken],
    ['up to the one the update names', { id: 'm3', at: at(2) }, ['paused 15:03', 'takes over 15:04', '07 out 15:01', notRead('not today', 5, '"not" is not a word it reads there')]],
    // An update from before the line existed, and one that names a message this record begins after.
    ['by its time, when the update names none', { at: at(4) }, ['paused 15:03', '07 out 15:01', notRead('not today', 5, '"not" is not a word it reads there')]],
    ['by its time, when the one it names is not here', { id: 'm99', at: at(5) }, allTaken],
  ])('%s', (_rule, readTo, want) => {
    expect(told(heard(typed, { readTo }))).toEqual(want);
  });

  it('is known by its name, though a new machine has stamped it again', () => {
    expect(told(heard([...typed.slice(0, 5), pm('not today', { at: at(40) })], { readTo: { id: 'm6', at: at(5) } }))).toEqual(allTaken);
  });

  it('is not printed again as `heard`', () => {
    expect(heard(typed, { readTo: { id: 'm6', at: at(5) }, heard: { m6: 'pause' } })).toMatchObject({ pause: at(5), took: [] });
  });
});

describe("a message under another project's list", () => {
  it.each<[string, string[]]>([
    ['go project', []],
    ['go', []],
    ['go Meals except 7', []],
    ['go 7, skip 1', []],
    ['Q-9 a', []],
    ['go CUL-88', []],
    ['pause', ['paused 15:02']],
    ['take over', ['takes over 15:02']],
    ['skip CUL-3307', ['07 out 15:02']],
    ['go CUL-3307 and CUL-88', ['07 starts 15:02']],
    ['/dispatch pause Links', ['paused 15:02']],
    ['/dispatch pause Meals', []],
    ['/dispatch Links', []],
    ['go Links', [notRead('go Links', 2, '"go links" is not a form it reads')]],
    ['Q-3 a', [notRead('Q-3 a', 2, '"q-3" is not a word it reads there')]],
    ['not tonight', [notRead('not tonight', 2, '"not" is not a word it reads there')]],
  ])('%s', (text, want) => {
    expect(told(heard([cc(LIST), cc(OTHER), pm(text)]))).toEqual(want);
  });

  it('heard as a go, it is said to start nothing here', () => {
    const ev = heard([cc(LIST), cc(OTHER), pm('go project, thanks a lot')], { heard: { m3: 'go project' } });
    expect(ev.gos).toEqual([]);
    expect(ev.took).toEqual([`"go project, thanks a lot" (${at(2)}) as go project, for Meals: it starts nothing here`]);
  });

  it("is that project's in its own dispatcher", () => {
    expect(told(heard([cc(LIST), cc(OTHER), pm('go project except 7')], { project: MEALS, known: { others: [LINKS.name, LINKS.alias] } }))).toEqual(['m3 is the go for list m2', '07 out 15:02']);
  });
});

describe('a command', () => {
  const run = (text: string, over: Partial<HearInput> = {}) => told(heard([pm(text)], over));
  const more = (text: string) => [notRead(text, 0, 'the command says more than a project')];
  const nobody = (text: string, name: string) => [notRead(text, 0, `it pauses "${name}", which is no project the facts name`)];

  it.each<[string, string[]]>([
    ['/dispatch pause', ['paused 15:00']],
    ['/dispatch pause Links', ['paused 15:00']],
    ['/Dispatch pause “links: a shared link”', ['paused 15:00']],
    ['<command-name>/dispatch</command-name>\n<command-message>dispatch</command-message>\n<command-args>pause Links</command-args>', ['paused 15:00']],
    ['/dispatch pause Meals', []],
    ['/dispatch pause meals log it', []],
    ['/dispatch pause Naps', nobody('/dispatch pause Naps', 'naps')],
    // "it", "all" and "hold" are in another project's name, and once passed for it in silence.
    ['/dispatch pause it', nobody('/dispatch pause it', 'it')],
    ['/dispatch pause all', nobody('/dispatch pause all', 'all')],
    ['/dispatch hold', more('/dispatch hold')],
    ['/dispatch', []],
    ['/dispatch Links', []],
    ['/dispatch Links --dry-run', []],
    ['/dispatch Links --row CUL-88', []],
    ['/dispatch Meals', []],
    ['/dispatch Links but skip 7', more('/dispatch Links but skip 7')],
    ['/dispatch go project', more('/dispatch go project')],
    ['/dispatch wake · Links · PR-07 merged', []],
    ['/dispatch note · PR-07 · 1819 is green', []],
    ['/dispatch progress', []],
    ['/dispatch fresh', []],
    ['/sweep', []],
    ['/wrap and hold', []],
    ['/pause', [notRead('/pause', 0, '"/pause" is no command of dispatch')]],
    ['/stop everything', [notRead('/stop everything', 0, '"/stop" is no command of dispatch')]],
    ['/dispatch-pause', [notRead('/dispatch-pause', 0, '"/dispatch-pause" is no command of dispatch')]],
    ['/disptach pause', [notRead('/disptach pause', 0, '"/disptach" is no command of dispatch')]],
    ['/loop 5m /pause-check', []],
  ])('%j', (text, want) => {
    expect(run(text)).toEqual(want);
  });

  it('/sweep takes over Loose ends', () => {
    expect(run('/sweep', { known: { others: OTHERS, sweep: true } })).toEqual(['takes over 15:00']);
  });

  it('a name is read with or without its apostrophe, and a name typed whole is that project', () => {
    const cat: ProjectRef = { ...LINKS, name: "The cat's own page: what it eats", alias: "The cat's own page" };
    for (const text of ["/dispatch The cat's own page: what it eats", '/dispatch the cat’s own page']) expect([text, run(text, { project: cat })]).toEqual([text, []]);
    expect(run('/dispatch pause the cat’s own page', { project: cat })).toEqual(['paused 15:00']);
    const second: ProjectRef = { ...LINKS, name: 'Links v2: the next ones', alias: 'Links v2' };
    expect(run('/dispatch pause Links', { project: second, known: { others: [LINKS.name, LINKS.alias] } })).toEqual([]);
    expect(run('/dispatch pause links v2', { project: second, known: { others: [LINKS.name, LINKS.alias] } })).toEqual(['paused 15:00']);
  });

  it('a pause of this project is one, though the facts list it among the others too', () => {
    for (const text of ['/dispatch pause Links', `/dispatch pause ${LINKS.name}`]) expect([text, run(text, { known: { others: [...OTHERS, LINKS.name, LINKS.alias] } })]).toEqual([text, ['paused 15:00']]);
  });

  // go.ts reads the platform's copy of one message with no list beside it.
  it('is read the same outside this record', () => {
    expect(readTyped('/dispatch pause Links', undefined, LINKS, { others: OTHERS })).toEqual({ said: { start: [], out: [], pause: true } });
  });
});

describe('when a message was typed', () => {
  it('a new machine stamps the last message again: the update or the platform says when it was typed', () => {
    const again = [cc(LIST), pm('pause, skip 7'), pm('pause, skip 7', { at: at(40) })];
    expect(told(heard(again))).toEqual(['paused 15:40', '07 out 15:40']);
    const known = heard(again, { readTo: { id: 'm3', at: at(0) } });
    expect(told(known)).toEqual(['paused 15:01', '07 out 15:01']); // the older word moves nothing back
    expect(known.newest).toEqual({ id: 'm3', at: at(0) });
    expect(told(heard(again, { platform: (id) => (id === 'm3' ? at(2) : undefined) }))).toEqual(['paused 15:02', '07 out 15:02']);
  });

  it('an older start, or an older take over, moves no newer one back', () => {
    const older = { platform: (id: string) => (id === 'm3' ? at(0) : undefined) };
    expect(told(heard([cc(LIST), pm('go 7. Take over'), pm('go 7. Take over', { at: at(40) })], older))).toEqual(['takes over 15:01', '07 starts 15:01']);
  });

  it('the platform dates it later only by its own delay, which moves nothing', () => {
    expect(told(heard([cc(LIST), pm('go project. Go 7')], { platform: () => at(3) }))).toEqual(['m2 is the go for list m1', '07 starts 15:01']);
  });

  // Typed while the session was still writing: the record files it after the answer.
  it('a message the record moved keeps the time it came with', () => {
    expect(told(heard([cc(LIST), pm('skip 7', { at: at(5), stamp: at(1) })]))).toEqual(['07 out 15:01']);
  });

  it('knows the last thing typed here, read or not', () => {
    expect(heard([cc(LIST), pm('go project'), pm('hmm'), cc('Two started.')]).newest).toEqual({ id: 'm3', at: at(2) });
    expect(heard([cc(LIST)]).newest).toBeUndefined();
  });
});
