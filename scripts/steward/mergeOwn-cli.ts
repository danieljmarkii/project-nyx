#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Merges this session's own PR when the gate opens it, and nothing else (CUL-3718).
//
//   scripts/steward/mergeOwn-cli.ts <pr> --plan <file> --labels "<labels>"|none
//
// Run it alone, from the repository's root, with a 10 minute timeout: it runs the whole gate
// again (`merge-check.sh --verify`, the checks, the record) and merges that exact commit.
//
// WHY. Claude Code's own permission check refused 8 of the 26 merges the gate had opened on
// Record; 7 of them deploy. The PM ruled (CUL-3718, asks 2165 and 4129) that this one command
// runs without it, by an allow rule in the settings file. That rule matches this file's PATH,
// so a check written here cannot prove this is the file main has: an edited copy would leave
// it out. `.claude/hooks/mergeRule.ts` proves that before the command starts.
//
// A held merge, a REVIEW and the PM's typed `merge` never come through here: those go the way
// the steward skill §7 says. The plan file and the labels are the session's word, as they are
// for merge-check.sh itself.
//
// Exit 0 merged, 1 not merged and why, 3 something could not be read. Never a pass.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { readCheck } from './mergeAsk.ts';
import { gateHolds, notOurs, readCall, REPO } from './mergeOwn.ts';
import { type Pull, readPull } from './pull.ts';

function stop(code: 1 | 3, why: string[]): never {
  console.log(['NOT MERGED:', ...why.map((w) => `  ${w}`)].join('\n'));
  process.exit(code);
}

const here = import.meta.dirname;
function run(cmd: string, args: string[]): { status: number; out: string } {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { status: r.error ? -1 : (r.status ?? -1), out: `${r.stdout ?? ''}${r.status === 0 ? '' : (r.stderr ?? r.error?.message ?? '')}`.trim() };
}
function git(...args: string[]): string {
  const r = run('git', args);
  if (r.status !== 0) stop(3, [`git ${args[0]}: ${r.out.slice(0, 200)}`]);
  return r.out;
}

const call = readCall(process.argv.slice(2));
if (typeof call === 'string') stop(3, [call]);
const { pr, plan, labels } = call;

// The scripts below take the repository from `origin`, so it has to be this one.
if (!new RegExp(`(?:^|[/:])${REPO}(?:\\.git)?/?$`).test(git('remote', 'get-url', 'origin'))) stop(3, [`origin is not ${REPO}`]);

/** The PR, fresh, once nothing about it says it is not ours to merge. */
function ours(): Pull {
  const pull = readPull(REPO, pr);
  if (typeof pull === 'string') return stop(3, [`#${pr}: ${pull}`]);
  const why = notOurs(pull, { branch: git('branch', '--show-current'), head: git('rev-parse', 'HEAD'), clean: git('status', '--porcelain') === '' });
  return why.length ? stop(1, why) : pull;
}

const { head, title } = ours();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-own-'));
const saved = path.join(dir, 'check.txt');
try {
  const check = run(path.join(here, 'merge-check.sh'), ['--verify', '--all', '--pr', String(pr), '--plan', plan, '--labels', labels]);
  console.log(check.out);
  fs.writeFileSync(saved, check.out);
  const holds = gateHolds(readCheck(check.out), head.sha);
  if (check.status !== 0 && !holds.length) holds.push(`the merge check exited ${check.status}`);
  if (holds.length) stop(1, holds);

  // `record` reads the checks itself and refuses unless they are READY at this commit.
  const record = run(path.join(here, 'mergeAsk-cli.ts'), ['record', `${pr}=${saved}`, '--gate', '--repo', REPO]);
  console.log(record.out);
  if (record.status !== 0) stop(record.status === 1 ? 1 : 3, ['the merge record was not written']);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// The gate took a minute or more, so what GitHub says is read once more.
const now = ours();
if (now.head.sha !== head.sha) stop(1, ['its head moved while the gate ran']);
const merged = run('gh', ['api', '-X', 'PUT', `repos/${REPO}/pulls/${pr}/merge`, '-f', 'merge_method=squash', '-f', `sha=${head.sha}`, '-f', `commit_title=${title} (#${pr})`]);
if (merged.status !== 0) stop(1, [`GitHub refused: ${merged.out.slice(0, 300)}`]);
console.log(`MERGED: #${pr} at ${head.sha}\n${merged.out}`);
