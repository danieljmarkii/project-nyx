#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// The last step of a session's own merge, once every condition of the steward skill §7 holds
// (CUL-3718): what a script can read of them is read again here, and that exact commit merges.
//
//   scripts/steward/mergeOwn-cli.ts <pr> --plan <file> --labels "<labels>"|none
//
// Run it alone, from the repository's root, with a 10 minute timeout: it runs the merge check
// again with `--verify`, the checks and the record. Where no plan was ever posted, pass an empty file.
//
// WHY. Claude Code's own permission check refused 8 of the 26 merges the gate had opened on
// Record; 7 of them deploy. The PM ruled (CUL-3718, asks 2165 and 4129) that this one command
// runs without it, by an allow rule in the settings file. That rule matches this file's PATH,
// so a check written here cannot prove this is the file main has: an edited copy would leave
// it out. `.claude/hooks/mergeRule.ts` proves that before the command starts.
//
// WHAT IT CANNOT SEE, so the session answers for it before it runs this: the Definition of Done,
// a device check still pending, the PM's hold, a row that waits on something else or on the PM's
// merge, a migration not applied. The plan file and the labels are the session's word, as they
// are for merge-check.sh, and so is the signature in the PR's description. A held merge, a REVIEW
// and the PM's typed `merge` never come through here.
//
// Exit 0 merged, 1 not merged and why, 3 something could not be read. Never a pass.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { readCheck } from './mergeAsk.ts';
import { gateHolds, notOurs, readCall, REPO } from './mergeOwn.ts';
import { type Pull, readPull } from './pull.ts';

// For this and everything it starts. A replace ref shows the gate another commit's files under
// the sha GitHub merges, and a graft another history; the rest would point git or gh at another
// repository.
process.env.GIT_NO_REPLACE_OBJECTS = '1';
process.env.GIT_GRAFT_FILE = '/dev/null';
/** One git setting, over the clone's own and the user's, beside any the environment already sets. */
function set(key: string, value: string): void {
  const n = Number(process.env.GIT_CONFIG_COUNT ?? 0);
  Object.assign(process.env, { [`GIT_CONFIG_KEY_${n}`]: key, [`GIT_CONFIG_VALUE_${n}`]: value, GIT_CONFIG_COUNT: String(n + 1) });
}
// Or git says on every call that grafts are old, and that can push a real error out of a message.
set('advice.graftFileDeprecated', 'false');
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_EXTERNAL_DIFF', 'GH_HOST', 'GH_REPO']) delete process.env[k];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-own-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

function stop(code: 1 | 3, why: string[]): never {
  console.log(['NOT MERGED:', ...why.map((w) => `  ${w}`)].join('\n'));
  process.exit(code);
}

const here = import.meta.dirname;
function run(cmd: string, args: string[]): { status: number; out: string } {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { status: r.error ? -1 : (r.status ?? -1), out: `${r.stdout ?? ''}${r.status === 0 ? '' : (r.stderr ?? r.error?.message ?? '')}`.trim() };
}
function read(cmd: string, ...args: string[]): string {
  const r = run(cmd, args);
  if (r.status !== 0) stop(3, [`${cmd} ${args[0]} ${args[1] ?? ''}: ${r.out.slice(0, 200)}`]);
  return r.out;
}

const call = readCall(process.argv.slice(2));
if (typeof call === 'string') stop(3, [call]);
const { pr, plan, labels } = call;
const session = process.env.CLAUDE_CODE_REMOTE_SESSION_ID?.replace(/^cse_/, 'session_');

/** The PR, fresh, once nothing about it says it is not ours to merge at `head`. */
function ours(head: string): Pull {
  let pull = readPull(REPO, pr);
  // GitHub works `mergeable` out when it is first asked, and says null until it has.
  for (let i = 0; i < 5 && typeof pull !== 'string' && pull.mergeable === null; i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    pull = readPull(REPO, pr);
  }
  if (typeof pull === 'string') return stop(3, [`#${pr}: ${pull}`]);
  const why = notOurs(pull, { branch: read('git', 'branch', '--show-current'), head, clean: read('git', 'status', '--porcelain') === '', session });
  return why.length ? stop(1, why) : pull;
}

const sha = read('git', 'rev-parse', 'HEAD');
// An attribute (`* -diff`) hides a file's lines from every diff the gate reads. So they come from
// the commit that merges, never from a file beside it that git status does not show (git 2.43 or
// later), nor from the user's or the machine's. One file is left that no setting turns off.
process.env.GIT_ATTR_SOURCE = sha;
process.env.GIT_ATTR_NOSYSTEM = '1';
set('core.attributesFile', '/dev/null');
set('core.bigFileThreshold', '512m'); // git's own default: a file past it has no lines in a diff
const attributes = read('git', 'rev-parse', '--git-path', 'info/attributes');
// Read, never measured: a link to a file under /proc has lines and a size of 0.
if (fs.existsSync(attributes) && fs.readFileSync(attributes, 'utf8') !== '') stop(1, [`${attributes} changes how this clone reads files: look at it, and empty it`]);

ours(sha);

const check = run(path.join(here, 'merge-check.sh'), ['--verify', '--all', '--pr', String(pr), '--plan', plan, '--labels', labels]);
console.log(check.out);
const main = read('gh', 'api', `repos/${REPO}/git/ref/heads/main`, '--jq', '.object.sha');
const holds = gateHolds(check.out, readCheck(check.out), sha, main);
if (check.status !== 0 && !holds.length) holds.push(`the merge check exited ${check.status}`);
if (holds.length) stop(1, holds);

// `record` reads the checks itself and refuses unless they are READY at this commit.
const saved = path.join(dir, 'check.txt');
fs.writeFileSync(saved, check.out);
const record = run(path.join(here, 'mergeAsk-cli.ts'), ['record', `${pr}=${saved}`, '--gate', '--repo', REPO]);
console.log(record.out);
if (record.status !== 0) stop(record.status === 1 ? 1 : 3, ['the merge record was not written']);

// The gate took a minute or more, so what GitHub says is read once more.
const { title } = ours(sha);
const merged = run('gh', ['api', '-X', 'PUT', `repos/${REPO}/pulls/${pr}/merge`, '-f', 'merge_method=squash', '-f', `sha=${sha}`, '-f', `commit_title=${title} (#${pr})`]);
if (merged.status !== 0) {
  // A lost answer is not a refusal: GitHub says which it was.
  const now = readPull(REPO, pr);
  if (typeof now === 'string') stop(3, [`the merge call failed (${merged.out.slice(0, 200)}) and #${pr} could not be read: look at it on GitHub`]);
  if (!now.merged || now.head.sha !== sha) stop(1, [now.merged ? `it merged at ${now.head.sha.slice(0, 7)}, and not by this call` : `GitHub refused, or has not said yet (run it again to see): ${merged.out.slice(0, 300)}`]);
}
console.log(`MERGED: #${pr} at ${sha}\n${merged.out}`);
