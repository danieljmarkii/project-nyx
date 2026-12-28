#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// What still holds one PR's head commit (CUL-3367, R1). The shell around checks.ts: it reads
// GitHub with `gh api`, prints the verdict and writes nothing. A session runs it on each wake
// while it waits for CI, and once more immediately before the merge.
//
//   scripts/steward/checks-cli.ts <pr> [--repo <owner/name>]
//   scripts/steward/checks-cli.ts --main <owner/name> < the simulator's runs on main, raw from GitHub
//
// The second is for merge-check.sh: one `note:` line for each thing those runs say, or nothing.
//
// First line: `checks: READY | WAITING | FAILED | NO MACHINE at <sha> · <repo>#<pr>`; the reasons follow.
// `--repo` for the website's PR, which has no named check and no native code.
// Exit 0 for READY, 1 for the rest, 3 when GitHub could not be read, which is never a pass.

import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';

import { type CheckRun, isWebsite, type MainRun, nativeFiles, renderVerdict, requiredFor, SIM_CHECK, simNotes, type Step, verdict } from './checks.ts';
import { readPull } from './pull.ts';

function fail(msg: string): never {
  console.log(`checks: UNREAD, which is never a pass (${msg})`);
  process.exit(3);
}

const args = process.argv.slice(2);
if (args[0] === '--main') {
  const page = JSON.parse(fs.readFileSync(0, 'utf8')) as { workflow_runs?: MainRun[] };
  for (const l of simNotes(page.workflow_runs ?? [], args[1] ?? '')) console.log(`note: ${l}`);
  process.exit(0);
}
const pr = Number(args[0]);
if (!Number.isInteger(pr) || pr < 1) fail('usage: checks-cli.ts <pr> [--repo owner/name]');

function slug(): string {
  const i = args.indexOf('--repo');
  if (i >= 0) return args[i + 1] ?? '';
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    return /([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? '';
  } catch {
    return '';
  }
}

function read<T>(path: string): T {
  const r = spawnSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.error || r.status !== 0) fail(`${path}: ${(r.stderr || r.error?.message || `gh exited ${r.status}`).trim().slice(0, 160)}`);
  try {
    return JSON.parse(r.stdout) as T;
  } catch {
    return fail(`${path}: gh returned no JSON`);
  }
}

/** Every page of a list, by hand: `gh api --paginate` can stop after the first without saying so. */
function pages<T>(path: string, pick: (page: unknown) => T[] | undefined): T[] {
  const out: T[] = [];
  for (let n = 1; n <= 30; n++) {
    const rows = pick(read(`${path}?per_page=100&page=${n}`));
    if (!Array.isArray(rows)) fail(`${path}: no list came back`);
    out.push(...rows);
    if (rows.length < 100) return out;
  }
  return fail(`${path}: more than 3000 rows`);
}

const repo = slug();
const pull = readPull(repo, pr);
if (typeof pull === 'string') fail(`#${pr}: ${pull}`);
const sha = pull.head.sha;

type Run = CheckRun & { id: number };
type Job = { run_id: number; run_attempt?: number; steps?: Step[] };
const runs = pages<Run>(`repos/${repo}/commits/${sha}/check-runs`, (p) => (p as { check_runs?: Run[] }).check_runs);
// A moved file counts under both its names: moved out of its folder, native code is gone from the build.
type Changed = { filename: string; previous_filename?: string };
const files = isWebsite(repo) ? [] : pages<Changed>(`repos/${repo}/pulls/${pr}/files`, (p) => p as Changed[]).flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));

// The simulator job is read only when something needs it: a native change.
const simRun = nativeFiles(files).length ? runs.find((r) => r.name === SIM_CHECK) : undefined;
const job = simRun && read<Job>(`repos/${repo}/actions/jobs/${simRun.id}`);

const head = { sha, runs, files, sim: job && { runId: job.run_id, attempt: job.run_attempt ?? 1, steps: job.steps ?? [] } };
let v = verdict(head, requiredFor(repo));
// GitHub starts no check on a head that conflicts, so a wait for one would have no end. It works
// that out only once it is asked, so its first answer after a push is often that it does not know.
const onto = pull.base?.ref ?? 'main';
let merges = pull.state === 'closed' ? undefined : pull.mergeable;
for (let i = 0; v.state === 'WAITING' && merges === null && i < 3; i++) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  const again = readPull(repo, pr);
  if (typeof again !== 'string') merges = again.mergeable;
}
if (v.state === 'WAITING' && merges === null) v = { ...v, why: [...v.why, `GitHub has not worked out yet whether it merges into ${onto}, and starts no check on one that does not: run this again in a minute`] };
if (v.state === 'WAITING' && merges === false) {
  v = { ...v, state: 'FAILED', why: [`GitHub reports it in conflict with ${onto}, and starts no check before that is settled: bring ${onto} in (the steward skill §3)`, ...v.why] };
}
// The first line names the PR it read: run without `--repo`, a website PR's number is some app PR's.
renderVerdict(head, v).forEach((line, i) => console.log(i ? line.replace('{owner}/{repo}', repo) : `${line} · ${repo}#${pr}`));
process.exit(v.state === 'READY' ? 0 : 1);
