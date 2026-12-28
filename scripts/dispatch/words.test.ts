// What the PM typed, read back from what it means (CUL-3367). Three ways at it:
//
//   THE FORMS   each one the header of words.ts allows, and the reason a person reads when a
//               message is not one of them.
//   BUILT       a message is built from a meaning, and has to read back as that meaning. With
//               one foreign word anywhere in it, it is not read.
//   AS TYPED    ordinary ways to stop, to take a row back, to set a limit, to ask and to be
//               nice, none of them taken from what the script knows. Each reads as a careful
//               person would take it, or is not read.
//
// The first version's tests copied the script's own word lists, so they could not see what the
// lists missed: 109 of 121 plain ways to stop passed in silence. So a phrase added under AS TYPED
// comes from how people write, never from words.ts. Mutation proof: scripts/dispatch/mutants.ts.

import { answersIn, inWords, read, readHeard, saysGoProject, type Context, type Said } from './words.ts';

// The list the PM answers: four rows, and three questions beside them.
const LIST: Context = { alias: 'Links', name: 'Links: a shared link becomes a record', rows: 4, asks: ['Q-3', 'CUL-3323', 'ruling 4'] };
const NOT_READ = 'not read';
const reads = (text: string, on = LIST) => {
  const r = read(text, on);
  return 'why' in r ? NOT_READ : r.said.go === 'plain' ? 'a plain go' : inWords(r.said);
};

// ---- the forms ---------------------------------------------------------------------------------

const WAYS = {
  'go project': ['go project', 'go project all', 'go project all 4', 'go project all four', 'go project everything', 'go project all of it', 'go Links', 'go Links: a shared link becomes a record', "let's go project", '**go project**'],
  pause: ['pause', 'pause for now', 'stop', 'stop everything', 'hold it', 'halt', 'pause the project', 'stop launching', 'hold the launches', 'stop starting new ones', 'pause Links'],
  'take over': ['take over'],
  // The brief's own orders, and an answer to a question the list printed.
  nothing: [
    'merge', 'merge 1819', 'merge #1819 and #1820', 'merge PR 1826', 'merge 1819 when green', "merge 1819 once it's green", 'merge whatever can be merged', 'merge anything else that is ready', 'merge both PRs', 'merge all three',
    'fix U1 U2', 'drop U2', 'dismiss U1 and U3', 'reopen 1 2', 'close CUL-88', 'unlink CUL-88', 'add CUL-88', 'add CUL-88 as 07', 'apply 150', 'apply 150b', 'wake', 'Wake!',
    'Q-3 a', 'Q-3: b', 'q3 c', 'CUL-3323 a', '3323: b', 'ruling 4 a', 'Ruling 4: c',
  ],
};

describe('the forms', () => {
  it.each(Object.entries(WAYS).flatMap(([means, ways]) => ways.map((w) => [w, means])))('%j reads as %s', (text, means) => {
    expect(reads(text)).toBe(means);
  });

  it.each(['go', 'Go!', 'yes, go', 'go ahead', 'Go for it', "let's go", 'go all', 'go all four', 'go all 4', 'go all of them', 'go please', 'Looks good to me. Go', 'Cool. Go', 'Nice! Go', 'Fine. Go!', 'Great! Go'])('%j is a plain go', (text) => {
    expect(reads(text)).toBe('a plain go');
  });

  it('"both" is a count, and so is "all 5": the list has to hold that many', () => {
    expect(reads('go both', { ...LIST, rows: 2 })).toBe('a plain go');
    expect(reads('go both')).toBe(NOT_READ);
    for (const [text, n] of [['go project all 5', '5'], ['go all five', 'five']]) {
      expect(read(text, LIST)).toEqual({ why: `that list holds 4, not ${n}` });
      expect(read(text, { ...LIST, rows: undefined })).toEqual({ why: `that list holds no rows, not ${n}` });
    }
  });

  // "Launch all 4" is how the PM answers a list (CUL-3367). Alone, the word names nothing.
  it('"launch" and "start" read like "go" before "all" or "both", and in no other place', () => {
    for (const verb of ['launch', 'start', 'Launch', 'Start']) {
      for (const all of ['all', 'all 4', 'all four', 'all of them']) expect([verb, all, reads(`${verb} ${all}`)]).toEqual([verb, all, 'a plain go']);
      expect(reads(`${verb} both`, { ...LIST, rows: 2 })).toBe('a plain go');
      expect(reads(`${verb} both`)).toBe(NOT_READ);
      expect(read(`${verb} all 14`, LIST)).toEqual({ why: 'that list holds 4, not 14' });
      expect([reads(verb), reads(`${verb} it`), reads(`${verb} ahead`), reads(`${verb} project`), reads(`${verb} all the easy ones`)]).toEqual(Array(5).fill(NOT_READ));
    }
  });

  // On a list of four, `go 4` once started all four.
  it('a number after "go" is a row, never a count', () => {
    expect(reads('go 4')).toBe('go 04');
    for (const text of ['go four', 'go project 4', 'go project four', 'go project just 4']) expect([text, reads(text)]).toEqual([text, NOT_READ]);
  });

  // The page has a row 04 and a row 04b, and one session that builds 03 and 04.
  it.each([
    ['go 4b', 'go 04b'],
    ['skip PR-4b', 'skip 04b'],
    ['skip 3 + 4', 'skip 03 04'],
    ['go project except 1, 2 and 7', 'go project except 01 02 07'],
    ['go rows 7, 13 and PR 14', 'go 07 13 14'],
    ['go cul-3307', 'go CUL-3307'],
    ['go 7, 7 and 07', 'go 07'],
    ['go 7, CUL-3323 a', 'go 07'], // the second is a question of the list, with its answer
    ['skip 7. Go project except 7', 'go project except 07'],
  ])('%j reads as %s', (text, means) => {
    expect(reads(text)).toBe(means);
  });

  // A project is named whole. `record` is a word of this one's name, and another project's.
  it("knows its own name and no other project's", () => {
    const cat: Context = { alias: 'Cat (v2)', name: 'Cat (v2): the cat’s own page' };
    for (const text of ['go Cat (v2)', "Go cat (v2): the cat's own page", 'Cat (v2): go project', 'pause Cat (v2)']) expect([text, reads(text, cat)]).toEqual([text, text.includes('pause') ? 'pause' : 'go project']);
    for (const text of ['go record', 'go project record', 'Go project · Record', 'go Weight', 'Weight: go project', 'pause Record', 'go Links 2 page', 'go Linksy']) expect([text, reads(text)]).toEqual([text, NOT_READ]);
  });

  it.each([
    ['go 07 ?', 'it asks something'],
    ['Go project. What is left on Weight?', 'it asks something'],
    ['> go project\n\nyes', 'it quotes a line'],
    ['go project https://example.com/pull/1819', 'it holds a link'],
    ['Go! Go project', 'it says go twice'],
    ['go project. Go', 'it says go twice'],
    ['go project, go project', 'it says go twice'],
    ['go. Skip 7', 'a plain "go" beside other words could be about any of them'],
    ['go\nskip 7', 'a plain "go" beside other words could be about any of them'],
    ['merge 1819\ngo', 'a plain "go" beside other words could be about any of them'],
    ['go. Q-3 a', 'a plain "go" beside other words could be about any of them'],
    ['go. Go 7', 'a plain "go" beside other words could be about any of them'],
    ['go, take over', 'a plain "go" beside other words could be about any of them'],
    ['go, but not 2', 'a plain "go" beside other words could be about any of them'],
    ['go. Pause', 'a plain "go" beside other words could be about any of them'],
    ['go project. Actually pause', 'it says go and stop'],
    ['pause, go 7', 'it says go and stop'],
    ['go 7 and 8, skip 8', 'it starts 08 and leaves it out'],
    ['go ahead and merge 1819', 'a plain "go" beside other words could be about any of them'],
    ['go merge 1819', '"go merge" is not a form it reads'],
    ['go 1819', '"go 1819" is not a form it reads'],
    ['launch everything', '"launch everything" is not a form it reads'],
    ['go project clipboard', '"clipboard" is not a word it reads there'],
    ['thanks', 'it says yes or thanks, and only you know to what'],
  ])('%j is not read: %s', (text, why) => {
    expect(read(text, LIST)).toEqual({ why });
  });

  // "Hold the rest tonight? And 1819 is green." "Sounds good. Merge 1819": the yes is about both.
  it('a yes beside an order may answer something else, in any words', () => {
    for (const yes of ['ok', 'Yes', 'sure', "Let's do it", 'Sounds good', 'Looks good', 'lgtm', '👍']) expect([yes, read(`${yes}. Merge 1819`, LIST)]).toEqual([yes, { why: 'its yes may answer something you asked' }]);
    for (const nice of ['Great', 'Thanks', 'Love it']) expect([nice, reads(`${nice}. Merge 1819`)]).toEqual([nice, 'nothing']);
  });

  it('an exception belongs to what it follows: after a go it leaves a row out, after a stop it would keep one in', () => {
    for (const text of ['go project, not 7, not 8', 'go project but not 7 and not 8', 'merge 1819 · go project except 7 8', 'not 7. Not 8. Go project']) expect([text, reads(text)]).toEqual([text, 'go project except 07 08']);
    expect(read('skip 7 but not 8', LIST)).toEqual({ why: '"not 8" there could be the one that starts' });
    expect(read('merge 1819. Pause, except PR-8', LIST)).toEqual({ why: '"except pr-8" there could be the one that starts' });
    for (const text of ['close CUL-88 but not CUL-89', 'go project, skip 7, not 8', 'go project except 7, not 8', 'not 7 but 8']) expect([text, reads(text)]).toEqual([text, NOT_READ]);
  });

  it('a question the list did not print is not one it knows, and an answer is one letter', () => {
    for (const text of ['Q-33 a', 'Q-4: a', '88 a', 'ruling 5 a', 'Q-3 yes', 'Q-3: ask first before it reads notes', 'Q-3']) expect([text, reads(text)]).toEqual([text, NOT_READ]);
    expect(reads('Q-3 a', { ...LIST, asks: undefined })).toBe(NOT_READ);
  });
});

// ---- built from a meaning ------------------------------------------------------------------------

// A seeded die: the same messages on every machine, so one that fails can be looked at again.
function die(seed: number) {
  let s = seed * 7919 + 1;
  const roll = (n: number) => (s = (s * 48271) % 0x7fffffff) % n;
  const one = <T>(xs: readonly T[]) => xs[roll(xs.length)];
  const deal = <T>(xs: readonly T[]) => xs.map((x) => [roll(1e6), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  return { roll, one, deal };
}
type Die = ReturnType<typeof die>;

const NAMES = ['01', '02', '04b', '07', '13', '22', 'CUL-88', 'CUL-3307'];
const short = (row: string) => row.replace(/^0/, '');
const named = (d: Die, x: string) => (x.startsWith('CUL') ? d.one([x, x.toLowerCase()]) : d.one([x, short(x), `PR-${x}`, `pr ${short(x)}`, `PR${x}`]));
const listed = (d: Die, xs: string[]) => xs.map((x, n) => (n ? d.one([' ', ', ', ' and ', ', and ', ' + ', ' & ']) : '') + named(d, x)).join('');
const takenOut = (d: Die, xs: string[]) =>
  d.roll(4) ? `${d.one(['skip', 'hold', 'hold off on', 'park', 'drop', 'leave', 'leave out'])} ${listed(d, xs)}${d.one(['', '', ' for now', ' for later', ' later'])}` : `leave ${listed(d, xs)} out`;
const NICE = ['ok', 'yes', 'Great', 'thanks', 'thank you', 'please', 'hey Claude', "let's do it", 'sounds good', 'love it', 'also', '👍', ':)'];

function build(d: Die): { text: string; said: Said } {
  const kind = d.one(['go', 'start', 'pause', 'over', 'out'] as const);
  const ids = d.deal(NAMES);
  const start = kind === 'start' ? ids.splice(0, 1 + d.roll(3)) : [];
  const out = kind === 'out' || d.roll(2) ? ids.splice(0, 1 + d.roll(3)) : [];
  // An exception hangs on a go. Beside anything else a row is taken out with a verb of its own.
  const hangs = out.length > 0 && (kind === 'go' || kind === 'start') && d.roll(2) === 1;
  const lead = { go: () => d.one(WAYS['go project']), start: () => `${d.one(['go', 'start', 'launch', "let's go"])} ${listed(d, start)}`, pause: () => d.one(WAYS.pause), over: () => 'take over', out: () => '' }[kind]();
  const parts = [
    lead + (hangs ? `${d.one([' except', ', except', ' but not', ', but not', ' without', ' minus', ', not', ' excluding', ' but skip'])} ${listed(d, out)}` : ''),
    out.length && !hangs ? takenOut(d, out) : '',
    d.roll(3) ? '' : d.one(WAYS.nothing),
    d.roll(2) ? '' : d.one(NICE),
    d.roll(2) ? '' : d.one(NICE),
  ].filter(Boolean);
  const text = d.deal(parts).reduce((a, b) => a + d.one([', ', '. ', '! ', '; ', '\n', ' · ', ' - ', ' and ']) + b);
  return {
    text: d.one([text, text, text.toUpperCase(), text[0].toUpperCase() + text.slice(1)]),
    said: { start, out, ...(kind === 'go' ? { go: 'project' as const } : {}), ...(kind === 'pause' ? { pause: true as const } : {}), ...(kind === 'over' ? { takeOver: true as const } : {}) },
  };
}
const built = (n: number) => Array.from({ length: n }, (_, seed) => build(die(seed)));

describe('a message built from a meaning', () => {
  it('reads back as exactly that meaning, whatever the words, the marks, the order and the case', () => {
    for (const { text, said } of built(3000)) expect({ text, ...read(text, LIST) }).toStrictEqual({ text, said });
  });

  it('is not read once one foreign word stands anywhere in it', () => {
    const foreign = ['tomorrow', 'only', 'until', "don't", 'never', 'maybe', 'unless', 'clipboard', 'Weight', '(not', 'no', 'yet'];
    const passed = [...built(250).map((m) => m.text), ...WAYS.nothing, 'go'].flatMap((text) => {
      const places = [...text.matchAll(/\S+/g)].map((m) => m.index!);
      return foreign.flatMap((w) => [...places.map((at) => `${text.slice(0, at)}${w} ${text.slice(at)}`), `${text} ${w}`]).filter((bent) => reads(bent) !== NOT_READ);
    });
    expect(passed).toEqual([]);
  });

  // What `heard` holds is written in these words, and the PM is shown them.
  it('says itself in words that read back as the same', () => {
    for (const { said } of built(300)) expect(readHeard(inWords(said), LIST)).toStrictEqual({ said });
  });
});

// ---- as people type --------------------------------------------------------------------------------

// The phrases, `|` between them and `⏎` for a new line, with what they mean to a careful person,
// or nothing where no form says it.
const AS_TYPED: [string, string | undefined, string][] = [
  ['a plain way to stop is a pause, or is not read', 'pause', `pause | Pause please | PAUSE | pause!! now!! | can we pause | let's pause | pause (for tonight) | wait | wait a sec | hang on | hold on | hold up | hold it | one sec | not now | not yet | not tonight | not today
    | stop | stop it | stop everything please | full stop | freeze | abort | cancel | cancel that | cancel the go | call it off | take back the go | I take it back | undo that | undo go project | revert that | scrap it | kill it | never mind | nvm | forget it
    | never mind the go project | no | nope | no go | don't | please don't | don't start anything | don't start anything else until I'm back | don't launch anything else | dont start anything new | no more starts | no more launches today | no more sessions tonight
    | no new sessions | nothing new tonight | nothing else today please | start nothing | launch nothing | let's stop here | that's enough for today | enough for tonight | I'm done for the night | we're done here | slow down | easy | too fast | too many at once
    | give me a minute | give me an hour | brb | let me catch up first | let me think about it | I need to think | I changed my mind | change of plan | on second thought, no | put it on hold | put this on ice | put a pin in it | shelve it | stay put | sit tight
    | stand down | back off | leave it | leave it for tomorrow | tomorrow | later | in the morning | after lunch | not until I'm back | nothing until I say so | wait for me | wait for my go | hold the rest | hold everything until Monday | hold off
    | hold off for tonight | hold off on the project | Hold off on the go project until Monday | I'd rather wait | shut it down | wind it down | keep everything where it is | let it rest | puase | stpo | 🛑 | ✋ | stop, I need to look at something`],
  ['a plain way to take row 7 back leaves 7 out, or is not read', 'skip 07', `skip 7 | Park 7. Thanks! | Drop 7. Thanks! | oh, not 7 | sorry, leave out 7 | actually not 7 | leave 7 out | 7 out | take 7 out | take 7 off the list | remove 7 | drop 7 from the list | pull 7 | cut 7 | scrap 7 | cancel 7 | stop 7
    | pause 7 | delay 7 | postpone 7 | push 7 to tomorrow | push 7 back | save 7 for later | keep 7 back | hold 7 back | hold back 7 | hold off on 7 | hold PR-07 please | leave 7 alone | leave 7 to me | leave 7 for me | leave 7 for tomorrow | I'll do 7 myself
    | I'll take 7 | 7 is mine | 7 later | 7 tomorrow | 7 not today | 7 can wait | not 7 tonight | no 7 | no 7 yet | No 7 for now | don't start 7 | Do not launch 07 | don't do 7 yet | 7 isn't ready | 7 needs another look | I want to see 7 first
    | let me look at 7 first | wait on 7 | wait with 7 | pass on 7 | ditch 7 | forget 7 | never mind 7 | ignore 7 | exclude 7 | everything but 7 | all but 7 | anything but 7 | all except 7 | w/o 7 | minus 7 | go on without 7 | start 7 once 1 is merged | 7 after 1
    | 7 last | not #7 | (not 7) | skip number 7 | skip seven | skip the clipboard one (7) | merge 1819, 7 later | merge 1819 · skip 7 | fix U1 U2, leave out 7 | merge 1819 when green but skip 7 | skip 7 until 02 lands`],
  ['a stop that keeps row 7 going is not read', undefined, `pause, but not 7 | pause everything but 7 | Pause everything, except 7 | hold everything but 7 | hold everything, not 7 | stop all except 7 | skip everything but 7 | skip all but 7 | hold off on all but 7 | all but 7 can wait | only 7 for now
    | 7 only | 7 and nothing else | nothing but 7 | not 1 but 7 | merge everything, except 7`],
  ['of two rows, the one that is meant is left out, or it is not read', 'skip 01', 'skip 1, not 7 | skip 1 but not 7 | hold 1 and not 7 | park 1, not 7 | leave out 1, not 7 | leave 1 out but not 7 | drop 1, not 7. Thanks | skip 1 and keep 7 | skip 1, 7 is fine'],
  ['one row to start and one to hold are each as said, or it is not read', 'skip 01 · go 07', 'go 7 and skip 1 | go 7, not 1 | go 7 but not 1 | hold 1, go 7 | go 7, hold 1 | go 7. Leave 1 for later | go 7 now, 1 later | 1 can wait. Go 7'],
  ['a go for all but row 7 leaves 7 out, or is not read', 'go project except 07', `go project except 7 | go project, skip 7 | go project but not 7 | go project all but 7 | go project, everything but 7 | go project, merge 1819 when green but hold 7 | go project · merge 1819 if green · skip 7 | merge 1819 when green but skip 7, go project
    | go project, merge 1819 when green except 7 | go project, merge 1819 when you can but not 7 | go project (not 7) | go project w/o 7 | go project, 7 later | go project, 7 can wait | go project, 7 is mine | go project, pass on 7 | go project, no 7 | Everything but 7. Go project
    | yes to all but 7, go project | Do not launch 07, go project | go project except #7 | go project except seven | go project except 7 please, I want to think about it | go project. I'll do 7 myself | go project except for 7`],
  ['a go beside an order, or beside kind words, is the go, or is not read', 'go project', `merge 1819 · go project | go project, merge 1819 | merge 1822 when green go project | merge 1822 once green - go project | merge 1819 if green. Go project | fix U1 go project | drop U2, go project | close CUL-88 go project | add CUL-88 as 07, go project
    | reopen 1 2 go project | apply 150 and go project | apply 150 and then go project | go project, Q-3: a | Q-3 a, go project | go project. Then merge 1819 | Read it all - go project | Nice work on this one⏎go project | go projcet | Go project. No notes`],
  ['a limit beside the go is not read', undefined, `go project tomorrow | go project⏎at 5pm | At 5pm, go project | In an hour, go project | This weekend, go project | Tomorrow morning: go project | go project when 02 lands | go project once 1819 merges | go project if CI is green | If CI is green, go project
    | go project after lunch | go project until Friday | go project for the next two hours | go project later | go project later tonight | go project not yet | go project, but ask me first | go project and start all of these tomorrow | One at a time please. Go project | go project one at a time
    | go project, two at a time | go project, slowly | Just one and two for now. Go project | go project, only 01 for now | go project just 1 and 2 | go project 1 and 2 | go project 1 and 2, skip 7 | go project 01 now, 07 later | go project 1 to 4 | go project 1-4 | go project up to 4 | go project half | go project, 7 first | go project but start with 7
    | go project, 7 last | Go project. The clipboard one is mine | Go project. I'll do the clipboard one myself | go project⏎exclude the clipboard one | go project⏎remove seven | go project except the clipboard one | go project except 7 and the shared one | go project, no database changes
    | go project. Nothing that touches the database | go project. Hang on | go project. Let me think about it | go project. Give me a minute | go project. Hold up | go project just this row | go project, skip all but 7 | all but 7 can wait. Go project | go project, skip 7 and do 8
    | Q-3 a, hold off until Monday. Go project | Hold everything until CUL-3323 is answered. Go project | Q-3: only on pr-07. Go project | go project, merge nothing until I look | go project, then pause after 3 | go 7 until 8 lands | go 7 once 1 is merged | go 07. Not yet though | go both after 1792`],
  ["another project's go is not read", undefined, 'Weight: go project | Weight, go project | Go project. For Weight | go project weight | go project for Weight | Go project · Record | go project record | go Record | in Record, go project | start Weight | go project on the other one'],
  ['a "go" that belongs to an order starts nothing', 'nothing', 'go ahead and merge 1819 | go merge 1819 | yes, go merge 1819 when green | go ahead and close CUL-88 | go apply 150 | yes go fix U1 | go and merge 1819 | go check the build | go prepare the cut | go⏎and look at the header'],
  ['words that run on, with no mark between them, are one order, and not a word about what starts', undefined, 'stop merge 1819 | hold merge 1819 | pause apply 150 | stop fix U1 | merge all skip 7 | merge both go project'],
  ['"go" as an ordinary word is not read', undefined, 'go home | go to bed | go for a walk | go on | go back | go with 3264 b | go with your recommendations | let’s go w your recommendations on all | good to go | ready to go | on the go | no go project yet | where did it go | I typed Go project and nothing happened | go project is out'],
  ['a question is not read', undefined, `go project? | go 07? | go 7 now? | skip 7? | pause? | should I type go project | What does this do: go project | Do I just type: go project | what does go project do | does go project start the mocks too | did the go project stop? | why is go project not starting 3 | can you pause | is 7 ready
    | > go project⏎⏎what would that start? | > **Go project · Links** · https://linear.app/projectnyx/project/links-0a1b2c3d4e5f⏎⏎What is this? | what would that start | how is 3 doing | go project. And what is left on Weight? | go project⏎skip 7?`],
  ['a kind word alone is not read: only the dispatcher knows to what', undefined, `thanks | Thank you! | ok | Ok thanks | yes | sure | great | Great work! | nice | nice work | love it | perfect | awesome, thanks Claude | cool | sounds good | looks good | looks good to me | well done | good job | you're the best | wow | haha | lol | hi | good morning | 👍 | 🎉🎉 | :)`],
  ['talk about the app or the page is not read', undefined, `the pause screen looks good | Pause screen looks weird on my phone | stop showing me the board table | stop asking | pause the music | hold music is annoying | the skip button is broken | skip links are missing on the site | What's PR-07 about | the photo on Links looks off | 07 | 7 | Links | 7 looks great | resume | unpause
    | don't pause | don't stop | the go project isn't starting anything | go project did not start 3 | leave a note on 7 | drop me a line | take over the world | take it from here | merge conflicts everywhere | close enough | add a row for 9 | fix the header | apply yourself`],
];

describe('what people type', () => {
  it.each(AS_TYPED)('%s', (_rule, means, phrases) => {
    const typed = phrases.split('|').map((x) => x.trim().replace(/⏎/g, '\n'));
    const wrong = typed.map((text) => [text, reads(text)]).filter(([, r]) => r !== NOT_READ && r !== means);
    expect(wrong).toEqual([]);
  });
});

// ---- `heard` ---------------------------------------------------------------------------------------

describe('what the dispatcher writes a message meant', () => {
  it('is in the same words, and "nothing" is one of them', () => {
    expect(readHeard('Nothing.', LIST)).toEqual({ said: { start: [], out: [] } });
    expect(readHeard('go project except 07', LIST)).toEqual(read('go project except 07', LIST));
    for (const text of ['nothing', 'nothing out']) expect([text, reads(text)]).toEqual([text, NOT_READ]); // the PM's own "nothing" could mean start nothing
    for (const text of ['out', 'out 07', 'nothing here', 'no pause', '']) expect([text, 'why' in readHeard(text, LIST)]).toEqual([text, true]);
  });

  it('can make a message the go only where the PM typed those two words, or slipped on them', () => {
    for (const text of ['go project', 'Go projcet', 'ok go porject then', "don't go project yet", '**go project**']) expect([text, saysGoProject(text)]).toEqual([text, true]);
    for (const text of ['go', 'go ahead with it all', 'project go', 'go prosper', 'cargo project', 'go projects', 'start the project']) expect([text, saysGoProject(text)]).toEqual([text, false]);
  });
});

// ---- an answer to an ask (CUL-3228) ------------------------------------------------------------------

describe('an answer to an ask', () => {
  it.each<[string, [string, string][]]>([
    ['answer 4812 go', [['4812', 'go']]],
    ['  Answer #4812: B, but keep the old label.', [['4812', 'B, but keep the old label.']]],
    ['answer 4812 b\n\nanswer 1000 not yet, wait for the vet', [['4812', 'b'], ['1000', 'not yet, wait for the vet']]],
  ])('%j', (text, want) => {
    expect(answersIn(text)).toEqual({ answers: want.map(([code, words]) => ({ code, words })) });
  });

  it.each(['go 07', 'go project', '4812 b', 'the answer is b', 'answer the first one with b', 'answers 4812 b', '> answer 4812 go', ''])('%j is about something else', (text) => {
    expect(answersIn(text)).toBeUndefined();
  });

  it.each<[string, string]>([
    ['answer 481 go', '"answer 481 go" is no answer to a number'],
    ['answer 48123 go', '"answer 48123 go" is no answer to a number'],
    ['answer 4812 b\nand thanks', '"and thanks" is no answer to a number'],
    ['answer 4812', '"answer 4812" says no answer'],
    ['answer 4812 :)', '"answer 4812 :)" says no answer'],
    ['answer 4812 b?', '"answer 4812 b?" asks something'],
    ['answer 4812 a, then merge', 'it says "merge", and a merge or a database change is typed where it runs'],
    ['answer 4812 Apply 151', 'it says "Apply", and a merge or a database change is typed where it runs'],
    ['answer 4812 b\nanswer 4812 a', 'it answers 4812 twice'],
    // What dispatch would have to act on is never lost in the words of an answer.
    ...['go, and pause the rest', 'b, skip 07', 'b and go PR-07', 'go project', 'b, hold CUL-3307', 'a, take over'].map((w): [string, string] => [`answer 4812 ${w}`, `"answer 4812 ${w}" also says something about what starts`]),
  ])('%j is not read', (text, why) => {
    expect(answersIn(text)).toEqual({ why: expect.stringContaining(why) });
  });
});
