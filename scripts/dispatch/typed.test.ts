// Every message typed in this session, as dated events (CUL-3367): which list it answers, when it
// counts from, what `heard` may make of it, and what is left of it once an update has carried it.
// How a sentence reads is words.test.ts's; here the sentences are the plain forms. Which word wins
// in the end is go.ts's, which adds what the updates carry. Mutation proof: scripts/dispatch/mutants.ts.

import { offerBlock, type ProjectRef } from './offer.ts';
import type { Turn } from './record.ts';
import { asksForList, hear, readTyped, type Events, type HearInput, type PageRows } from './typed.ts';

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
    ['launch the first two please', 'go 01 02', ['01 starts 15:01', '02 starts 15:01']],
    ['start all 4 of them tonight', 'go 01 02 03 07', ['01 starts 15:01', '02 starts 15:01', '03 + 04 starts 15:01', '07 starts 15:01']],
    ['kick off CUL-3307 when you can', 'go 07', ['07 starts 15:01']],
    ['go 7 tonight', 'go CUL-3307', ['07 starts 15:01']],
    ['this one is yours now', 'take over', ['takes over 15:01']],
    ['how is 03 doing?', 'nothing', []],
    // It starts a row only where the PM said go, start or launch, and named no other row.
    ['the first two please', 'go 01 02', [notRead('the first two please', 1, '`heard` says "go 01 02" for it, and the message says neither go, start nor launch. Ask for "go 01 02"')]],
    ['how is 03 doing?', 'go 03', [notRead('how is 03 doing?', 1, '`heard` says "go 03" for it, and the message says neither go, start nor launch. Ask for "go 03"')]],
    ['go 3 tonight', 'go 07', [notRead('go 3 tonight', 1, '`heard` says "go 07" for it, and the message names PR-03 + 04, and not PR-07. Ask for "go 07"')]],
    ['go CUL-3301 tonight', 'go 02', [notRead('go CUL-3301 tonight', 1, '`heard` says "go 02" for it, and the message names PR-01, and not PR-02. Ask for "go 02"')]],
    ['start 7 and maybe 2', 'go 02 CUL-88', [notRead('start 7 and maybe 2', 1, '`heard` says "go 02 CUL-88" for it, and the message names PR-02, PR-07, and not CUL-88. Ask for "go 02 CUL-88"')]],
    ['merge #1807, then launch the second one at 7:30', 'go 02', ['02 starts 15:01']],
    // Of a message the script read by itself it can only take more out.
    ['go project', 'pause', ['m2 is the go for list m1', 'paused 15:01']],
    ['go project', 'nothing', ['m2 is the go for list m1']],
    ['go project', 'go project except 07', ['m2 is the go for list m1', '07 out 15:01']],
    ['go 7', 'skip 07', ['07 out 15:01']],
    ['go 7', 'nothing', ['07 starts 15:01']],
    ['go 7', 'go 01', ['07 starts 15:01']],
    ['skip 7', 'nothing', ['07 out 15:01']],
    ['/dispatch pause', 'nothing', ['paused 15:01']],
    ['take over', 'nothing', ['takes over 15:01']],
    // An order of the brief's says nothing about what starts, so here `heard` may add it.
    ['merge 1819', 'skip 07', ['07 out 15:01']],
    ['merge 1819', 'take over', ['takes over 15:01']],
    ['merge 1819', 'go 07', [notRead('merge 1819', 1, '`heard` says "go 07" for it, and the message says neither go, start nor launch. Ask for "go 07"')]],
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

  // Read by the script alone, each of these was asked about again whatever `heard` said of it, and
  // no update could go out. What the script can hold is still held.
  it.each<[string, Line[], string, string[]]>([
    ['a plain go away from its list', [cc(LIST), cc('1819 is green.'), pm('go')], 'go 01 02', ['01 starts 15:02', '02 starts 15:02']],
    ['which was an answer to something else', [cc(LIST), cc('1819 is green. Merge it?'), pm('go')], 'nothing', []],
    ['with no list at all', [pm('go')], 'skip 07', ['07 out 15:00']],
    ['a pause and all', [pm('go')], 'pause', ['paused 15:00']],
    ['and a plain go under its list is the go, whatever `heard` says', [cc(LIST), pm('go')], 'go 01', ['m2 is the go for list m1']],
    ['a row the page has not got', [pm('go 60')], 'nothing', []],
    ['one beside a row it has', [pm('go 7 60')], 'go 07', ['07 starts 15:00']],
    ['one left out', [pm('skip 60')], 'nothing', []],
    ['one left out beside a row it has, which stays out', [pm('skip 1 60')], 'nothing', ['01 out 15:00']],
    ['also where `heard` would start that one', [pm('go 2, skip 1 60')], 'go 01 02', ['01 out 15:00', '02 starts 15:00']],
    ['a pause beside one stands', [pm('pause, skip 60')], 'nothing', ['paused 15:00']],
    ['an issue of two rows, as one of the two', [pm('go CUL-3399')], 'go 07', ['07 starts 15:00']],
    ['and as no other', [pm('go CUL-3399')], 'go 01', [notRead('go CUL-3399', 0, '`heard` says "go 01" for it, and the message names PR-02, PR-07, and not PR-01. Ask for "go 01"')]],
    ['a row both started and left out', [pm('go 3, skip 4')], 'nothing', ['03 + 04 out 15:00']],
  ])('settles what the script can read and cannot place: %s', (_what, lines, means, want) => {
    expect(told(heard(lines, { heard: { [`m${lines.length}`]: means } }))).toEqual(want);
  });

  // "All four recommended" is how the PM takes a list that recommends rows.
  it('takes "recommended" for a start right under this project\'s own list or brief, and nowhere else', () => {
    const OURS = '/dispatch · Links · Dec 24, 9:30 AM\n\n✅ Proposed: PR-01, PR-02.';
    const starts = ['01 starts 15:01', '02 starts 15:01'];
    for (const words of ['All four recommended', 'Both recommendations', 'your recommendation']) {
      for (const list of [LIST, OURS]) expect([words, told(heard([cc(list), pm(words)], { heard: { m2: 'go 01 02' } }))]).toEqual([words, starts]);
      for (const above of [[cc(OURS), cc('1819 is green.')], [cc('Reading.')], [cc(OURS.replace('Links', 'Meals'))]]) {
        const ev = heard([...above, pm(words)], { heard: { [`m${above.length + 1}`]: 'go 01 02' } });
        expect([[...ev.picks], ev.unread.map((u) => /neither go, start nor launch/.test(u.line))]).toEqual([[], [true]]);
      }
    }
    expect(heard([cc(OURS), pm('I would not recommend it')], { heard: { m2: 'go 01 02' } }).picks.size).toBe(0);
  });

  it('a start nobody can date is said to be dropped, as `heard` was asked to drop it', () => {
    const lost = (words: string) => heard([cc(LIST), pm(words)], { heard: { m2: 'nothing' }, dropped: (id) => id === 'm2' });
    for (const words of ['go 7', 'take over']) expect([told(lost(words)), lost(words).took]).toEqual([[], [`"${words}" (${at(1)}) as nothing`]]);
    expect(told(lost('go 7, skip 1'))).toEqual(['01 out 15:01']); // what it holds stands
  });

  // The words that start something, whole: a start in the past is none, and nor is "ago".
  it.each(['go with', 'start', 'launch', 'dispatch', 'kick off', 'run'])('"%s the first two" can be heard as their start', (verb) => {
    expect(told(heard([cc(LIST), pm(`${verb} the first two`)], { heard: { m2: 'go 01 02' } }))).toEqual(['01 starts 15:01', '02 starts 15:01']);
  });

  it.each(['I started the first two myself', 'the first two from an hour ago'])('%j cannot', (text) => {
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: 'go 01 02' } }))).toEqual([notRead(text, 1, '`heard` says "go 01 02" for it, and the message says neither go, start nor launch. Ask for "go 01 02"')]);
  });

  const WITH_4B: PageRows = [...PAGE, { id: '04b', issues: ['CUL-3314'] }];
  it.each([
    ['go 3 tonight', '03 + 04'],
    ['go 04 tonight', '03 + 04'],
    ['go PR-03 tonight', '03 + 04'],
    ['go pr 3 tonight', '03 + 04'],
    ['go PR3 tonight', '03 + 04'],
    ['go 4b tonight', '04b'],
    ['go CUL-3304 tonight', '03 + 04'],
    ['go 3304 tonight', '03 + 04'],
  ])('%j names PR-%s, so nothing else starts from it', (text, row) => {
    expect(told(heard([cc(LIST), pm(text)], { rows: WITH_4B, heard: { m2: 'go 07' } }))).toEqual([notRead(text, 1, `\`heard\` says "go 07" for it, and the message names PR-${row}, and not PR-07. Ask for "go 07"`)]);
  });

  // Each holds a 2, or a 4, and none of them is PR-02 or PR-04.
  it.each([
    ...['more', 'new ones', 'sessions', 'slots', 'rows', 'PRs', 'pieces', 'rounds', 'days', 'hours', 'minutes', 'weeks', 'of the others wait'].map((what) => `launch the last one, 2 ${what}`),
    'launch all 4 tonight', 'launch the last one, the 2nd is mine', 'launch the last one at 2am', 'launch the last one at 2:30', 'launch the last one at 10:02', 'launch the last one on 2/9', 'launch the last one on 9/2', 'launch the last one at 2%',
    'launch the last one for 2.1', 'launch the last one for 1.2', 'launch the last one, like #2', 'launch the last one, like 1802', 'launch the last one, as CUL-2 says', 'launch the last one, like 13302', 'launch the last one, like 33021',
  ])('%j names no row by its number', (text) => {
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: 'go 07' } }))).toEqual(['07 starts 15:01']);
  });

  it('is printed for the PM to see, and only for the message it names', () => {
    const ev = heard([cc(LIST), pm('skip the clipboard one'), pm('how is 03 doing?'), pm('skip 1')], { heard: { m2: 'skip 7', m3: 'nothing', m9: 'pause' } });
    expect(ev.took).toEqual([`"skip the clipboard one" (${at(1)}) as skip 07`, `"how is 03 doing?" (${at(2)}) as nothing`]);
    expect(told(ev)).toEqual(['07 out 15:01', '01 out 15:03']);
  });
});

// `go 06` is a row of each of them, so a number belongs to the list or brief it stands right under.
describe('a chat where a second project was opened', () => {
  const BRIEF = '/dispatch · Meals · Dec 24, 9:30 AM\n\n✅ Proposed: PR-07. Type "go 07".';
  const OURS = BRIEF.replace('Meals', 'Links');
  const NEITHER = "two projects have been open in this chat, and it stands under neither one's list or brief";
  it.each<[string, Line[], string[]]>([
    ['a number under neither one is asked about', [cc(LIST), pm('/dispatch Meals'), cc('Reading its page.'), pm('go 7')], [notRead('go 7', 3, NEITHER)]],
    ['and so is one left out, and a go', [cc(LIST), pm('/dispatch Meals'), cc('Reading.'), pm('skip 7'), pm('go project')], [notRead('skip 7', 3, NEITHER), notRead('go project', 4, NEITHER)]],
    ["under the other's brief it is that project's", [cc(LIST), pm('/dispatch Meals'), cc(BRIEF), pm('go 7')], []],
    ["also when nobody typed the command, or typed it as the app keeps it", [cc(LIST), cc(BRIEF), pm('go 7')], []],
    ["and right under this one's brief it is this one's", [cc(LIST), cc(BRIEF), cc(OURS), pm('go 7'), pm('skip 1')], ['01 out 15:04', '07 starts 15:03']],
    ['but not once something else was said', [cc(LIST), cc(BRIEF), cc(OURS), cc('PR-01 merged.'), pm('go 7')], [notRead('go 7', 4, NEITHER)]],
    ['an issue says whose it is, wherever it stands', [cc(LIST), pm('/dispatch Meals'), cc('Reading.'), pm('go CUL-3307')], ['07 starts 15:03']],
    ['a pause and a take over count for both', [cc(LIST), pm('/dispatch Meals'), cc('Reading.'), pm('pause'), pm('take over')], ['paused 15:03', 'takes over 15:04']],
    ["a brief of a project the facts do not name is nobody's", [cc(LIST), cc(BRIEF.replace('Meals', 'Naps')), pm('go 7')], [notRead('go 7', 2, NEITHER)]],
    // None of these opens another project.
    ['its own command opens nothing', [cc(LIST), pm('/dispatch Links'), cc('Reading.'), pm('go 7')], ['07 starts 15:03']],
    ['nor does a wake, a note or a bare command', [cc(LIST), pm('/dispatch wake · Meals · PR-01 merged'), pm('/dispatch note · PR-01 · 1819 is green'), pm('/dispatch'), cc('Reading.'), pm('go 7')], ['07 starts 15:05']],
    ['nor does one with a switch, a pause of the other, a digest or another skill', [cc(LIST), pm('/dispatch Links --dry-run'), pm('/dispatch pause Meals'), pm('/dispatch progress'), pm('/dispatch fresh'), pm('/wrap and hold'), cc('Reading.'), pm('go 7')], ['07 starts 15:07']],
    // A command says whose words come next no better than a brief does until that project has printed one.
    ["a number after a command, with the other's brief still on screen", [cc(LIST), cc(BRIEF), pm('/dispatch Links'), pm('go 7')], [notRead('go 7', 3, NEITHER)]],
    ['and so is one left out', [cc(LIST), cc(BRIEF), pm('/dispatch Links'), pm('skip 7')], [notRead('skip 7', 3, NEITHER)]],
    ["and one after the other's command, with this one's brief still there", [cc(LIST), cc(OURS), pm('/dispatch Meals'), pm('go 7')], [notRead('go 7', 3, NEITHER)]],
    // Typed while the other's brief was being written, and filed after it.
    ['a number typed before a brief was said is no answer to it', [cc(LIST), cc(BRIEF), cc(OURS), cc(BRIEF), pm('skip 7', { stamp: at(2) })], ['07 out 15:02']],
    ['one message with a brief of each is no answer to either', [cc(LIST), cc(`${BRIEF}\n\n${OURS}`), pm('go 7')], [notRead('go 7', 2, NEITHER)]],
    ['whichever comes last', [cc(LIST), cc(`${OURS}\n\n${BRIEF}`), pm('skip 7')], [notRead('skip 7', 2, NEITHER)]],
    ['one with briefs of two others is no word to this one', [cc(LIST), cc(`${BRIEF}\n\n${BRIEF.replace('Meals', 'Nights')}`), pm('go 7')], []],
    ['one with two of the same is', [cc(LIST), cc(BRIEF), cc(`${OURS}\n\n${OURS}`), pm('go 7')], ['07 starts 15:03']],
    ['a sweep does', [cc(LIST), pm('/sweep'), cc('Reading.'), pm('go 7')], [notRead('go 7', 3, NEITHER)]],
    // Each project so far was opened with a sentence and its link, and not with the command.
    ...[`/dispatch ${MEALS.url}`, `/dispatch ${MEALS.url}/overview`].map((text): [string, Line[], string[]] => [text, [cc(LIST), pm(text), cc('Reading.'), pm('go 7')], [notRead('go 7', 3, NEITHER)]]),
    ...[`Dispatch -- [Meals](${MEALS.url}/overview)`, `I'd like to dispatch this project -- ${MEALS.url}`].map((text): [string, Line[], string[]] => [text, [cc(LIST), pm(text), cc('Reading.'), pm('go 7')], [notRead(text.slice(0, 80), 1, 'it holds a link'), notRead('go 7', 3, NEITHER)]]),
    [`/dispatch ${LINKS.url}/overview`, [cc(LIST), pm(`/dispatch ${LINKS.url}/overview`), cc('Reading.'), pm('go 7')], ['07 starts 15:03']],
    ...[`Dispatch -- [Links](${LINKS.url}/overview)`, `This one waits for ${MEALS.url}`].map((text): [string, Line[], string[]] => [`and this opens none: ${text}`, [cc(LIST), pm(text), cc('Reading.'), pm('go 7')], ['07 starts 15:03', notRead(text.slice(0, 80), 1, 'it holds a link')]]),
    // Both typed while the session was at work, and both filed after its next line.
    ...['go 7', 'skip 7', 'go project'].map((text): [string, Line[], string[]] => [`"${text}" right behind the other's command, in the same wait`, [cc(LIST), cc('PR-01 merged.'), pm('/dispatch Meals', { stamp: at(0) }), pm(text, { stamp: at(0) })], [notRead(text, 0, NEITHER)]]),
    ["one message with this one's list and a brief of the other", [cc(`${LIST}\n\n${BRIEF}`), pm('go 7')], [notRead('go 7', 1, NEITHER)]],
    ['whichever is first', [cc(`${BRIEF}\n\n${LIST}`), pm('skip 7')], [notRead('skip 7', 1, NEITHER)]],
    ["and one with this one's list and brief is this one's", [cc(LIST), cc(BRIEF), cc(`${OURS}\n\n${LIST}`), pm('go 7')], ['07 starts 15:03']],
    // Where a brief starts.
    ['a brief in bold under a line of talk is one', [cc(LIST), cc(`Here is where it stands.\n\n${BRIEF.replace(/^.*$/m, '**$&**')}`), pm('go 7')], []],
    ['one only spoken of is none', [cc(LIST), cc('As in the /dispatch · Meals · 9:30 AM brief.'), pm('go 7')], ['07 starts 15:02']],
    // Its rows are this one's, and it is no answer to the list of the other.
    ["a go under this one's brief, with only the other's list above", [cc(OTHER), cc(OURS), pm('go project')], [notRead('go project', 2, NO_LIST)]],
  ])('%s', (_what, lines, want) => {
    expect(told(heard(lines))).toEqual(want);
  });

  // Each number below was taken for the longer name's row, though the list and the command say whose it is.
  it("a project whose name begins with another's leaves that one its own", () => {
    const second: ProjectRef = { ...MEALS, name: 'Links v2: the next ones', alias: 'Links v2' };
    const inIt = (lines: Line[]) => told(heard([cc(listFor(second, 'Q-9 · one meal or two')), ...lines], { project: second, known: { others: [LINKS.name, LINKS.alias] } }));
    expect(inIt([cc(OURS), pm('go 7')])).toEqual([]);
    expect(inIt([pm('/dispatch Links'), cc('Reading.'), pm('go 7')])).toEqual([notRead('go 7', 3, NEITHER)]);
    // Its own name, whole or by its first words, is still its own.
    for (const own of ['Links v2', 'Links v2: the next ones']) expect([own, inIt([pm(`/dispatch ${own}`), cc('Reading.'), pm('go 7')])]).toEqual([own, ['07 starts 15:03']]);
    expect(inIt([cc(OURS), cc(BRIEF.replace('Meals', 'Links v2')), pm('go 7')])).toEqual(['07 starts 15:03']);
  });

  it('on Loose ends a sweep opens nothing else', () => {
    expect(told(heard([cc(LIST), pm('/sweep'), cc('Reading.'), pm('go 7')], { known: { others: OTHERS, sweep: true } }))).toEqual(['takes over 15:01', '07 starts 15:03']);
    // It opens this one, as its own command does: the brief above it no longer says whose a number is.
    expect(told(heard([cc(LIST), cc(BRIEF), pm('/sweep'), pm('go 7')], { known: { others: OTHERS, sweep: true } }))).toEqual(['takes over 15:02', notRead('go 7', 3, NEITHER)]);
  });

  it('a list printed before the project was renamed is still its own', () => {
    expect(told(heard([cc(listFor({ ...LINKS, alias: 'Shares' }, 'Q-3 · keep both cards')), pm('go project')]))).toEqual(['m2 is the go for list m1']);
  });

  it("what is surely this page's stands, whatever `heard` makes of it, and what may be the other's does not", () => {
    const heardAsNothing = (lines: Line[]) => told(heard(lines, { heard: { [`m${lines.length}`]: 'nothing' } }));
    expect(heardAsNothing([cc(LIST), cc('PR-01 merged.'), pm('go 7')])).toEqual(['07 starts 15:02']);
    expect(heardAsNothing([cc(LIST), cc(BRIEF), cc(OURS), pm('go 7')])).toEqual(['07 starts 15:03']);
    expect(heardAsNothing([cc(LIST), cc(OTHER), pm('go 7')])).toEqual([]);
  });

  // The update says what it settled it as, so without `heard` it is not read a second time.
  it("a word under neither one's list or brief counts no more once an update has taken it in", () => {
    const at2 = (words: string, over: Partial<HearInput> = {}) => told(heard([cc(LIST), pm('/dispatch Meals'), cc('Reading.'), pm(words), cc('Settled.')], { readTo: { id: 'm4', at: at(3) }, ...over }));
    for (const words of ['pause', 'skip 7', 'go CUL-3307']) expect([words, at2(words)]).toEqual([words, []]);
    expect(at2('pause', { heard: { m4: 'pause' } })).toEqual(['paused 15:03']);
    expect(at2('/dispatch pause Links')).toEqual(['paused 15:03']);
    // Nor does one right under the other's brief, which was settled as meant for that one.
    const under = (words: string, over: Partial<HearInput> = {}) => told(heard([cc(LIST), cc(BRIEF), pm(words), cc('Settled.')], { readTo: { id: 'm3', at: at(2) }, ...over }));
    for (const words of ['pause', 'skip CUL-3307']) expect([words, under(words)]).toEqual([words, []]);
    expect(under('pause', { heard: { m3: 'pause' } })).toEqual(['paused 15:02']);
    expect(under('/dispatch pause Links')).toEqual(['paused 15:02']);
    expect(told(heard([cc(LIST), cc(BRIEF), pm('pause')]))).toEqual(['paused 15:02']); // and stands until one has
    // Right under this one's list there was nothing to settle, nor in a chat with one project.
    expect(told(heard([cc(OTHER), cc(LIST), pm('pause'), cc('Paused.')], { readTo: { id: 'm3', at: at(2) } }))).toEqual(['paused 15:02']);
    expect(told(heard([cc(LIST), cc('Reading.'), pm('pause'), cc('Paused.')], { readTo: { id: 'm3', at: at(2) } }))).toEqual(['paused 15:02']);
  });

  it('a pause by this project\'s name is its own, whatever else is open and whatever `heard` makes of it', () => {
    const typed = (words: string) => told(heard([cc(LIST), cc(BRIEF), pm(words)], { heard: { m3: 'nothing' } }));
    expect(typed('/dispatch pause Links')).toEqual(['paused 15:02']);
    for (const words of ['/dispatch pause Meals', '/dispatch pause', 'pause']) expect([words, typed(words)]).toEqual([words, []]);
  });

  it('what `heard` says is about this page, whosever list the message stands under, and may undo what it read there', () => {
    const under = [cc(LIST), cc(OTHER), pm('leave 7 alone for now ok'), pm('skip 7'), pm('go 7')];
    expect(told(heard(under, { heard: { m3: 'skip 07' } }))).toEqual(['07 out 15:02']);
    const lost = [cc(LIST), pm('/dispatch Meals'), cc('Reading.'), pm('go 7')];
    expect(told(heard(lost, { heard: { m4: 'go 07' } }))).toEqual(['07 starts 15:03']);
    expect(told(heard(lost, { heard: { m4: 'nothing' } }))).toEqual([]);
    expect(told(heard(lost, { heard: { m4: 'go 01' } }))).toEqual([notRead('go 7', 3, '`heard` says "go 01" for it, and the message names PR-07, and not PR-01. Ask for "go 01"')]);
  });

  // Once `heard` is gone such a word would be the other one's, or nobody's, so an update keeps what it was.
  it('what `heard` says of a word that may be another\'s is for an update to keep, and of no other', () => {
    const lost = (words: string) => [cc(LIST), pm('/dispatch Meals'), cc('Reading.'), pm(words)];
    const kept = (turns: Line[], said?: string) => !!heard(turns, said ? { heard: { m4: said } } : {}).carry;
    expect([kept(lost('go 7'), 'go 07'), kept(lost('pause'), 'nothing'), kept(lost('pause')), kept([cc('Reading.'), cc(LIST), cc('Ready.'), pm('leave 7 alone for now ok')], 'skip 07')]).toEqual([true, true, false, false]);
  });
});

it('a message that holds a condition is marked as one, since no form of words here keeps it', () => {
  const marks = (text: string) => heard([cc(LIST), pm(text)]).unread.map((u) => u.when);
  for (const text of ['go 7 once 1819 lands', 'go 7 when green', 'start 7 after 1', 'go 7 if it is clear', 'launch 7 as soon as 1 merges', 'hold until noon', 'not unless 1 is in']) expect([text, marks(text)]).toEqual([text, [true]]);
  for (const text of ['hmm', 'go 7 tonight']) expect([text, marks(text)]).toEqual([text, [undefined]]);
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

  // A launch is set against the word it was asked for with, and an update may have taken that in.
  it('still says when a row was last asked for', () => {
    const ev = heard([cc(LIST), pm('go 2'), pm('go CUL-3303'), pm('go 2')], { readTo: { id: 'm3', at: at(2) } });
    expect([[...ev.starts], [...ev.picks.keys()]]).toEqual([[['02', at(3)], ['03 + 04', at(2)]], ['02']]);
    expect([...heard([cc(LIST), pm('go 2', { at: at(9) }), pm('go 2', { at: at(12) })], { platform: (id) => (id === 'm3' ? at(4) : undefined) }).starts]).toEqual([['02', at(9)]]);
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
    // Its link stands for its name, and what is behind the link is read no more than what is behind the name.
    ...[`/dispatch ${LINKS.url}`, `/dispatch ${LINKS.url}/overview`, `/dispatch ${MEALS.url}`].map((text): [string, string[]] => [text, []]),
    ...[`/dispatch ${LINKS.url} go 7`, `/dispatch ${LINKS.url}/overview and skip 7`].map((text): [string, string[]] => [text, [notRead(text.slice(0, 80), 0, 'the command says more than a project')]]),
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

  it('asks for a list, or does not', () => {
    for (const text of ['/dispatch', '/dispatch Links', '/Dispatch links --dry-run', '/dispatch Wakeful nights', '<command-name>/dispatch</command-name>\n<command-args>Links</command-args>']) expect([text, asksForList(text)]).toEqual([text, true]);
    for (const text of ['/dispatch wake · Links · PR-07 merged', '/dispatch pause', '/dispatch pause Links', '<command-name>/dispatch</command-name>\n<command-args>pause Links</command-args>', '/sweep', '/wrap', 'go project', 'dispatch Links']) expect([text, asksForList(text)]).toEqual([text, false]);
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

// CUL-3228. The "go" in it is the asking session's, and starts nothing here.
describe('an answer to an ask', () => {
  it.each(['answer 4812 go', 'Answer 4812: (B), thanks.', 'answer 4812 b\nanswer 1000 go'])('%j moves nothing, right under the list', (text) => {
    expect(told(heard([cc(LIST), pm(text)]))).toEqual([]);
    for (const means of ['go 07', 'go project', 'take over', 'nothing']) expect(told(heard([cc(LIST), pm(text)], { heard: { m2: means } }))).toEqual([]);
  });

  // It reached its session as a clean "go", and the stop in it was gone.
  it.each(['stop everything else', 'hold off on 07', 'leave 07 out', 'nothing else tonight', "don't start anything new"])('one that says more is asked about here as well: go, and %s', (more) => {
    const text = `answer 4812 go, and ${more}`;
    const [line, ...rest] = told(heard([cc(LIST), pm(text)]));
    expect(rest).toEqual([]);
    expect(line).toContain('it answers an ask in more than a go or a letter');
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: 'nothing' } }))).toEqual([]);
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: 'pause' } }))).toEqual(['paused 15:01']);
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: 'go 07' } }))).toEqual([expect.stringContaining('`heard` starts something from an answer')]);
  });

  it('one that does not read is asked about, can be a stop, and is never a start', () => {
    const text = 'answer 4812 go, and pause the rest';
    const why = '"answer 4812 go, and pause the rest" also says something about what starts. That goes in a message of its own';
    expect(told(heard([cc(LIST), pm(text)]))).toEqual([notRead(text, 1, why)]);
    expect(told(heard([cc(LIST), pm(text)], { heard: { m2: 'pause' } }))).toEqual(['paused 15:01']);
    for (const means of ['go 07', 'take over']) expect(told(heard([cc(LIST), pm(text)], { heard: { m2: means } }))).toEqual([notRead(text, 1, '`heard` starts something from an answer to an ask, which starts nothing here')]);
  });
});
