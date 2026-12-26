// One go per project (CUL-3367 R6): the offer, the reply, the proof, what is typed after it,
// what it covers and what pauses it. Every refusal here is one a session could otherwise talk
// its way past, and every row left out or pause is one that was once lost without a word.

import {
  clipWhat, endOf, findGo, goLine, goState, isDaytime, meterVerdict, morningOf, notLanded, offerBlock, parseGoLine, pausesOf, projectKey, proveGo, readOffer, readReply,
  readSince, whyNotAgain, whyNotCovered, type End, type EndFacts, type Go, type Heard, type MainRun, type Offer, type OfferInput, type PauseInput, type Pointer, type ProjectRef,
} from './go.ts';
import { OLD, SCHEDULED, SEEDED, SELF, callLines, id, notFoundLines, phoneEvent, queuedLine, readLines, saidEvent, saidLine, typedLine, webEvent } from './fixtures/record.ts';
import { parseRecord, type RawEvent, type Turn } from './record.ts';
import type { Launch, PrFact } from './plan.ts';

const LINKS: ProjectRef = { name: 'Links: a shared link becomes a record', alias: 'Links', url: 'https://linear.app/projectnyx/project/links-a-shared-link-becomes-a-record-0a1b2c3d4e5f' };
const RECORD: ProjectRef = { name: 'Record: Patterns and History on one page', alias: 'Record', url: 'https://linear.app/projectnyx/project/record-patterns-and-history-ffeeddccbbaa' };

const ROWS = [
  { row: '01', what: 'The table and its rules' },
  { row: '02', what: 'The share sheet takes a link' },
  { row: '03 + 04', what: 'The link on the record, and its card' },
  { row: '07', what: 'Copy a link from the clipboard' },
];
const offerOf = (over: Partial<OfferInput> = {}): OfferInput => ({
  project: LINKS,
  rows: ROWS,
  comesBack: [{ what: 'A database change (your go on its plan, then "apply 150")', rows: ['01'] }, { what: 'A design to react to', rows: ['02', '07'] }],
  waitsOn: [],
  notYet: ['07'],
  ...over,
});
const textOf = (over: Partial<OfferInput> = {}) => offerBlock(offerOf(over)).join('\n');
const OFFER = textOf();
const OTHERS = textOf({ project: RECORD });
const offer = readOffer(OFFER)!;
// An offer that holds every line one can: the second question opens like a row of the list.
const FULL = offerOf({
  waitsOn: [{ what: 'Q-3 · keep both cards (CUL-3323)', rows: ['03 + 04'] }, { what: 'PR-07 · ruling 4, and Q-3 again', rows: ['07'] }],
  again: ['02'],
  behind: [{ row: '07', on: '05 + 06' }],
  leftOut: ['08', '09'],
  queueOver: 'Your queue holds 31 questions, one over its limit. "go project" still starts it.',
});

const at = (h: number, m = 0) => `2026-12-24T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;
const T0 = at(15);
const T1 = at(15, 5);
const NOW = at(18);

describe('the offer', () => {
  it('prints every line it can hold, and last the one thing to type', () => {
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
      "Dispatch finishes the page's notes for PR-07 first. That needs nothing from you.",
      '',
      'PR-02 started before and ended with nothing merged. This starts it again.',
      '',
      'PR-07 waits for PR-05 + 06, which this does not start. "go 05" does.',
      '',
      'PR-08, PR-09 stay out, as you asked. "go 08" starts one.',
      '',
      'Your queue holds 31 questions, one over its limit. "go project" still starts it.',
      '',
      '**Type "go project" to start all 4**, or "go project except 07" to leave one out.',
    ]);
  });

  it('says nothing about what does not apply', () => {
    expect(offerBlock(offerOf({ comesBack: [], notYet: [] })).slice(6)).toEqual(['', expect.stringMatching(/^Each starts by itself /), '', expect.stringMatching(/^\*\*Type "go project" /)]);
  });

  it.each<[string, Partial<OfferInput>, string]>([
    ['every note to finish', { notYet: ['01', '02', '03 + 04', '07'] }, "Dispatch finishes the page's notes for all 4 first. That needs nothing from you."],
    ['one row, and its note', { rows: ROWS.slice(0, 1), notYet: ['01'] }, "Dispatch finishes the page's notes for PR-01 first. That needs nothing from you."],
    ['several started before', { again: ['01', '02'] }, 'PR-01, PR-02 started before and ended with nothing merged. This starts them again.'],
    ['one left out, named by its first number', { leftOut: ['08 + 09'] }, 'PR-08 + 09 stays out, as you asked. "go 08" starts it.'],
    ['one row to start', { rows: ROWS.slice(0, 1) }, '**Type "go project" to start it**.'],
    ['two', { rows: ROWS.slice(0, 2) }, '**Type "go project" to start both**, or "go project except 02" to leave one out.'],
  ])('%s', (_k, over, line) => {
    expect(offerBlock(offerOf(over))).toContain(line);
  });

  it('reads back exactly the rows it printed, for the project it printed them for', () => {
    expect(offer).toEqual({ project: '0a1b2c3d4e5f', rows: ROWS, asks: [], last: true });
    // Whatever else it says about them, a row is on the list once.
    expect(readOffer(offerBlock(FULL).join('\n'))).toMatchObject({ project: '0a1b2c3d4e5f', rows: ROWS, last: true });
  });

  it('reads the names of its questions from under their heading, each once', () => {
    const named = { ...FULL, rows: [{ row: '01', what: 'The table (CUL-77)' }, ...ROWS.slice(1)] };
    // As a session prints it that drops the blank lines.
    expect(readOffer(offerBlock(named).filter(Boolean).join('\n'))!.asks).toEqual(['Q-3', 'CUL-3323', 'ruling 4']);
  });

  it('survives what a session does to a list: dashes, bold, a quote, a fence, curly quotes', () => {
    const bent = OFFER.replace(/^\* /gm, '- **').replace(/"go project"/g, '“go project”');
    expect(readOffer(`Here is where it stands.\n\n${bent}`)).toEqual(offer);
    expect(readOffer(OFFER.split('\n').map((l) => `> ${l}`).join('\n'))).toEqual(offer);
    expect(readOffer(`\`\`\`\n${OFFER}\n\`\`\``)).toEqual(offer);
  });

  it('the newest offer in a message wins, and text after it is noticed', () => {
    expect(readOffer(`${textOf({ rows: [{ row: '09', what: 'Old' }] })}\n\n${OFFER}`)!.rows).toEqual(ROWS);
    for (const after of ['Also, merge #1819?', '* PR-09 · Another table, merged today']) for (const gap of ['\n', '\n\n']) expect(readOffer(`${OFFER}${gap}${after}`)).toEqual({ ...offer, last: false });
  });

  it('no link, no rows or no closing line is no offer', () => {
    expect(readOffer(OFFER.replace(/https:\S+/, ''))).toBeUndefined();
    expect(readOffer(OFFER.replace(/^\* .*$/gm, ''))).toBeUndefined();
    expect(readOffer(OFFER.replace(/Type "go project"/, 'Reply'))).toBeUndefined();
    expect(readOffer('PR-01 · The table\nType "go project" to start it.')).toBeUndefined();
  });

  it('clips a long title at a word, and drops link and bold marks', () => {
    const long = `The **share sheet** takes a [link](https://x.y/z) and ${'word '.repeat(30)}`;
    expect(clipWhat(long).length).toBeLessThanOrEqual(81);
    expect(clipWhat(long)).toMatch(/^The share sheet takes a link and (word )*word…$/);
    // Drawn as a tag, `<NNN>` would vanish from the line.
    expect(clipWhat('Migration <NNN>: the table')).toBe('Migration NNN: the table');
  });

  it('knows a project by the end of its link, which a rename never changes', () => {
    expect(projectKey(LINKS.url)).toBe('0a1b2c3d4e5f');
    expect(projectKey('https://linear.app/projectnyx/project/renamed-0a1b2c3d4e5f/overview')).toBe('0a1b2c3d4e5f');
    expect(projectKey('https://linear.app/projectnyx/issue/CUL-1')).toBeUndefined();
    expect(projectKey(undefined)).toBeUndefined();
  });
});

// Condensed from 296 replies (2026-12-24), each judged as a careful person would read it before
// the script was asked. Grouped by what they mean; the list they answer is 01, 02, 03 + 04, 07.
describe('the reply', () => {
  const read = (text: string, on: Offer = offer) => readReply(text, on, LINKS);
  const asked: Offer = { ...offer, asks: ['Q-3', 'CUL-3323'] };
  const all = { kind: 'project', except: [], plain: false };

  it.each([
    'go project', 'GO PROJECT!', 'go project please', 'Read it all - go project', 'Looks good. Go project thx', 'go project!! \u{1F680}', 'Go project. Love it', 'Can’t wait! Go project',
    'Ok, I read through it all. Go project', 'yes, go project', 'yes to all, go project', 'Looks great, go project', 'Ok let’s go project', 'Nice work on this one\ngo project', 'go projcet',
    'Go project — all of it', 'go project all 4', 'go project, all four', 'go project links', 'go project · Links', 'Go project. No notes',
    `Go project ${LINKS.url}`, 'See https://github.com/x/y/pull/1819 — go project', 'Read the 12 notes. Go project',
  ])('%j is the go, for every row', (text) => {
    expect(read(text)).toEqual(all);
  });

  // The brief teaches these, "any together". A number in one is the order's, never a row's.
  it.each([
    'merge 1819 · go project', 'go project, merge 1819', 'go project. Then merge #1819', 'go project, merge 1822 when green', 'fix U1 go project', 'fix U1 U3 and go project', 'drop U2, go project', 'close CUL-1247 go project',
    'add CUL-1247 as 07, go project', 'reopen 1 2 go project', 'apply 150 and then go project',
  ])('%j is the go, beside another order', (text) => {
    expect(read(text)).toEqual(all);
  });

  it.each([
    'Q-3: ask first before it reads notes. Go project', 'go project, Q-3: only the first one', 'CUL-3323: wait for the vet. Go project', 'On Q-3: not yet. Go project', 'q3: later\ngo project', 'Q-3: the 7 day view. Go project',
  ])('%j is the go and an answer, where the offer asked that question', (text) => {
    expect(read(text, asked)).toEqual(all);
    expect(read(text).kind).toBe('refused');
  });

  it.each<[string, string[]]>([
    ['go project except 07', ['07']],
    ['go project except 01 and 07', ['01', '07']],
    ['go project without 01, 02', ['01', '02']],
    ['go project except 03 + 04', ['03', '04']],
    ['go project, skip PR-04', ['04']],
    ['go project, leave 04 out please', ['04']],
    ['go project but not #1', ['01']],
    ['go project (not 7)', ['07']],
    ['go project Links w/o 7', ['07']],
    ['go project. leave out 7', ['07']],
    ['go project, drop 07', ['07']],
    ['go project · park 7', ['07']],
    ['go project · 7 later', ['07']],
    ['go project\n7 can wait', ['07']],
    ['go project, 7 is mine', ['07']],
    ['Everything but 7. Go project', ['07']],
    ['yes to all but 7, go project', ['07']],
    ['No 7 for now. Go project', ['07']],
    ['Do not launch 07, go project', ['07']],
    ["go project, don't start 07", ['07']],
    ['go project, merge 1819 and skip 7', ['07']],
    ['go project, fix U1, hold 07', ['07']],
    // An order's own condition ends where the next thing said begins.
    ['go project, merge 1819 when green and skip 7', ['07']],
    ['go project, merge 1819 once green, hold 07', ['07']],
    ['go project, skip 1, skip 7', ['01', '07']],
    ['skip 04; go project except 01', ['01', '04']],
  ])('%j leaves those out', (text, except) => {
    expect(read(text)).toEqual({ kind: 'project', except, plain: false });
  });

  it.each<[string, string]>([
    ['go project?', 'it asks a question'],
    ['should I type go project', 'the words are inside another sentence'],
    ["Don't go project yet", 'the words are inside another sentence'],
    ['go project when 02 lands', '"when" puts a condition on it'],
    ['go project tomorrow', '"tomorrow" puts a condition on it'],
    ['go project, only 01 for now', '"only" puts a condition on it'],
    ['go project, wait for 7', '"wait" puts a condition on it'],
    ['go project, skip 7 until 02 lands', '"until" puts a condition on it'],
    ['If CI is green, go project', 'another part of it may hold it back ("If CI is green")'],
    ['Tomorrow morning, go project', 'another part of it may hold it back ("Tomorrow morning")'],
    ['Just 1 and 2 for now, go project', 'another part of it names PR-01 ("Just 1 and 2 for now")'],
    ['I want to see 7 first. Go project', 'another part of it names PR-07 ("I want to see 7 first.")'],
    ['go project\nstart with 01 and 02 only', 'another part of it names PR-01 ("start with 01 and 02 only")'],
    ['go project\nskip 7?', 'another part of it names PR-07 ("skip 7?")'],
    ['go project\nbut wait for the brief on 02', 'another part of it names PR-02 ("but wait for the brief on 02")'],
    ['go project 01', 'it names PR-01 without saying to leave it out'],
    ['go project one and two', '"one" could be a row or a count'],
    ['go project all 5', 'that list holds 4, not 5'],
    ['go project, both', 'that list holds 4, not 2'],
    ['go project except 99', 'PR-99 is not on that list'],
    ['go project except', 'it leaves something out and names no row'],
    ['go project except the clipboard one', '"clipboard" is a word it will not guess at'],
    ['go project except 07 and the shared one', '"shared" is a word it will not guess at'], // a word of the project's own name
    ['go project but start with 7', '"start" is a word it will not guess at'],
    ['go project is out', '"is" is a word it will not guess at'],
    ['go project, skip 7 and do 2', '"do" is a word it will not guess at'],
    ...['but not', 'but', 'not', 'no'].map((w): [string, string] => [`go project, skip 7 ${w} 2`, 'it could leave PR-02 in or out']),
    ['go project, merge nothing until I look', '"merge" is a word it will not guess at'],
    ...['Go project · Weight', 'go project weight'].map((t): [string, string] => [t, '"weight" is a word it will not guess at']), // typed in the wrong chat
    [`Go project\n${RECORD.url}`, 'it links another project'],
  ])('%j is refused, with the reason', (text, why) => {
    expect(read(text)).toEqual({ kind: 'refused', why });
  });

  // Taken off the script's list, any one of them would start every row.
  it('every word that may hold it back does, wherever it stands', () => {
    const words = "wait,until,till,unless,if,when,once,after,before,first,only,later,tomorrow,tonight,yet,instead,rather,monday,tuesday,wednesday,thursday,friday,saturday,sunday,next week,in the morning,pause,stop,don't,dont,do not,not,never,hold,skip,park,but,except,excluding,without,leave,cancel,no";
    for (const w of words.split(',')) expect(read(`The header, ${w} this. Go project`)).toEqual({ kind: 'refused', why: `another part of it may hold it back ("The header, ${w} this.")` });
  });

  it.each([
    ['Q-3: skip 7. Go project', 'another part of it names PR-07 ("Q-3: skip 7.")'],
    ['Q-3: only on pr-07. Go project', 'another part of it names PR-07 ("Q-3: only on pr-07.")'],
    ['Q-33: when it lands. Go project', 'another part of it may hold it back ("Q-33: when it lands.")'], // a question it never asked
  ])('%j is more than an answer', (text, why) => {
    expect(read(text, asked)).toEqual({ kind: 'refused', why });
  });

  it.each(['go', 'Go!', 'yes go', 'go ahead', 'go all four', "Let's go w your recommendations on all", 'looks good to me. go', 'merge 1819\ngo', 'go · merge 1819'])('%j is a plain go', (text) => {
    expect(read(text)).toEqual({ ...all, plain: true });
  });
  it('a plain go can leave a row out, and stand beside an answer', () => {
    expect(read('go except 07')).toEqual({ kind: 'project', except: ['07'], plain: true });
    expect(read('Q-3 a\ngo', asked)).toEqual({ ...all, plain: true });
  });

  it.each([
    'go 07', 'go 07 13', 'fix U1 go 28', 'merge · go CUL-3053', 'go 15 once #1786 lands', 'Go both', 'go all five', 'Go one and two', 'go?', 'go for a walk', 'go\nand look at the header on Links', 'Go prepare the cut', 'going', 'ago', 'merge 1819', 'thanks', 'Not yet',
    `go ${RECORD.url}`,
  ])('%j is something else', (text) => {
    expect(read(text)).toEqual({ kind: 'other' });
  });
});

const turn = (n: number, when: string, who: Turn['who'], text: string): Turn => ({ uuid: id(n), at: when, who, text });
// Turns five minutes apart from 15:00, with ids 1, 2, 3 …
const talk = (...said: [Turn['who'], string][]) => said.map(([who, text], i) => turn(i + 1, at(15, i * 5), who, text));
const POINTER: Pointer = { session: SELF, offer: id(1), go: id(2) };

describe('finding it in this session\'s record', () => {
  const find = (...said: [Turn['who'], string][]) => findGo(talk(...said), SELF, LINKS);

  it('pairs the go with the offer above it, across other talk', () => {
    expect(find(['session', OFFER], ['session', 'A child merged.'], ['person', 'go project']).pointer).toEqual({ session: SELF, offer: id(1), go: id(3) });
  });

  it('a plain go is the go when the offer was the last thing the session said', () => {
    expect(find(['session', OFFER], ['person', 'go']).pointer).toEqual(POINTER);
    expect(find(['session', OFFER], ['person', 'thanks'], ['person', 'go']).pointer).toEqual({ ...POINTER, go: id(3) });
    expect(find(['session', OFFER], ['person', 'merge 1819'], ['session', OFFER], ['person', 'go']).pointer).toEqual({ session: SELF, offer: id(3), go: id(4) });
  });

  it('answers the nearest offer: another project\'s list in between is that project\'s', () => {
    const ts = talk(['session', OFFER], ['session', OTHERS], ['person', 'go project']);
    expect(findGo(ts, SELF, LINKS)).toEqual({});
    expect(findGo(ts, SELF, RECORD).pointer).toEqual({ session: SELF, offer: id(2), go: id(3) });
  });

  it('the newest go wins, and a newer one it cannot read is said beside it', () => {
    expect(find(['session', OFFER], ['person', 'go project'], ['session', OFFER], ['person', 'go project except 07']).pointer).toEqual({ session: SELF, offer: id(3), go: id(4) });
    expect(find(['session', OFFER], ['person', 'go project'], ['person', 'go project when 02 lands'])).toEqual({
      pointer: POINTER,
      turn: turn(2, T1, 'person', 'go project'),
      ignored: `"go project when 02 lands" (${at(15, 10)}) was not read as the go: "when" puts a condition on it`,
    });
  });

  it('nothing a session says is a go, even in the words of one, and a list the person pasted is no offer', () => {
    expect(find(['session', OFFER], ['session', 'go project'])).toEqual({});
    expect(find(['person', 'merge 1819'])).toEqual({});
    expect(find(['session', OFFER], ['person', OFFER], ['person', 'go project']).pointer).toEqual({ session: SELF, offer: id(1), go: id(3) });
  });

  it('a message kept after an answer it was typed before goes with the list above that one', () => {
    const ts = talk(['session', OFFER], ['session', OFFER], ['person', 'go project']);
    expect(findGo(ts, SELF, LINKS).pointer!.offer).toBe(id(2));
    expect(findGo(ts, SELF, LINKS, {}, new Set([id(2)])).pointer!.offer).toBe(id(1));
  });

  const AFTER_IT = 'something was said after the list, so a plain "go" could answer that';
  it.each<[string, [Turn['who'], string][], string]>([
    ['no list above it', [['person', 'merge 1819\ngo project']], 'no list of rows was printed above it'],
    ['one it cannot read', [['session', OFFER], ['person', 'go project when 02 lands']], '"when" puts a condition on it'],
    ['a plain go to something said since', [['session', OFFER], ['session', 'Merge #1819? Say go.'], ['person', 'go']], AFTER_IT],
    ['a plain go to the line under the list', [['session', `${OFFER}\n\nAlso: merge #1819?`], ['person', 'go']], AFTER_IT],
    // "Is that PR-07?" and the same list again: a yes to the question is no go for all four.
    ['a plain go after a refused one', [['session', OFFER], ['person', 'go project except the clipboard one'], ['session', `Is that PR-07?\n\n${OFFER}`], ['person', 'yes, go']], 'the reply before it may leave something out, and the list is the same'],
  ])('%s is no go, and says why', (_k, said, why) => {
    const newest = talk(...said).at(-1)!;
    expect(find(...said)).toEqual({ ignored: `"${newest.text.replace('\n', ' ')}" (${newest.at}) was not read as the go: ${why}` });
    // Once the dispatcher has said what it meant, it is not asked about again.
    expect(findGo(talk(...said), SELF, LINKS, { [newest.uuid]: 'nothing' }).pointer).toBeUndefined();
    expect(findGo(talk(...said), SELF, LINKS, { [newest.uuid]: 'nothing' }).ignored).not.toBe(find(...said).ignored);
  });

  it('a plain go after a refused one counts on a list that changed', () => {
    const changed = textOf({ rows: ROWS.slice(0, 3), leftOut: ['07'] });
    expect(find(['session', OFFER], ['person', 'go project except the clipboard one'], ['session', changed], ['person', 'yes, go']).pointer).toEqual({ session: SELF, offer: id(3), go: id(4) });
    expect(find(['session', OTHERS], ['person', 'go project except the clipboard one'], ['session', OFFER], ['person', 'go']).pointer).toEqual({ session: SELF, offer: id(3), go: id(4) });
  });
});

describe('what is typed after the go', () => {
  const typed = (...says: string[]) => talk(['session', OFFER], ['person', 'go project'], ['session', 'Two started.'], ...says.map((s): [Turn['who'], string] => ['person', s]));
  const since = (says: string[], heard: Heard = {}, carried: string[] = []) => readSince(typed(...says), LINKS, ROWS, 1, heard, carried);

  it.each([
    'pause', 'Pause please', 'please pause everything', 'ok, pause links', 'puase', 'wait, pause', 'Heading out. Pause please', 'Can we pause this for now please', 'I want to pause', 'Stop!', 'stop launching', 'stop everything',
    'hold off for tonight', 'hold off on the go project until Monday', "don't go project any more", 'undo go project', 'never mind the go project',
  ])('%j pauses it', (text) => {
    expect(since([text])).toEqual({ pausedAt: at(15, 15), out: [], unsettled: [] });
  });

  it('every plain way to call it off pauses it', () => {
    for (const lead of ['', 'Ok, ', 'okay ', 'Please ', 'actually, ', "let's ", 'And then '])
      for (const verb of ['pause', 'stop', 'hold', 'hold off on', 'cancel', 'undo', "don't", 'do not', 'never mind', 'nevermind']) expect([lead, verb, since([`${lead}${verb} the go project`]).pausedAt]).toEqual([lead, verb, at(15, 15)]);
    for (const verb of ['pause', 'stop', 'hold', 'halt', 'freeze', 'cancel']) expect([verb, since([`${verb} everything`]).pausedAt]).toEqual([verb, at(15, 15)]);
  });

  const MAY = 'it may hold the project back';
  it.each([
    ["don't start anything else until I'm back", MAY],
    ['no more launches today', MAY],
    ['hold on', MAY],
    ['skip the clipboard one', MAY],
    ['skip 99', MAY],
    ['skip 7?', MAY],
    ['the pause screen looks good', MAY],
    ['stop asking', MAY],
    ['stop showing me the board table', MAY],
    ['merge 1819 · skip 7', MAY],
    // A complaint that nothing starts was once read as a pause.
    ["I typed Go project and it's not doing anything", 'the words are inside another sentence'],
    ['did the go project stop?', 'the words are inside another sentence'],
    ['go project tomorrow', '"tomorrow" puts a condition on it'],
    ['go project, only 01 for now', '"only" puts a condition on it'],
    ['go project after I have read the briefs', '"after" puts a condition on it'],
    ['go project except the clipboard one, I want to see it first', '"clipboard" is a word it will not guess at'],
  ])('%j is not guessed at: nothing starts until it is settled', (text, why) => {
    expect(since([text])).toEqual({ out: [], unsettled: [{ turn: turn(4, at(15, 15), 'person', text), why }] });
  });

  // One that fell off the script's list would print "start now" over it.
  it('every word that may stop it is held, wherever it stands', () => {
    const words = "pause,pausing,stop,stopping,halt,freeze,hold,holding,wait,cancel,undo,never mind,nevermind,scratch that,no more,nothing else,nothing new,nothing more,not yet,not now,not until,don't,dont,do not,until,skip";
    for (const w of words.split(',')) expect([w, since([`The header, ${w} this`]).unsettled.map((u) => u.why)]).toEqual([w, [MAY]]);
  });

  it.each(['merge 1819', 'thanks', "What's PR-07 about?", 'resume', 'go 02', 'the photo on Links looks off'])('%j leaves the go as it was', (text) => {
    expect(since([text])).toEqual({ out: [], unsettled: [] });
  });

  it.each<[string[], string[]]>([
    [['skip 7'], ['07']],
    [['hold off on 7'], ['07']],
    [['7 can wait'], ['07']],
    [['actually not 7'], ['07']],
    [['skip 3. Also park 7'], ['03', '07']],
    [['go project except 07. Thanks!'], ['07']],
    [['go project except 01', 'go project except 07'], ['01', '07']], // the second takes nothing back in
    [['skip 1 and 7', 'go 07 please'], ['01']],
    [['skip 1 and 7', 'go 01 and 07'], []],
    [['skip 7', 'go 02'], ['07']],
    [['skip 7', '07'], ['07']],
    [['skip 7', 'go 07 once 02 lands'], ['07']],
  ])('%j leaves out %j', (says, out) => {
    expect(since(says)).toEqual({ out, unsettled: [] });
  });

  it('"go 7" with a second thought beside it puts nothing back', () => {
    expect(since(['skip 7', 'go 07. Not yet though'])).toMatchObject({ out: ['07'], unsettled: [{ why: MAY }] });
  });

  it('the newest pause is the one that stands', () => {
    expect(since(['pause', 'pause']).pausedAt).toBe(at(15, 20));
  });

  it('a row left out stays out of a later go; a pause and an unsettled word do not outlive one', () => {
    const ts = talk(['session', OFFER], ['person', 'go project except 07'], ['person', 'pause'], ['person', 'hold on'], ['session', OFFER], ['person', 'go project']);
    expect(readSince(ts, LINKS, ROWS, 5)).toEqual({ out: ['07'], unsettled: [] });
    expect(readSince(ts, LINKS, ROWS, 1)).toMatchObject({ out: ['07'], pausedAt: at(15, 10), unsettled: [{ why: MAY }] });
  });

  it('what follows another project\'s list is about that project', () => {
    const ts = talk(['session', OFFER], ['person', 'go project'], ['session', OTHERS], ['person', 'pause'], ['person', 'skip 7']);
    expect(readSince(ts, LINKS, ROWS, 1)).toEqual({ out: [], unsettled: [] });
    expect(readSince(ts, RECORD, ROWS, 1)).toEqual({ out: ['07'], pausedAt: at(15, 15), unsettled: [] });
  });

  // A dispatcher that took over holds no list of its own: the go's rows and its time stand in.
  it('is read against the nearest list, and against the go\'s rows in a session that printed none', () => {
    expect(readSince(talk(['session', textOf({ rows: [...ROWS, { row: '09', what: 'One more' }] })], ['person', 'go project'], ['person', 'skip 9']), LINKS, ROWS, 1)).toEqual({ out: ['09'], unsettled: [] });
    const ts = talk(['person', 'pause'], ['person', 'skip 7'], ['person', 'go project except 01'], ['person', 'hold on']);
    expect(readSince(ts, LINKS, ROWS, at(14, 59))).toEqual({ out: ['07', '01'], pausedAt: T0, unsettled: [{ turn: ts[3], why: MAY }] });
    expect(readSince(ts, LINKS, ROWS, at(15, 30))).toEqual({ out: ['07', '01'], unsettled: [] });
    expect(readSince(ts, LINKS, ROWS.slice(0, 2), T0).unsettled.map((u) => u.turn.text)).toEqual(['skip 7', 'hold on']);
  });

  it('rows an earlier update lists as left out stay out until they are asked for', () => {
    expect(since([], {}, ['01', '07']).out).toEqual(['01', '07']);
    expect(since(['go 07'], {}, ['01', '07']).out).toEqual(['01']);
  });

  it.each<[string, object]>([
    ['pause', { pausedAt: at(15, 15), out: [], unsettled: [] }],
    ['pause, until Monday', { pausedAt: at(15, 15), out: [], unsettled: [] }],
    ['out 1 and PR-07', { out: ['01', '07'], unsettled: [] }],
    ['nothing', { out: [], unsettled: [] }],
    ['no pause, nothing out', { out: [], unsettled: [{ turn: turn(4, at(15, 15), 'person', 'skip the clipboard one'), why: '`heard` says "no pause, nothing out" for it' }] }],
    ['', { out: [], unsettled: [{ turn: turn(4, at(15, 15), 'person', 'skip the clipboard one'), why: '`heard` says "" for it' }] }],
  ])('heard as %j', (means, want) => {
    expect(since(['skip the clipboard one'], { [id(4)]: means })).toEqual(want);
  });

  it('what was heard before the go is over, but for a row it left out', () => {
    const ts = talk(['person', 'enough for now'], ['person', 'not the clipboard one'], ['person', 'hmm'], ['session', OFFER], ['person', 'go project']);
    expect(readSince(ts, LINKS, ROWS, 4, { [id(1)]: 'pause', [id(2)]: 'out 07', [id(3)]: 'who knows' })).toEqual({ out: ['07'], unsettled: [] });
  });
});

describe('the pointer on a status update', () => {
  it('round trips, and anything else is none', () => {
    const line = goLine(POINTER).replace(/^Go: /, '');
    for (const x of [line, ` \`${line}\` `]) expect(parseGoLine(x)).toEqual(POINTER);
    expect(goLine()).toBe('Go: none');
    for (const x of [undefined, 'none', 'session_01A · offer x · go y', `session_01A · go ${id(1)}`]) expect(parseGoLine(x)).toBeUndefined();
  });
});

describe('the proof, from the platform\'s copies', () => {
  const reader = (...evs: [number, RawEvent | 'missing'][]) => {
    const m = new Map(evs.map(([n, e]) => [`${SELF} ${id(n)}`, e]));
    return (s: string, u: string) => m.get(`${s} ${u}`);
  };
  const prove = (offered: RawEvent | 'missing' | undefined, typed: RawEvent | 'missing' | undefined, project = LINKS, now = NOW) =>
    proveGo(POINTER, reader(...([[1, offered], [2, typed]].filter((x) => x[1]) as [number, RawEvent | 'missing'][])), project, now);
  const said = saidEvent(1, T0, OFFER);
  const why = (r: ReturnType<typeof prove>) => ('why' in r ? r.why : JSON.stringify(r));

  it('two messages prove it: what the session printed and what the PM typed', () => {
    expect(prove(said, webEvent(2, T1, 'go project except 07'))).toEqual({ go: { ...POINTER, at: T1, rows: ROWS, except: ['07'] } });
  });

  it('one typed on a phone counts the same', () => {
    expect(prove(said, phoneEvent(2, T1, 'go project'))).toEqual({ go: { ...POINTER, at: T1, rows: ROWS, except: [] } });
  });

  it('asks for a copy it has not read, and proves nothing without it', () => {
    expect(prove(undefined, webEvent(2, T1, 'go project'))).toEqual({ unread: [id(1)] });
    expect(prove(undefined, undefined)).toEqual({ unread: [id(1), id(2)] });
  });

  it.each([
    ['a session another session opened with those words', webEvent(2, T1, 'go project', SELF, SEEDED), /was not typed \(mcp_create_session\)/],
    ['a scheduled task\'s first turn', webEvent(2, T1, 'go project', SELF, SCHEDULED), /was not typed \(trigger_fire\)/],
    ['a relayed message wearing a typed client', webEvent(2, T1, 'go project', SELF, { inbound_origin: 'mcp_send_message' }), /was not typed \(mcp_send_message\)/],
    ['text_not_typed alone', webEvent(2, T1, 'go project', SELF, { text_not_typed: true }), /was not typed \(text_not_typed\)/],
    ['isSynthetic alone', webEvent(2, T1, 'go project', SELF, { isSynthetic: true }), /was not typed \(isSynthetic\)/],
    ['a client nobody measured', webEvent(2, T1, 'go project', SELF, { client_platform: 'slack' }), /came from slack, not one a person types in/],
    ['no client at all', webEvent(2, T1, 'go project', SELF, { client_platform: undefined }), /came from no client/],
    ['a message to a helper', webEvent(2, T1, 'go project', SELF, { parent_tool_use_id: 'toolu_1' }), /sent to a helper/],
    ['a message in another session', webEvent(2, T1, 'go project', OLD), /is in session_01Predecessor, not session_01Dispatcher/],
    ['the session\'s own words', saidEvent(2, T1, 'go project'), /is not a message to that session/],
    ['a user line holding the session\'s own words', webEvent(2, T1, '', SELF, { message: { role: 'assistant', content: 'go project' } }), /is not a message to that session/],
    ['a tool answer', webEvent(2, T1, '', SELF, { message: { role: 'user', content: [{ type: 'tool_result', content: 'go project' }] } }), /does not read as one/],
    ['a go from the future', webEvent(2, '2026-12-24T18:00:01Z', 'go project'), /not typed between the offer and now/],
    ['a go with no time', { ...webEvent(2, T1, 'go project'), created_at: undefined }, /not typed between the offer and now/],
    ['a condition', webEvent(2, T1, 'go project when 02 lands'), /does not read as one: "when"/],
    ['another project\'s name', webEvent(2, T1, 'go project · Weight'), /does not read as one: "weight"/],
    ['a pick', webEvent(2, T1, 'go 01'), /does not read as one$/],
    ['an event the platform does not have', 'missing' as const, /is not in session_01Dispatcher/],
  ])('%s proves nothing', (_k, ev, re) => {
    expect(why(prove(said, ev))).toMatch(re);
  });

  it('a go typed before the offer answers the one above it: only that refusal says so', () => {
    expect(prove(said, webEvent(2, at(14, 59), 'go project'))).toEqual({ why: `its go ${id(2)} was not typed between the offer and now`, early: true });
    expect(prove(said, webEvent(2, at(18, 1), 'go project'))).toMatchObject({ early: false });
    expect(prove(said, webEvent(2, T0, 'go project'))).toMatchObject({ go: { at: T0 } });
  });

  it.each([
    ['another project\'s list', saidEvent(1, T0, OTHERS), /is for another project/],
    ['something the PM pasted', webEvent(1, T0, OFFER), /is not something that session said/],
    ['a helper\'s words', saidEvent(1, T0, OFFER, { parent_tool_use_id: 'toolu_1' }), /is not something that session said/],
    ['a line of the session\'s holding someone else\'s words', saidEvent(1, T0, '', { message: { role: 'user', content: OFFER } }), /is not something that session said/],
    ['a message with no list in it', saidEvent(1, T0, 'Ready when you are.'), /holds no list of rows/],
    ['an event the platform does not have', 'missing' as const, /its offer \S+ is not in/],
  ])('%s is no offer', (_k, ev, re) => {
    expect(why(prove(ev, webEvent(2, T1, 'go project')))).toMatch(re);
  });

  it('a project with no link proves nothing', () => {
    expect(why(prove(said, webEvent(2, T1, 'go project'), { ...LINKS, url: undefined }))).toMatch(/no project.url/);
  });

  it('a plain go counts for a day, and only when the offer ended the message', () => {
    expect(prove(said, webEvent(2, T1, 'go'))).toMatchObject({ go: { except: [] } });
    expect(why(prove(said, webEvent(2, '2026-12-25T15:00:01Z', 'go'), LINKS, '2026-12-26T15:00:00Z'))).toMatch(/plain "go"/);
    expect(why(prove(saidEvent(1, T0, `${OFFER}\n\nAlso: merge #1819?`), webEvent(2, T1, 'go')))).toMatch(/plain "go"/);
    expect(prove(said, webEvent(2, '2026-12-25T15:00:01Z', 'go project'), LINKS, '2026-12-26T15:00:00Z')).toMatchObject({ go: {} });
  });
});

describe('the state a run reads', () => {
  const state = (ls: string[], over: Partial<Parameters<typeof goState>[0]> = {}) => goState({ project: LINKS, now: NOW, self: SELF, record: parseRecord(ls), publicBuild: false, ...over });
  const both = [saidEvent(1, T0, OFFER), webEvent(2, T1, 'go project')];
  const lead = (...extra: string[]) => [saidLine(1, T0, OFFER), typedLine(2, T1, 'go project'), ...extra];
  const proven = (...extra: string[]) => lead(...readLines(SELF, ...both), ...extra);
  const LIVE_HERE = { kind: 'live', go: { ...POINTER, at: T1, rows: ROWS, except: [] }, unsettled: [] };
  const pointsTo = (session: string, o: number, g: number) => goLine({ session, offer: id(o), go: id(g) }).replace('Go: ', '');
  const CARRIED = [pointsTo(OLD, 1, 2)];
  const theirs = (...extra: string[]) => [...readLines(OLD, both[0], phoneEvent(2, T1, 'go project')), ...extra];

  it('a go in the record is only a lead: it names the two reads that prove it', () => {
    expect(state(lead())).toEqual({ kind: 'unread', reads: [{ session: SELF, event: id(1) }, { session: SELF, event: id(2) }] });
  });

  it('is live once the platform\'s copies are read here', () => {
    expect(state(proven())).toEqual(LIVE_HERE);
  });

  // The failure the old design had: a go died with its dispatcher.
  it('survives a change of dispatcher: the next one reads the same two messages', () => {
    expect(state([], { carried: CARRIED })).toEqual({ kind: 'unread', reads: [{ session: OLD, event: id(1) }, { session: OLD, event: id(2) }] });
    expect(state(theirs(), { carried: CARRIED })).toEqual({ ...LIVE_HERE, go: { ...LIVE_HERE.go, session: OLD } });
  });

  it('a pointer nobody can prove is no go, with the reason', () => {
    const forged = readLines(OLD, both[0], webEvent(2, T1, 'go project', OLD, SEEDED));
    expect(state(forged, { carried: CARRIED })).toEqual({ kind: 'none', out: [], why: `its go ${id(2)} was not typed (mcp_create_session)` });
    expect(state([], { carried: ['none', 'session_01A'] })).toEqual({ kind: 'none', out: [] });
  });

  it('of every go it is pointed to, the newest typed is the one, whichever update came last', () => {
    const third = readLines('session_01Third', saidEvent(11, T0, OFFER), webEvent(12, at(16), 'go project except 07', 'session_01Third'));
    const carried = [pointsTo(OLD, 1, 2), pointsTo('session_01Third', 11, 12)];
    for (const lines of [carried, [...carried].reverse()]) {
      expect(state(theirs(...third), { carried: lines })).toMatchObject({ kind: 'live', go: { session: 'session_01Third', except: ['07'] } });
      // Which is newest is the platform's to say, so every one is read before any counts.
      expect(state(theirs(), { carried: lines })).toEqual({ kind: 'unread', reads: [{ session: 'session_01Third', event: id(11) }, { session: 'session_01Third', event: id(12) }] });
    }
    // One typed here counts the same way, and an update that names it too is not read twice.
    expect(state(proven(...third), { carried })).toMatchObject({ kind: 'unread', reads: [{ session: OLD }, { session: OLD }] });
    expect(state(proven(...theirs(), ...third), { carried })).toMatchObject({ go: { session: 'session_01Third' } });
    expect(state(lead(), { carried: [pointsTo(SELF, 1, 2)] })).toMatchObject({ reads: [{ event: id(1) }, { event: id(2) }] });
  });

  it('is judged by the clock it is given, the machine\'s: one typed since the facts were read counts', () => {
    expect(state(proven(), { now: T1 })).toEqual(LIVE_HERE);
    expect(state(proven(), { now: at(15, 4) })).toMatchObject({ kind: 'none', why: expect.stringMatching(/not typed between the offer and now/) });
  });

  // The message was sent while the session was still writing an answer that ends in the list again.
  it('a go typed before the list above it in the record answers the list before that', () => {
    const ls = [saidLine(1, T0, OFFER), saidLine(3, at(15, 10), OFFER), queuedLine(2, T1, 'go project')];
    const second = readLines(SELF, saidEvent(3, at(15, 10), OFFER), both[1]);
    expect(state(ls)).toMatchObject({ kind: 'unread', reads: [{ event: id(3) }, { event: id(2) }] });
    expect(state([...ls, ...second])).toEqual({ kind: 'unread', reads: [{ session: SELF, event: id(1) }] });
    expect(state([...ls, ...second, ...readLines(SELF, both[0])])).toEqual(LIVE_HERE);
    // With no list before it, it answers nothing.
    expect(state([...ls.slice(1), ...second])).toMatchObject({ kind: 'none', why: expect.stringMatching(/no list of rows was printed above it$/) });
  });

  describe('a phone\'s message the platform keeps under another id', () => {
    const gone = lead(...readLines(SELF, both[0]), ...notFoundLines(SELF, 2));
    const list = (answer: string | object, input: object = {}, when = at(16)) => callLines('list_events', { session_id: SELF, kinds: ['user'], limit: 40, ...input }, answer, when);
    const TOO_LARGE = 'Error: result (412,331 characters) exceeds maximum allowed tokens. Output has been saved to /root/x.txt.';
    const older = (when: string) => ({ data: [phoneEvent(90, when, 'thanks')], has_more: true, first_id: id(89) });
    const asks = (limit: number, before?: string) => ({ kind: 'unread', reads: [], list: { session: SELF, limit, ...(before ? { before } : {}) } });
    const NOT_THERE = { kind: 'none', out: [], why: `its go ${id(2)} is not in ${SELF}` };
    const before = { before_id: id(89) };

    it.each<[string, string[], object]>([
      ['nothing is listed yet', [], asks(40)],
      ['the list is from before it was typed', list({ data: [] }, {}, at(15, 4)), asks(40)],
      ['the page was too large to keep', list(TOO_LARGE), asks(10)],
      ['so was one of ten', [...list(TOO_LARGE), ...list(TOO_LARGE, { limit: 10 })], asks(2)],
      ['so was one of two, and the search ends', [...list(TOO_LARGE), ...list(TOO_LARGE, { limit: 2 })], NOT_THERE],
      ['the page stops short of it', list(older(at(15, 30))), asks(40, id(89))],
      ['the page reaches back to the two minutes around it', list(older('2026-12-24T15:03:30Z')), asks(40, id(89))],
      ['the page held none of the messages', list({ data: [], has_more: true, first_id: id(89) }), asks(40, id(89))],
      ['the next page was too large', [...list(older(at(15, 30))), ...list(TOO_LARGE, before)], asks(10, id(89))],
      ['the next page reaches back past it', [...list(older(at(15, 30))), ...list(older(at(15, 2)), before)], NOT_THERE],
      ['every message is listed', list({ data: [phoneEvent(90, at(15, 30), 'thanks')], has_more: false }), NOT_THERE],
    ])('%s', (_k, listed, want) => {
      expect(state([...gone, ...listed])).toEqual(want);
    });

    it('is found by its words and its time, and a pause from before it is still over', () => {
      const kept = '2026-12-24T15:06:30Z';
      expect(state([typedLine(9, at(14, 50), 'pause'), ...gone, ...list({ data: [phoneEvent(77, kept, 'go project ')] })])).toEqual({ ...LIVE_HERE, go: { ...LIVE_HERE.go, go: id(77), at: kept } });
      // Other words, another moment, or a turn nobody typed is not it.
      for (const ev of [phoneEvent(77, T1, 'go project except 01'), phoneEvent(77, at(15, 9), 'go project'), webEvent(77, T1, 'go project', SELF, SEEDED)]) expect(state([...gone, ...list({ data: [ev] })])).toEqual(NOT_THERE);
      expect(state([...gone, ...list({ data: [] }), ...readLines(OLD, phoneEvent(77, T1, 'go project'))])).toEqual(NOT_THERE);
    });
  });

  it('an unread record is said, never guessed at', () => {
    expect(goState({ project: LINKS, now: NOW, self: SELF, publicBuild: false })).toEqual({ kind: 'unread', reads: [], blind: true });
    expect(state(lead(), { self: undefined })).toEqual({ kind: 'unread', reads: [], blind: true });
  });

  it('ends the day the app goes public, until the PM says otherwise', () => {
    expect(state(proven(), { publicBuild: true })).toEqual({ kind: 'ended' });
    expect(state(proven(), { publicBuild: true, renewed: { on: '2027-02-01', issue: 'CUL-1' } })).toEqual(LIVE_HERE);
  });

  it('carries what was typed since: a pause, a row taken back, and what it could not settle', () => {
    expect(state(proven(typedLine(3, at(16), 'pause')))).toEqual({ ...LIVE_HERE, pausedAt: at(16) });
    expect(state(proven(typedLine(3, at(16), 'skip 7')))).toEqual({ ...LIVE_HERE, go: { ...LIVE_HERE.go, except: ['07'] } });
    expect(state(proven(typedLine(3, at(16), 'go project 01')))).toEqual({
      ...LIVE_HERE,
      unsettled: [{ at: at(16), line: `"go project 01" (${at(16)}): it names PR-01 without saying to leave it out. Say what it means in \`heard\`: {"${id(3)}": "pause"}, "out 10 12" or "nothing"` }],
    });
    expect(state(proven(typedLine(3, at(16), 'go project 01')), { heard: { [id(3)]: 'out 02 07' } })).toEqual({ ...LIVE_HERE, go: { ...LIVE_HERE.go, except: ['02', '07'] } });
  });

  // The offer taught him the words; the chat that took over never printed it.
  it('reads them in the session that took over, by the go it carries', () => {
    const now = (...typed: string[]) => state(theirs(...typed), { carried: CARRIED });
    expect(now(typedLine(20, at(16), 'go project except 07'))).toMatchObject({ kind: 'live', go: { session: OLD, except: ['07'] }, unsettled: [] });
    expect(now(typedLine(20, at(16), 'pause'))).toMatchObject({ kind: 'live', pausedAt: at(16) });
    expect(now(typedLine(20, at(16), 'go project tomorrow'))).toMatchObject({ unsettled: [{ at: at(16) }] });
    expect(now(typedLine(20, at(15, 4), 'pause'))).not.toHaveProperty('pausedAt'); // older than the go
    expect(state(theirs(), { carried: CARRIED, carriedOut: ['02'] })).toMatchObject({ go: { except: ['02'] } });
  });

  // This machine dates the pause and the platform dates the go, so their order in the record decides.
  it('a pause typed right after the go counts, though the platform dates the go later', () => {
    const ls = [saidLine(1, T0, OFFER), typedLine(2, T1, 'go project'), typedLine(3, '2026-12-24T15:05:10Z', 'pause')];
    expect(state([...ls, ...readLines(SELF, both[0], webEvent(2, '2026-12-24T15:05:20Z', 'go project'))])).toMatchObject({ kind: 'live', pausedAt: '2026-12-24T15:05:10Z' });
  });

  it('a newer go typed in another session is past a pause typed here before it', () => {
    const newer = readLines(OLD, saidEvent(11, T0, OFFER), webEvent(12, at(16), 'go project except 07', OLD));
    expect(state(proven(typedLine(3, at(15, 30), 'pause'), ...newer), { carried: [pointsTo(OLD, 11, 12)] })).toEqual({ ...LIVE_HERE, go: { session: OLD, offer: id(11), go: id(12), at: at(16), rows: ROWS, except: ['07'] } });
  });

  it('a row left out stays out of the go that lifts a pause', () => {
    const ls = [saidLine(1, T0, OFFER), typedLine(2, T1, 'go project except 07'), typedLine(3, at(16), 'pause'), saidLine(4, at(17), OFFER), typedLine(5, at(17, 5), 'go project')];
    const read = readLines(SELF, saidEvent(4, at(17), OFFER), webEvent(5, at(17, 5), 'go project'));
    expect(state([...ls, ...read])).toEqual({ ...LIVE_HERE, go: { session: SELF, offer: id(4), go: id(5), at: at(17, 5), rows: ROWS, except: ['07'] } });
  });

  it('with no go, a pause and a row left out are still said', () => {
    expect(state([])).toEqual({ kind: 'none', out: [] });
    expect(state([typedLine(1, T0, 'pause')])).toEqual({ kind: 'none', out: [], pausedAt: T0 });
    expect(state([saidLine(1, T0, OFFER), typedLine(2, T1, 'skip 7'), typedLine(3, at(16), 'pause')], { carriedOut: ['02'] })).toEqual({ kind: 'none', out: ['02', '07'], pausedAt: at(16) });
    expect(state([typedLine(2, T1, 'go project')])).toEqual({ kind: 'none', out: [], why: `"go project" (${T1}) was not read as the go: no list of rows was printed above it` });
  });
});

const LIVE: Go = { ...POINTER, at: T1, rows: ROWS, except: [] };

describe('what it covers', () => {
  const go: Go = { ...LIVE, except: ['04'] };
  it.each([
    ['a row on the list', { id: '02', what: 'The share sheet takes a link' }, undefined],
    ['one whose title gained words at the end', { id: '02', what: 'The share sheet takes a **link**, video links too' }, undefined],
    ['one added later', { id: '09', what: 'The share sheet takes a link' }, { by: 'you', why: 'it was not on the list your go answered' }],
    ['one that became something else', { id: '02', what: 'Delete every link' }, { by: 'you', why: 'its title changed since your go (it read "The share sheet takes a link")' }],
    ['one left out by either of its numbers', { id: '03 + 04', what: 'The link on the record, and its card' }, { by: 'out', why: 'you left it out of the go' }],
  ])('%s', (_k, row, why) => {
    expect(whyNotCovered(go, row)).toEqual(why);
  });

  it('a title with no words in it covers nothing', () => {
    for (const what of ['…', '**…**', '`']) expect(whyNotCovered({ ...go, rows: [{ row: '02', what }] }, { id: '02', what: 'Delete every link' })?.by).toBe('you');
  });

  it('a clipped title still matches the whole one', () => {
    const what = `The share sheet takes a link ${'and more '.repeat(20)}`;
    const long = readOffer(textOf({ rows: [{ row: '02', what }] }))!;
    expect(long.rows[0].what.endsWith('…')).toBe(true);
    expect(whyNotCovered({ ...go, rows: long.rows }, { id: '02', what })).toBeUndefined();
  });
});

const launch = (row: string, when: string, session: string, over: Partial<Launch> = {}): Launch => ({ project: 'Links', row, issue: `CUL-${row}`, session, branch: `claude/links-pr${row}-12241600`, at: when, how: 'go', ...over });
const pr = (row: string, state: PrFact['state'], over: Partial<PrFact> = {}): PrFact => ({ number: 100 + Number(row), title: `Links: x PR-${row}`, state, headRef: `claude/links-pr${row}-12241600`, createdAt: T1, ...over });

describe('a row started before', () => {
  const facts = (over: Partial<EndFacts> = {}): EndFacts => ({ sessions: {}, prs: [], wakes: [], ...over });
  const first = launch('01', at(16), 's1');
  const second = launch('01', at(17), 's2');
  const early = launch('01', at(14), 's1');
  const spoke = [{ session: 's1', kind: 'done' as const, at: at(16, 30) }];

  it.each<[string, Partial<EndFacts>, End]>([
    ['its PR merged', { prs: [pr('01', 'merged')] }, 'landed'],
    ['its PR is open', { prs: [pr('01', 'open')] }, 'going'],
    ['its PR was closed', { prs: [pr('01', 'closed')] }, 'gone'],
    ['it works', { sessions: { s1: 'working' } }, 'going'],
    ['it waits', { sessions: { s1: 'blocked' } }, 'going'],
    ['it crashed', { sessions: { s1: 'failed' } }, 'died'],
    ['it ended saying nothing', { sessions: { s1: 'completed' } }, 'silent'],
    ['it was closed', { sessions: { s1: 'gone' } }, 'gone'],
    ['it reported', { sessions: { s1: 'completed' }, wakes: spoke }, 'spoke'],
    ['nobody read what it is doing', {}, 'unread'],
  ])('%s', (_k, over, end) => {
    expect(endOf(first, facts(over))).toBe(end);
  });

  it('a row the plan matched to a PR under another branch name has landed, or is going', () => {
    expect(endOf(first, facts(), { kind: 'merged', pr: 9 })).toBe('landed');
    for (const kind of ['open', 'parked'] as const) expect(endOf(first, facts(), { kind, pr: 9 })).toBe('going');
    expect(endOf({ ...first, session: undefined }, facts())).toBe('gone');
  });

  it('what has not landed is this project\'s launches less the merged, whatever the branch was called', () => {
    const plan = { verdicts: [{ row: '07', state: { kind: 'merged', pr: 9 } }] } as unknown as Parameters<typeof notLanded>[2];
    const launches = [first, launch('02', at(16), 's2'), launch('07', at(16), 's3'), launch('01', at(16), 's4', { project: 'Record' })];
    expect(notLanded('Links', { ...facts({ sessions: { s1: 'completed' }, prs: [pr('02', 'merged')] }), launches }, plan)).toEqual([first]);
  });

  const you = (why: string) => ({ by: 'you', why: `started before, and ${why}` });
  const going = (when: string) => ({ by: 'you', why: `started before (${when}) and still going in s1` });
  it.each<[string, Launch[], Partial<EndFacts>, object | undefined]>([
    ['never started', [], {}, undefined],
    ['crashed once: started again', [first], { sessions: { s1: 'failed' } }, undefined],
    ['crashed twice', [second, first], { sessions: { s1: 'failed', s2: 'failed' } }, { by: 'you', why: 'its session crashed 2 times under this go' }],
    ['crashed before the go, and once under it', [second, early], { sessions: { s1: 'failed', s2: 'failed' } }, undefined],
    ['landed', [first], { prs: [pr('01', 'merged')] }, you('its PR has merged')],
    ['working', [first], { sessions: { s1: 'working' } }, going(at(16))],
    ['waiting for an answer', [first], { sessions: { s1: 'review_ready' } }, going(at(16))],
    ['in an open PR', [first], { prs: [pr('01', 'open')] }, going(at(16))],
    ['ended saying nothing', [first], { sessions: { s1: 'completed' } }, you('s1 ended with no PR and no word')],
    ['closed', [first], { sessions: { s1: 'gone' } }, you('s1 was closed')],
    ['closed, with no id on its launch line', [{ ...first, session: undefined }], {}, you('its session was closed')],
    ['reported', [first], { sessions: { s1: 'completed' }, wakes: spoke }, you('s1 reported and opened no PR')],
    // Not read is dispatch's to read, and never "no word" or "closed".
    ['not read', [first], {}, { by: 'dispatch', why: 'started before, and what s1 is doing was not read' }],
    ['crashed, and its wakes not read', [first], { sessions: { s1: 'failed' }, wakes: undefined }, { by: 'dispatch', why: 'started before, and whether s1 reported anything was not read (the `wakes` fact)' }],
    ['ended, and its wakes not read', [first], { sessions: { s1: 'completed' }, wakes: undefined }, { by: 'dispatch', why: 'started before, and whether s1 reported anything was not read (the `wakes` fact)' }],
    // It stood on the list they said go to, so what ended before the go holds nothing.
    ['before the go, and ended saying nothing', [early], { sessions: { s1: 'completed' } }, undefined],
    ['before the go, and closed', [early], { sessions: { s1: 'gone' } }, undefined],
    ['before the go, and still at work', [early], { sessions: { s1: 'working' } }, going(at(14))],
    ['before the go, and landed', [early], { prs: [pr('01', 'merged')] }, you('its PR has merged')],
  ])('%s', (_k, own, over, want) => {
    expect(whyNotAgain(LIVE, own, facts(over))).toEqual(want);
  });
});

describe('what pauses it', () => {
  const RESET = Date.parse('2026-12-25T09:00:00Z') / 1000;
  const plan: PauseInput['plan'] = { alias: 'Links', alarms: [], verdicts: [], unread: [] };
  const run = (conclusion: string | null, created_at: string, over: Partial<MainRun> = {}): MainRun => ({ status: 'completed', conclusion, created_at, head_sha: 'bbbbbbbbbbbb', ...over });
  const green = run('success', T1);
  const calm = (over: Partial<PauseInput> = {}): PauseInput => ({
    now: NOW, go: LIVE, plan, launches: [], sessions: {}, prs: [], needsAction: {}, updates: [], mainRuns: [green],
    meters: [{ name: 'week', used: 0.3, resetsAt: RESET, status: 'allowed' }], metersAt: at(17), ...over,
  });
  const none = { stop: [], read: [], note: [] };

  it('nothing, on a calm run', () => {
    expect(pausesOf(calm())).toEqual(none);
  });

  it('the PM\'s pause, until a newer go', () => {
    expect(pausesOf(calm({ paused: { at: at(16) } }))).toEqual({ ...none, stop: [`you paused it (${at(16)}); "go project" starts it again`] });
    expect(pausesOf(calm({ paused: { at: T0 } }))).toEqual(none);
  });

  // Taken as now, a pause in an unknown shape was one no later go could lift.
  it('a posted pause whose time it cannot read is a read, not a pause that never ends', () => {
    expect(pausesOf(calm({ paused: { unreadable: 'Thursday noon' } }))).toEqual({ ...none, read: [`when a posted pause was typed ("Thursday noon"): put its time in the \`updates\` fact as ${NOW}`] });
  });

  it.each<[string, Partial<PauseInput>, string]>([
    ['facts older than the clock allows', { stale: 'the facts are from 15:00' }, 'the facts are from 15:00'],
    ['a fact the plan could not read', { plan: { ...plan, unread: ['what these sessions are doing: s1'] } }, 'what these sessions are doing: s1'],
    ['something typed that nobody settled', { unsettled: [{ line: '"hold on": it may hold the project back' }] }, '"hold on": it may hold the project back'],
    // One typed in another session shows only among the posted updates.
    ['the posted updates', { updates: undefined }, "the project's posted updates, where a pause typed in another session shows (the `updates` fact, an empty list if there are none)"],
    ['main', { mainRuns: undefined }, "main's newest finished CI run (the `mainRuns` fact)"],
    ['main, with no run yet', { mainRuns: [] }, "main's newest finished CI run (the `mainRuns` fact)"],
  ])('%s: not read, so nothing starts yet', (_k, over, line) => {
    expect(pausesOf(calm(over))).toEqual({ ...none, read: [line] });
  });

  it('a broken main: the newest run that finished decides, and a cancelled one did not finish', () => {
    const after = (...mainRuns: MainRun[]) => pausesOf(calm({ mainRuns }));
    const broken = { ...none, stop: ['main is broken: its newest finished CI run says failure at bbbbbbbbb'] };
    expect(after(run('success', at(14)), run('failure', at(15)))).toEqual(broken);
    expect(after(run('failure', at(14)), run('success', at(15)))).toEqual(none);
    expect(after(run('failure', at(14)), run('cancelled', at(15)), run(null, at(16), { status: 'in_progress' }))).toEqual(broken);
    for (const nothing of ['cancelled', 'skipped']) expect(after(run('success', at(14)), run(nothing, at(15)))).toEqual(none);
    // The order GitHub returned them in never decides, and neither does a longer time stamp.
    expect(after(run('success', '2026-12-24T15:00:00.000Z'), run('failure', '2026-12-24T15:00:01Z'))).toEqual(broken);
  });

  describe('main has more than one workflow', () => {
    const CI = { path: '.github/workflows/ci.yml' };
    const SIM = { path: '.github/workflows/sim-smoke.yml', html_url: 'https://github.com/x/y/actions/runs/9' };
    const NOTE = 'the simulator run on main says failure at bbbbbbbbb (https://github.com/x/y/actions/runs/9). It holds nothing; read it, and file what it found if nobody has';
    it.each<[string, MainRun[], object]>([
      ['a red simulator run holds nothing, and is said', [run('success', at(14), CI), run('failure', at(15), SIM)], { ...none, note: [NOTE] }],
      ['a green one, or one that never ran out', [run('success', at(14), CI), run('failure', at(13), SIM), run('success', at(15), SIM), run('cancelled', at(16), SIM)], none],
      ['another workflow says nothing', [run('success', at(14), CI), run('failure', at(15), { path: '.github/workflows/clock-skew.yml' })], none],
      ['a green simulator run is not CI', [run('success', at(15), SIM)], { ...none, read: ["main's newest finished CI run (the `mainRuns` fact)"] }],
      ['a red CI run stops it, whatever ran since', [run('failure', at(14), CI), run('success', at(15), SIM)], { ...none, stop: ['main is broken: its newest finished CI run says failure at bbbbbbbbb'] }],
    ])('%s', (_k, mainRuns, want) => {
      expect(pausesOf(calm({ mainRuns }))).toEqual(want);
    });
  });

  it('two sessions in a row that ended with nothing', () => {
    const two: Partial<PauseInput> = { launches: [launch('01', at(15, 10), 's1'), launch('02', at(16), 's2')], sessions: { s1: 'failed', s2: 'completed' }, needsAction: { s1: null, s2: null, s3: null } };
    const third = launch('07', at(16, 30), 's3');
    const stop = (over: Partial<PauseInput> = {}) => pausesOf(calm({ ...two, wakes: [], ...over }));
    // Nothing new starts while it stands, so the line itself says what ends it.
    const dead = (rows: string) => ({ ...none, stop: [`two sessions in a row ended with nothing: ${rows}; "go project" starts it again`] });
    const stopped = dead('PR-02 (s2), PR-01 (s1)');
    expect(stop()).toEqual(stopped);
    // A third changes which two are the newest, and nothing else.
    expect(stop({ launches: [...two.launches!, third], sessions: { ...two.sessions, s3: 'failed' } })).toEqual(dead('PR-07 (s3), PR-02 (s2)'));
    // One that said why it stopped is no silent end, and a word nobody read is not "no word".
    expect(stop({ wakes: [{ session: 's1', kind: 'stopped', at: at(15, 40) }] })).toEqual(none);
    expect(stop({ wakes: undefined })).toEqual({ ...none, read: ['whether the last two sessions reported before they ended (the `wakes` fact, an empty list if none did)'] });
    // One that landed since breaks the row, under another branch name too.
    expect(stop({ launches: [...two.launches!, third], prs: [pr('07', 'merged')] })).toEqual(none);
    const renamed = { ...plan, verdicts: [{ row: '07', state: { kind: 'merged', pr: 9 } }] } as unknown as PauseInput['plan'];
    expect(stop({ launches: [...two.launches!, third], plan: renamed })).toEqual(none);
    expect(stop({ plan: renamed })).toEqual(stopped);
    // One still going, or one just started that nobody has read, neither breaks it nor counts.
    for (const s3 of ['working', undefined] as const) {
      expect(stop({ launches: [...two.launches!, third], sessions: { ...two.sessions, ...(s3 ? { s3 } : {}) } })).toEqual(stopped);
      expect(stop({ launches: [two.launches![0], third], sessions: { s1: 'failed', ...(s3 ? { s3 } : {}) } })).toEqual(none);
    }
    // Another project's, or from before this go, is not this row's story.
    expect(stop({ launches: [two.launches![1], launch('01', at(15, 10), 's1', { project: 'Record' })] })).toEqual(none);
    expect(stop({ launches: [two.launches![1], launch('01', at(14), 's1')] })).toEqual(none);
  });

  it('a session frozen on a permission prompt, and one nobody checked', () => {
    const one: Partial<PauseInput> = { launches: [launch('01', at(16), 's1')], sessions: { s1: 'blocked' } };
    const unasked = { ...none, read: ['whether these sessions sit on a prompt: s1 (get_session, into `needsAction`)'] };
    expect(pausesOf(calm({ ...one, needsAction: { s1: 'Approve: Bash(git push)' }, titles: { s1: 'Links PR-01' } }))).toEqual({ ...none, stop: ['a session is frozen: PR-01 — a permission prompt: "Approve: Bash(git push)" in "Links PR-01" (s1); open that session and answer it'] });
    expect(pausesOf(calm({ ...one, needsAction: undefined }))).toEqual(unasked);
    expect(pausesOf(calm({ ...one, sessions: {} }))).toEqual(unasked);
    expect(pausesOf(calm({ ...one, needsAction: { s1: null } }))).toEqual(none);
    // One whose row landed is not asked about.
    expect(pausesOf(calm({ ...one, prs: [pr('01', 'merged')] }))).toEqual(none);
  });

  it('a project past its forecast, and no other alarm', () => {
    const alarms = [{ kind: 'forecast', fork: 'Links was forecast at 14 rows and holds 15' }, { kind: 'follow-up', fork: 'x' }] as PauseInput['plan']['alarms'];
    expect(pausesOf(calm({ plan: { ...plan, alarms } }))).toEqual({ ...none, stop: ['the project passed its forecast: Links was forecast at 14 rows and holds 15'] });
  });

  describe('the weekly meters', () => {
    const m = (used: number, over: object = {}) => ({ name: 'week', used, resetsAt: RESET, status: 'allowed', ...over });
    // 15 hours before a reset, 91% of the week has passed.
    it.each([
      ['on pace to last', m(0.9), NOW, undefined],
      ['on pace to run out', m(0.95), NOW, /runs out before it resets \(95% used, on pace for 104%\)/],
      ['a fast first day, under half used', m(0.45), '2026-12-20T09:00:00Z', undefined],
      ['past half by midweek', m(0.6), '2026-12-21T09:00:00Z', /on pace for 140%/],
      ['at its limit', m(1, { status: 'rejected' }), NOW, /is at its limit \(100% used\)/],
      ['close, and still allowed', m(0.9, { status: 'allowed_warning' }), NOW, undefined],
      ['already reset', m(1, { status: 'rejected' }), '2026-12-25T09:00:00Z', undefined],
      ['the second meter, which says nothing of itself', m(0.3, { status: undefined }), NOW, undefined],
    ])('%s', (_k, meter, now, want) => {
      const v = meterVerdict(meter, now);
      if (want) expect(v).toMatch(want);
      else expect(v).toBeUndefined();
    });

    it('either one pauses it; one nobody read is said, with the read that finds it, and holds nothing', () => {
      const unread = { ...none, note: ['the weekly usage meters were not read: list_events on this session, kinds ["rate_limit_event"], limit 100; none in it, the same with before_id set to its first_id'] };
      expect(pausesOf(calm({ meters: [m(0.3), { ...m(0.99), name: 'week:opus' }] })).stop).toHaveLength(1);
      for (const over of [{ meters: undefined }, { meters: [] }, { meters: [m(0.99)], metersAt: undefined }, { meters: [m(0.99)], metersAt: at(5) }]) expect(pausesOf(calm(over))).toEqual(unread);
    });
  });
});

// The day is the PM's, in Chicago, whatever the process zone: CST and CDT, both edges, and
// both clock changes (C-29). UTC literals, read through an explicit zone.
describe('the PM\'s daytime', () => {
  it.each([
    ['2026-11-28T12:59:00Z', false], // 06:59 CST
    ['2026-11-28T13:00:00Z', true], // 07:00 CST
    ['2026-11-29T03:59:00Z', true], // 21:59 CST
    ['2026-11-29T04:00:00Z', false], // 22:00 CST
    ['2026-07-01T11:59:00Z', false], // 06:59 CDT
    ['2026-07-01T12:00:00Z', true], // 07:00 CDT
    ['2026-07-02T02:59:00Z', true], // 21:59 CDT
    ['2026-07-02T03:00:00Z', false], // 22:00 CDT
    ['2027-03-14T12:30:00Z', true], // 07:30 CDT, the day the clocks go forward
    ['2026-11-01T12:30:00Z', false], // 06:30 CST, the day they go back
    ['2026-11-01T13:30:00Z', true], // 07:30 CST, the same day
  ])('%s is daytime: %s', (iso, day) => {
    expect(isDaytime(iso)).toBe(day);
  });

  // At one shared 07:30 two dispatchers counted the same free slots and started seven.
  it('what the night held starts at a minute the project keeps, from 07:30 to 07:59', () => {
    expect(new Set(['Links', 'Record', 'Ask v2', 'Workflow v2'].map(morningOf)).size).toBe(4);
    for (let i = 0; i < 100; i++) expect(morningOf(`Project ${i}`)).toMatch(/^07:[345]\d$/);
  });
});
