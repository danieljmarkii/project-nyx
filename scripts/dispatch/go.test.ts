// One go per project (CUL-3367 R6): the offer, the reply, the proof, what it covers and what
// pauses it. Every refusal here is one a session could otherwise talk its way past.

import {
  clipWhat, endOf, findGo, goLine, goState, isDaytime, meterVerdict, offerBlock, parseGoLine, pausesOf, projectKey, proveGo, readOffer, readReply,
  whyNotAgain, whyNotCovered, type Go, type OfferInput, type PauseInput, type Pointer, type ProjectRef,
} from './go.ts';
import { OLD, SCHEDULED, SEEDED, SELF, callLines, id, notFoundLines, phoneEvent, readLines, saidEvent, saidLine, typedLine, webEvent } from './fixtures/record.ts';
import { parseRecord, type RawEvent, type Turn } from './record.ts';
import type { Launch, PrFact } from './plan.ts';

const LINKS: ProjectRef = { name: 'Links: a shared link becomes a record', alias: 'Links', url: 'https://linear.app/projectnyx/project/links-a-shared-link-becomes-a-record-0a1b2c3d4e5f' };
const RECORD: ProjectRef = { name: 'Record: Patterns and History on one page', alias: 'Record', url: 'https://linear.app/projectnyx/project/record-patterns-and-history-ffeeddccbbaa' };

const offerOf = (over: Partial<OfferInput> = {}): OfferInput => ({
  project: LINKS,
  rows: [
    { row: '01', what: 'The table and its rules' },
    { row: '02', what: 'The share sheet takes a link' },
    { row: '03 + 04', what: 'The link on the record, and its card' },
    { row: '07', what: 'Copy a link from the clipboard' },
  ],
  comesBack: [{ what: 'A database change (your go on its plan, then "apply 150")', rows: ['01'] }, { what: 'A design to react to', rows: ['02', '07'] }],
  waitsOn: [],
  notYet: ['07'],
  ...over,
});
const OFFER = offerBlock(offerOf()).join('\n');
const offer = readOffer(OFFER)!;
const T0 = '2026-12-24T15:00:00Z';
const T1 = '2026-12-24T15:05:00Z';
const NOW = '2026-12-24T18:00:00Z';

describe('the offer', () => {
  it('reads back exactly the rows it printed, for the project it printed them for', () => {
    expect(offer).toEqual({ project: '0a1b2c3d4e5f', last: true, rows: offerOf().rows });
  });

  it('survives what a session does to a list: dashes, bold, a quote, a fence, curly quotes', () => {
    const bent = OFFER.replace(/^\* /gm, '- **').replace(/"go project"/g, '“go project”');
    expect(readOffer(`Here is where it stands.\n\n${bent}`)).toEqual(offer);
    expect(readOffer(OFFER.split('\n').map((l) => `> ${l}`).join('\n'))).toEqual(offer);
    expect(readOffer(`\`\`\`\n${OFFER}\n\`\`\``)).toEqual(offer);
  });

  it('the newest offer in a message wins, and text after it is noticed', () => {
    const two = `${offerBlock(offerOf({ rows: [{ row: '09', what: 'Old' }] })).join('\n')}\n\n${OFFER}`;
    expect(readOffer(two)!.rows).toEqual(offer.rows);
    expect(readOffer(`${OFFER}\n\nAlso, merge #1819?`)!.last).toBe(false);
  });

  it('no link, no rows or no closing line is no offer', () => {
    expect(readOffer(OFFER.replace(/https:\S+/, ''))).toBeUndefined();
    expect(readOffer(OFFER.replace(/^\* .*$/gm, ''))).toBeUndefined();
    expect(readOffer(OFFER.replace(/Type "go project"/, 'Reply'))).toBeUndefined();
    expect(readOffer('PR-01 · The table\nType "go project" to start it.')).toBeUndefined();
  });

  it('says the one thing to type, and what comes back', () => {
    expect(OFFER).toContain('**Type "go project" to start all 4**, or "go project except 07" to leave one out.');
    expect(OFFER).toContain('Some start, then come back to you:\n\n* A database change (your go on its plan, then "apply 150"): PR-01\n* A design to react to: PR-02, PR-07\n\n');
    expect(OFFER).toContain('Dispatch finishes the build notes of PR-07 first. That needs nothing from you.');
    expect(offerBlock(offerOf({ notYet: ['01', '02', '03 + 04', '07'] })).join('\n')).toContain('the build notes of all 4 first');
    expect(offerBlock(offerOf({ rows: [{ row: '01', what: 'One' }] })).at(-1)).toBe('**Type "go project" to start it**.');
    expect(offerBlock(offerOf({ rows: offerOf().rows.slice(0, 2) })).at(-1)).toMatch(/to start both\*\*, or/);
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

describe('the reply', () => {
  const read = (text: string) => readReply(text, offer, LINKS);

  it.each([
    'go project', 'Go project!', 'GO PROJECT', 'go project please', 'yes, go project', 'Love it. Go project!', 'Looks great, go project', 'Ok let’s go project',
    'go project links', 'go project all 4', 'go project, all four', 'go project, merge 1819', 'go project. Then merge #1819', 'Nice work on this one\ngo project',
  ])('%j is the go, for every row', (text) => {
    expect(read(text)).toEqual({ kind: 'project', except: [], plain: false });
  });

  it.each([
    ['go project except 07', ['07']],
    ['go project except 01 and 07', ['01', '07']],
    ['go project, skip PR-04', ['04']],
    ['go project. leave out 7', ['07']],
    ['go project, leave 04 out please', ['04']],
    ['go project but not 01', ['01']],
    ['go project without 01, 02', ['01', '02']],
  ])('%j leaves those out', (text, except) => {
    expect(read(text)).toEqual({ kind: 'project', except, plain: false });
  });

  it.each(['go', 'Go!', 'Go both', 'go all five', 'yes go', "Let's go w your recommendations on all", 'go ahead', 'go except 07'])('%j is a plain go', (text) => {
    expect(read(text)).toMatchObject({ kind: 'project', plain: true });
  });

  it.each(['go 07 13', 'go 07', 'merge · go CUL-3053', 'go 15 once #1786 lands', 'merge 1819', 'thanks', 'go for a walk', 'going', 'ago', 'fix U1 go 28', 'go?', 'go\nand look at the header on Links', 'go · merge 1819'])('%j is something else', (text) => {
    expect(read(text)).toEqual({ kind: 'other' });
  });

  it.each([
    ['go project?', /asks a question/],
    ['should I type go project', /inside another sentence/],
    ["Don't go project yet", /inside another sentence/],
    ['go project when 02 lands', /"when" puts a condition/],
    ['go project tomorrow', /"tomorrow" puts a condition/],
    ['If CI is green, go project', /may hold it back \("If CI is green"\)/],
    ['Do not launch 07, go project', /may hold it back/],
    ['skip 04; go project', /may hold it back \("skip 04"\)/],
    ['go project\nbut wait for the brief on 02', /may hold it back/],
    ['go project 01', /names PR-01 without saying to leave it out/],
    ['go project except 99', /PR-99 is not on that list/],
    ['go project except', /names no row/],
    ['go project except the clipboard one', /"clipboard" is a word it will not guess at|names no row/],
    ['go project weight', /"weight" is a word it will not guess at/],
    ['go project is out', /"is" is a word it will not guess at/],
  ])('%j is refused, with the reason', (text, why) => {
    const r = read(text);
    expect(r.kind).toBe('refused');
    expect((r as { why: string }).why).toMatch(why);
  });
});

const turn = (n: number, at: string, who: Turn['who'], text: string): Turn => ({ uuid: id(n), at, who, text });
const POINTER: Pointer = { session: SELF, offer: id(1), go: id(2) };

describe('finding it in this session\'s record', () => {
  const find = (...ts: Turn[]) => findGo(ts, SELF, LINKS);

  it('pairs the go with the offer above it, across other talk', () => {
    expect(find(turn(1, T0, 'session', OFFER), turn(3, T0, 'session', 'A child merged.'), turn(2, T1, 'person', 'go project')).pointer).toEqual(POINTER);
  });

  it('a plain go is the go only when the offer was the last thing said', () => {
    expect(find(turn(1, T0, 'session', OFFER), turn(2, T1, 'person', 'go')).pointer).toEqual(POINTER);
    expect(find(turn(1, T0, 'session', OFFER), turn(3, T0, 'session', 'Merge #1819? Say go.'), turn(2, T1, 'person', 'go')).pointer).toBeUndefined();
    expect(find(turn(1, T0, 'session', `${OFFER}\n\nAlso: merge #1819?`), turn(2, T1, 'person', 'go')).pointer).toBeUndefined();
  });

  it('answers the nearest offer: another project\'s list in between is that project\'s', () => {
    const other = offerBlock(offerOf({ project: RECORD })).join('\n');
    const ts = [turn(1, T0, 'session', OFFER), turn(3, T0, 'session', other), turn(2, T1, 'person', 'go project')];
    expect(findGo(ts, SELF, LINKS).pointer).toBeUndefined();
    expect(findGo(ts, SELF, RECORD).pointer).toEqual({ session: SELF, offer: id(3), go: id(2) });
  });

  it('the newest go wins', () => {
    expect(find(turn(1, T0, 'session', OFFER), turn(2, T0, 'person', 'go project'), turn(3, T1, 'session', OFFER), turn(4, T1, 'person', 'go project except 07')).pointer).toEqual({ session: SELF, offer: id(3), go: id(4) });
  });

  it('a go with nothing printed above it, or one it cannot read, is said and never dropped', () => {
    expect(find(turn(2, T1, 'person', 'go project'))).toEqual({ ignored: `"go project" (${T1}) was not read as the go: no list of rows was printed above it` });
    expect(find(turn(1, T0, 'session', OFFER), turn(2, T1, 'person', 'go project when 02 lands')).ignored).toMatch(/not read as the go: "when" puts a condition/);
  });

  it.each(['pause', 'Pause please', 'please pause everything', 'ok, pause links', 'stop', 'Stop!', 'hold off on the go project until Monday', "don't go project any more"])('%j typed after the go pauses it', (text) => {
    const f = find(turn(1, T0, 'session', OFFER), turn(2, T0, 'person', 'go project'), turn(3, T1, 'person', text));
    expect(f.pointer).toEqual(POINTER);
    expect(f.pausedAt).toBe(T1);
  });

  it.each(['the pause screen looks good', 'stop showing me the board table', 'did the go project stop?', 'merge 1819'])('%j does not', (text) => {
    expect(find(turn(1, T0, 'session', OFFER), turn(2, T0, 'person', 'go project'), turn(3, T1, 'person', text)).pausedAt).toBeUndefined();
  });

  it('a pause typed before the go is over', () => {
    expect(find(turn(3, T0, 'person', 'pause'), turn(1, T0, 'session', OFFER), turn(2, T1, 'person', 'go project')).pausedAt).toBeUndefined();
  });

  it('nothing a session says is a go, even in the words of one', () => {
    expect(find(turn(1, T0, 'session', OFFER), turn(2, T1, 'session', 'go project'))).toEqual({});
  });
});

describe('the pointer on a status update', () => {
  it('round trips, and anything else is none', () => {
    expect(parseGoLine(goLine(POINTER).replace(/^Go: /, ''))).toEqual(POINTER);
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
    expect(prove(said, webEvent(2, T1, 'go project except 07'))).toEqual({ go: { ...POINTER, at: T1, rows: offer.rows, except: ['07'] } });
  });

  it('one typed on a phone counts the same', () => {
    expect(prove(said, phoneEvent(2, T1, 'go project'))).toEqual({ go: { ...POINTER, at: T1, rows: offer.rows, except: [] } });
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
    ['a go typed before the offer', webEvent(2, '2026-12-24T14:59:00Z', 'go project'), /not typed between the offer and now/],
    ['a go from the future', webEvent(2, '2026-12-24T18:00:01Z', 'go project'), /not typed between the offer and now/],
    ['a go with no time', { ...webEvent(2, T1, 'go project'), created_at: undefined }, /not typed between the offer and now/],
    ['a condition', webEvent(2, T1, 'go project when 02 lands'), /does not read as one: "when"/],
    ['a pick', webEvent(2, T1, 'go 01'), /does not read as one/],
    ['an event the platform does not have', 'missing' as const, /is not in session_01Dispatcher/],
  ])('%s proves nothing', (_k, ev, re) => {
    expect(why(prove(said, ev))).toMatch(re);
  });

  it.each([
    ['another project\'s list', saidEvent(1, T0, offerBlock(offerOf({ project: RECORD })).join('\n')), /is for another project/],
    ['something the PM pasted', webEvent(1, T0, OFFER), /is not something that session said/],
    ['a helper\'s words', saidEvent(1, T0, OFFER, { parent_tool_use_id: 'toolu_1' }), /is not something that session said/],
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
  const lines = (...extra: string[]) => [saidLine(1, T0, OFFER), typedLine(2, T1, 'go project'), ...extra];
  const state = (ls: string[], over: Partial<Parameters<typeof goState>[0]> = {}) =>
    goState({ project: LINKS, now: NOW, self: SELF, record: parseRecord(ls), publicBuild: false, ...over });
  const both = [saidEvent(1, T0, OFFER), webEvent(2, T1, 'go project')];

  it('a go in the record is only a lead: it names the two reads that prove it', () => {
    expect(state(lines())).toEqual({ kind: 'unread', reads: [{ session: SELF, event: id(1) }, { session: SELF, event: id(2) }] });
  });

  it('is live once the platform\'s copies are read here', () => {
    expect(state(lines(...readLines(SELF, ...both)))).toMatchObject({ kind: 'live', go: { at: T1, rows: offer.rows } });
  });

  // The failure the old design had: a go died with its dispatcher.
  it('survives a change of dispatcher: the next one reads the same two messages', () => {
    const carried = goLine({ session: OLD, offer: id(1), go: id(2) }).replace('Go: ', '');
    expect(state([], { carried })).toEqual({ kind: 'unread', reads: [{ session: OLD, event: id(1) }, { session: OLD, event: id(2) }] });
    expect(state(readLines(OLD, both[0], phoneEvent(2, T1, 'go project')), { carried })).toMatchObject({ kind: 'live', go: { session: OLD } });
  });

  it('a pointer nobody can prove is no go, with the reason', () => {
    const carried = goLine({ session: OLD, offer: id(1), go: id(2) }).replace('Go: ', '');
    const forged = readLines(OLD, both[0], webEvent(2, T1, 'go project', OLD, SEEDED));
    expect(state(forged, { carried })).toMatchObject({ kind: 'none', why: expect.stringMatching(/was not typed/) });
  });

  it('a newer go typed here and an older one carried are both read, and the newer wins', () => {
    const carried = goLine({ session: OLD, offer: id(11), go: id(12) }).replace('Go: ', '');
    const old = [saidEvent(11, '2026-12-23T15:00:00Z', OFFER), webEvent(12, '2026-12-23T15:05:00Z', 'go project except 01', OLD)];
    expect(state(lines(...readLines(SELF, ...both)), { carried })).toMatchObject({ kind: 'unread', reads: [{ session: OLD, event: id(11) }, { session: OLD, event: id(12) }] });
    expect(state(lines(...readLines(SELF, ...both), ...readLines(OLD, ...old)), { carried })).toMatchObject({ kind: 'live', go: { session: SELF, except: [] } });
  });

  it('when the platform holds a phone\'s message under another id, it finds it by its words and time', () => {
    const gone = lines(...readLines(SELF, both[0]), ...notFoundLines(SELF, 2));
    expect(state(gone)).toEqual({ kind: 'unread', reads: [], list: SELF });
    const listed = (ev: RawEvent) => callLines('list_events', { session_id: SELF, kinds: ['user'], limit: 40 }, { data: [ev] });
    expect(state([...gone, ...listed(phoneEvent(77, '2026-12-24T15:05:20Z', 'go project'))])).toMatchObject({ kind: 'live', go: { go: id(77) } });
    // Other words, another moment, or a turn nobody typed is not it, and it stops asking.
    for (const ev of [phoneEvent(77, T1, 'go project except 01'), phoneEvent(77, '2026-12-24T15:09:00Z', 'go project'), webEvent(77, T1, 'go project', SELF, SEEDED)])
      expect(state([...gone, ...listed(ev)])).toMatchObject({ kind: 'none', why: expect.stringMatching(/is not in/) });
  });

  it('an unread record is said, never guessed at', () => {
    expect(goState({ project: LINKS, now: NOW, self: SELF, publicBuild: false })).toEqual({ kind: 'unread', reads: [], blind: true });
    expect(state(lines(), { self: undefined })).toEqual({ kind: 'unread', reads: [], blind: true });
  });

  it('ends the day the app goes public, until the PM says otherwise', () => {
    const ls = lines(...readLines(SELF, ...both));
    expect(state(ls, { publicBuild: true })).toEqual({ kind: 'ended' });
    expect(state(ls, { publicBuild: true, renewed: { on: '2027-02-01', issue: 'CUL-1' } })).toMatchObject({ kind: 'live' });
  });

  it('carries a pause, and a later message it could not read', () => {
    const read = readLines(SELF, ...both);
    expect(state(lines(typedLine(3, NOW, 'pause'), ...read))).toMatchObject({ kind: 'live', pausedAt: NOW });
    expect(state(lines(typedLine(3, NOW, 'go project 01'), ...read))).toMatchObject({ kind: 'live', ignored: expect.stringMatching(/names PR-01/) });
  });
});

describe('what it covers', () => {
  const go: Go = { ...POINTER, at: T1, rows: offer.rows, except: ['04'] };
  it.each([
    ['a row on the list', { id: '02', what: 'The share sheet takes a link' }, undefined],
    ['one whose title gained words at the end', { id: '02', what: 'The share sheet takes a **link**, video links too' }, undefined],
    ['one added later', { id: '09', what: 'The share sheet takes a link' }, 'you'],
    ['one that became something else', { id: '02', what: 'Delete every link' }, 'you'],
    ['one left out by either of its numbers', { id: '03 + 04', what: 'The link on the record, and its card' }, 'out'],
  ])('%s', (_k, row, by) => {
    expect(whyNotCovered(go, row)?.by).toBe(by);
  });

  it('a title with no words in it covers nothing', () => {
    for (const what of ['…', '**…**', '`']) expect(whyNotCovered({ ...go, rows: [{ row: '02', what }] }, { id: '02', what: 'Delete every link' })?.by).toBe('you');
  });

  it('a clipped title still matches the whole one', () => {
    const what = `The share sheet takes a link ${'and more '.repeat(20)}`;
    const long = readOffer(offerBlock(offerOf({ rows: [{ row: '02', what }] })).join('\n'))!;
    expect(long.rows[0].what.endsWith('…')).toBe(true);
    expect(whyNotCovered({ ...go, rows: long.rows }, { id: '02', what })).toBeUndefined();
  });
});

const launch = (row: string, at: string, session: string, over: Partial<Launch> = {}): Launch => ({ project: 'Links', row, issue: `CUL-${row}`, session, branch: `claude/links-pr${row}-12241600`, at, how: 'go', ...over });
const pr = (row: string, state: PrFact['state'], over: Partial<PrFact> = {}): PrFact => ({ number: 100 + Number(row), title: `Links: x PR-${row}`, state, headRef: `claude/links-pr${row}-12241600`, createdAt: T1, ...over });
const LIVE: Go = { ...POINTER, at: T1, rows: offer.rows, except: [] };

describe('a row started before', () => {
  const at = '2026-12-24T16:00:00Z';
  const facts = (over: object = {}) => ({ launches: [launch('01', at, 's1')], sessions: {}, prs: [], wakes: [], ...over });

  it.each([
    ['its PR merged', { prs: [pr('01', 'merged')] }, 'landed'],
    ['its PR is open', { prs: [pr('01', 'open')] }, 'going'],
    ['its PR was closed', { prs: [pr('01', 'closed')] }, 'gone'],
    ['it works', { sessions: { s1: 'working' } }, 'going'],
    ['it waits', { sessions: { s1: 'blocked' } }, 'going'],
    ['it crashed', { sessions: { s1: 'failed' } }, 'died'],
    ['it ended saying nothing', { sessions: { s1: 'completed' } }, 'silent'],
    ['it was closed', {}, 'gone'],
    ['it reported', { sessions: { s1: 'completed' }, wakes: [{ session: 's1', at, text: 'stopped' }] }, 'spoke'],
  ])('%s', (_k, over, end) => {
    expect(endOf(launch('01', at, 's1'), facts(over) as never)).toBe(end);
  });

  it('a row the plan matched to a PR under another branch name has landed', () => {
    expect(endOf(launch('01', at, 's1'), facts() as never, { kind: 'merged', pr: 9 })).toBe('landed');
    expect(endOf(launch('01', at, 's1'), facts() as never, { kind: 'open', pr: 9 })).toBe('going');
  });

  it('a crash is started again once; anything else is the PM\'s to read', () => {
    const dead = { sessions: { s1: 'failed', s2: 'failed' } };
    expect(whyNotAgain(LIVE, 'Links', '01', facts(dead) as never)).toBeUndefined();
    const twice = facts({ ...dead, launches: [launch('01', at, 's1'), launch('01', '2026-12-24T17:00:00Z', 's2')] });
    expect(whyNotAgain(LIVE, 'Links', '01', twice as never)).toEqual({ by: 'you', why: 'its session crashed 2 times under this go' });
    // A crash before the go is not one under it.
    const before = facts({ ...dead, launches: [launch('01', '2026-12-24T14:00:00Z', 's1'), launch('01', at, 's2')] });
    expect(whyNotAgain(LIVE, 'Links', '01', before as never)).toBeUndefined();
    // Nor is a row that landed or is still going started a second time.
    expect(whyNotAgain(LIVE, 'Links', '01', facts({ prs: [pr('01', 'merged')] }) as never)).toEqual({ by: 'you', why: 'started before, and its PR has merged' });
    for (const over of [{ sessions: { s1: 'working' } }, { sessions: { s1: 'review_ready' } }, { prs: [pr('01', 'open')] }])
      expect(whyNotAgain(LIVE, 'Links', '01', facts(over) as never)).toEqual({ by: 'you', why: `started before (${at}) and still going in s1` });
    expect(whyNotAgain(LIVE, 'Links', '01', facts({ sessions: { s1: 'completed' } }) as never)).toEqual({ by: 'you', why: 'started before, and s1 ended with no PR and no word' });
    expect(whyNotAgain(LIVE, 'Links', '01', facts() as never)).toEqual({ by: 'you', why: 'started before, and s1 was closed' });
    const done = facts({ sessions: { s1: 'completed' }, wakes: [{ session: 's1', kind: 'done', at }] });
    expect(whyNotAgain(LIVE, 'Links', '01', done as never)).toEqual({ by: 'you', why: 'started before, and s1 reported and opened no PR' });
    // Not read is dispatch's to read, and never "no word".
    for (const bucket of ['failed', 'completed'] as const)
      expect(whyNotAgain(LIVE, 'Links', '01', facts({ sessions: { s1: bucket }, wakes: undefined }) as never)).toMatchObject({ by: 'dispatch', why: expect.stringMatching(/was not read \(the `wakes` fact\)/) });
    expect(whyNotAgain(LIVE, 'Links', '02', facts(dead) as never)).toBeUndefined(); // never started
    expect(whyNotAgain(LIVE, 'Record', '01', facts() as never)).toBeUndefined(); // another project's row
  });
});

describe('what pauses it', () => {
  const RESET = Date.parse('2026-12-25T09:00:00Z') / 1000;
  const calm = (over: Partial<PauseInput> = {}): PauseInput => ({
    now: NOW, go: LIVE, plan: { alias: 'Links', alarms: [], verdicts: [] }, launches: [], sessions: {}, prs: [], needsAction: {},
    mainRuns: [{ status: 'completed', conclusion: 'success', head_sha: 'aaaaaaaaaaaa', created_at: T1 }],
    meters: [{ name: 'week', used: 0.3, resetsAt: RESET, status: 'allowed' }], metersAt: '2026-12-24T17:00:00Z', ...over,
  });
  const at = (h: number, m = 0) => `2026-12-24T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`;

  it('nothing, on a calm run', () => {
    expect(pausesOf(calm())).toEqual({ stop: [], read: [], note: [] });
  });

  it('the PM\'s pause, until a newer go', () => {
    expect(pausesOf(calm({ pausedAt: at(16) })).stop).toEqual([`you paused it (${at(16)}); "go project" starts it again`]);
    expect(pausesOf(calm({ pausedAt: T0 })).stop).toEqual([]);
  });

  it('a broken main: the newest run that finished decides, and a cancelled one did not finish', () => {
    const run = (conclusion: string | null, created_at: string, status = 'completed') => ({ status, conclusion, created_at, head_sha: 'bbbbbbbbbbbb' });
    expect(pausesOf(calm({ mainRuns: [run('success', at(14)), run('failure', at(15))] })).stop).toEqual(['main is broken: its newest finished CI run says failure at bbbbbbbbb']);
    expect(pausesOf(calm({ mainRuns: [run('failure', at(14)), run('success', at(15))] })).stop).toEqual([]);
    expect(pausesOf(calm({ mainRuns: [run('failure', at(14)), run('cancelled', at(15)), run(null, at(16), 'in_progress')] })).stop).toHaveLength(1);
    for (const nothing of ['cancelled', 'skipped']) expect(pausesOf(calm({ mainRuns: [run('success', at(14)), run(nothing, at(15))] })).stop).toEqual([]);
    // The order GitHub returned them in never decides, and neither does a longer time stamp.
    expect(pausesOf(calm({ mainRuns: [run('success', '2026-12-24T15:00:00.000Z'), run('failure', '2026-12-24T15:00:01Z')] })).stop).toHaveLength(1);
  });

  it('main not read starts nothing until it is', () => {
    expect(pausesOf(calm({ mainRuns: undefined })).read).toEqual(["main's newest finished CI run (the `mainRuns` fact)"]);
    expect(pausesOf(calm({ mainRuns: [] })).read).toHaveLength(1);
  });

  it('two sessions in a row that ended with nothing', () => {
    const two = { launches: [launch('01', at(15, 10), 's1'), launch('02', at(16), 's2')], sessions: { s1: 'failed', s2: 'completed' } as const, wakes: [] };
    expect(pausesOf(calm({ ...two, needsAction: { s1: null, s2: null } })).stop).toEqual(['two sessions in a row ended with nothing: PR-02 (s2), PR-01 (s1)']);
    // One that said why it stopped is no silent end, and a word nobody read is not "no word".
    expect(pausesOf(calm({ ...two, wakes: [{ session: 's1', kind: 'stopped', at: at(15, 40) }], needsAction: { s1: null, s2: null } })).stop).toEqual([]);
    expect(pausesOf(calm({ ...two, wakes: undefined, needsAction: { s1: null, s2: null } }))).toEqual({ stop: [], note: [], read: [expect.stringMatching(/the `wakes` fact/)] });
    // One that landed between them, or since, breaks the row.
    const landed = { ...two, launches: [...two.launches, launch('07', at(16, 30), 's3')], prs: [pr('07', 'merged')] };
    expect(pausesOf(calm(landed)).stop).toEqual([]);
    // Under another branch name it still landed.
    const renamed = { ...landed, prs: [], plan: { alias: 'Links', alarms: [], verdicts: [{ row: '07', state: { kind: 'merged', pr: 9 } }] } } as never;
    expect(pausesOf(calm(renamed)).stop).toEqual([]);
    // One still going neither breaks it nor counts.
    expect(pausesOf(calm({ ...two, launches: [...two.launches, launch('07', at(17), 's3')], sessions: { ...two.sessions, s3: 'working' }, needsAction: { s3: null } })).stop).toHaveLength(1);
    // Another project's, or from before this go, is not this row's story.
    expect(pausesOf(calm({ ...two, launches: [two.launches[1], launch('01', at(15, 10), 's1', { project: 'Record' })] })).stop).toEqual([]);
    expect(pausesOf(calm({ ...two, launches: [two.launches[1], launch('01', at(14), 's1')] })).stop).toEqual([]);
  });

  it('a session frozen on a permission prompt, and one nobody checked', () => {
    const one = { launches: [launch('01', at(16), 's1')], sessions: { s1: 'blocked' } as const };
    expect(pausesOf(calm({ ...one, needsAction: { s1: 'Approve: Bash(git push)' } })).stop[0]).toMatch(/^a session is frozen: /);
    expect(pausesOf(calm({ ...one, needsAction: {} })).read).toEqual(['whether these sessions sit on a prompt: s1 (get_session, into `needsAction`)']);
    expect(pausesOf(calm({ ...one, needsAction: { s1: null } }))).toEqual({ stop: [], read: [], note: [] });
  });

  it('a project past its forecast', () => {
    const alarms = [{ kind: 'forecast', fork: 'Links was forecast at 14 rows and holds 15' }, { kind: 'follow-up', fork: 'x' }];
    expect(pausesOf(calm({ plan: { alias: 'Links', verdicts: [], alarms } as never })).stop).toEqual(['the project passed its forecast: Links was forecast at 14 rows and holds 15']);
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
    ])('%s', (_k, meter, now, want) => {
      const v = meterVerdict(meter, now);
      if (want) expect(v).toMatch(want);
      else expect(v).toBeUndefined();
    });

    it('either one pauses it; one nobody read is said and holds nothing', () => {
      expect(pausesOf(calm({ meters: [m(0.3), { ...m(0.99), name: 'week:opus' }] })).stop).toHaveLength(1);
      expect(pausesOf(calm({ meters: undefined })).note).toHaveLength(1);
      expect(pausesOf(calm({ meters: [m(0.99)], metersAt: '2026-12-24T05:00:00Z' }))).toMatchObject({ stop: [], note: [expect.stringMatching(/were not read/)] });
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
});
