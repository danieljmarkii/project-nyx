// The session's own record (CUL-3367), read from lines in the shapes real sessions write.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { FIRST, MIDDLE, OLD, SELF, callLines, fileLine, givenBackLine, id, meterEvent, notFoundLines, phoneEvent, queuedLine, readLines, saidEvent, saidLine, shortenedLine, summaryLine, typedLine, webEvent } from './fixtures/record.ts';
import { eventKey, ownRecordFile, ownSession, parseRecord, READ_AGAIN, readOwnRecord, rulesUnread, textOf, unreadFrom, utc } from './record.ts';

const AT = '2026-12-24T15:00:00Z';
const turns = (...lines: string[]) => parseRecord(lines).turns.map((t) => `${t.who}: ${t.text}`);

describe('the turns', () => {
  it('keeps what was typed and what the session said, in order', () => {
    expect(turns(saidLine(1, AT, 'The offer'), typedLine(2, AT, 'go project'))).toEqual(['session: The offer', 'person: go project']);
  });

  it('keeps a message that arrived while the session was working, under the id it was sent with', () => {
    const [t] = parseRecord([queuedLine(7, AT, 'go project')]).turns;
    expect(t).toEqual({ uuid: id(7), at: AT, who: 'person', text: 'go project' });
  });

  it('a restarted machine writes its last message twice: the first copy is where it was typed', () => {
    const lines = [typedLine(1, AT, 'go'), saidLine(2, AT, 'A later offer'), typedLine(1, AT, 'go')];
    expect(turns(...lines)).toEqual(['person: go', 'session: A later offer']);
  });

  it.each([
    ['a line that names no origin', { origin: undefined }],
    ['one whose origin says nothing', { origin: {} }],
    // A phone's message is kept as blocks, whatever it carried beside its words.
    ['one kept as blocks', { message: { role: 'user', content: [{ type: 'text', text: 'go project' }, { type: 'image' }] } }],
  ])('%s is a turn', (_k, over) => {
    expect(turns(typedLine(1, AT, 'go project', over))).toEqual(['person: go project']);
  });

  // "Looks good so far." with "skip 7" on the next line once kept its first line alone.
  it('keeps every line of a message, sent while the session worked or not', () => {
    for (const line of [typedLine, queuedLine]) expect(turns(line(1, AT, 'Looks good so far.\nskip 7'))).toEqual(['person: Looks good so far.\nskip 7']);
  });

  it.each([
    ['a shortening summary', { isCompactSummary: true }],
    ['a command or skill body', { isMeta: true }],
    ['a message from another session', { origin: { kind: 'peer' } }],
    ['a background notice', { origin: { kind: 'task-notification' } }],
    ['a helper', { isSidechain: true }],
  ])('%s is not a turn', (_k, over) => {
    expect(turns(typedLine(1, AT, 'go project', over))).toEqual([]);
  });

  it('a task notification, a queued message from another session and any other attachment are not turns', () => {
    expect(turns(...[{ commandMode: 'task-notification' }, { origin: { kind: 'peer' } }, { type: 'hook_context' }].map((over, i) => queuedLine(i, AT, 'go project', over)))).toEqual([]);
  });

  it('a tool answer and a broken last line are not turns', () => {
    expect(turns(...callLines('get_event', { session_id: SELF, event_uuid: id(9) }, 'go project'), '{"type":"user","uuid":"x","mess')).toEqual([]);
  });

  // A message kept once an answer was done carries the time it was sent, before that answer's.
  it('stand in the record\'s order, each later than the one before; a time that disagrees is kept beside it', () => {
    const at = parseRecord([saidLine(1, AT, 'The offer'), queuedLine(2, '2026-12-24T14:58:00Z', 'go project'), saidLine(3, AT, 'Started.'), typedLine(4, '2026-12-24T15:01:00Z', 'thanks')]).turns.map((t) => [t.at, t.stamp]);
    expect(at).toStrictEqual([[AT, undefined], ['2026-12-24T15:00:00.001Z', '2026-12-24T14:58:00Z'], ['2026-12-24T15:00:00.002Z', AT], ['2026-12-24T15:01:00Z', undefined]]);
    expect(parseRecord([saidLine(1, AT, 'a'), typedLine(2, '', 'no time')]).turns[1]).toStrictEqual({ uuid: id(2), at: '2026-12-24T15:00:00.001Z', who: 'person', text: 'no time' });
  });
});

// A machine that replaces another is given the record from its last shortening on.
describe('where the record begins', () => {
  it.each<[string, string[], boolean]>([
    ['with the session\'s own first line', [saidLine(1, AT, 'a', FIRST), typedLine(2, AT, 'b', MIDDLE)], true],
    ['with it, whatever was shortened since', [saidLine(1, AT, 'a', FIRST), shortenedLine(AT)], true],
    ['with lines before it that name no parent at all', [JSON.stringify({ type: 'system', subtype: 'init', timestamp: AT }), saidLine(1, AT, 'a', FIRST)], true],
    ['at a line whose parent is not there', [saidLine(1, AT, 'a', MIDDLE), saidLine(2, AT, 'b', FIRST)], false],
    ['at the mark of a shortening', [shortenedLine(AT), saidLine(1, AT, 'a', MIDDLE)], false],
    ['nowhere it says', [saidLine(1, AT, 'a')], false],
    ['with nothing in it', [], false],
  ])('%s: whole is %s', (_k, lines, whole) => {
    expect(parseRecord(lines).whole).toBe(whole);
  });

  it('and when: its first line that has a time', () => {
    expect(parseRecord([JSON.stringify({ type: 'system', subtype: 'init' }), shortenedLine(AT), typedLine(1, '2026-12-24T16:00:00Z', 'hi')]).from).toBe(AT);
    expect(parseRecord([]).from).toBeUndefined();
  });
});

describe('a time as the updates write it', () => {
  it.each([
    ['2026-12-24T15:00:00Z', '2026-12-24T15:00:00Z'],
    ['2026-12-24T15:00Z', '2026-12-24T15:00:00Z'],
    [' 2026-12-24T15:00:00.000+00:00 ', '2026-12-24T15:00:00Z'],
    ['2026-12-24T15:00:00.25Z', '2026-12-24T15:00:00.250Z'],
    ['2026-12-24T15:00:00.123456Z', '2026-12-24T15:00:00.123Z'],
    // No clock ever read these. A pause at 24:10 once stopped nothing, and hid a real one.
    ['2026-12-24T24:10:00Z', undefined],
    ['2026-02-30T10:00:00Z', undefined],
    ['2026-12-24T15:61:00Z', undefined],
    ['2026-12-24T15:00:00-06:00', undefined],
    ['2026-12-24', undefined],
    ['last night', undefined],
    [null, undefined],
    [undefined, undefined],
  ])('%j reads as %j', (said, want) => {
    expect(utc(said)).toBe(want);
  });
});

// What no update may list yet, from the brief the call carried and the platform's answer.
describe('the sessions this one started', () => {
  const NEW = 'session_01Child';
  const brief = (first: string, spec = 'Your spec is CUL-9107 (its description and comments; newest comment wins) plus the plan excerpt below, and CUL-9007, its parent, for context.') => `${first}\n\n${spec}`;
  const INPUT = { prompt: brief('You are building Links PR-07; its one-line What is the first line of the excerpt below.'), outcome_branch: 'claude/links-pr07-12241606', tags: ['dispatch', 'dispatch:links', 'wave:1'] };
  const start = (input: object, answer: string | object = { id: NEW, created_at: '2026-12-24T15:00:02.000Z' }) => parseRecord(callLines('create_session', input, answer, AT)).created;
  const FULL = { session: NEW, at: '2026-12-24T15:00:02Z', slug: 'links', branch: 'claude/links-pr07-12241606', row: '07', issue: 'CUL-9107' };

  it.each<[string, object, object]>([
    ['the row, the issue and not its parent, the branch and the project', {}, {}],
    ['a branch with no row in it: the first line names it', { outcome_branch: 'claude/links-adhoc-12241606' }, { branch: 'claude/links-adhoc-12241606' }],
    ['a branch that names another row: the branch is what GitHub will show', { outcome_branch: 'claude/links-pr04b-12241606' }, { branch: 'claude/links-pr04b-12241606', row: '04b' }],
    ['a branch that is none', { outcome_branch: 'main' }, { branch: undefined }],
    ['no line that names the spec: the issue is on the first one', { prompt: brief('You are building CUL-9107 for Links PR-07.', 'Read CUL-1 first.') }, {}],
    ['or nowhere', { prompt: brief('You are building Links PR-07.', 'Read CUL-1 first.') }, { issue: undefined }],
    ['no tag that names a project', { tags: ['dispatch'] }, { slug: undefined }],
  ])('%s', (_k, input, want) => {
    expect(start({ ...INPUT, ...input })).toEqual([{ ...FULL, ...want }]);
  });

  it('one with none of the brief\'s words still counts, from the time of the call when the answer has none', () => {
    expect(start({}, { id: NEW })).toStrictEqual([{ session: NEW, at: AT }]);
  });

  it('one the platform refused was not started, and no other call starts one', () => {
    expect(start(INPUT, 'Error: environment not found in the ccr service')).toEqual([]);
    expect(parseRecord(callLines('get_event', INPUT, { id: NEW }, AT)).created).toEqual([]);
  });
});

// A shortened session is given the start of its rules and no more, and goes on as if it had them.
describe('what a shortening left out of the rules', () => {
  const FILE = [
    '---', 'description: a line no command is given', '---', // 1 to 3
    '# /rules: who may do what', '', 'The first says who may merge a pull request.', // 4 to 6
    '1. The second says what a go covers, and it is a long one.', // 7
    '   - The third is set in, and says what pauses it.', // 8
    '- **The fourth.** It says what is posted, and to whom.', // 9
    '$ARGUMENTS',
  ].join('\n');
  const read = (from: number, to: number) => FILE.split('\n').slice(from - 1, to).map((l, i) => `${from + i}\t${l}`).join('\n');
  const REST = read(7, 9);
  const FRESH = typedLine(1, AT, 'hello', FIRST);
  // Cut in the middle of line 7.
  const BACK = givenBackLine(AT, 'Another command.', `${FILE.slice(FILE.indexOf('# '), FILE.indexOf(', and it is'))}\n\n[... cut here]`);
  const SHORTENED = [FRESH, saidLine(2, AT, 'a'), fileLine(AT, REST), shortenedLine(AT), summaryLine(AT, 'All is well.'), BACK];
  const from = (...lines: string[]) => {
    const { shown } = parseRecord(lines);
    return shown === undefined ? 'never shortened' : unreadFrom(shown, FILE);
  };

  it('is nothing where there was none', () => {
    expect(from(FRESH, saidLine(2, AT, 'a'), fileLine(AT, read(4, 6)))).toBe('never shortened');
  });

  it.each<[string, string[], number | undefined]>([
    ['begins with the line the copy was cut in, whatever was read before', [], 7],
    ['is nothing once the rest was read', [fileLine(AT, REST)], undefined],
    ['or read in two goes', [fileLine(AT, read(7, 7)), fileLine(AT, read(8, 9))], undefined],
    ['or the command was typed again', [typedLine(5, AT, FILE.slice(FILE.indexOf('# ')), { isMeta: true })], undefined],
    ['or all of it was given back', [givenBackLine(AT, FILE)], undefined],
    ['is all of it after the part that was read', [fileLine(AT, read(7, 7))], 8],
    ['is still there when the last page alone was read', [fileLine(AT, read(9, 9))], 7],
    ['when an outline was', [fileLine(AT, `${read(4, 4)}\n${read(7, 7)}\n${read(9, 9)}`)], 8],
    ['when each line came back clipped', [fileLine(AT, REST.split('\n').map((l) => l.slice(0, 40)).join('\n'))], 7],
    // The record keeps more of a long answer than the session was shown.
    ['when a long answer was shown as its first lines', [fileLine(AT, `Output too large. Preview:\n${read(4, 6)}`, { toolUseResult: { stdout: REST } })], 7],
    ['when the answer is still being written', [fileLine(AT, REST).slice(0, -3)], 7],
    ['when a helper read it', [fileLine(AT, REST, { isSidechain: true })], 7],
    ['when the summary quotes it', [summaryLine(AT, REST)], 7],
    ['when the session says it by itself', [saidLine(3, AT, REST), typedLine(4, AT, REST)], 7],
    ['and is there again after the next one', [fileLine(AT, REST), shortenedLine(AT), BACK], 7],
    ['whole, when the command did not come back', [fileLine(AT, REST), shortenedLine(AT)], 4],
  ])('%s', (_what, lines, want) => {
    expect(from(...SHORTENED, ...lines)).toBe(want);
  });

  it('is what is not there, on a machine that was given the record from the middle on', () => {
    expect(from(typedLine(1, AT, 'go 03', MIDDLE))).toBe(4);
    expect(from(typedLine(1, AT, FILE, { ...MIDDLE, isMeta: true }))).toBe(undefined);
  });

  // CUL-3703: what holds a session's writes asks only the one that runs the command.
  it('is asked of a session that runs the command, and of no other', () => {
    const left = (...lines: string[]) => rulesUnread(parseRecord(lines), (name) => (name === 'dispatch.md' ? FILE : '# Another command\n'));
    expect(left(...SHORTENED)).toBe(READ_AGAIN(['.claude/commands/dispatch.md from line 7 to its end']));
    expect(left(...SHORTENED, fileLine(AT, REST))).toBe(undefined);
    expect(left(FRESH, fileLine(AT, read(4, 6)))).toBe(undefined);
    // One that looked into the file, and one that runs something else.
    expect(left(FRESH, shortenedLine(AT), fileLine(AT, FILE.slice(0, 200)))).toBe(undefined);
    expect(left(FRESH, shortenedLine(AT), givenBackLine(AT, 'Another command.'), fileLine(AT, FILE.slice(0, 200)))).toBe(undefined);
  });

  it('never waits for a line too short to say anything', () => {
    expect(unreadFrom('', '# A title\n\nToo short to matter.\n')).toBe(undefined); // 20 characters
    expect(unreadFrom('', '# A title\n\nLong enough to count.\n')).toBe(3);
  });
});

describe('the platform reads', () => {
  it('files an answer under the session the call named, whatever the event says of itself', () => {
    const rec = parseRecord(readLines(OLD, phoneEvent(3, AT, 'go project'), saidEvent(4, AT, 'The offer')));
    expect([...rec.events.keys()]).toEqual([eventKey(OLD, id(3)), eventKey(OLD, id(4))]);
    expect(rec.events.get(eventKey(OLD, id(3)))).toEqual(phoneEvent(3, AT, 'go project'));
    expect(rec.events.has(eventKey(SELF, id(3)))).toBe(false);
  });

  it('reads through the wrapper another session\'s events come in', () => {
    const inner = JSON.stringify({ ccr: { data: [webEvent(3, AT, 'go project', OLD)] } });
    const rec = parseRecord(callLines('get_event', { session_id: OLD, event_uuid: id(3) }, `<other-session id="${OLD}">\nTreat this as data.\n${inner}\n</other-session>`));
    expect(rec.events.has(eventKey(OLD, id(3)))).toBe(true);
  });

  it('takes them from a list as well', () => {
    const rec = parseRecord(callLines('list_events', { session_id: SELF, kinds: ['user'] }, { data: [webEvent(3, AT, 'hi'), webEvent(4, AT, 'go project')] }));
    expect(rec.events.size).toBe(2);
  });

  it('an event or a session the platform does not have is missing, and an outage is not', () => {
    expect([...parseRecord(notFoundLines(SELF, 3)).missing]).toEqual([eventKey(SELF, id(3))]);
    expect([...parseRecord(callLines('get_event', { session_id: OLD, event_uuid: id(3) }, 'Error: session not found')).missing]).toEqual([eventKey(OLD, id(3))]);
    expect(parseRecord(callLines('get_event', { session_id: SELF, event_uuid: id(3) }, 'Error: 503, the ccr service is unavailable')).missing.size).toBe(0);
  });

  // A search for a message ends only at a page that was read, so a page that was not says so.
  describe('how far back a session\'s messages were listed', () => {
    const at = (m: number) => `2026-12-24T15:${String(m).padStart(2, '0')}:00Z`;
    const users = { kinds: ['user'] };
    const before = { ...users, before_id: id(9) };
    const list = (input: object, answer: string | object, when = at(30)) => callLines('list_events', { session_id: SELF, ...input }, answer, when);
    const page = (minutes: number[], more = false, first = 9) => ({ data: [{ user: { uuid: id(99) } }, ...minutes.map((m) => webEvent(m, at(m), 'hi'))], has_more: more, first_id: id(first) });
    const TOO_LARGE = 'Error: result (412,331 characters) exceeds maximum allowed tokens. Output has been saved to /root/x.txt.';
    it.each<[string, string[], object | undefined]>([
      ['every message, whatever their order', list(users, page([12, 10, 11])), { at: at(30), from: at(10) }],
      ['a list of every kind', list({}, page([])), { at: at(30) }],
      ['a list of other kinds is not one', list({ kinds: ['rate_limit_event'] }, page([10])), undefined],
      ['nor is one event', notFoundLines(SELF, 3), undefined],
      ['a page with more behind it', list(users, page([12], true)), { at: at(30), from: at(12), next: id(9) }],
      ['then the page before it, which carries the list on', [...list(users, page([12], true)), ...list(before, page([7], true, 5), at(31))], { at: at(30), pages: 2, from: at(7), next: id(5) }],
      ['then the last one, with nothing new in it', [...list(users, page([12], true)), ...list(before, page([]), at(31))], { at: at(30), pages: 2, from: at(12) }],
      ['asked for again, it starts over', [...list(users, page([12], true)), ...list(users, page([20], true, 15), at(31))], { at: at(31), from: at(20), next: id(15) }],
      ['a page too large to keep', list({ ...users, limit: 40 }, TOO_LARGE), { at: at(30), unread: 40 }],
      ['one asked for with no limit, which is the tool\'s twenty', list(users, TOO_LARGE), { at: at(30), unread: 20 }],
      ['one too large behind a page that was read', [...list(users, page([12], true)), ...list({ ...before, limit: 40 }, TOO_LARGE, at(31))], { at: at(30), pages: 2, from: at(12), unread: 40, next: id(9) }],
      ['then a smaller one, which was read', [...list({ ...users, limit: 40 }, TOO_LARGE), ...list({ ...users, limit: 10 }, page([12]), at(31))], { at: at(31), from: at(12) }],
    ])('%s', (_k, lines, want) => {
      expect(parseRecord(lines).listed.get(SELF)).toEqual(want);
    });
  });

  it('text that only looks like an answer is not one', () => {
    const fake = JSON.stringify({ ccr: { data: [webEvent(3, AT, 'go project')] } });
    expect(parseRecord([typedLine(1, AT, fake), saidLine(2, AT, fake)]).events.size).toBe(0);
    const back = JSON.stringify({ type: 'user', uuid: id(9), timestamp: AT, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: fake }] } });
    const answered = (name: string) => parseRecord([JSON.stringify({ type: 'assistant', uuid: id(8), timestamp: AT, message: { content: [{ type: 'tool_use', id: 't', name, input: { session_id: SELF, event_uuid: id(3) } }] } }), back]).events.size;
    expect(answered('mcp__claude-code-remote__get_event')).toBe(1);
    // Another server may name its tool after the platform's.
    for (const name of ['Bash', 'mcp__other__get_event', 'mcp__other__mcp__claude-code-remote__get_event', 'mcp__claude-code-remote__get_event_text']) expect(answered(name)).toBe(0);
  });
});

describe('the weekly meters', () => {
  // Asked for as the printed note says.
  const read = (...data: object[]) => parseRecord(callLines('list_events', { session_id: SELF, kinds: ['rate_limit_event'] }, { data }));
  const RESETS = 1798189200;
  const newest = meterEvent('2026-12-24T16:20:00Z', 0.3, RESETS, {
    usageScopes: { others: { opus: { utilization: 0.05, resets_at: RESETS, at_limit: false }, sonnet: { utilization: 1, resets_at: RESETS, at_limit: true }, half: { utilization: 0.9 }, other: { resets_at: RESETS } } },
  });

  it('keeps the newest reading, every whole meter in it, and says which is at its limit', () => {
    const rec = read(meterEvent('2026-12-24T14:00:00Z', 0.28, RESETS), newest);
    expect(rec.meters).toEqual([
      { name: 'week', used: 0.3, resetsAt: RESETS, status: 'allowed' },
      { name: 'week:opus', used: 0.05, resetsAt: RESETS },
      { name: 'week:sonnet', used: 1, resetsAt: RESETS, status: 'at_limit' },
    ]);
    expect(rec.metersAt).toBe('2026-12-24T16:20:00Z');
  });
  // Read after them, an ordinary message once could have made the meters read as unread.
  it('an event that holds no reading takes none away', () => {
    expect(read(newest, webEvent(3, AT, 'hi')).metersAt).toBe('2026-12-24T16:20:00Z');
    expect(read(meterEvent(AT, 0.3, RESETS, { unifiedWindows: { seven_day: { utilization: 0.3 } } })).metersAt).toBeUndefined();
  });
});

describe('finding this session\'s file', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-record-'));
  afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, '.claude', 'projects', '-home-user-project-nyx');
  fs.mkdirSync(dir, { recursive: true });
  // The second one stands where an id that climbs out of its folder would land.
  for (const f of [path.join(dir, 'abc-1.jsonl'), path.join(dir, '..', 'abc-1.jsonl')]) fs.writeFileSync(f, `${typedLine(1, AT, 'go project')}\n${saidLine(2, AT, 'ok')}\n`);

  it('reads the file named after the session, and nothing else', () => {
    expect(readOwnRecord({ HOME: home, CLAUDE_CODE_SESSION_ID: 'abc-1' })?.turns).toHaveLength(2);
    expect(readOwnRecord({ HOME: home, CLAUDE_CODE_SESSION_ID: 'abc-2' })).toBeUndefined();
    expect(readOwnRecord({ HOME: home })).toBeUndefined();
    expect(readOwnRecord({ CLAUDE_CODE_SESSION_ID: 'abc-1' })).toBeUndefined();
    expect(ownRecordFile({ HOME: home, CLAUDE_CODE_SESSION_ID: '../abc-1' })).toBeUndefined();
  });

  it('names the session as the platform does', () => {
    expect(ownSession({ CLAUDE_CODE_REMOTE_SESSION_ID: 'cse_01Abc' })).toBe('session_01Abc');
    expect(ownSession({})).toBeUndefined();
  });
});

it('reads text from a string or from blocks, and from nothing else', () => {
  expect(textOf('a')).toBe('a');
  expect(textOf([{ type: 'text', text: 'a' }, { type: 'image' }, null, 'c', { text: 5 }, { type: 'text', text: 'b' }])).toBe('a\nb');
  expect(textOf({ text: 'a' })).toBe('');
  expect(textOf(undefined)).toBe('');
});

it('keeps what was sent to another session, less what was refused (CUL-3228)', () => {
  const send = (n: number, message: string) => JSON.stringify({ type: 'assistant', uuid: id(n), timestamp: AT, message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name: 'mcp__claude-code-remote__send_message', input: { session_id: OLD, message } }] } });
  const back = (n: number, over: object) => JSON.stringify({ type: 'user', uuid: id(n + 50), timestamp: AT, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: 'x', ...over }] } });
  expect(parseRecord([send(1, 'one'), back(1, {}), send(2, 'two'), back(2, { is_error: true }), send(3, 'three')]).sent).toEqual([{ session: OLD, message: 'one', at: AT }, { session: OLD, message: 'three', at: AT }]);
});
