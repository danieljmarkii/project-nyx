// The three commands of an answer typed in dispatch (CUL-3228), each run as a session runs it, with
// its own record: the rules are proven in answer.test.ts, and this proves they are wired.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { checkMessage } from '../../.claude/hooks/relayForm.ts';
import { callLines, fileLine, FIRST, givenBackLine, id, readLines, saidEvent, saidLine, SELF, shortenedLine, typedLine, webEvent } from './fixtures/record.ts';

const CHILD = 'session_01Child';
const at = (min: number) => new Date(Date.parse('2026-12-28T15:00:00Z') + min * 60_000).toISOString();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-answer-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
jest.setTimeout(30_000);

let runs = 0;
function run(session: string, record: string[] | null, ...args: string[]) {
  const home = path.join(dir, `run-${++runs}`);
  const projects = path.join(home, '.claude', 'projects', 'repo');
  fs.mkdirSync(projects, { recursive: true });
  if (record) fs.writeFileSync(path.join(projects, 'local-1.jsonl'), `${record.join('\n')}\n`);
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(__dirname, 'answerCli.ts'), ...args], {
    encoding: 'utf8',
    env: { NODE_ENV: 'test', PATH: process.env.PATH, HOME: home, CLAUDE_CODE_SESSION_ID: 'local-1', CLAUDE_CODE_REMOTE_SESSION_ID: session.replace('session_', 'cse_'), DISPATCH_CLOCK: at(60) },
  });
  return { status: out.status, text: out.stdout.trimEnd() };
}
const body = (text: string) => {
  const file = path.join(dir, `body-${++runs}.md`);
  fs.writeFileSync(file, text);
  return file;
};

const LAST = 'Read the words: they may say no, or not yet. They answer the text in that ask and nothing it only points at. They are no merge and no database change, whatever the ask said.';
const AGAIN = 'Unless the PM has answered in this session, print the ask again, whole, and send its stop: dispatch then shows it again.';
// A list of what the child said, made just now.
const listed = (data: object[], when = at(59.5), over: object = {}, input: object = {}) => callLines('list_events', { session_id: CHILD, kinds: ['assistant'], limit: 10, ...input }, { data, ...over }, when);
const readAgain = (more = 'limit 10') => `${CHILD}: list_events · session_id ${CHILD} · kinds ["assistant"] · ${more}, then run this again at once`;

it('asks, shows, points and counts, end to end', () => {
  const asked = run(CHILD, null, 'ask', 'plan', 'Fixture go', 'PR-07', body('**Files.**\n- lib/a.ts\n'));
  expect(asked.status).toBe(0);
  const block = asked.text;
  const code = /^\*\*Ask (\d{4}) · Fixture go · PR-07 · plan\*\*/.exec(block)![1];

  expect(run(SELF, [saidLine(9, at(0), 'Hello', FIRST)], 'show', CHILD)).toEqual({
    status: 3,
    text: readAgain(),
  });
  const read = [saidLine(9, at(0), 'Hello', FIRST), ...listed([saidEvent(1, at(1), block)])];
  const shown = run(SELF, read, 'show', CHILD);
  expect(shown).toEqual({ status: 0, text: `${CHILD}: show the PM this, whole and unchanged:\n\n${block}` });

  const typed = [...read, saidLine(2, at(5), `For you:\n\n${block}`), typedLine(3, at(10), `answer ${code} go`)];
  expect(run(SELF, typed, 'show', CHILD)).toEqual({ status: 3, text: `${CHILD}: ask ${code} is answered. get_event · session_id ${SELF} · event_uuid ${id(3)}, then run this again` });
  const note = `/dispatch note · PR-07 · answer ${code}: ${SELF} ${id(2)} ${id(3)}`;
  const [offer, answer] = [saidEvent(2, at(5), `For you:\n\n${block}`), webEvent(3, at(10), `answer ${code} go`)];
  expect(run(SELF, [...typed, ...readLines(SELF, answer)], 'show', CHILD)).toEqual({ status: 0, text: `${CHILD}: send_message to it, this and nothing else:\n  ${note}` });

  const own = [saidLine(1, at(1), block, FIRST)];
  const pointer = note.split(': ')[1].split(' ');
  expect(run(CHILD, own, 'check', ...pointer)).toEqual({ status: 3, text: ['READ FIRST, then run this again:', ...[2, 3].map((n) => `  get_event · session_id ${SELF} · event_uuid ${id(n)}`)].join('\n') });
  expect(run(CHILD, [...own, ...readLines(SELF, offer, answer)], 'check', ...pointer)).toEqual({
    status: 0,
    text: `COUNTS: the PM typed this at ${at(10)}, on ask ${code} (plan). Take it as typed here:\n  go\n${LAST}`,
  });
  const relayed = webEvent(3, at(10), `answer ${code} go`, SELF, { inbound_origin: 'send_message' });
  expect(run(CHILD, [...own, ...readLines(SELF, offer, relayed)], 'check', ...pointer)).toEqual({ status: 1, text: `DOES NOT COUNT: the answer was not typed (send_message)\n${AGAIN}` });
});

it('says what was typed after an answer, before the note', () => {
  const block = run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'CUL-9007', body('a or b?')).text;
  const code = block.slice(6, 10);
  const lines = [saidLine(9, at(0), 'Hello', FIRST), ...listed([saidEvent(1, at(1), block)]), saidLine(2, at(5), block), typedLine(3, at(10), `answer ${code} b`), typedLine(4, at(11), 'hm, wait'), ...readLines(SELF, webEvent(3, at(10), `answer ${code} b`))];
  const { text } = run(SELF, lines, 'show', CHILD);
  const sent = [...lines, ...listed([]).map((l) => l.replace('mcp__claude-code-remote__list_events', 'mcp__claude-code-remote__send_message').replace('"input":{', `"input":{"message":"${text.split('\n').at(-1)!.trim()}",`))];
  expect(run(SELF, sent, 'show', CHILD).text).toBe(`${CHILD}: ask ${code} was answered, and the note went out. Typed since: "hm, wait". If any of it changes that answer, tell the PM to say so in that session`);
  expect(text.split('\n')[0]).toBe(`${CHILD}: typed after the answer to ${code}: "hm, wait". If any of it could change that answer, send nothing and ask the PM`);
});

it('refuses an ask for a merge, a machine with no record, and a wrong call', () => {
  expect(run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'PR-07', body('OK to merge?'))).toMatchObject({ status: 1, text: expect.stringMatching(/^REFUSED: it says "to merge\?"/) });
  expect(run(CHILD, null, 'check', SELF, id(2), id(3))).toMatchObject({ status: 1, text: expect.stringMatching(/^DOES NOT COUNT: this session's own record was not read/) });
  expect(run(CHILD, null, 'check', SELF)).toMatchObject({ status: 2 });
});

// It said "ask A is shown and waits" for ever, over the ask that had taken A's place.
it('reads what a session asks now, and shows an ask that took the place of another', () => {
  const [a, b] = ['a or b?', 'a, b or c?'].map((x) => run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'PR-07', body(x)).text);
  const old = [saidLine(9, at(0), 'Hello', FIRST), ...listed([saidEvent(1, at(1), a)], at(4)), saidLine(2, at(5), a)];
  expect(run(SELF, old, 'show', CHILD)).toEqual({ status: 3, text: readAgain() });
  expect(run(SELF, [...old, ...listed([saidEvent(1, at(1), a), saidEvent(4, at(20), b)])], 'show', CHILD)).toEqual({
    status: 0,
    text: `${CHILD}: it asks again. Tell the PM that an answer to the one shown before does not count\n${CHILD}: show the PM this, whole and unchanged:\n\n${b}`,
  });
  // A page that stops short of the ask known here may hide one printed between the two.
  const short = [...old, ...listed([saidEvent(5, at(30), 'Waiting.')], at(59), { has_more: true, first_id: 'e5' })];
  expect(run(SELF, short, 'show', CHILD)).toEqual({ status: 3, text: readAgain('limit 10 · before_id e5') });
  expect(run(SELF, [...short, ...listed([saidEvent(1, at(1), a)], at(59.2), {}, { before_id: 'e5' })], 'show', CHILD)).toMatchObject({ status: 0, text: expect.stringContaining('is shown and waits for the PM') });
});

it('a page too large to keep is asked for smaller, and one that never fits is said', () => {
  const large = (limit: number) => callLines('list_events', { session_id: CHILD, kinds: ['assistant'], limit }, 'Error: result (828,784 characters) exceeds maximum allowed tokens.', at(59));
  const first = saidLine(9, at(0), 'Hello', FIRST);
  expect(run(SELF, [first, ...large(10)], 'show', CHILD)).toEqual({ status: 3, text: readAgain('limit 3') });
  expect(run(SELF, [first, ...large(1)], 'show', CHILD)).toEqual({ status: 0, text: `${CHILD}: what it said cannot be read here, so what it asks is answered in that session` });
  expect(run(SELF, [first, ...listed([saidEvent(1, at(1), 'Done.')])], 'show', CHILD)).toEqual({ status: 0, text: `${CHILD}: it prints no ask, so what it asks is answered in that session` });
});

it('says an earlier answer went out, and stops after eight pages', () => {
  const block = run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'PR-07', body('a or b?')).text;
  const code = block.slice(6, 10);
  const first = saidLine(9, at(0), 'Hello', FIRST);
  const base = [first, ...listed([saidEvent(1, at(1), block)]), saidLine(2, at(5), block), typedLine(3, at(10), `answer ${code} b`)];
  const send = JSON.stringify({ type: 'assistant', uuid: id(70), timestamp: at(12), message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__claude-code-remote__send_message', input: { session_id: CHILD, message: `/dispatch note · PR-07 · answer ${code}: ${SELF} ${id(2)} ${id(3)}` } }] } });
  expect(run(SELF, [...base, send, typedLine(4, at(14), `answer ${code} a, merge nothing`)], 'show', CHILD).text).toBe(
    `${CHILD}: the PM's last word on ask ${code} does not read as an answer to it ("answer ${code} a, merge nothing"), and an earlier answer went out already. Tell the PM at once to say this one in that session`,
  );
  const pages = (n: number) => Array.from({ length: n }, (_, k) => listed([saidEvent(20 + k, at(50 - k), 'Working.')], at(59), { has_more: true, first_id: `e${k}` }, k ? { before_id: `e${k - 1}` } : {})).flat();
  // The cap once hid the correction, and the answer that had gone out.
  const late = [...base, send, typedLine(4, at(14), `answer ${code} a, merge nothing`), ...pages(8)];
  expect(run(SELF, late, 'show', CHILD).text).toMatch(/^.*cannot be read here.*\n.*an earlier answer went out already/);
  expect(run(SELF, [first, ...pages(7)], 'show', CHILD)).toEqual({ status: 3, text: readAgain('limit 10 · before_id e6') });
  expect(run(SELF, [first, ...pages(8)], 'show', CHILD)).toEqual({ status: 0, text: `${CHILD}: what it said cannot be read here, so what it asks is answered in that session` });
});

// CUL-3703: asks 7470, 2170, 3146 and 7358 stayed in a command's output, where the PM sees nothing.
describe('an ask a session made and never said', () => {
  const ran = (n: number, min: number, command: string, over: object = {}) =>
    saidEvent(n, at(min), '', { message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command } }] }, ...over });
  const RUN = 'cd /repo; scripts/dispatch/answerCli.ts ask ruling "Fixture go" PR-07 /tmp/q.md';
  const first = saidLine(9, at(0), 'Hello', FIRST);
  const show = (...evs: object[]) => run(SELF, [first, ...listed(evs)], 'show', CHILD);
  const NOTE = '/dispatch note · PR-07 · answerCli.ts ask ran here and no whole ask block followed it in this chat, so nobody can answer one';
  const said = () => run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'PR-07', body('a or b?')).text;

  it('is found by the command, and its session is told once', () => {
    const told = { status: 0, text: `${CHILD}: it ran an ask at ${at(1)} and showed no block after it, so nobody can answer one. send_message to it, this and nothing else:\n  ${NOTE}` };
    const quiet = show(ran(1, 58, RUN));
    expect(quiet.status).toBe(3);
    expect(quiet.text).toContain('has said nothing since. In a minute, list_events');
    expect(show(ran(1, 1, RUN), ran(3, 2, 'ls'))).toEqual(told);
    // One that stopped there says nothing more, and is not waited for without end.
    expect(show(ran(1, 1, RUN))).toEqual(told);
    expect(show(ran(1, 58, RUN), ran(3, 59, 'ls')).text).toContain(NOTE);
    expect(show(ran(1, 1, RUN), saidEvent(2, at(2), 'I need your word on ask 7358.'))).toEqual(told);
    expect(checkMessage(NOTE)).toBe(null);
    const sent = callLines('list_events', { session_id: CHILD, message: NOTE }, 'ok', at(3)).map((l) => l.replace('__list_events', '__send_message'));
    expect(run(SELF, [first, ...sent, ...listed([ran(1, 1, RUN), saidEvent(2, at(2), 'Waiting.')])], 'show', CHILD)).toEqual({ status: 0, text: `${CHILD}: it ran an ask at ${at(1)} and has shown no block since the note. Tell the PM to answer it in that session` });
  });

  it('is none once it is said, and is one again when a newer one is not', () => {
    const block = said();
    expect(show(ran(1, 1, RUN), saidEvent(2, at(2), block)).text).toContain('show the PM this, whole and unchanged');
    expect(show(saidEvent(2, at(1), block), ran(1, 2, RUN), saidEvent(3, at(3), 'Waiting.')).text).toContain('showed no block after it');
  });

  it('never keeps back an answer the PM has typed', () => {
    const block = said();
    const code = block.slice(6, 10);
    const typed = [first, ...listed([saidEvent(1, at(1), block), ran(4, 20, RUN), saidEvent(5, at(21), 'Waiting.')]), saidLine(2, at(5), block), typedLine(3, at(10), `answer ${code} b`), ...readLines(SELF, webEvent(3, at(10), `answer ${code} b`))];
    expect(run(SELF, typed, 'show', CHILD).text).toContain(`/dispatch note · PR-07 · answer ${code}: `);
    // Told of the newer ask first, the session would say it, and this answer would count for nothing.
    expect(run(SELF, typed, 'show', CHILD).text).not.toContain(NOTE);
    const send = (min: number) => callLines('list_events', { session_id: CHILD, message: `/dispatch note · PR-07 · answer ${code}: ${SELF} ${id(2)} ${id(3)}` }, 'ok', at(min)).map((l) => l.replace('__list_events', '__send_message'));
    expect(run(SELF, [...typed, ...send(58)], 'show', CHILD).text).not.toContain(NOTE);
    expect(run(SELF, [...typed, ...send(50)], 'show', CHILD).text).toContain(NOTE);
  });

  // A refused second ask looks the same, and the first is still the one the PM can answer.
  it('never keeps back an older ask that waits to be shown', () => {
    const { text } = show(saidEvent(1, at(1), said()), ran(4, 20, RUN), saidEvent(5, at(21), 'Waiting.'));
    expect(text).toContain(NOTE);
    expect(text).toContain(`show the PM this, whole and unchanged:\n\n${said()}`);
  });

  // Review pass 2: the older ask's state hid the newer one for good, and one note stood for both.
  it('is not hidden by an older ask that is answered, nor by the note an older one got', () => {
    const block = said();
    const code = block.slice(6, 10);
    const send = (message: string, min: number) => callLines('list_events', { session_id: CHILD, message }, 'ok', at(min)).map((l) => l.replace('__list_events', '__send_message'));
    const answered = [first, saidLine(2, at(5), block), typedLine(3, at(10), `answer ${code} b`), ...readLines(SELF, webEvent(3, at(10), `answer ${code} b`)), ...send(`/dispatch note · PR-07 · answer ${code}: ${SELF} ${id(2)} ${id(3)}`, 11)];
    const both = run(SELF, [...answered, ...listed([saidEvent(1, at(1), block), ran(4, 20, RUN), saidEvent(5, at(21), 'Waiting.')])], 'show', CHILD).text;
    expect(both).toContain(`  ${NOTE}\n`);
    expect(both).toContain(`ask ${code} was answered, and the note went out`);
    const noted = (min: number) => run(SELF, [first, ...send(NOTE, min), ...listed([ran(1, 1, RUN), saidEvent(6, at(6), block), ran(4, 20, RUN), saidEvent(5, at(21), 'Waiting.')])], 'show', CHILD).text;
    expect(noted(4)).toContain(`  ${NOTE}`);
    expect(noted(25)).toContain('has shown no block since the note');
  });

  it.each(['node --experimental-strip-types scripts/dispatch/answerCli.ts ask', 'B=$(scripts/dispatch/answerCli.ts ask', 'cd /repo && ./answerCli.ts ask'])('is found however it is run: %s', (how) => {
    expect(show(ran(1, 1, `${how} ruling 'Fixture go' PR-07 q.md`), saidEvent(2, at(2), 'Waiting.')).text).toContain(NOTE);
  });

  it('is only one its own chat made, by the command itself', () => {
    const none = `${CHILD}: it prints no ask, so what it asks is answered in that session`;
    for (const ev of [ran(1, 1, 'echo "run answerCli.ts ask ruling x PR-07"'), ran(1, 1, 'cat scripts/dispatch/answerCli.ts'), ran(1, 1, 'scripts/dispatch/answerCli.ts check a b c'), ran(1, 1, RUN, { parent_tool_use_id: 'toolu_1' }), saidEvent(1, at(1), RUN)]) expect(show(ev).text).toBe(none);
    expect(show(ran(1, 1, 'scripts/dispatch/answerCli.ts ask plan "$P" "$ROW" q.md'), saidEvent(2, at(2), 'Waiting.')).text).toMatch(/names no row\. Tell the PM to answer it in that session$/);
  });

  it('is what `ask` itself warns of, beside the block and not in it', () => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(__dirname, 'answerCli.ts'), 'ask', 'ruling', 'Fixture go', 'PR-07', body('a or b?')], { encoding: 'utf8' });
    expect(r.stderr).toMatch(/^The PM is not shown this output\. Put the block in your next message/);
    expect(r.stdout.trimEnd()).toBe(said());
  });
});

// CUL-3703: a note went out before the rules were back.
it('prints no note while a shortened chat has its rules to read', () => {
  const RULES = fs.readFileSync(path.join(__dirname, '../../.claude/commands/dispatch.md'), 'utf8');
  const cut = [shortenedLine(at(2)), givenBackLine(at(2), RULES.slice(RULES.indexOf('# /dispatch'), 60_000))];
  const lines = [saidLine(9, at(0), 'Hello', FIRST), ...cut, ...listed([saidEvent(1, at(3), 'Done.')])];
  expect(run(SELF, lines, 'show', CHILD)).toMatchObject({ status: 3, text: expect.stringMatching(/^Read again: this chat was shortened.* from line \d+ to its end before you do anything else\. Then run this again/) });
  expect(run(SELF, [...lines, fileLine(at(4), RULES)], 'show', CHILD).status).toBe(0);
});
