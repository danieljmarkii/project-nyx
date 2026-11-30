// The I/O half of `rollback.ts` (CUL-2885). Run from the repository; it fetches `main`
// itself and touches only the current branch, and only on `apply`.
//
//   node --experimental-strip-types scripts/steward/rollback-cli.ts check <pr>
//       ROLLBACK <sha> #<pr> <subject> (exit 0), or REFUSED: <why> (exit 1).
//       `check` also prints `issues:`, the ones the squash commit names.
//   node --experimental-strip-types scripts/steward/rollback-cli.ts apply <pr> --why "<text>" --issues '<ids>|none' --labels '<labels>|none'
//       From a fresh branch at origin/main: the revert commit, with the ledger line in it
//       and a `Rollback-Of:` trailer; prints the digest line. `--issues` is every issue the
//       PR's title, body and head branch name, read from GitHub (required: the squash body is not the PR
//       body); `--labels` is the labels of those and `check`'s (absent counts as
//       protected; they shape the reopen comment). Prints the Linear writes the session must
//       make before the rollback merges, for every rollback (CUL-2910, CUL-2918). Nothing it writes
//       names an issue, and it refuses a branch that names one. Refusals as `check`.
//   node --experimental-strip-types scripts/steward/rollback-cli.ts deployed <merge-sha> --merged-at <iso> [--now <iso>] < runs.json
//       Reads the deploy workflow's runs (actions_list output) and prints PASS (exit 0),
//       WAIT (exit 2) or FAIL (exit 1) with the `Needs you` line to post.
//   node --experimental-strip-types scripts/steward/rollback-cli.ts landing <base> <head> <landed-tree> --repo <owner/name> [--base-branch <b>] [--pr <n>]
//       merge-check.sh's question: is this landing exactly one rollback? Prints
//       `<sha>\t#<pr>` (exit 0), or exit 6 (not a rollback) with the reason. Exit 4 is a rollback whose
//       reopens are not recorded (CUL-2914): `UNRECORDED: <sha>\t#<pr>\t<why>`, held for the
//       PM. Once the landing is a rollback, it reads two PRs with `gh api` (CUL-2925): `--pr`,
//       the rollback PR, open on <owner/name> into --base-branch with <head> as its head, whose body must say `reopens N issues`
//       in prose; and the reverted PR, whose title, body and head branch join the floor. A
//       read that fails holds (exit 4); a missing `--pr` holds. Exit 5 (CUL-2918) is a
//       branch that reverts a commit on main, or carries a trailer, and is not one clean
//       `apply` landing: `HAND: <sha>\t#<pr>\t<why>`, held for the PM whatever else it is.
//       Exit 6 is the one "not a rollback" (no revert of main, no trailer); `landing` never
//       exits 1, so merge-check holds on any code but 0 and 6.
//
// Exit 3 is "could not tell", never a pass.

import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';

import { readLanding } from './landing.ts';
import { deployVerdict, digestLine, issueWrites, LEDGER, ledgerAddsOne, ledgerProblems, MIGRATIONS, namedIssues, protection, refusal, reopensFloor, reopensProblem, revertedShas, TRAILER, withoutIssues, writeLines, type Commit, type LedgerEntry, type Run } from './rollback.ts';

const BASE = 'origin/main';
const git = (args: string[]) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const ok = (args: string[]) => spawnSync('git', args, { stdio: 'ignore' }).status === 0;

class Refused extends Error {}
class Unknown extends Error {}
class Unrecorded extends Error {}
class Hand extends Error {}
// Its own exit code (6): merge-check reads only 6 as "not a rollback", so a crash that
// exits 1 before the try below (a module that fails to load) holds (adversarial pass 2).
class NotRollback extends Error {}

function readCommit(sha: string, base: string): Commit {
  const parents = git(['rev-list', '--parents', '-n', '1', sha]).split(' ').length - 1;
  const files = git(['diff-tree', '--no-commit-id', '--name-only', '-r', '--no-renames', '-m', '--first-parent', sha]).split('\n').filter(Boolean);
  let revertTree: string | null = null;
  if (parents === 1) {
    // The revert as git would make it: a three-way merge whose base is the commit and
    // whose other side is its parent. Exit 1 is a conflict; anything else is unknown.
    const r = spawnSync('git', ['merge-tree', '--write-tree', `--merge-base=${sha}`, base, `${sha}^`], { encoding: 'utf8' });
    if (r.status === 0) revertTree = r.stdout.split('\n')[0].trim();
    else if (r.status !== 1) throw new Unknown(`git merge-tree failed: ${r.stderr.trim()}`);
  }
  const laterMigrations = [
    ...new Set(git(['log', '--first-parent', '--format=', '--name-only', `${sha}..${base}`]).split('\n').filter((f) => f && MIGRATIONS.test(f))),
  ].sort();
  return {
    sha,
    subject: git(['log', '-1', '--format=%s', sha]),
    body: git(['log', '-1', '--format=%b', sha]),
    parents,
    files,
    revertTree,
    mainTree: git(['rev-parse', `${base}^{tree}`]),
    laterMigrations,
  };
}

/** The squash commit of PR #n on main's first parent line. */
function findMerge(pr: number, base = BASE): string {
  const suffix = ` (#${pr})`;
  const hits = git(['log', '--first-parent', '--format=%H%x09%s', base])
    .split('\n')
    .filter((l) => l.endsWith(suffix))
    .map((l) => l.split('\t')[0]);
  if (hits.length === 0) throw new Refused(`no commit on main's first parent line ends "${suffix}"`);
  if (hits.length > 1) throw new Refused(`${hits.length} commits on main end "${suffix}"; this goes to the PM`);
  return hits[0];
}

function check(pr: number): Commit {
  if (!ok(['fetch', '--quiet', 'origin', 'main'])) throw new Unknown('git fetch origin main failed');
  const c = readCommit(findMerge(pr), BASE);
  const why = refusal(c);
  if (why) throw new Refused(why);
  return c;
}

function apply(pr: number, rawWhy: string, labels: string[] | null, prIssues: string[] | null): void {
  if (!rawWhy.trim()) throw new Unknown('apply needs --why "<what failed>"');
  // A branch name closes every issue it names on merge, the reopened ones included.
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (namedIssues(branch, '').length || /cul-\d/i.test(branch)) throw new Unknown(`the branch ${branch} names an issue, and its merge would close it; start a branch that names none`);
  const why = withoutIssues(rawWhy.trim());
  const c = check(pr);
  // Read before the revert: the reverted PR's own lines, for the deny list's word rule.
  const reasons = protection(c, labels, readLanding(`${c.sha}^`, c.sha).changedLines);
  if (prIssues === null) reasons.push(`the issues #${pr}'s PR title and body name were not passed (--issues), so the fix's own issue may be unread`);
  if (git(['status', '--porcelain'])) throw new Unknown('the working tree has changes; commit or stash them first');
  if (git(['rev-parse', 'HEAD']) !== git(['rev-parse', BASE])) throw new Unknown(`start from a fresh branch at ${BASE}`);
  if (!ok(['revert', '--no-edit', '--no-commit', c.sha])) {
    ok(['revert', '--abort']);
    throw new Refused('git revert did not apply cleanly');
  }
  const raw: unknown = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
  const subject = withoutIssues(c.subject);
  const date = new Date().toISOString().slice(0, 10);
  const writes = issueWrites({ pr, sha: c.sha, subject: c.subject, why, date, issues: namedIssues(c.subject, c.body, prIssues ?? []), reasons });
  // The count owed rides in the ledger line, where the merge check reads it (CUL-2914).
  const entry: LedgerEntry = { pr, sha: c.sha, subject, files: c.files, why, date, reopens: writes.length };
  (raw as { rollbacks: LedgerEntry[] }).rollbacks.push(entry);
  const problems = ledgerProblems(raw);
  if (problems.length) throw new Unknown(problems.join('\n'));
  fs.writeFileSync(LEDGER, JSON.stringify(raw, null, 2) + '\n');
  git(['add', LEDGER]);
  git(['commit', '--quiet', '-m', `Rollback #${pr}: ${subject}\n\nThis reverts commit ${c.sha}.\n${why}\n\n${TRAILER}: ${c.sha}`]);
  console.log(`ROLLED BACK ${c.sha} #${pr} ${subject}`);
  console.log(`digest: ${digestLine(entry)}`);
  for (const line of writeLines(writes, pr, prIssues === null)) console.log(line);
}

/** The PR a commit on main names in its subject, or `?`. */
const prOf = (sha: string) => /\(#(\d+)\)$/.exec(git(['log', '-1', '--format=%s', sha]))?.[1] ?? '?';

/**
 * Is this landing exactly one `apply` rollback? Not a rollback at all (exit 1) only when the
 * branch neither reverts a commit on main nor carries a trailer (CUL-2918). Once it does,
 * anything short of a clean `apply` landing is held as a hand made revert (exit 5), never
 * judged as an ordinary PR: a fake trailer, a refusal, a second revert, a check that broke.
 */
function landing(base: string, head: string, landedTree: string, repo: string, baseBranch: string, rollbackPr: number | null): string {
  const fork = git(['merge-base', base, head]);
  const messages = git(['log', '--format=%B%x00', `${fork}..${head}`]).split('\0').map((message) => ({ message }));
  const onMain: string[] = [];
  for (const short of revertedShas(messages)) {
    const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${short}^{commit}`], { encoding: 'utf8' });
    const full = r.status === 0 ? r.stdout.trim() : '';
    // A sha this clone cannot resolve (shallow, ambiguous) may be on main: held, never skipped.
    if (!full) throw new Hand(`${short}\t#?\tthe branch says it reverts ${short}, which this clone cannot resolve`);
    if (ok(['merge-base', '--is-ancestor', full, base])) onMain.push(full);
    // The branch undoing its own commit is fine. Any other commit off main (the feature
    // commit a squash merge was made from, adversarial pass 2) may carry main's change.
    else if (!ok(['merge-base', '--is-ancestor', full, head])) throw new Hand(`${full}\t#?\tthe branch reverts ${full.slice(0, 7)}, which is neither on main nor its own commit (a squashed PR's own commit?)`);
  }
  const named = new Set(
    git(['log', '--format=%(trailers:key=' + TRAILER + ',valueonly)', `${fork}..${head}`])
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (!onMain.length && !named.size) throw new NotRollback(`the branch reverts no commit on ${base} and carries no ${TRAILER} trailer`);
  const held = (sha: string, why: string) => new Hand(`${sha}\t#${prOf(sha)}\tthe branch reverts it by hand, not with rollback-cli.ts apply (${why}), so no ledger line records its reopens and its issues' labels go unread`);
  let sha = '';
  let landed: unknown;
  let c: Commit;
  try {
    ({ sha, landed, c } = applyLanding(base, landedTree, named));
  } catch (e) {
    if (e instanceof Unrecorded || e instanceof Hand) throw e;
    const shown = onMain[0] ?? (/^[0-9a-f]{40}$/.test([...named][0] ?? '') ? [...named][0] : '');
    throw held(shown || 'its trailer', e instanceof Error ? e.message : String(e));
  }
  // A second revert beside it needs no check of its own: anything it changes is outside
  // the validated revert's tree, which applyLanding already refused (held above).
  // A rollback lands only once its reopens are recorded (CUL-2914); every rollback owes
  // them (CUL-2918). The floor is recomputed from the reverted PR itself, as GitHub holds
  // it (CUL-2925), so a hand built ledger line cannot say 0 or skip an issue its PR body names.
  const pr = prOf(sha);
  const unrecorded = (why: string) => new Unrecorded(`${sha}\t#${pr}\t${why}`);
  const reverted = readPull(repo, Number(pr));
  if (typeof reverted === 'string') throw unrecorded(`the reverted PR #${pr} could not be read from GitHub (${reverted}), so the issues its title and body name are uncounted`);
  if (reverted.merge_commit_sha !== sha) throw unrecorded(`GitHub says #${pr} merged as ${String(reverted.merge_commit_sha).slice(0, 7)}, not ${sha.slice(0, 7)}, so its title and body may be another PR's`);
  const reopens = (landed as { rollbacks: LedgerEntry[] }).rollbacks.at(-1)?.reopens ?? 0;
  const floor = reopensFloor(namedIssues(c.subject, c.body, [reverted.title, reverted.body ?? '', reverted.head.ref]));
  // The rollback PR's body, read here, never a file the session saved: the line is the
  // session's claim, so at least it is the one GitHub shows the PM.
  let body: string | null = null;
  let unread = 'its PR was not named (merge-check.sh --pr <n>)';
  if (rollbackPr !== null) {
    const own = readPull(repo, rollbackPr);
    const at = git(['rev-parse', `${head}^{commit}`]);
    // The PR this landing IS: open, from this repository, into the base checked, at this
    // head. Another PR at the same commit (a fork, a closed one, one into another base)
    // carries a body the PM never sees on this one (adversarial pass 1).
    if (typeof own === 'string') unread = `#${rollbackPr} could not be read (${own})`;
    else if (own.head.sha !== at) unread = `#${rollbackPr}'s head on GitHub is ${own.head.sha.slice(0, 7)}, not the head checked (${at.slice(0, 7)}): name this branch's own PR, pushed`;
    else if (own.state !== 'open') unread = `#${rollbackPr} is ${own.state}, not open`;
    else if (!baseBranch || own.base?.ref !== baseBranch) unread = `#${rollbackPr} merges into ${own.base?.ref ?? 'an unread base'}, not ${baseBranch || 'a base this check could name'}`;
    else if (own.head.repo?.full_name?.toLowerCase() !== repo.toLowerCase()) unread = `#${rollbackPr}'s head is in ${own.head.repo?.full_name ?? 'an unread repository'}, not ${repo}`;
    else body = own.body ?? '';
  }
  const problem = reopensProblem(reopens, floor, body, unread);
  if (problem) throw unrecorded(problem);
  return `${sha}\t#${pr}`;
}

type Pull = { title: string; body: string | null; state?: string; base?: { ref?: string }; head: { sha: string; ref: string; repo?: { full_name?: string } | null }; merge_commit_sha: string | null };

/** One PR as GitHub holds it, through the `gh api` merge-check already uses; a string says why not. */
function readPull(repo: string, n: number): Pull | string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return `no repository to read it from (${repo || 'none'})`;
  if (!Number.isInteger(n) || n < 1) return `#${n} is no PR number`;
  const r = spawnSync('gh', ['api', `repos/${repo}/pulls/${n}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.error || r.status !== 0) return (r.stderr || r.error?.message || `gh exited ${r.status}`).trim().slice(0, 160);
  let p: unknown;
  try {
    p = JSON.parse(r.stdout);
  } catch {
    return 'gh returned no JSON';
  }
  const q = p as Partial<Pull> & { number?: unknown };
  if (q.number !== n || typeof q.title !== 'string' || !(q.body === null || typeof q.body === 'string') || typeof q.head?.sha !== 'string' || typeof q.head?.ref !== 'string') {
    return `gh returned no PR #${n}`;
  }
  return q as Pull;
}

/** Exactly one `Rollback-Of:` trailer, and the landing is its revert and one ledger line. */
function applyLanding(base: string, landedTree: string, named: Set<string>): { sha: string; landed: unknown; c: Commit } {
  if (named.size !== 1) throw new Refused(`${named.size} ${TRAILER} trailers on the branch, not one`);
  const sha = [...named][0];
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Refused(`${TRAILER} names ${sha}, not a full sha`);
  // The same commit `apply` would pick: PR #n's one squash merge on main's first parent
  // line, never a side branch commit or any other ancestor.
  const pr = /\(#(\d+)\)$/.exec(git(['log', '-1', '--format=%s', sha]))?.[1];
  if (!pr) throw new Refused(`${sha.slice(0, 7)} names no PR`);
  if (findMerge(Number(pr), base) !== sha) throw new Refused(`${sha.slice(0, 7)} is not #${pr}'s squash merge on ${base}`);
  const c = readCommit(sha, base);
  const why = refusal(c);
  if (why) throw new Refused(why);
  // The ledger line rides in the revert; every other path must be the revert's exactly.
  // Filtered here, not by an exclude pathspec: merge-check exports GIT_LITERAL_PATHSPECS.
  const extra = git(['diff', '--name-only', '--no-renames', c.revertTree as string, landedTree]).split('\n').filter((f) => f && f !== LEDGER);
  if (extra.length) throw new Refused(`the landing changes more than the revert: ${extra.join(', ')}`);
  const read = (tree: string): unknown => {
    const r = spawnSync('git', ['show', `${tree}:${LEDGER}`], { encoding: 'utf8' });
    return r.status === 0 ? JSON.parse(r.stdout) : undefined;
  };
  const landed = read(landedTree);
  const ledger = ledgerAddsOne(read(base), landed, sha);
  if (ledger) throw new Refused(ledger);
  return { sha, landed, c };
}

function deployed(args: string[]): number {
  const [mergeSha] = args;
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const mergedAt = new Date(flag('--merged-at') ?? '');
  const now = new Date(flag('--now') ?? Date.now());
  if (!mergeSha || !/^[0-9a-f]{40}$/.test(mergeSha) || Number.isNaN(mergedAt.getTime()) || Number.isNaN(now.getTime())) {
    throw new Unknown('usage: deployed <merge-sha> --merged-at <iso> [--now <iso>] < runs.json');
  }
  const raw: unknown = JSON.parse(fs.readFileSync(0, 'utf8'));
  const runs = (Array.isArray(raw) ? raw : (raw as { workflow_runs?: unknown }).workflow_runs) as Run[] | undefined;
  if (!Array.isArray(runs)) throw new Unknown('stdin holds no list of runs');
  const v = deployVerdict(runs, mergeSha, (sha) => ok(['merge-base', '--is-ancestor', mergeSha, sha]), mergedAt, now);
  console.log(`${v.verdict}: ${v.why}`);
  if (v.verdict === 'FAIL') {
    console.log(`next: rollback-cli.ts apply <pr> --why "${v.why.replace(/"/g, "'")}" --issues <the PR's> --labels <theirs>, make every write its REQUIRED block prints, then open its PR with its "reopens N issues" line and merge it on the steward gate, running merge-check.sh with --pr <its number>, which reads that body from GitHub`);
    console.log(`Needs you · rolled back ${mergeSha.slice(0, 7)}: ${v.why}`);
  }
  return { PASS: 0, FAIL: 1, WAIT: 2 }[v.verdict];
}

function main(): number {
  const [cmd, ...args] = process.argv.slice(2);
  const pr = Number(args[0]);
  switch (cmd) {
    case 'check': {
      if (!Number.isInteger(pr) || pr < 1) throw new Unknown('usage: check <pr>');
      const c = check(pr);
      console.log(`ROLLBACK ${c.sha} #${pr} ${withoutIssues(c.subject)}`);
      // The one list: pass these plus the PR's own as --issues, and all their labels as --labels.
      console.log(`issues: ${namedIssues(c.subject, c.body).join(', ') || 'none'} (the squash commit's; add the PR title's and body's)`);
      return 0;
    }
    case 'apply': {
      const i = args.indexOf('--why');
      const value = (name: string) => {
        const at = args.indexOf(name);
        const v = at === -1 ? '' : (args[at + 1] ?? '').trim();
        return v.startsWith('--') ? '' : v;
      };
      const list = (v: string) => (v.toLowerCase() === 'none' ? [] : v.split(/[,;]/).map((x) => x.trim()).filter(Boolean));
      const usage = 'usage: apply <pr> --why "<text>" --issues \'<ids>|none\' --labels \'<labels>|none\'';
      if (!Number.isInteger(pr) || pr < 1 || i === -1 || (args[i + 1] ?? '--').startsWith('--')) throw new Unknown(usage);
      // The PR body is unread until the session says what it names: absent counts as
      // protected, and the writes then start with reading it (rollback.ts writeLines).
      const issues = value('--issues');
      const ids = list(issues);
      // A list the session got wrong (`1606`, `CUL 1700`) is unread, never a full one (pass 2).
      const read = issues !== '' && ids.every((x) => /^CUL-\d+$/i.test(x));
      // As selfMerge-cli: absent or empty says nothing, so it counts as protected; `none`
      // says the named issues carry no labels.
      const raw = value('--labels');
      apply(pr, args[i + 1] ?? '', raw === '' ? null : list(raw), read ? ids : null);
      return 0;
    }
    case 'landing': {
      const [base, head, tree, ...rest] = args;
      const opts: Record<string, string> = {};
      for (let k = 0; k < rest.length; k += 2) {
        // `--body` is gone (CUL-2925): a saved file is the session's word, so naming one is
        // a usage error, never quietly read past.
        if (!['--repo', '--pr', '--base-branch'].includes(rest[k]) || rest[k + 1] === undefined || rest[k] in opts) throw new Unknown('usage: landing <base> <head> <landed-tree> --repo <owner/name> [--base-branch <b>] [--pr <n>]');
        opts[rest[k]] = rest[k + 1];
      }
      if (!base || !head || !tree || opts['--repo'] === undefined || (opts['--pr'] !== undefined && !/^[1-9]\d*$/.test(opts['--pr']))) {
        throw new Unknown('usage: landing <base> <head> <landed-tree> --repo <owner/name> [--base-branch <b>] [--pr <n>]');
      }
      console.log(landing(base, head, tree, opts['--repo'], opts['--base-branch'] ?? '', opts['--pr'] === undefined ? null : Number(opts['--pr'])));
      return 0;
    }
    case 'deployed':
      return deployed(args);
    default:
      throw new Unknown('usage: rollback-cli.ts check|apply|landing|deployed …');
  }
}

try {
  process.exitCode = main();
} catch (e) {
  if (e instanceof NotRollback) {
    console.log(`NOT A ROLLBACK: ${e.message}`);
    process.exitCode = 6;
  } else if (e instanceof Hand) {
    console.log(`HAND: ${e.message}`);
    process.exitCode = 5;
  } else if (e instanceof Unrecorded) {
    console.log(`UNRECORDED: ${e.message}`);
    process.exitCode = 4;
  } else if (e instanceof Refused) {
    console.log(`REFUSED: ${e.message}`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`rollback: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 3;
  }
}
