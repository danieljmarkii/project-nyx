// The three commands of an answer typed in dispatch (CUL-3228), each run as a session runs it, with
// its own record: the rules are proven in answer.test.ts, and this proves they are wired.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { callLines, FIRST, id, readLines, saidEvent, saidLine, SELF, typedLine, webEvent } from './fixtures/record.ts';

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

it('asks, shows, points and counts, end to end', () => {
  const asked = run(CHILD, null, 'ask', 'plan', 'Fixture go', 'PR-07', body('**Files.**\n- lib/a.ts\n'));
  expect(asked.status).toBe(0);
  const block = asked.text;
  const code = /^\*\*Ask (\d{4}) · Fixture go · PR-07 · plan\*\*/.exec(block)![1];

  expect(run(SELF, [saidLine(9, at(0), 'Hello', FIRST)], 'show', CHILD)).toEqual({
    status: 3,
    text: `${CHILD}: no ask read. list_events · session_id ${CHILD} · kinds ["assistant"] · limit 10, then run this again. None in it: what it asks is answered in that session`,
  });
  const read = [saidLine(9, at(0), 'Hello', FIRST), ...callLines('list_events', { session_id: CHILD, kinds: ['assistant'], limit: 10 }, { data: [saidEvent(1, at(1), block)] })];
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
    text: `COUNTS: the PM typed this at ${at(10)}, on ask ${code} (plan). Take it as typed here:\n  go\nIt answers that ask alone. It is no merge and no database change, whatever the ask said.`,
  });
  const relayed = webEvent(3, at(10), `answer ${code} go`, SELF, { inbound_origin: 'send_message' });
  expect(run(CHILD, [...own, ...readLines(SELF, offer, relayed)], 'check', ...pointer)).toEqual({ status: 1, text: 'DOES NOT COUNT: the answer was not typed (send_message)' });
});

it('says what was typed after an answer, before the note', () => {
  const block = run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'CUL-9007', body('a or b?')).text;
  const code = block.slice(6, 10);
  const lines = [saidLine(9, at(0), 'Hello', FIRST), ...readLines(CHILD, saidEvent(1, at(1), block)), saidLine(2, at(5), block), typedLine(3, at(10), `answer ${code} b`), typedLine(4, at(11), 'hm, wait'), ...readLines(SELF, webEvent(3, at(10), `answer ${code} b`))];
  const { text } = run(SELF, lines, 'show', CHILD);
  expect(text.split('\n')[0]).toBe(`${CHILD}: typed after the answer to ${code}: "hm, wait". If any of it could change that answer, send nothing and ask the PM`);
});

it('refuses an ask for a merge, a machine with no record, and a wrong call', () => {
  expect(run(CHILD, null, 'ask', 'ruling', 'Fixture go', 'PR-07', body('OK to merge?'))).toMatchObject({ status: 1, text: expect.stringMatching(/^REFUSED: it says "to merge\?"/) });
  expect(run(CHILD, null, 'check', SELF, id(2), id(3))).toMatchObject({ status: 1, text: expect.stringMatching(/^DOES NOT COUNT: this session's own record was not read/) });
  expect(run(CHILD, null, 'check', SELF)).toMatchObject({ status: 2 });
});
