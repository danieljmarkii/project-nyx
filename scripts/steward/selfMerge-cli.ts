// The shell around selfMerge.ts (CUL-2874): reads the landing and prints the verdict.
// merge-check.sh §5 calls it; the replay (selfMerge-replay.ts) calls the pure rule.
//
//   node --experimental-strip-types scripts/steward/selfMerge-cli.ts <base> <landed> \
//     [--deploys fn-a,fn-b] [--deploy-unread <why>] [--labels 'Gate: clinical,Area: Copy'] [--applied <NNN>] \
//     [--pr <n> --repo <owner/name> --base-branch <branch> --head <sha>] [--plan <file>]
//
// Prints `self-merge: open` or `self-merge: held`, then one reason per line (and, for a
// landing A12 sent to its reviews, one `reviewed` line per lifted hit). Exit 0 open, 1 held,
// 3 when the landing cannot be read (never a pass). `--labels` absent or empty sends the
// landing to its reviews; `--labels none` says the named issues carry no labels.
//
// Rule 10 (CUL-2994) reads the PR body GitHub holds for `--pr`, never a saved file: the PR
// must be open, from this repository, into `--base-branch`, at `--head`. Each `Review:`
// line's sha is placed with git: a commit on this branch, not on the base, and the files
// this PR changes that moved between it and the head. A `Second look:` line (CUL-3385) has both
// ends of its fix placed the same way (reviewEvidence.ts). `--plan` is the session's copy of the
// plan comment on its issue (the check cannot read Linear).
//
// The verdict is for one commit into one branch, and the merge lands what GitHub holds, so a PR
// whose head there is any other commit, or that merges into any other branch, is held, whatever it
// changes. That is the session's to put right: no typed merge clears it. A PR that could not be
// read is not held (a failed read would hold every ordinary merge, and the merge itself names the
// commit), and the verdict says so.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';

import { readLanding } from './landing.ts';
import { readPull } from './pull.ts';
import { reviewEvidence } from './reviewEvidence.ts';
import { selfMerge } from './selfMerge.ts';

function fail(msg: string): never {
  console.error(`selfMerge: ${msg}`);
  process.exit(3);
}

const args = process.argv.slice(2);
const [base, landed] = args;
if (!base || !landed || base.startsWith('--') || landed.startsWith('--')) fail('usage: selfMerge-cli.ts <base> <landed> [--deploys a,b] [--deploy-unread why] [--labels l1,l2] [--applied NNN] [--pr n --repo o/r --base-branch b --head sha] [--plan file]');
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined) fail(`${name} needs a value`);
  return v;
};
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

let files: string[] = [];
let changedLines: { file: string; line: string }[] = [];
try {
  ({ files, changedLines } = readLanding(base, landed));
} catch (e) {
  fail(e instanceof Error ? e.message.split('\n')[0] : String(e));
}

// ---- rule 10's evidence: the body GitHub holds, and where each review's commit sits ----------
let body: string | null = null;
let bodyUnread = '';
let elsewhere = ''; // a PR that lands something other than what was checked
let at = ''; // the commit checked, in full
let unpinned = false; // its head on GitHub is not known to be the commit checked
const head = opt('--head');
const pr = opt('--pr');
if (pr !== undefined) {
  const repo = opt('--repo') ?? '';
  const baseBranch = opt('--base-branch') ?? '';
  const own = readPull(repo, Number(pr));
  at = head ? spawnSync('git', ['rev-parse', '--verify', '--quiet', `${head}^{commit}`], { encoding: 'utf8' }).stdout.trim() : '';
  unpinned = typeof own === 'string' || !at;
  if (typeof own === 'string') bodyUnread = `#${pr} could not be read (${own})`;
  else if (!at) bodyUnread = 'no head was named (--head), so the body cannot be pinned to the commit checked';
  else if (own.head.sha !== at) {
    bodyUnread = `#${pr}'s head on GitHub is ${own.head.sha.slice(0, 7)}, not the head checked (${at.slice(0, 7)})`;
    elsewhere = `${bodyUnread}: push yours, or fetch the one on GitHub, then run this again`;
  }
  else if (own.state !== 'open') bodyUnread = `#${pr} is ${own.state}, not open`;
  else if (!baseBranch || own.base?.ref !== baseBranch) {
    bodyUnread = `#${pr} merges into ${own.base?.ref ?? 'an unread base'}, not ${baseBranch || 'a base this check could name'}`;
    if (baseBranch && own.base?.ref) elsewhere = `${bodyUnread}: point it at ${baseBranch}, or check it against the branch it lands on`;
  }
  else if (own.head.repo?.full_name?.toLowerCase() !== repo.toLowerCase()) bodyUnread = `#${pr}'s head is in ${own.head.repo?.full_name ?? 'an unread repository'}, not ${repo}`;
  else body = own.body ?? '';
}

const { afterReview, fixes, mainSince, back } = body !== null && head ? reviewEvidence(body, base, head, files) : { afterReview: {}, fixes: {}, mainSince: {}, back: {} };

// Rule 12 (CUL-3709). It parses TypeScript, so it loads only for a landing that changes a guard:
// every other one is read with no package installed, as before. Unread, a guard holds.
let guards: Record<string, string | null> = {};
let guardsSince: Record<string, string[] | string> = {};
if (files.some((f) => f.startsWith('guards/'))) {
  try {
    ({ guards, guardsSince } = (await import('./guardChange.ts')).guardEvidence(files, base, landed, body));
  } catch (e) {
    console.error(`selfMerge: the guards could not be read (${e instanceof Error ? e.message.split('\n')[0] : String(e)})`);
  }
}

const planPath = opt('--plan');
let plan: string | null = null;
if (planPath !== undefined) {
  try {
    plan = fs.readFileSync(planPath, 'utf8');
  } catch (e) {
    fail(`--plan ${planPath} cannot be read (${e instanceof Error ? e.message.split('\n')[0] : String(e)})`);
  }
  if (!plan.trim()) plan = null;
}

const labelsRaw = opt('--labels');
const r = selfMerge({
  files,
  deploys: list(opt('--deploys')),
  deployUnread: opt('--deploy-unread') || undefined,
  changedLines,
  // `none` says the named issues carry no labels; an empty value says nothing.
  labels: labelsRaw === undefined || labelsRaw.trim() === '' ? null : labelsRaw.trim().toLowerCase() === 'none' ? [] : list(labelsRaw),
  applied: opt('--applied') ?? null,
  plan,
  body,
  afterReview,
  fixes,
  back,
  mainSince,
  guards,
  guardsSince,
  head: at || undefined,
});
const verdict = elsewhere ? 'held' : r.verdict;
console.log(`self-merge: ${verdict}`);
// merge-check.sh reads the end of this line, and asks for no typed merge while it stands.
if (elsewhere) console.log(`  held      ${elsewhere}; no typed merge clears it`);
// Said for a held one too, where the PM is asked for a word, unless a held line says it. It comes
// before them, since merge-check.sh shows the first 20 lines alone.
if (bodyUnread && !elsewhere && !r.reasons.some((why) => /PR body was not read/.test(why))) console.log(`  note      ${bodyUnread}${unpinned ? ", so nothing here was compared with it: name the head's sha in the merge call" : ''}`);
for (const why of r.reasons) console.log(`  held      ${why}${bodyUnread && /PR body was not read/.test(why) ? ` (${bodyUnread})` : ''}`);
if (verdict === 'open') for (const why of r.lifted) console.log(`  reviewed  ${why}`);
process.exit(verdict === 'open' ? 0 : 1);
