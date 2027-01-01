// A dispatcher whose chat was shortened writes nothing to Linear until its rules are back (CUL-3703).
// Run as a session runs it, with a `curl` that records what Linear would have been asked.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { fileLine, FIRST, givenBackLine, saidLine, shortenedLine } from '../dispatch/fixtures/record.ts';

const AT = '2026-12-28T15:00:00Z';
const RULES = fs.readFileSync(path.join(__dirname, '../../.claude/commands/dispatch.md'), 'utf8');
const CUT = givenBackLine(AT, RULES.slice(RULES.indexOf('# /dispatch'), 60_000));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'linear-shortened-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
jest.setTimeout(30_000);

let runs = 0;
function linear(record: string[], ...args: string[]) {
  const home = path.join(root, String(++runs));
  const projects = path.join(home, '.claude', 'projects', 'repo');
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(path.join(projects, 'local-1.jsonl'), `${record.join('\n')}\n`);
  fs.writeFileSync(path.join(home, 'curl'), `#!/bin/bash\ncat >> "${home}/asked.txt"\necho '{"errors":[{"message":"played"}]}'\n`, { mode: 0o755 });
  const r = spawnSync(path.join(__dirname, 'linear.sh'), args, { encoding: 'utf8', env: { NODE_ENV: 'test', PATH: `${home}:${process.env.PATH}`, HOME: home, CLAUDE_CODE_SESSION_ID: 'local-1' } });
  return { status: r.status, err: r.stderr, asked: fs.existsSync(path.join(home, 'asked.txt')) };
}
const FRESH = saidLine(1, AT, 'Hello', FIRST);
const SHORT = [FRESH, shortenedLine(AT), CUT];

it('is refused before anything is asked of Linear, and says what to read', () => {
  const r = linear(SHORT, 'comment-delete', 'an-id');
  expect(r).toMatchObject({ status: 1, asked: false });
  expect(r.err).toMatch(/^Nothing was written: this chat was shortened.*dispatch\.md from line \d+ to its end before you do anything else\. Then run this again\.$/m);
});

it.each<[string, string[], string[]]>([
  ['once they are read', [...SHORT, fileLine(AT, RULES)], ['comment-delete', 'an-id']],
  ['in a chat never shortened', [FRESH], ['comment-delete', 'an-id']],
  ['in a session that runs another command', [FRESH, shortenedLine(AT), givenBackLine(AT, 'Another command.')], ['comment-delete', 'an-id']],
  ['when it only reads', SHORT, ['issue', 'get', 'CUL-1']],
  ['when it asks who it is', SHORT, ['whoami']],
])('goes on %s', (_, record, args) => {
  expect(linear(record, ...args)).toMatchObject({ asked: true });
});
