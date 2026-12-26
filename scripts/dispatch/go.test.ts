// One go per project (CUL-3367 R6): the proof, where a project stands by every word typed since,
// what a new machine does to that, what the go covers, what pauses it, and what starts now. Every
// case is a start that must not happen, or a word the PM typed that was once lost.

import {
  endOf, goState, isDaytime, isPaused, meterVerdict, morningOf, notLanded, pausesOf, proveGo, startsNow, whyNotAgain, whyNotCovered,
  type End, type EndFacts, type Go, type GoState, type MainRun, type PauseInput, type Pointer, type StateInput,
} from './go.ts';
import { FIRST, MIDDLE, OLD, SCHEDULED, SEEDED, SELF, callLines, id, notFoundLines, phoneEvent, queuedLine, readLines, runPost, saidEvent, saidLine, shortenedLine, typedLine, webEvent } from './fixtures/record.ts';
import { offerBlock, readOffer, type OfferInput, type ProjectRef } from './offer.ts';
import { parseRecord, type RawEvent } from './record.ts';
import { closingLines, type Post } from './status.ts';
import type { Heard } from './typed.ts';
import type { Launch, PrFact, SessionBucket } from './plan.ts';

const LINKS: ProjectRef = { name: 'Links: a shared link becomes a record', alias: 'Links', url: 'https://linear.app/projectnyx/project/links-a-shared-link-becomes-a-record-0a1b2c3d4e5f' };
const RECORD: ProjectRef = { name: 'Record: Patterns and History on one page', alias: 'Record', url: 'https://linear.app/projectnyx/project/record-patterns-and-history-ffeeddccbbaa' };

// The page: four rows on the Done means path, and one off it.
const PAGE = [
  { id: '01', what: 'The table and its rules', issues: ['CUL-9001'] },
  { id: '02', what: 'The share sheet takes a link', issues: ['CUL-9002'] },
  { id: '03 + 04', what: 'The link on the record, and its card', issues: ['CUL-9003', 'CUL-9004'] },
  { id: '07', what: 'Copy a link from the clipboard', issues: ['CUL-9007'] },
  { id: '09', what: 'A link in the widget', issues: ['CUL-9009'], offPath: true },
];
const ROWS = PAGE.filter((r) => !r.offPath).map((r) => ({ row: r.id, what: r.what }));
const listOf = (over: Partial<OfferInput> = {}) => offerBlock({ project: LINKS, rows: ROWS, comesBack: [], waitsOn: [], notYet: [], ...over }).join('\n');
const LIST = listOf();

const at = (h: number, m = 0, s = 0) => `2026-12-24T${[h, m, s].map((x) => String(x).padStart(2, '0')).join(':')}Z`;
const T0 = at(15);
const T1 = at(15, 5);
const NOW = at(18); // noon in Chicago
const POINTER: Pointer = { session: SELF, offer: id(1), go: id(2) };
const LIVE: Go = { ...POINTER, at: T1, rows: ROWS };

// A run on which nothing else is wrong.
const RESET = Date.parse('2026-12-25T09:00:00Z') / 1000;
const mainRun = (conclusion: string | null, created_at: string, over: Partial<MainRun> = {}): MainRun => ({ status: 'completed', conclusion, created_at, head_sha: 'bbbbbbbbbbbb', ...over });
const calm = (over: Partial<PauseInput> = {}): PauseInput => ({
  now: NOW, state: { go: LIVE, since: T1, holds: [] }, plan: { alias: 'Links', alarms: [], verdicts: [], unread: [] }, launches: [], sessions: {}, prs: [], needsAction: {},
  mainRuns: [mainRun('success', T1)], meters: [{ name: 'week', used: 0.3, resetsAt: RESET, status: 'allowed' }], metersAt: at(17), ...over,
});

// What a run says, in one line: what starts, and what holds the rest. Every row of the page
// counts as ready (that is plan.ts's), so what is left is the go, the words typed and the pauses.
function says(s: GoState, now = NOW, started: ReadonlyMap<string, string> = new Map()): string {
  if (!s.owner.mine) return `${s.owner.session === SELF ? 'here' : 'there'} runs it`;
  const ready = PAGE.filter((r) => s.picks.has(r.id) || (s.go && !started.has(r.id) && !s.outs.has(r.id) && !whyNotCovered(s.go, r)));
  const starts = startsNow({ launch: ready.map((r) => r.id), state: s, pauses: pausesOf(calm({ now, state: s })), now });
  const asks = (x: string) => (x.startsWith('what the PM') ? 'for lost words' : x.startsWith('when ') ? 'when it was typed' : `about ${/^"[^"]*"/.exec(x)![0]}`);
  return [
    `starts ${starts.now.join(', ') || 'nothing'}`,
    ...(starts.night.length ? [`holds ${starts.night.join(', ')} for the night`] : []),
    ...(isPaused(s) ? ['paused'] : []),
    ...(s.outs.size ? [`left out ${[...s.outs.keys()].join(', ')}`] : []),
    ...s.open.map((x) => `asks ${asks(x)}`),
  ].join(' · ');
}
const ALL = 'starts 01, 02, 03 + 04, 07';

const state = (lines: string[] | undefined, over: Partial<StateInput> = {}): GoState =>
  goState({ project: LINKS, rows: PAGE, now: NOW, known: { others: ['Record', 'Weight'] }, self: SELF, record: lines && parseRecord(lines), posts: [], sessions: {}, launchedAt: () => undefined, publicBuild: false, ...over });
// The closing lines that run prints, as cli.ts fills them in.
const dated = (xs: Map<string, string>) => [...xs].map(([name, when]) => ({ name, at: when }));
const closing = (s: GoState, self = SELF) =>
  closingLines({ dispatcher: s.owner.mine ? self : s.owner.session!, go: s.pointer, pausedAt: isPaused(s) ? s.pausedAt : undefined, out: dated(s.outs), queued: dated(s.picks), readTo: s.readTo });
const posted = (when: string, s: GoState, self = SELF): Post => ({ at: when, body: `**/dispatch run**\n\n${closing(s, self).join('\n')}` });

// A go typed here under its list, then what follows it; and the same with the platform's copies read.
const asked = (...after: string[]) => [saidLine(1, T0, LIST, FIRST), typedLine(2, T1, 'go project'), ...after];
const COPIES = [saidEvent(1, T0, LIST), webEvent(2, T1, 'go project')];
const live = (...after: string[]) => asked(...readLines(SELF, ...COPIES), ...after);
// The same go as another chat's updates carry it, read in one that opened later.
const goLine = (session: string, offer: number, go: number, when?: string) => `${session} · offer ${id(offer)} · go ${id(go)}${when ? ` · ${when}` : ''}`;
const CARRIED = [runPost(at(15, 10), { Go: goLine(OLD, 1, 2, T1) })];
const later = (...after: string[]) => [saidLine(50, at(15, 30), 'Reading the page.', FIRST), ...readLines(OLD, COPIES[0], phoneEvent(2, T1, 'go project')), ...after];

describe('the proof, from the platform\'s copies', () => {
  const said = saidEvent(1, T0, LIST);
  type Copy = RawEvent | 'missing' | undefined;
  const prove = (offered: Copy, typed: Copy, { project = LINKS, now = NOW, means, when }: { project?: ProjectRef; now?: string; means?: string; when?: string } = {}) =>
    proveGo({ ...POINTER, ...(when ? { at: when } : {}) }, (s, u) => (s !== SELF ? undefined : u === id(1) ? offered : typed), project, now, { others: ['Weight'] }, means);
  const why = (p: ReturnType<typeof prove>) => ('why' in p ? p.why : JSON.stringify(p));

  it('two messages prove it, from the web or a phone: what the session printed and what the PM typed', () => {
    for (const typed of [webEvent(2, T1, 'go project'), phoneEvent(2, T1, 'go project')]) expect(prove(said, typed)).toEqual({ go: LIVE });
    // What it leaves out is a dated word like any other, so the go itself still names every row.
    expect(prove(said, webEvent(2, T1, 'go project except 07'))).toEqual({ go: LIVE });
  });

  it('asks for a copy it has not read, and proves nothing without it', () => {
    expect(prove(undefined, webEvent(2, T1, 'go project'))).toEqual({ unread: [id(1)] });
    expect(prove(said, undefined)).toEqual({ unread: [id(2)] });
    expect(prove(undefined, undefined)).toEqual({ unread: [id(1), id(2)] });
  });

  it.each<[string, Copy, RegExp]>([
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
    ['a go from the future', webEvent(2, at(18, 0, 1), 'go project'), /not typed between the offer and now/],
    ['a go with no time', { ...webEvent(2, T1, 'go project'), created_at: undefined }, /not typed between the offer and now/],
    ['a condition', webEvent(2, T1, 'go project when 02 lands'), /does not read as one: .*If it is, say it in `heard`: \{"0{8}-0000-4000-8000-0{11}2": "go project"\}/],
    ['another project\'s name', webEvent(2, T1, 'go project · Weight'), /does not read as one: /],
    ['a pick', webEvent(2, T1, 'go 01'), /does not read as one$/],
    ['an event the platform does not have', 'missing', /its go \S+ is not in session_01Dispatcher/],
  ])('%s proves nothing', (_k, typed, re) => {
    expect(why(prove(said, typed))).toMatch(re);
  });

  it.each<[string, Copy, RegExp]>([
    ['another project\'s list', saidEvent(1, T0, listOf({ project: RECORD })), /is for another project/],
    ['something the PM pasted', webEvent(1, T0, LIST), /is not something that session said/],
    ['a helper\'s words', saidEvent(1, T0, LIST, { parent_tool_use_id: 'toolu_1' }), /is not something that session said/],
    ['a line of the session\'s holding someone else\'s words', saidEvent(1, T0, '', { message: { role: 'user', content: LIST } }), /is not something that session said/],
    ['a message with no list in it', saidEvent(1, T0, 'Ready when you are.'), /holds no list of rows/],
    ['an event the platform does not have', 'missing', /its offer \S+ is not in/],
  ])('%s is no offer', (_k, offered, re) => {
    expect(why(prove(offered, webEvent(2, T1, 'go project')))).toMatch(re);
  });

  it('a project with no link proves nothing', () => {
    expect(why(prove(said, webEvent(2, T1, 'go project'), { project: { ...LINKS, url: undefined } }))).toMatch(/no project.url/);
  });

  // `heard` could once correct only a message the script had refused, never one it had taken.
  it.each<[string, string, string, RegExp | object]>([
    ['takes the go back', 'go project', 'pause', /does not read as one/],
    ['makes a slip of two letters the go', 'go projcet except the clipboard one', 'go project except 07', { go: LIVE }],
    ['makes nothing else the go', 'start the lot', 'go project', /never typed "go project"/],
  ])('what the dispatcher heard %s', (_k, text, means, want) => {
    const p = prove(said, webEvent(2, T1, text), { means });
    if (want instanceof RegExp) expect(why(p)).toMatch(want);
    else expect(p).toEqual(want);
  });

  it('a go typed before the offer answers the one above it: only that refusal says so', () => {
    expect(prove(said, webEvent(2, at(14, 59), 'go project'))).toEqual({ why: `its go ${id(2)} was not typed between the offer and now`, early: true });
    expect(prove(said, webEvent(2, at(18, 1), 'go project'))).toMatchObject({ early: false });
    expect(prove(said, webEvent(2, T0, 'go project'))).toMatchObject({ go: { at: T0 } });
  });

  it('counts from when it was typed, by whichever clock says earlier', () => {
    expect(prove(said, webEvent(2, at(15, 5, 20), 'go project'), { when: T1 })).toMatchObject({ go: { at: T1 } });
    expect(prove(said, webEvent(2, T1, 'go project'), { when: at(17) })).toMatchObject({ go: { at: T1 } });
  });

  it('a plain go counts for a day, and only when the offer ended the message', () => {
    const [nextDay, twoOn] = ['2026-12-25T15:00:01Z', '2026-12-26T15:00:00Z'];
    expect(prove(said, webEvent(2, T1, 'go'))).toEqual({ go: LIVE });
    expect(why(prove(said, webEvent(2, nextDay, 'go'), { now: twoOn }))).toMatch(/plain "go"/);
    expect(why(prove(saidEvent(1, T0, `${LIST}\n\nAlso: merge #1819?`), webEvent(2, T1, 'go')))).toMatch(/plain "go"/);
    expect(prove(said, webEvent(2, nextDay, 'go project'), { now: twoOn })).toMatchObject({ go: { at: nextDay } });
  });
});

describe('the go a run finds', () => {
  const reads = (session: string, ...ns: number[]) => ns.map((n) => `get_event · session_id ${session} · event_uuid ${id(n)}`);

  it('one in the record is only a lead: it names the two reads that prove it, and is live once they are made', () => {
    expect(state(asked())).toMatchObject({ kind: 'unread', reads: reads(SELF, 1, 2), pointer: { ...POINTER, at: T1 } });
    expect(says(state(asked()))).toBe('starts nothing');
    expect(state(live())).toMatchObject({ kind: 'live', go: LIVE, since: T1, pointer: { ...POINTER, at: T1 }, notes: [] });
    expect(says(state(live()))).toBe(ALL);
  });

  // The failure the old design had: a go died with its dispatcher.
  it('survives a change of dispatcher: the next one reads the same two messages', () => {
    expect(state([], { posts: CARRIED })).toMatchObject({ kind: 'unread', reads: reads(OLD, 1, 2) });
    expect(state(later(), { posts: CARRIED })).toMatchObject({ kind: 'live', go: { ...LIVE, session: OLD } });
    // An update that says `none` after it, posted by a run that had not made the reads, loses nothing.
    expect(state(later(), { posts: [runPost(at(15, 20)), ...CARRIED] }).kind).toBe('live');
  });

  it('a pointer nobody can prove is no go, with the reason', () => {
    const forged = readLines(OLD, COPIES[0], webEvent(2, T1, 'go project', OLD, SEEDED));
    expect(state(forged, { posts: CARRIED })).toMatchObject({ kind: 'none', why: `its go ${id(2)} was not typed (mcp_create_session)` });
    const nothing = state([], { posts: [runPost(at(16)), runPost(at(15), { Go: 'session_01A' })] });
    expect(nothing.kind).toBe('none');
    expect(nothing).not.toHaveProperty('why');
  });

  it('of every go it is pointed to, the newest typed is the one, whichever update came last', () => {
    const third = readLines('session_01Third', saidEvent(11, T0, LIST), webEvent(12, at(16), 'go project', 'session_01Third'));
    const two = [goLine(OLD, 1, 2), goLine('session_01Third', 11, 12)];
    for (const lines of [two, [...two].reverse()]) {
      const posts = lines.map((Go, i) => runPost(at(17, 30 - i), { Go }));
      expect(state(later(...third), { posts })).toMatchObject({ kind: 'live', go: { session: 'session_01Third' } });
      // Which is newest is the platform's to say, so every one is read before any counts.
      expect(state(later(), { posts })).toMatchObject({ kind: 'unread', reads: reads('session_01Third', 11, 12) });
    }
    // One typed here counts the same way: past an older one an update carries, and read once when an update names it too.
    const older = readLines(OLD, saidEvent(11, at(14), LIST), webEvent(12, at(14, 5), 'go project', OLD));
    expect(state(live(...older), { posts: [runPost(at(14, 10), { Go: goLine(OLD, 11, 12) })] })).toMatchObject({ kind: 'live', go: { session: SELF } });
    expect(state(asked(), { posts: [runPost(at(15, 10), { Go: goLine(SELF, 1, 2) })] }).reads).toEqual(reads(SELF, 1, 2));
  });

  it('is judged by the clock it is given, the machine\'s: one typed since the facts were read counts', () => {
    expect(state(live(), { now: T1 }).kind).toBe('live');
    expect(state(live(), { now: at(15, 4) })).toMatchObject({ kind: 'none', why: expect.stringMatching(/not typed between the offer and now/) });
  });

  // The message was sent while the session was still writing an answer that ends in the list again.
  it('one typed before the list above it in the record answers the list before that', () => {
    const both = [saidLine(1, T0, LIST, FIRST), saidLine(3, at(15, 10), LIST), queuedLine(2, T1, 'go project')];
    const second = readLines(SELF, saidEvent(3, at(15, 10), LIST), COPIES[1]);
    expect(state(both).reads).toEqual(reads(SELF, 3, 2));
    expect(state([...both, ...second]).reads).toEqual(reads(SELF, 1));
    expect(state([...both, ...second, ...readLines(SELF, COPIES[0])])).toMatchObject({ kind: 'live', go: LIVE });
    // With no list before it, it answers nothing.
    expect(state([...both.slice(1), ...second])).toMatchObject({ kind: 'none', why: expect.stringMatching(/no list of this project's rows was printed above it: print the offer and ask for it again$/) });
  });

  describe('a phone\'s message the platform keeps under another id', () => {
    const lost = asked(...readLines(SELF, COPIES[0]), ...notFoundLines(SELF, 2));
    const list = (answer: string | object, input: object = {}, when = at(16)) => callLines('list_events', { session_id: SELF, kinds: ['user'], limit: 40, ...input }, answer, when);
    const TOO_LARGE = 'Error: result (412,331 characters) exceeds maximum allowed tokens. Output has been saved to /root/x.txt.';
    const page = (when: string) => ({ data: [phoneEvent(90, when, 'thanks')], has_more: true, first_id: id(89) });
    const before = { before_id: id(89) };
    const asks = (limit: number, cursor = '') => ({ kind: 'unread', reads: [`list_events · session_id ${SELF} · kinds ["user"] · limit ${limit}${cursor && ` · before_id ${cursor}`} (the platform keeps the message under another id)`] });
    const NOT_THERE = { kind: 'none', why: `its go ${id(2)} is not in ${SELF}` };

    it.each<[string, string[], object]>([
      ['nothing is listed yet', [], asks(40)],
      ['the list is from before it was typed', list({ data: [] }, {}, at(15, 4)), asks(40)],
      ['the page was too large to keep', list(TOO_LARGE), asks(10)],
      ['so was one of ten', [...list(TOO_LARGE), ...list(TOO_LARGE, { limit: 10 })], asks(2)],
      ['so was one of two, and the search ends', [...list(TOO_LARGE), ...list(TOO_LARGE, { limit: 2 })], NOT_THERE],
      ['the page stops short of it', list(page(at(15, 30))), asks(40, id(89))],
      ['the page reaches back to the two minutes around it', list(page(at(15, 3, 30))), asks(40, id(89))],
      ['the page held none of the messages', list({ data: [], has_more: true, first_id: id(89) }), asks(40, id(89))],
      ['the next page was too large', [...list(page(at(15, 30))), ...list(TOO_LARGE, before)], asks(10, id(89))],
      ['the next page reaches back past it', [...list(page(at(15, 30))), ...list(page(at(15, 2)), before)], NOT_THERE],
      ['every message is listed', list({ data: [phoneEvent(90, at(15, 30), 'thanks')], has_more: false }), NOT_THERE],
    ])('%s', (_k, listed, want) => {
      expect(state([...lost, ...listed])).toMatchObject(want);
    });

    it('is found by its words and its time, and by nothing else', () => {
      const kept = at(15, 6, 30);
      expect(state([...lost, ...list({ data: [phoneEvent(77, kept, 'go project ')] })])).toMatchObject({ kind: 'live', go: { ...LIVE, go: id(77) } });
      for (const ev of [phoneEvent(77, T1, 'go project except 01'), phoneEvent(77, at(15, 9), 'go project'), webEvent(77, T1, 'go project', SELF, SEEDED)]) expect(state([...lost, ...list({ data: [ev] })])).toMatchObject(NOT_THERE);
      expect(state([...lost, ...list({ data: [] }), ...readLines(OLD, phoneEvent(77, T1, 'go project'))])).toMatchObject(NOT_THERE);
    });

    // Kept once the answer was done, and moved behind it, it still carries the time it was sent.
    it('is looked for at the time it was sent, when the session wrote on for five minutes over it', () => {
      const busy = [saidLine(1, T0, LIST, FIRST), saidLine(3, at(15, 10), 'Two pages read.'), queuedLine(2, T1, 'go project'), ...readLines(SELF, COPIES[0]), ...notFoundLines(SELF, 2)];
      expect(state([...busy, ...list({ data: [phoneEvent(77, at(15, 5, 20), 'go project')] })])).toMatchObject({ kind: 'live', go: { go: id(77), at: T1 } });
      // A page that ends between the two times has not reached it yet.
      expect(state([...busy, ...list(page(at(15, 7)))])).toMatchObject(asks(40, id(89)));
    });

    // The line that asks about such a go names it by that id.
    it('that id is no mistake in `heard`', () => {
      const ls = [saidLine(1, T0, LIST, FIRST), typedLine(2, T1, 'go project'), typedLine(3, at(15, 10), 'hmm'), ...readLines(SELF, COPIES[0]), ...notFoundLines(SELF, 2), ...list({ data: [phoneEvent(77, at(15, 5, 20), 'go project')] })];
      expect(state(ls, { heard: { [id(77)]: 'go project' } }).notes).toEqual([]);
    });
  });

  it('with no record of its own, or no id, it says so, and still says what the updates know', () => {
    const posts = [runPost(at(15, 10), { Go: goLine(OLD, 1, 2, T1), Paused: at(15, 8), 'Left out': `PR-07 (${at(15, 7)})` })];
    for (const s of [state(undefined, { posts }), state([], { posts, self: undefined })]) expect([s.kind, isPaused(s), [...s.outs.keys()], s.pointer]).toEqual(['blind', true, ['07'], { session: OLD, offer: id(1), go: id(2), at: T1 }]);
  });

  it('ends the day the app goes public, until the PM says otherwise; a pause outlives it', () => {
    const ended = state(live(typedLine(3, at(16), 'pause')), { publicBuild: true });
    expect([ended.kind, ended.go, isPaused(ended)]).toEqual(['ended', undefined, true]);
    expect(state(live(), { publicBuild: true, renewed: { on: '2027-02-01', issue: 'CUL-1' } })).toMatchObject({ kind: 'live', go: LIVE });
  });
});

describe('what is typed since is dated, and the newest word about a row wins', () => {
  const said = (...words: string[]) => words.map((w, i) => typedLine(10 + i, at(16, 10 * i), w));

  // Each was once passed over in silence, and every row started.
  it.each([
    ['skip 7', 'starts 01, 02, 03 + 04 · left out 07'],
    ['Park 7. Thanks!', 'starts 01, 02, 03 + 04 · left out 07'],
    ['fix U1 U2, leave out 7', 'starts 01, 02, 03 + 04 · left out 07'],
    ['skip CUL-9007', 'starts 01, 02, 03 + 04 · left out 07'],
    ['Pause. Skip 7.', 'starts nothing · paused · left out 07'],
    ['merge 1819, 7 later', 'starts nothing · asks about "merge 1819, 7 later"'],
    ['oh, not 7', 'starts nothing · asks about "oh, not 7"'],
    ['not tonight', 'starts nothing · asks about "not tonight"'],
    ['take back the go', 'starts nothing · asks about "take back the go"'],
    ['the clipboard one is mine', 'starts nothing · asks about "the clipboard one is mine"'],
    ['merge 1819', ALL],
    ['/dispatch pause Weight', ALL],
  ])('%j after the go: %s', (text, want) => {
    expect(says(state(live(...said(text))))).toBe(want);
  });

  it.each<[string, string[], string]>([
    ['a row taken out stays out of the newer go that ends a pause', ['skip 7', 'pause', 'go project'], 'starts 01, 02, 03 + 04 · left out 07'],
    ['and comes back with a newer word for it', ['skip 7', 'go 7'], ALL],
    ['what a go leaves out stays out the same way', ['go project except 7'], 'starts 01, 02, 03 + 04 · left out 07'],
    ['and comes back the same way', ['go project except 7', 'go 7'], ALL],
    ['a bundled row goes and comes back by either number', ['skip 3', 'go 4'], ALL],
    ['a question brings nothing back', ['skip 7', 'go 7?'], 'starts nothing · left out 07 · asks about "go 7?"'],
    ['a pause ends with a newer go for the project', ['pause', 'go project'], ALL],
    ['or for one row, with a newer word for it', ['pause', 'go 1'], 'starts 01 · paused'],
    ['but not for a row picked before it', ['go 1', 'pause'], 'starts nothing · paused'],
    ['a row picked, then taken back, leaves the queue', ['go 9', 'skip 9'], 'starts 01, 02, 03 + 04, 07 · left out 09'],
    ['the chat may have moved on since', ['skip 7', ...Array.from({ length: 60 }, (_, i) => `merge ${1800 + i}`)], 'starts 01, 02, 03 + 04 · left out 07'],
  ])('%s', (_k, words, want) => {
    const gos = words.flatMap((w, i) => (w.startsWith('go project') ? readLines(SELF, webEvent(10 + i, at(16, 10 * i), w)) : []));
    expect(says(state(live(...said(...words), ...gos), { now: at(23) }), at(23))).toBe(want);
  });

  it('with no go at all, the words still count', () => {
    const none = (...words: string[]) => state([saidLine(1, T0, 'Reading the page.', FIRST), ...said(...words)]);
    expect(says(none())).toBe('starts nothing');
    expect(says(none('pause'))).toBe('starts nothing · paused');
    expect(says(none('skip 7'))).toBe('starts nothing · left out 07');
    expect(says(none('go 7'))).toBe('starts 07');
    expect(none('go 7', 'go 1').since).toBe(at(16)); // a stop counts from the oldest word that waits
    expect(says(none('go 7', 'can we wait with that one'))).toBe('starts nothing · asks about "can we wait with that one"');
  });

  // This machine dates the pause, and the platform dates the go it stops twenty seconds later.
  it('a pause typed seconds after the go stands, here and in the next chat', () => {
    const copies = [COPIES[0], webEvent(2, at(15, 5, 20), 'go project')];
    const here = state(asked(typedLine(3, at(15, 5, 10), 'pause'), ...readLines(SELF, ...copies)));
    expect(says(here)).toBe('starts nothing · paused');
    expect(says(state([saidLine(50, at(15, 30), 'Reading the page.', FIRST), ...readLines(SELF, ...copies)], { self: OLD, posts: [posted(at(15, 7), here)], sessions: { [SELF]: 'gone' }, heard: { [SELF]: 'nothing' } }))).toBe('starts nothing · paused');
  });

  // "ok thanks" once cleared the way for a plain go to start the row they had just kept back.
  it('a reply nobody has read holds the go that follows it, whatever is typed between them', () => {
    const ask = `Is that PR-07?\n\n${LIST}`;
    const talk = (...between: string[]) => [
      saidLine(1, T0, LIST, FIRST), typedLine(2, T1, 'go project, not the clipboard one'), saidLine(3, at(15, 10), ask),
      ...between.map((w, i) => typedLine(4 + i, at(15, 11 + i), w)), typedLine(8, at(15, 20), 'go'), ...readLines(SELF, saidEvent(3, at(15, 10), ask), webEvent(8, at(15, 20), 'go')),
    ];
    const about = 'asks about "go project, not the clipboard one"';
    expect(says(state(talk()))).toBe(`starts nothing · ${about}`);
    expect(says(state(talk('ok thanks')))).toBe(`starts nothing · ${about} · asks about "ok thanks"`);
    expect(says(state(talk('ok thanks'), { heard: { [id(4)]: 'nothing' } }))).toBe(`starts nothing · ${about}`);
    expect(says(state(talk('ok thanks'), { heard: { [id(4)]: 'nothing', [id(2)]: 'skip 07' } }))).toBe('starts 01, 02, 03 + 04 · left out 07');
  });

  it('what the dispatcher says a message meant is taken, printed, and asks no more', () => {
    const heard = (means: string) => state(live(...said('hold on, how is 03 doing?')), { heard: { [id(10)]: means } });
    expect(state(live(...said('hold on, how is 03 doing?'))).open).toEqual([`"hold on, how is 03 doing?" (${at(16)}): it asks something. Say what it means in \`heard\`: {"${id(10)}": "pause"}, "skip 07", "go 07 13" or "nothing"`]);
    expect(says(heard('pause'))).toBe('starts nothing · paused');
    expect(says(heard('skip 03'))).toBe('starts 01, 02, 07 · left out 03 + 04');
    expect(says(heard('nothing'))).toBe(ALL);
    expect(heard('nothing').took).toEqual([`"hold on, how is 03 doing?" (${at(16)}) as nothing`]);
    // It was never a pause, so no update carries one.
    expect(closing(heard('nothing'))).toContain('Paused: none');
  });

  // Each was once refused without a word while an older go stood.
  it.each<[string, string[], string]>([
    ['from an app the script does not know', [saidLine(4, at(16, 30), LIST), ...readLines(SELF, saidEvent(4, at(16, 30), LIST), webEvent(5, at(16, 40), 'go project', SELF, { client_platform: 'android' }))], `its go ${id(5)} came from android, not one a person types in`],
    ['with no list printed in this chat', [], `"go project" (${at(16, 40)}): no list of this project's rows was printed above it: print the offer and ask for it again`],
  ])('a newer go %s is refused out loud', (_k, before, why) => {
    const s = state(later(typedLine(3, at(16), 'pause'), ...before, typedLine(5, at(16, 40), 'go project')), { posts: CARRIED });
    expect(says(s)).toBe('starts nothing · paused');
    expect(s.notes).toEqual([`not taken as a newer go, and the older one stands: ${why}`]);
  });

  it('what a refused go leaves out is left out', () => {
    expect(says(state(later(typedLine(3, at(16), 'go project except 07')), { posts: CARRIED }))).toBe('starts 01, 02, 03 + 04 · left out 07');
  });

  it('one refused before the go that stands was asked for again, and is not said again', () => {
    expect(state([typedLine(9, at(14), 'go project', FIRST), ...live()]).notes).toEqual([]);
    const before = readLines(OLD, saidEvent(11, at(14), LIST), webEvent(12, at(14, 5), 'go project', OLD, { client_platform: 'android' }));
    expect(state(live(...before), { posts: [runPost(at(14, 10), { Go: goLine(OLD, 11, 12, at(14, 5)) })] })).toMatchObject({ kind: 'live', notes: [] });
  });

  it('a pause is seen when the facts give the project no link', () => {
    expect(isPaused(state(asked(...said('pause')), { project: { ...LINKS, url: undefined } }))).toBe(true);
  });
});

describe('what the updates carry', () => {
  const GO = goLine(OLD, 1, 2, T1);
  const run = (posts: Post[], ...typed: string[]) => state(later(...typed), { posts });

  // The new chat works out its lines, the old chat posts a pause, then the new chat posts.
  it('a pause or a row left out stands, whatever another chat posts after it', () => {
    const wiped = runPost(at(16, 5), { Go: GO });
    expect(says(run([wiped, runPost(at(16), { Dispatcher: OLD, Go: GO, Paused: at(15, 59) }), ...CARRIED]))).toBe('starts nothing · paused');
    expect(says(run([wiped, runPost(at(16), { Dispatcher: OLD, Go: GO, 'Left out': `PR-07 (${at(15, 59)})` }), ...CARRIED]))).toBe('starts 01, 02, 03 + 04 · left out 07');
  });

  it('a pause posted from another chat counts from when it was posted, whatever its text says', () => {
    const pause = (when: string) => ({ at: at(16), body: `**/dispatch pause** · Links · ${when}` });
    for (const when of [at(16), 'around noon', '2026-12-24T24:10Z', at(3)]) expect(run([pause(when), ...CARRIED])).toMatchObject({ kind: 'live', pausedAt: at(16) });
    expect(says(run([pause(at(16)), ...CARRIED]))).toBe('starts nothing · paused');
    expect(isPaused(run([{ ...pause(at(16)), at: at(15) }, ...CARRIED]))).toBe(false); // the go is newer
  });

  // Each once stopped nothing, or one run only, or hid the real pause posted before it.
  it.each(['last night', '2026-12-24T24:10Z', '2026-02-30T10:00:00Z', '2027-01-01T00:00:00Z'])('a pause dated %j is as old as its update, and is carried on from there', (Paused) => {
    const first = run([runPost(at(16), { Go: GO, Paused }), runPost(at(15, 30), { Go: GO, Paused: at(15, 20) })]);
    expect(first.pausedAt).toBe(at(16));
    expect(says(first)).toBe('starts nothing · paused');
    expect(says(run([posted(at(16, 30), first)]))).toBe('starts nothing · paused');
  });

  // An older "go 7" here once undid a newer update's "Left out: PR-07".
  it.each<[string, Record<string, string>, [string, string], string]>([
    ['left out there after "go 7" here', { 'Left out': `PR-07 (${at(16, 30)})` }, [at(15, 40), 'go 7'], 'starts 01, 02, 03 + 04 · left out 07'],
    ['and before it', { 'Left out': `PR-07 (${at(15, 35)})` }, [at(15, 40), 'go 7'], ALL],
    ['picked there after "skip 7" here', { Queued: `PR-07 (${at(16, 30)})` }, [at(15, 40), 'skip 7'], ALL],
    ['and before it, whatever took it out first', { Queued: `PR-07 (${at(15, 40)})`, 'Left out': `PR-07 (${at(15, 20)})` }, [at(16), 'skip 7'], 'starts 01, 02, 03 + 04 · left out 07'],
    ['picked there, then again here', { Queued: `PR-09 (${at(15, 20)})` }, [at(17, 30), 'go 9'], 'starts 01, 02, 03 + 04, 07, 09'],
  ])('the newest word about a row wins, whichever chat it was typed in: %s', (_k, there, [when, here], want) => {
    expect(says(run([runPost(at(16, 40), { Go: GO, ...there })], typedLine(3, when, here)))).toBe(want);
  });

  it('so does the newest word about the project', () => {
    const paused = (when: string) => [runPost(at(16, 40), { Go: GO, Paused: when })];
    for (const [there, here] of [[at(16, 30), at(15)], [at(15), at(16, 30)]]) expect(run(paused(there), typedLine(3, here, 'pause')).pausedAt).toBe(at(16, 30));
    const newer = readLines(OLD, saidEvent(11, at(15, 50), LIST), webEvent(12, at(16), 'go project', OLD));
    expect(says(state(live(typedLine(3, at(15, 30), 'pause'), ...newer), { posts: [runPost(at(16, 10), { Go: goLine(OLD, 11, 12) })] }))).toBe(ALL);
  });

  it('a row an update queues leaves the queue when it is taken back', () => {
    const lines = closing(run([runPost(at(16), { Go: GO, Queued: `PR-07 (${at(15, 40)})` })], typedLine(3, at(16, 10), 'skip 7')));
    expect(lines).toEqual(expect.arrayContaining(['Queued: none', `Left out: PR-07 (${at(16, 10)})`]));
  });

  it('a row picked is started once: a launch after it uses it up, and so does one kept to the minute', () => {
    const queued = [runPost(at(16), { Queued: `PR-07 (${at(15, 40, 30)})` })];
    const at7 = (when?: string) => says(state([saidLine(50, at(15, 30), 'Reading the page.', FIRST)], { posts: queued, launchedAt: () => when }));
    expect(at7()).toBe('starts 07');
    expect(at7(at(15, 30))).toBe('starts 07'); // the start before this word
    for (const when of [at(15, 41), at(15, 40)]) expect(at7(when)).toBe('starts nothing');
  });

  // It ran because of a newer word than the one that took it out, which no update may hold now.
  it('a launch answers an older word that took the row out', () => {
    const posts = [runPost(at(16), { Go: GO, 'Left out': `PR-07 (${at(15, 20)})` })];
    expect(state(later(), { posts, launchedAt: (r) => (r === '07' ? at(15, 50) : undefined) }).outs.size).toBe(0);
    expect(state(later(), { posts, launchedAt: (r) => (r === '07' ? at(15, 10) : undefined) }).outs.size).toBe(1);
  });

  it('a row off the Done means path is never queued: a pick of one runs out after two hours, and says so', () => {
    const picked = (now: string) => state([typedLine(3, at(16), 'go 9 and 7', FIRST)], { now });
    expect(says(picked(at(17, 59)), at(17, 59))).toBe('starts 07, 09');
    expect(says(picked(at(18)))).toBe('starts 07');
    expect(picked(at(18)).notes).toEqual([`PR-09 is off the Done means path, so your "go 09" (${at(16)}) ran out after two hours without a start. Only a new one starts it`]);
  });

  it('a queued word no update can carry is said', () => {
    expect(run([runPost(at(16), { Queued: 'PR-07 once PR-02 lands' }), ...CARRIED]).notes).toEqual([expect.stringMatching(/^"PR-07 once PR-02 lands" on the last `Queued:` line is not carried on/)]);
  });

  it('a row the page no longer has is asked about once, however many updates name it', () => {
    const line = { Queued: `PR-08 (${at(14)})`, 'Left out': `PR-08 (${at(13)})` };
    expect(run([runPost(at(16), line), runPost(at(15, 50), line), ...CARRIED]).notes).toEqual(['an update names PR-08, which is no row of the page now. Ask the PM which row they meant']);
  });

  it('while a go\'s reads are still to be made, what was said of the project is carried on', () => {
    const typed = [typedLine(3, at(16), 'pause'), typedLine(4, at(16, 1), 'skip 7')];
    const unread = state([saidLine(50, at(15, 30), 'Reading the page.', FIRST), ...typed], { posts: CARRIED });
    expect(unread.kind).toBe('unread');
    expect(closing(unread)).toEqual(expect.arrayContaining([`Go: ${GO}`, `Paused: ${at(16)}`, `Left out: PR-07 (${at(16, 1)})`, `Read to: ${SELF} · ${id(4)} · ${at(16, 1)}`]));
    // A go typed here goes out too, before a single read is made: the next chat then has it.
    expect(closing(state(asked()))).toContain(`Go: ${goLine(SELF, 1, 2, T1)}`);
  });

  it('a run that sees nothing typed says again how far the last one had read', () => {
    const line = `${SELF} · ${id(3)} · ${at(15, 40)}`;
    expect(closing(state([shortenedLine(at(15, 50))], { posts: [runPost(at(16), { 'Read to': line })] }))).toContain(`Read to: ${line}`);
  });

  it('a pick given by hand counts only where the record cannot be read, and until the row has started', () => {
    const picked = [{ name: '07', at: at(16) }];
    expect([...state(undefined, { picked }).picks]).toEqual([['07', at(16)]]);
    expect(state(undefined, { picked, launchedAt: () => at(16, 5) }).picks.size).toBe(0);
    expect(state(live(), { picked }).picks.size).toBe(0);
  });
});

describe('which chat runs the project', () => {
  const THIRD = 'session_01Third';
  const typed = (when: string, words: string) => typedLine(3, when, words);
  const from = (posts: Post[], sessions: Record<string, SessionBucket>, ...lines: string[]) => state([saidLine(1, at(14), 'Reading the page.', FIRST), ...lines], { posts, sessions });
  const byOld = runPost(at(16), { Dispatcher: OLD });

  it.each<[string, GoState, object]>([
    ['one no update names is new, and runs it', from([], {}), { mine: true }],
    ['another one at work keeps it', from([byOld], { [OLD]: 'working' }), { mine: false, session: OLD }],
    ['and so does an idle one', from([byOld], { [OLD]: 'completed' }), { mine: false, session: OLD }],
    // Handed the project and then replaced before its first update, it once still started rows.
    ['one that took it since this chat was handed it', from([runPost(at(16), { Dispatcher: THIRD }), runPost(at(15), { Dispatcher: OLD, Successor: SELF })], { [THIRD]: 'working' }), { mine: false, session: THIRD }],
    ['a hand over whose blank was never filled in names nobody new', from([runPost(at(16), { Dispatcher: OLD, Successor: '<the new session id>' })], { [OLD]: 'working' }), { mine: false, session: OLD }],
    ['"take over" typed after its last update brings it here', from([byOld], { [OLD]: 'working' }, typed(at(16, 10), 'take over')), { mine: true, from: OLD }],
    ['and one typed before does not', from([byOld], { [OLD]: 'working' }, typed(at(15, 50), 'take over')), { mine: false, session: OLD }],
    ['nor one beside an update with no time', from([{ ...byOld, at: '' }], { [OLD]: 'working' }, typed(at(15, 50), 'take over')), { mine: false, session: OLD }],
    ['one that failed gives it up', from([byOld], { [OLD]: 'failed' }), { mine: true, from: OLD }],
    ['so does one two days silent', state([], { now: '2026-12-26T16:00:01Z', posts: [byOld], sessions: { [OLD]: 'review_ready' } }), { mine: true, from: OLD }],
    ['and not a minute sooner', state([], { now: '2026-12-26T15:59:00Z', posts: [byOld], sessions: { [OLD]: 'review_ready' } }), { mine: false, session: OLD }],
    ['one nobody has looked at is asked about', from([byOld], {}), { mine: false, session: OLD, unread: expect.stringMatching(/^whether session_01Predecessor still runs this project/) }],
  ])('%s', (_k, s, owner) => {
    expect(s.owner).toMatchObject(owner);
  });

  // "go 05" typed in the chat the project had left once went nowhere.
  it('a word typed in a chat the project has left goes out with its update, and counts where it runs', () => {
    const here = from([byOld], { [OLD]: 'working' }, typed(at(16, 10), 'go 7'));
    expect(says(here)).toBe('there runs it');
    expect(closing(here)).toEqual(expect.arrayContaining([`Dispatcher: ${OLD}`, `Queued: PR-07 (${at(16, 10)})`]));
    expect(says(state([saidLine(1, at(14), 'Reading the page.', FIRST)], { self: OLD, posts: [posted(at(16, 11), here), byOld] }))).toBe('starts 07');
  });
});

// A machine that replaces another is given this session's record from its last shortening on, and is
// handed the last typed message again under its own time. What stood before that is only in the
// updates, and what no update took in is asked for.
describe('words nobody can see', () => {
  const AFTER = 'Say what of it still stands in `heard`: ';
  const answers = (session: string) => `{"${session}": "nothing"}, "pause" or "skip 07"; a go in it is typed again`;
  const HERE = `what the PM typed here before this record begins (${at(16)}), after ${at(15, 8)}. ${AFTER}${answers(SELF)}`;
  const THERE = `what the PM typed in ${OLD}, which ran this before (list_events on it, kinds ["user"], or ask), after ${at(15, 8)}. ${AFTER}${answers(OLD)}`;
  const ALL_OF_IT = HERE.replace(`, after ${at(15, 8)}`, '');
  // They come after the last word an update had read, not after the update: a pause typed while
  // one was being written was asked for by nobody.
  const readTo = (session: string) => ({ 'Read to': `${session} · ${id(3)} · ${at(15, 8)}` });
  const mine = [runPost(at(15, 10), { Go: goLine(OLD, 1, 2, T1), ...readTo(SELF) })];
  const theirs = [runPost(at(15, 10), { Dispatcher: OLD, Go: goLine(OLD, 1, 2, T1), ...readTo(OLD) })];
  const proofs = readLines(OLD, COPIES[0], phoneEvent(2, T1, 'go project'));
  const readTo3 = runPost(at(15, 10), { 'Read to': `${SELF} · ${id(3)} · ${at(15)}` });
  const cut = (...after: string[]) => [shortenedLine(at(16)), ...proofs, ...after];
  const whole = (...after: string[]) => [saidLine(50, at(15, 30), 'Reading the page.', FIRST), ...proofs, ...after];

  it.each<[string, GoState, string[]]>([
    ['a record that begins after the last update', state(cut(), { posts: mine }), [HERE]],
    ['one whose first line names a line that is not there', state([saidLine(50, at(16), 'Still here.', MIDDLE), ...proofs], { posts: mine }), [HERE]],
    ['one that begins before it lost nothing', state([shortenedLine(at(15, 10)), ...proofs], { posts: mine }), []],
    ['nor did one from the session\'s own start', state(whole(), { posts: mine }), []],
    ['the last words of the session it was taken from', state(whole(), { posts: theirs, sessions: { [OLD]: 'gone' } }), [THERE]],
    // This session posted once too, before it was handed the project again.
    ['both at once', state(cut(), { posts: [...theirs, runPost(at(15, 10), readTo(SELF))], sessions: { [OLD]: 'gone' } }), [HERE, THERE]],
    ['a session that never posted', state(cut(), { posts: [] }), [ALL_OF_IT]],
    ['one whose update had read nothing typed', state(cut(), { posts: [runPost(at(15, 10))] }), [ALL_OF_IT]],
    // Another chat can post for a project this one runs, and what it says it read is its own.
    ['one that another chat posted for', state(cut(), { posts: [runPost(at(16, 5), { 'Read to': `${OLD} · none` }), ...mine] }), [HERE]],
    ['one with nothing typed when it last posted', state(cut(), { posts: [runPost(at(16, 5), { 'Read to': `${SELF} · none` })] }), []],
    ['one whose update is older than that line', state(cut(), { posts: [runPost(at(15, 10), { 'Read to': undefined })] }), [HERE.replace(at(15, 8), at(15, 10))]],
  ])('%s', (_k, s, open) => {
    expect(s.open).toEqual(open);
    expect(s.holds).toEqual(s.go ? open : []);
  });

  it.each([
    ['nothing', ALL],
    ['pause', 'starts nothing · paused'],
    ['skip 07 01', 'starts 02, 03 + 04 · left out 07, 01'],
    ['pause · skip 07', 'starts nothing · paused · left out 07'],
  ])('said to be %j: %s', (means, want) => {
    const s = state(cut(), { posts: mine, heard: { [SELF]: means } });
    expect(says(s)).toBe(want);
    expect(s.took).toEqual([`${HERE.split('. ')[0]} as "${means}"`]);
  });

  // The time of a word nobody can see is a guess, so none of them may start anything.
  it.each(['go project', 'go 07', 'take over', 'skip 99', 'I think they said to wait'])('%j cannot stand for them', (means) => {
    const s = state(cut(), { posts: mine, heard: { [SELF]: means } });
    expect(says(s)).toBe('starts nothing · asks for lost words');
    expect(s.open).toEqual([HERE.replace('. Say', ` ("${means}" cannot stand for it). Say`)]);
  });

  it('this session\'s own are older than every word its record holds', () => {
    const since = [saidLine(5, at(16, 10), LIST), typedLine(6, at(16, 20), 'go project'), typedLine(7, at(16, 30), 'go 7'), ...readLines(SELF, saidEvent(5, at(16, 10), LIST), webEvent(6, at(16, 20), 'go project'), webEvent(7, at(16, 30), 'go 7'))];
    expect(says(state(cut(...since), { posts: mine, heard: { [SELF]: 'pause · skip 07' } }))).toBe(ALL);
  });

  // The platform dates a message some twenty seconds later than the record did.
  const again = (n: number, typed: string) => cut(queuedLine(n, at(17), 'go 7'), ...readLines(SELF, webEvent(n, typed, 'go 7')));
  it.each<[string, string[], Post[], string]>([
    ['it begins', cut(), mine, at(15, 59, 59)],
    ['it begins, with no update to go by', cut(), [], at(15, 59, 59)],
    ['it begins, when all it was handed again is a message an update had read', again(3, at(15, 0, 20)), [readTo3], at(15, 59, 59)],
    ['a message it was handed again, typed while that update was written', again(4, at(15, 5, 20)), [readTo3], at(15, 5, 19)],
  ])('and they count from just before %s', (_k, lines, posts, from) => {
    expect(state(lines, { posts, heard: { [SELF]: 'pause' } }).pausedAt).toBe(from);
  });

  // They may have been typed after the start that stands here, so a stop among them holds it,
  // out loud, until this chat's next update has given it a time.
  it('a stop typed in the chat it came from stands over a start typed here, until a newer start', () => {
    const typed = [saidLine(50, at(14, 30), 'Reading the page.', FIRST), typedLine(6, at(15, 20), 'go 7')];
    const from = { posts: [runPost(at(15, 10), { Dispatcher: OLD })], sessions: { [OLD]: 'gone' as const } };
    const told = (means: string) => state(typed, { ...from, heard: { [OLD]: means } });
    expect(says(told('nothing'))).toBe('starts 07');
    expect(says(told('skip 07'))).toBe('starts nothing · left out 07');
    expect(told('skip 07').outs).toEqual(new Map([['07', at(15, 20)]]));
    expect(says(told('pause'))).toBe('starts nothing · paused');
    expect(told('pause').pausedAt).toBe(at(15, 20));
    const posted = { posts: [runPost(at(15, 30), { 'Left out': `PR-07 (${at(15, 20)})`, 'Read to': `${SELF} · ${id(6)} · ${at(15, 20)}` }), ...from.posts], sessions: from.sessions };
    expect(says(state(typed, posted))).toBe('starts nothing · left out 07');
    expect(says(state([...typed, typedLine(7, at(15, 40), 'go 7')], posted))).toBe('starts 07');
  });

  it.each<[string, object]>([
    ['that posted last', { Dispatcher: OLD }],
    ['it was handed to, which never posted', { Dispatcher: 'session_01Third', Successor: OLD, 'Read to': 'none' }],
  ])('a pause typed in the session %s holds the go from before it, with nothing typed here', (_k, by) => {
    expect(says(state(whole(), { posts: [runPost(at(15, 10), { Go: goLine(OLD, 1, 2, T1), ...by })], sessions: { [OLD]: 'gone' }, heard: { [OLD]: 'pause' } }))).toBe('starts nothing · paused');
  });

  it('an id in `heard` that nothing here has is named while something is still asked', () => {
    const typo = { [`${SELF}x`]: 'pause' };
    expect(state(cut(), { posts: mine, heard: typo }).notes).toEqual([`\`heard\` has an entry for ${SELF}x, which is no message or session here. Check the id`]);
    expect(state(cut(), { posts: mine, heard: { ...typo, [SELF]: 'nothing' } }).notes).toEqual([]);
    expect(state(cut(typedLine(9, at(16, 10), 'hmm')), { posts: mine, heard: { [SELF]: 'nothing', [OLD]: 'nothing', [id(2)]: 'go project' } }).notes).toEqual([`\`heard\` has an entry for ${OLD}, which is no message or session here. Check the id`]);
    expect(state(cut(typedLine(8, at(16, 5), 'not tonight'), typedLine(9, at(16, 10), 'hmm')), { posts: mine, heard: { [SELF]: 'nothing', [id(8)]: 'pause' } }).notes).toEqual([]);
  });

  it('an update from before the `Read to:` line took in all that was typed until it was posted', () => {
    const talk = [typedLine(3, at(16), 'not tonight', FIRST), typedLine(4, at(16, 5), 'go 7'), typedLine(5, at(16, 20), 'hold on')];
    const before = [runPost(at(16, 10), { 'Read to': undefined })];
    expect(says(state(talk, { posts: before }))).toBe('starts nothing · asks about "hold on"');
    expect(says(state([saidLine(50, at(16), 'Reading the page.', FIRST)], { posts: [runPost(at(16, 10), { Dispatcher: OLD, 'Read to': undefined })], sessions: { [OLD]: 'gone' } }))).toBe('starts nothing · asks for lost words');
  });
});

describe('what starts work is dated by the platform, in a record that begins in the middle', () => {
  const again = (words: string) => [shortenedLine(at(16)), queuedLine(3, at(17), words)];
  const run = (lines: string[], over: Partial<StateInput> = {}) => state(lines, { posts: [], heard: { [SELF]: 'nothing' }, ...over });

  it('a pick is asked for before anything starts or any update goes out, and then has its own time', () => {
    const s = run(again('go 7'));
    expect(s.open).toEqual([`when "go 07" was typed: get_event · session_id ${SELF} · event_uuid ${id(3)}`]);
    expect(says(s)).toBe('starts nothing · asks when it was typed');
    const read = run([...again('go 7'), ...readLines(SELF, webEvent(3, at(14), 'go 7'))]);
    expect([says(read), read.picks.get('07')]).toEqual(['starts 07', at(14)]);
  });

  it('so is a take over', () => {
    const over = { posts: [runPost(at(15), { Dispatcher: OLD })], sessions: { [OLD]: 'working' as const }, heard: { [SELF]: 'nothing', [OLD]: 'nothing' } };
    expect(run(again('take over'), over).open).toEqual([`when "take over" was typed: get_event · session_id ${SELF} · event_uuid ${id(3)}`]);
    expect(says(run([...again('take over'), ...readLines(SELF, webEvent(3, at(14), 'take over'))], over))).toBe('there runs it');
  });

  it('one the platform does not have is typed again, not asked for forever', () => {
    const none = [...again('go 7'), ...notFoundLines(SELF, 3)];
    expect(run(none).open).toEqual([`when "go 07" was typed: the platform has no message ${id(3)}. Say "nothing" for it in \`heard\`, and ask for those words again`]);
    expect(says(run(none, { heard: { [SELF]: 'nothing', [id(3)]: 'nothing' } }))).toBe('starts nothing');
  });

  it('a stop needs no such read, and neither does a pick an update carries or a whole record holds', () => {
    expect(run(again('pause')).open).toEqual([]);
    expect(run([shortenedLine(at(16))], { posts: [runPost(at(16, 30), { Queued: `PR-07 (${at(15)})` })] }).open).toEqual([]);
    expect(run([typedLine(3, at(16), 'go 7', FIRST), queuedLine(3, at(17), 'go 7')])).toMatchObject({ open: [], picks: new Map([['07', at(16)]]) });
  });
});

// POSTED MEANS SETTLED, told as stories: what was typed, posted and restarted, in order and ten
// minutes apart, in one chat or two; then what the last run says. The helper keeps what really
// happens. Each chat writes its record. The platform keeps its own copy of every message, dated
// twenty seconds later. An update is what a run prints once it has made the reads it asks for, and
// none goes out while it asks for anything else. A new machine is given the record from the last
// shortening on, the last typed message again under its own time, and nothing that was in `heard`.
type Chat = { id: string; lines: string[]; from: number; heard: Heard; ids: Map<string, string>; last?: [number, string] };
function tell(story: string): string {
  let clock = Date.parse(at(14));
  let n = 100;
  let told = '';
  const now = (seconds = 0) => new Date(clock + seconds * 1000).toISOString().replace('.000Z', 'Z');
  const platform = new Map<string, RawEvent>();
  const posts: Post[] = [];
  const started = new Map<string, string>();
  const chat = (session: string): Chat => ({ id: session, lines: [saidLine(++n, now(), 'Reading the page.', FIRST)], from: 0, heard: {}, ids: new Map() });
  const chats: Record<string, Chat> = { here: chat(SELF), there: chat(OLD) };
  const run = (c: Chat): GoState => {
    for (let round = 0; round < 5; round++) {
      const s = state(c.lines, { now: now(), self: c.id, posts, heard: c.heard, sessions: { [SELF]: 'working', [OLD]: 'working' }, launchedAt: (r) => started.get(r) });
      const reads = [...s.reads, ...s.open].flatMap((x) => /get_event · session_id (\S+) · event_uuid (\S+)$/.exec(x)?.slice(1).join(' ') ?? []);
      if (!reads.length) return s;
      for (const key of reads) c.lines.push(...readLines(key.split(' ')[0], platform.get(key)!));
    }
    throw new Error('it asks for the same read again and again');
  };
  const steps: [RegExp, (c: Chat, words: string, means: string) => void][] = [
    [/^prints the list$/, (c) => {
      c.lines.push(saidLine(++n, now(), LIST));
      platform.set(`${c.id} ${id(n)}`, saidEvent(n, now(), LIST));
    }],
    [/^types "(.+)"$/, (c, words) => {
      c.lines.push(typedLine(++n, now(), words));
      platform.set(`${c.id} ${id(n)}`, webEvent(n, now(20), words, c.id));
      c.last = [n, words];
      c.ids.set(words, id(n));
    }],
    [/^hears "(.+)" as "(.+)"$/, (c, words, means) => void (c.heard[c.ids.get(words)!] = means)],
    [/^hears the lost words as "(.+)"$/, (c, means) => void Object.assign(c.heard, { [SELF]: means, [OLD]: means })],
    [/^starts (.+)$/, (_c, row) => void started.set(row, now())],
    [/^waits (\d+) hours$/, (_c, hours) => void (clock += Number(hours) * 3600_000)],
    [/^is shortened$/, (c) => void (c.from = c.lines.push(shortenedLine(now())) - 1)],
    [/^gets a new machine$/, (c) => {
      c.lines = [...c.lines.slice(c.from), ...(c.last ? [queuedLine(c.last[0], now(1), c.last[1])] : [])];
      c.from = 0;
      c.heard = {};
    }],
    [/^posts$/, (c) => {
      const s = run(c);
      if (s.open.length) throw new Error(`no update may go out yet: ${s.open.join('; ')}`);
      posts.unshift(posted(now(60), s, c.id));
    }],
    [/^runs$/, (c) => void (told = says(run(c), now(), started))],
  ];
  for (const line of story.trim().split('\n')) {
    const [, who, what] = /^\s*(here|there): (.+)$/.exec(line)!;
    for (const step of what.split(' · ')) {
      clock += 10 * 60_000;
      const [does, m] = steps.map(([re, act]) => [act, re.exec(step)] as const).find(([, x]) => x)!;
      does(chats[who], m![1], m![2]);
    }
  }
  return told;
}

describe('what a new machine does to a project', () => {
  it.each<[string, string, string]>([
    ['the go, and a row left out of it, come back from the updates', `
      here: prints the list · types "go project" · types "skip 07" · is shortened · posts · gets a new machine · runs`,
    'starts 01, 02, 03 + 04 · left out 07'],
    ['a pause stands, on one new machine and the next', `
      here: prints the list · types "go project" · types "pause" · is shortened · posts · gets a new machine · posts · gets a new machine · runs`,
    'starts nothing · paused'],
    ['a pause a newer go ended does not come back', `
      here: is shortened · prints the list · types "pause" · posts · types "go project" · posts · gets a new machine · posts · gets a new machine · runs`,
    ALL],
    ['nor one that a newer go in another chat ended', `
      here: prints the list · types "go project" · types "pause" · posts
      there: types "take over" · hears the lost words as "nothing" · prints the list · types "go project" · posts
      here: is shortened · gets a new machine · types "take over" · hears the lost words as "nothing" · posts · runs`,
    ALL],
    ['nor does a row stay out once a newer word in another chat asked for it', `
      here: types "skip 07" · posts
      there: types "take over" · hears the lost words as "nothing" · types "go 07" · posts
      here: is shortened · gets a new machine · types "take over" · hears the lost words as "nothing" · posts · runs`,
    'starts 07'],
    ['a row picked, posted and started does not start again', `
      here: types "go 07" · is shortened · posts · starts 07 · gets a new machine · posts · gets a new machine · runs`,
    'starts nothing'],
    ['nor does one started before any update said so', `
      here: posts · types "go 07" · starts 07 · is shortened · gets a new machine · hears the lost words as "nothing" · posts · runs`,
    'starts nothing'],
    ['a row picked that still waits does start', `
      here: posts · types "go 07" · is shortened · gets a new machine · hears the lost words as "nothing" · posts · gets a new machine · runs`,
    'starts 07'],
    ['but not in the night, on a word from the morning', `
      here: posts · types "go 07" · waits 14 hours · is shortened · gets a new machine · hears the lost words as "nothing" · runs`,
    'starts nothing · holds 07 for the night'],
    ['nor off the Done means path, three hours on', `
      here: posts · types "go 09" · waits 3 hours · is shortened · gets a new machine · hears the lost words as "nothing" · runs`,
    'starts nothing'],
    ['an old "take over" does not take back a project handed on since', `
      there: posts
      here: types "take over" · hears the lost words as "nothing" · posts
      there: types "take over" · hears the lost words as "nothing" · posts
      here: is shortened · gets a new machine · runs`,
    'there runs it'],
    ['nor does one that no update ever took in', `
      there: posts
      here: types "take over"
      there: posts
      here: is shortened · gets a new machine · runs`,
    'there runs it'],
    ['a sentence heard as a pause is still one, and is not asked about again', `
      here: prints the list · types "go project" · types "not tonight" · hears "not tonight" as "pause" · is shortened · posts · gets a new machine · posts · gets a new machine · runs`,
    'starts nothing · paused'],
    ['one heard as nothing is not asked about again either', `
      here: prints the list · types "go project" · types "how is 03 doing?" · hears "how is 03 doing?" as "nothing" · is shortened · posts · gets a new machine · runs`,
    ALL],
    ['words no update took in are asked for', `
      here: prints the list · types "go project" · posts · types "skip 07" · types "merge 1819" · is shortened · gets a new machine · runs`,
    'starts nothing · asks for lost words'],
    ['and what they stopped stays stopped, a row that had started before them too', `
      here: prints the list · types "go project" · posts · starts 07 · types "skip 07" · types "merge 1819" · is shortened · gets a new machine · hears the lost words as "skip 07" · posts · gets a new machine · runs`,
    'starts 01, 02, 03 + 04 · left out 07'],
    ['a row picked after a pause that was lost does start', `
      here: types "pause" · types "go 07" · is shortened · gets a new machine · hears the lost words as "pause" · runs`,
    'starts 07 · paused'],
    ['a go that no update took in has lost its list, and starts nothing', `
      here: posts · prints the list · types "go project" · is shortened · gets a new machine · hears the lost words as "nothing" · runs`,
    'starts nothing'],
    ['a session that was never shortened comes back whole, and nothing is asked', `
      here: prints the list · types "go project" · types "go 07" · starts 07 · gets a new machine · gets a new machine · runs`,
    'starts 01, 02, 03 + 04'],
  ])('%s', (_name, story, want) => {
    expect(tell(story)).toBe(want);
  });
});

describe('what it covers', () => {
  const YOU = { by: 'you', why: 'it was not on the list your go answered' };
  const changed = { by: 'you', why: 'its title changed since your go (it read "The share sheet takes a link")' };
  it.each<[string, { id: string; what: string }, object | undefined]>([
    ['a row on the list', { id: '02', what: 'The share sheet takes a link' }, undefined],
    ['one whose title gained words at the end', { id: '02', what: 'The share sheet takes a **link**, video links too' }, undefined],
    ['one added later', { id: '09', what: 'The share sheet takes a link' }, YOU],
    ['one bundled with a row added later', { id: '02 + 09', what: 'The share sheet takes a link' }, YOU],
    ['one that became something else', { id: '02', what: 'Delete every link' }, changed],
    ['one with words put in front', { id: '02', what: 'Delete: the share sheet takes a link' }, changed],
    ['one that changed further along', { id: '02', what: 'The share sheet is deleted' }, changed],
  ])('%s', (_k, row, why) => {
    expect(whyNotCovered(LIVE, row)).toEqual(why);
  });

  it('a title with no words in it covers nothing', () => {
    for (const what of ['…', '**…**', '`']) expect(whyNotCovered({ ...LIVE, rows: [{ row: '02', what }] }, { id: '02', what: 'Delete every link' })?.by).toBe('you');
  });

  it('a clipped title still matches the whole one', () => {
    const what = `The share sheet takes a link ${'and more '.repeat(20)}`;
    const long = readOffer(listOf({ rows: [{ row: '02', what }] }))!;
    expect(long.rows[0].what.endsWith('…')).toBe(true);
    expect(whyNotCovered({ ...LIVE, rows: long.rows }, { id: '02', what })).toBeUndefined();
  });
});

const launch = (row: string, when: string, session: string, over: Partial<Launch> = {}): Launch => ({ project: 'Links', row, issue: `CUL-${row}`, session, branch: `claude/links-pr${row}-12241600`, at: when, how: 'go', ...over });
const pr = (row: string, how: PrFact['state'], over: Partial<PrFact> = {}): PrFact => ({ number: 100 + Number(row), title: `Links: x PR-${row}`, state: how, headRef: `claude/links-pr${row}-12241600`, createdAt: T1, ...over });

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
    ['crashed twice', [second, first], { sessions: { s1: 'failed', s2: 'failed' } }, { by: 'you', why: 'started 2 times under this go, and neither session finished' }],
    ['ended saying nothing, and then crashed', [second, first], { sessions: { s1: 'completed', s2: 'failed' } }, { by: 'you', why: 'started 2 times under this go, and neither session finished' }],
    ['crashed before the go, and once under it', [second, early], { sessions: { s1: 'failed', s2: 'failed' } }, undefined],
    ['crashed before the go, and ended saying nothing under it', [second, early], { sessions: { s1: 'failed', s2: 'completed' } }, you('s2 ended with no PR and no word')],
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
  const none = { stop: [], read: [], note: [] };
  const plan = calm().plan;
  const since = (over: Partial<PauseInput['state']>, rest: Partial<PauseInput> = {}) => calm({ ...rest, state: { ...calm().state, ...over } });

  it('nothing, on a calm run', () => {
    expect(pausesOf(calm())).toEqual(none);
  });

  it('the PM\'s pause, until a newer go, and the line says what ends it', () => {
    expect(pausesOf(since({ pausedAt: at(16) }))).toEqual({ ...none, paused: `you paused it (${at(16)}); "go project" starts it again, and "go" and its number one row` });
    // Nobody is told to type a go where none can count.
    expect(pausesOf(since({ pausedAt: at(16) }, { noGo: true }))).toEqual({ ...none, paused: `you paused it (${at(16)}); "go" and its number starts one row` });
    expect(pausesOf(since({ pausedAt: T0 }))).toEqual(none);
  });

  it.each<[string, PauseInput, string]>([
    ['a fact nobody could read', calm({ plan: { ...plan, unread: ['what these sessions are doing: s1'] } }), 'what these sessions are doing: s1'],
    ['a message nobody understood', since({ holds: ['"hold on" (16:00): not read'] }), '"hold on" (16:00): not read'],
    ['one that both of them name, once', since({ holds: ['the page'] }, { plan: { ...plan, unread: ['the page'] } }), 'the page'],
    ['main', calm({ mainRuns: undefined }), "main's newest finished CI run (the `mainRuns` fact)"],
    ['main, with no run yet', calm({ mainRuns: [] }), "main's newest finished CI run (the `mainRuns` fact)"],
  ])('%s: not read, so nothing starts yet', (_k, input, line) => {
    expect(pausesOf(input)).toEqual({ ...none, read: [line] });
  });

  // With no go, a row the PM picked still starts by itself, and once none of this was said for it.
  it('counts for a picked row with no go, and for nothing when no row could start by itself', () => {
    const bad: Partial<PauseInput> = { mainRuns: [mainRun('failure', at(16))], launches: [launch('01', at(16), 's1')], sessions: { s1: 'blocked' }, needsAction: { s1: 'Approve or deny Bash' } };
    // The PM is about to be asked for the go, and it would start nothing.
    const note = ['main is broken: its newest finished CI run says failure at bbbbbbbbb. A go would start nothing before that is fixed: say so with the offer'];
    const picked = pausesOf(calm({ ...bad, state: { since: at(15, 30), pausedAt: at(15), holds: [] } }));
    expect([picked.paused, picked.stop.length]).toEqual([expect.stringMatching(/^you paused it/), 2]);
    expect(pausesOf(calm({ ...bad, plan: { ...plan, unread: ['the page'] }, state: { pausedAt: at(15), holds: [] } }))).toEqual({ ...none, paused: picked.paused, read: ['the page'], note });
    for (const mainRuns of [[mainRun('success', at(16))], [], undefined]) expect(pausesOf(calm({ mainRuns, state: { holds: [] } }))).toEqual(none);
  });

  it('a broken main: the newest run that finished decides, and a cancelled one did not finish', () => {
    const after = (...mainRuns: MainRun[]) => pausesOf(calm({ mainRuns }));
    const broken = { ...none, stop: ['main is broken: its newest finished CI run says failure at bbbbbbbbb'] };
    expect(after(mainRun('success', at(14)), mainRun('failure', at(15)))).toEqual(broken);
    expect(after(mainRun('failure', at(14)), mainRun('success', at(15)))).toEqual(none);
    expect(after(mainRun('failure', at(14)), mainRun('cancelled', at(15)), mainRun(null, at(16), { status: 'in_progress' }))).toEqual(broken);
    for (const nothing of ['cancelled', 'skipped']) expect(after(mainRun('success', at(14)), mainRun(nothing, at(15)))).toEqual(none);
    // The order GitHub returned them in never decides, and neither does a longer time stamp.
    expect(after(mainRun('success', '2026-12-24T15:00:00.000Z'), mainRun('failure', '2026-12-24T15:00:01Z'))).toEqual(broken);
  });

  describe('main has more than one workflow', () => {
    const CI = { path: '.github/workflows/ci.yml' };
    const SIM = { path: '.github/workflows/sim-smoke.yml', html_url: 'https://github.com/x/y/actions/runs/9' };
    const NOTE = 'the simulator run on main says failure at bbbbbbbbb (https://github.com/x/y/actions/runs/9). It holds nothing; read it, and file what it found if nobody has';
    it.each<[string, MainRun[], object]>([
      ['a red simulator run holds nothing, and is said', [mainRun('success', at(14), CI), mainRun('failure', at(15), SIM)], { ...none, note: [NOTE] }],
      ['a green one, or one that never ran out', [mainRun('success', at(14), CI), mainRun('failure', at(13), SIM), mainRun('success', at(15), SIM), mainRun('cancelled', at(16), SIM)], none],
      ['another workflow says nothing', [mainRun('success', at(14), CI), mainRun('failure', at(15), { path: '.github/workflows/clock-skew.yml' })], none],
      ['a green simulator run is not CI', [mainRun('success', at(15), SIM)], { ...none, read: ["main's newest finished CI run (the `mainRuns` fact)"] }],
      ['a red CI run stops it, whatever ran since', [mainRun('failure', at(14), CI), mainRun('success', at(15), SIM)], { ...none, stop: ['main is broken: its newest finished CI run says failure at bbbbbbbbb'] }],
    ])('%s', (_k, mainRuns, want) => {
      expect(pausesOf(calm({ mainRuns }))).toEqual(want);
    });
  });

  it('two sessions in a row that ended with nothing', () => {
    const two: Partial<PauseInput> = { launches: [launch('01', at(15, 10), 's1'), launch('02', at(16), 's2')], sessions: { s1: 'failed', s2: 'completed' }, needsAction: { s1: null, s2: null, s3: null } };
    const third = launch('07', at(16, 30), 's3');
    const stop = (over: Partial<PauseInput> = {}) => pausesOf(calm({ ...two, wakes: [], ...over }));
    // Nothing new starts while it stands, so the line itself says what ends it.
    const dead = (rows: string) => ({ ...none, stop: [`two sessions in a row ended with nothing: ${rows}; "go project" starts it again, and "go" and its number one row`] });
    const stopped = dead('PR-02 (s2), PR-01 (s1)');
    expect(stop()).toEqual(stopped);
    expect(stop({ sessions: { s1: 'gone', s2: 'gone' } })).toEqual(stopped);
    expect(stop({ launches: [launch('01', at(15, 10), 's1'), launch('01', at(16), 's2')] })).toEqual(dead('PR-01 (s2), PR-01 (s1)'));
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
    // Another project's, or from before this go, is not this row's story. With no go it counts from the pick.
    expect(stop({ launches: [two.launches![1], launch('01', at(15, 10), 's1', { project: 'Record' })] })).toEqual(none);
    expect(stop({ launches: [two.launches![1], launch('01', at(14), 's1')] })).toEqual(none);
    expect(stop({ state: { since: at(15, 30), holds: [] } })).toEqual(none);
  });

  describe('a session that waits', () => {
    const one: Partial<PauseInput> = { launches: [launch('01', at(16), 's1')], sessions: { s1: 'blocked' }, titles: { s1: 'Links PR-01' } };
    const FROZEN = 'a session is frozen: PR-01 — a permission prompt: "Approve or deny Bash" in "Links PR-01" (s1); open that session and answer it';
    const two = (first: string | null, second: string | null): Partial<PauseInput> => ({ launches: [...one.launches!, launch('02', at(16, 30), 's2')], sessions: { s1: 'blocked', s2: 'blocked' }, titles: one.titles, needsAction: { s1: first, s2: second } });
    const unasked = 'whether these sessions sit on a prompt: s1 (get_session, into `needsAction`)';
    it.each<[string, Partial<PauseInput>, object]>([
      ['on a permission prompt stops the project', { ...one, needsAction: { s1: 'Approve or deny Bash' } }, { ...none, stop: [FROZEN] }],
      ['so does one from before the go', { ...one, launches: [launch('01', at(14), 's1')], needsAction: { s1: 'Approve or deny Bash' } }, { ...none, stop: [FROZEN] }],
      ['and one behind a newer one that only asks something', two('Approve or deny Bash', 'Pick a color'), { ...none, stop: [FROZEN] }],
      ['on a question stops nothing, whatever it asks to approve', { ...one, needsAction: { s1: 'Do you approve the one-line edit to the spec?' } }, none],
      ['on nothing it says stops nothing', { ...one, needsAction: { s1: null } }, none],
      ['that nobody asked is a read', { ...one, needsAction: undefined }, { ...none, read: [unasked] }],
      ['so is one whose state nobody read', { ...one, sessions: {} }, { ...none, read: [unasked] }],
      ['whose row landed is not asked about, nor waited for', { ...one, prs: [pr('01', 'merged')], needsAction: { s1: 'Approve or deny Bash' } }, none],
    ])('%s', (_k, over, want) => {
      expect(pausesOf(calm(over))).toEqual(want);
    });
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

describe('what starts now', () => {
  const NIGHT = '2026-12-25T05:00:00Z'; // 11 PM in Chicago
  const FREE = { stop: [], read: [], note: [] };
  // PR-01 is only on the go. PR-07 was picked just now, PR-02 three hours ago.
  const starts = (pauses: Partial<ReturnType<typeof pausesOf>>, now = NOW, pausedAt?: string) => {
    const ago = (hours: number) => new Date(Date.parse(now) - hours * 3600_000).toISOString();
    return startsNow({ launch: ['01', '02', '07'], state: { go: { ...LIVE, at: at(13) }, pausedAt, picks: new Map([['07', ago(1)], ['02', ago(3)]]) }, pauses: { ...FREE, ...pauses }, now });
  };
  it.each<[string, object, object]>([
    ['every ready row, by day', starts({}), { now: ['01', '02', '07'], held: [], night: [] }],
    ['by night, only the one just picked', starts({}, NIGHT), { now: ['07'], held: [], night: ['01', '02'] }],
    ['over a stop too: they asked for it by name', starts({ stop: ['main is broken'] }), { now: ['07'], held: ['01', '02'], night: [] }],
    ['nothing over a fact or a message nobody read', starts({ read: ['the page'] }), { now: [], held: ['01', '02', '07'], night: [] }],
    ['nothing over a pause newer than the picks', starts({ paused: 'x' }, NOW, at(17, 30)), { now: [], held: ['01', '02', '07'], night: [] }],
    ['under an older pause, the rows picked since', starts({ paused: 'x' }, NOW, at(14)), { now: ['02', '07'], held: ['01'], night: [] }],
    ['a pause older than the go is over', starts({}, NOW, at(12)), { now: ['01', '02', '07'], held: [], night: [] }],
  ])('%s', (_k, got, want) => {
    expect(got).toEqual(want);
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

  // At one shared 07:30 two dispatchers counted the same free slots and started seven. A minute
  // worked out from the name alone still gave four real projects the same one.
  it('what the night held starts at a minute each live project has to itself, from 07:30 to 07:59', () => {
    const live = Array.from({ length: 30 }, (_, i) => `Project ${i}`);
    const minutes = live.map((alias) => morningOf(alias, live));
    expect(new Set(minutes).size).toBe(30);
    for (const m of minutes) expect(m).toMatch(/^07:[345]\d$/);
    // Each works it out alone, so neither the order of the list nor its own absence from it counts.
    expect(morningOf('Project 7', [...live].reverse())).toBe(morningOf('Project 7', live));
    expect(morningOf('Links', ['Record', 'Weight'])).toBe('07:30');
    expect(morningOf('Weight', ['Record', 'Record', 'Weight'])).toBe('07:31');
  });
});
