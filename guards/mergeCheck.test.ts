// Proof by MUTATION for `scripts/steward/merge-check.sh` (CUL-1497).
//
// WHY A GUARD AT ALL. The script is what a `/wrap` merge trusts to say a branch is safe
// to land, and its most important answer is the one a session would never notice going
// wrong: "lost lines: none". A detector that has only ever said "none" has not been tested
// (C-18), so every verdict here is driven both ways against a repository shaped like the
// failure it exists for, and the regression case pins the careless resolution against the
// careful one over the same history. The dangerous direction is a false CLEAN, so every
// way the first draft could print CLEAN without having looked (run from a subdirectory, a
// shallow clone, a warning on stderr) is a case here, found by the isolated code review.
//
// WHY EVERY CASE RUNS AGAINST A FIXTURE REPO AND NEVER THIS ONE. The real `origin/main`
// moves under every PR and CI checks out shallow, so nothing about this repository's
// branches is assertable. Each case builds a real bare `origin` and real clones under a
// fixture root outside the tree (CUL-712), so the fetch, the merge and the walk exercised
// are the ones a session runs.
//
// Commit dates come from a fake clock that only moves forward: the fork-point walk must
// step over a merge of main by PARENT order, and a mutant that walks by DATE is only
// killed reliably when the dates say which commit came last.
//
// MUTANTS, run against the real script 2026-10-03, every one killed:
//
//   ✗ lost lines never printed
//   ✗ the fork version read from the base instead of the fork point
//   ✗ the fork walk by date instead of first parent
//   ✗ a line that only moved counted as lost
//   ✗ a line seen at the fork counted as lost
//   ✗ FILENAME == ARGV[1] written as NR == FNR (a file main added, then deleted by the branch)
//   ✗ every hunk tagged "replaced"
//   ✗ lost lines never moving the verdict
//   ✗ the no-letter-or-digit filter dropped (a lone `}`)
//   ✗ a conflict exit read as clean
//   ✗ duplicate migration numbers not netted against the base
//   ✗ conflict markers not counted
//   ✗ no `cd` to the repository root (run from a subdirectory)
//   ✗ no fork point treated as a pass instead of exit 3
//   ✗ stderr read as merge-tree's data (GIT_TRACE=1)
//   ✗ core.quotePath left on (a non-ASCII file name)
//   ✗ `status` without --no-optional-locks (the index rewritten)
//   ✗ the landing simulated as a two-parent merge instead of a squash (a stacked PR)
//   ✗ "new conflicts" judged against main instead of the simulated landing
//   ✗ this branch's files taken from the base instead of the merge base
//   ✗ the `+` dropped from the other PRs' refspec (a force-pushed PR)
//   ✗ the branch listed as one of the other PRs
//   ✗ --all ignored
//
// MUTANTS added with CUL-1522 (resurrected lines, migration numbers shared with an open
// PR, a red main), run against the real script 2026-10-06, every one killed:
//
//   ✗ resurrected lines never moving the verdict
//   ✗ the at-the-fork test dropped (any line landing adds that main lacks counts)
//   ✗ the not-on-main test dropped (a line main still has, moved by the session, counts)
//   ✗ the no-letter-or-digit filter dropped from resurrected lines (a lone `}`)
//   ✗ a shared migration number never moving the verdict
//   ✗ the same file NAME counted as a clash (a PR stacked on this one)
//   ✗ this branch's migrations read off the base instead of the landing
//   ✗ the other PR's migrations not netted against the base (a stale PR carrying main's)
//   ✗ an unreadable main CI read as green
//   ✗ a page of only cancelled runs read as green
//   ✗ cancelled runs not stepped over (the newest run decides, whatever it says)
//   ✗ a red main never moving the verdict
//   ✗ the fix exception granted without this branch's own CI passing
//   ✗ the suspect files taken from the red commit alone instead of since the last green
//   ✗ the fix exception granted to a branch cut before main went red
//   ✗ a named PR that could not be read leaving the verdict CLEAN
//   ✗ migration numbers compared as text (3_ against 003_)
//   ✗ an empty base migration listing read as no duplicates
//
// MUTANTS added with CUL-1654 (the production line), run against the real script and
// its helper 2026-10-10, every one killed:
//
//   ✗ a production line never moving the verdict
//   ✗ .claude/hooks/ dropped from the gate paths
//   ✗ .claude/settings*.json dropped from the gate paths
//   ✗ a helper that failed read as "deploys nothing"
//   ✗ an import the walk could not resolve ignored
//   ✗ holds ignored (a held function's change read as deploying)
//   ✗ a released hold not read as deploying
//   ✗ a new function not read as deploying
//   ✗ an unreadable manifest read as holding nothing
//   ✗ a helper that failed with no message read as "deploys nothing" (the code review's
//     false CLEAN: a signal or an OOM kill says nothing on stderr)
//   ✗ main's last deploy run that failed, was manual, or was unread ignored (three mutants)
//   ✗ a deploy-run finding never moving the verdict
//   ✗ wrap.md dropped from the gate paths
//
// MUTANTS added with CUL-2234 (--verify, the landing's type check), run against the real
// script 2026-11-22, every one killed:
//
//   ✗ the "current" skip dropped (every landing type checked, CI's own tree included)
//   ✗ the "current" skip widened to every landing (a broken landing skipped)
//   ✗ the branch's own tree checked instead of the landing
//   ✗ tsc run in the session's working tree instead of the landing
//   ✗ a tsc type error never moving the verdict
//   ✗ a deno check type error never moving the verdict
//   ✗ a broken landing reported as REVIEW (clearable in writing) instead of CONFLICT
//   ✗ the step's glob quoted (scripts/*.deno.ts passed literally, never expanded)
//   ✗ the Deno version check dropped (a check at another version read as CI's)
//   ✗ a missing deno read as a pass
//   ✗ a missing node_modules read as a pass
//   ✗ a deno failure that names no type error (offline) read as a pass
//   ✗ the same read as a broken landing (exit 1) instead of a check that did not run
//   ✗ a ci.yml run: line with shell syntax run anyway
//
// Added after the isolated code review the same day (its two false passes and a
// misread), every one killed:
//
//   ✗ a landing that changes package-lock.json typed against the old node_modules
//   ✗ a missing or renamed "Deno check (scripts)" step skipped instead of exit 3
//   ✗ a lost local module (`Module not found "file://`) read as a check that did not run
//
// HOW DENO IS FAKED. CI's jest job has no Deno, so --verify's Deno is a stub named by
// MERGE_CHECK_DENO: a toy checker that fails when a file it is asked to check holds
// `use:NAME` and no checked-in file under supabase/ or scripts/ holds `def:NAME`, which is
// enough to build two trees that pass apart and fail together. A checked file holding
// `import:NAME` with no supabase/functions/NAME.ts fails as Deno does on a lost module. Its `--version` reports
// FAKE_DENO_VERSION (default CI's 2.9.4), FAKE_DENO_OFFLINE makes it fail the way an
// unreachable registry does, and FAKE_DENO_LOG records each call's directory and
// arguments. tsc is the REAL one, this repo's, linked into each fixture clone.
//
// HOW MAIN'S CI IS FAKED. The script reads it with `gh api`, and every case runs with a
// stub `gh` first on PATH (written under the fixture root) that serves a JSON file named
// by FAKE_GH_MAIN for main's runs, FAKE_GH_SIM for the simulator's on main and FAKE_GH_OWN for this branch's, and one PR from
// FAKE_GH_PULLS/<n>.json (CUL-2925), and fails like a 404 when the variable or file is unset. The default is one green run, so the cases written
// before CUL-1522 read main as green. The stub never touches the network.
//
// STATED BLIND SPOTS are in the script's header; the ones this file adds: nothing here
// exercises a binary file, a rename, or a file name git still quotes (the script exits 3
// on one by inspection, not by test), nor a machine with no `gh` or `jq` on PATH (the
// script says so and returns REVIEW, by inspection).

import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { createFixtureRoot, removeFixtureRoot } from './fixtureRoot';
import { fingerprintFunctions } from '../scripts/edge-deploy/fingerprint';
import { planDeploys } from '../scripts/edge-deploy/plan';

const REPO_ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'steward', 'merge-check.sh');
const ROLLBACK = path.join(REPO_ROOT, 'scripts', 'steward', 'rollback-cli.ts');

jest.setTimeout(180_000);

let clock = 1_790_000_000;

/**
 * Deterministic identity and dates, no user config, and no REPOSITORY leaking in: git
 * exports GIT_DIR to every hook it runs, so under the pre-push hook a fixture command would
 * act on the host repository (measured on the groom guard, 2026-10-02). Every inherited
 * GIT_* variable is dropped.
 */
function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const inherited: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(inherited)) {
    if (key.startsWith('GIT_')) delete inherited[key];
  }
  clock += 60;
  return {
    ...inherited,
    GIT_AUTHOR_NAME: 'merge-check guard',
    GIT_AUTHOR_EMAIL: 'guard@example.invalid',
    GIT_COMMITTER_NAME: 'merge-check guard',
    GIT_COMMITTER_EMAIL: 'guard@example.invalid',
    GIT_AUTHOR_DATE: `${clock} +0000`,
    GIT_COMMITTER_DATE: `${clock} +0000`,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    ...extra,
  };
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(), stdio: 'pipe' });
}

/** Run a git command that may fail (a merge that conflicts), returning its exit code. */
function gitStatus(cwd: string, args: string[]): number {
  try {
    git(cwd, args);
    return 0;
  } catch (e) {
    return (e as { status?: number }).status ?? -1;
  }
}

interface Run {
  code: number;
  out: string;
}

let ghBin = '';
let greenMain = '';
let greenDeploy = '';

interface CiRun {
  id: number;
  conclusion: string;
  sha: string;
  status?: string;
  event?: string;
  attempt?: number;
}

/** A page of ci.yml runs as the Actions API returns it, newest first; returns its path. */
function runsFile(name: string, runs: CiRun[]): string {
  const file = path.join(root, `${name}-${(seq += 1)}.json`);
  const workflow_runs = runs.map((r) => ({
    id: r.id,
    status: r.status ?? 'completed',
    conclusion: r.conclusion,
    head_sha: r.sha,
    event: r.event ?? 'push',
    run_attempt: r.attempt ?? 1,
    html_url: `https://ci.example.invalid/runs/${r.id}`,
  }));
  fs.writeFileSync(file, JSON.stringify({ total_count: runs.length, workflow_runs }), 'utf8');
  return file;
}

/** The repository as merge-check's `repo_slug` reads it off origin. */
const slugOf = (s: string): string => git(s, ['remote', 'get-url', 'origin']).trim().replace(/\.git\/?$/, '').replace(/\/+$/, '').replace(/^.*[:/]([^/:]+\/[^/:]+)$/, '$1');

// Every case passes the named issues' labels as none unless it says otherwise: left out,
// the self merge verdict holds (CUL-2874), which `NO_LABELS` asks for by name.
const NO_LABELS = '--no-labels-passed';
function check(cwd: string, args: string[] = [], extra: Record<string, string> = {}): Run {
  const withLabels = args.includes(NO_LABELS) ? args.filter((a) => a !== NO_LABELS) : args.includes('--labels') ? args : [...args, '--labels', 'none'];
  try {
    const out = execFileSync('bash', [SCRIPT, ...withLabels], {
      cwd,
      encoding: 'utf8',
      env: gitEnv({ PATH: `${ghBin}:${process.env.PATH ?? ''}`, FAKE_GH_MAIN: greenMain, FAKE_GH_DEPLOY: greenDeploy, ...extra }),
      stdio: 'pipe',
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? -1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

const lastLine = (out: string): string => out.trimEnd().split('\n').pop() ?? '';

const LIST = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
const lines = (...xs: string[]): string => `${xs.join('\n')}\n`;

const BASE_FILES: Record<string, string> = {
  'list.txt': lines(...LIST),
  'app.txt': lines('one', 'two', 'three'),
  'supabase/migrations/001_init.sql': 'create table a ();\n',
  // A duplicate number main already carries, as the real tree carries 018.
  'supabase/migrations/002_first.sql': 'create table b ();\n',
  'supabase/migrations/002_second.sql': 'create table c ();\n',
};

let root = '';
let seq = 0;

function write(dir: string, rel: string, body: string): void {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, 'utf8');
}

function commitAll(dir: string, message: string): void {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', message]);
}

interface Fixture {
  url: string;
  /** A clone on `main` that plays every other session landing its PR. */
  mainClone: string;
}

/** A bare origin whose `main` holds BASE_FILES. */
function fixture(): Fixture {
  seq += 1;
  const bare = path.join(root, `origin-${seq}.git`);
  git(root, ['init', '--quiet', '--bare', '--initial-branch=main', bare]);
  const mainClone = path.join(root, `main-${seq}`);
  fs.mkdirSync(mainClone, { recursive: true });
  git(mainClone, ['init', '--quiet', '--initial-branch=main']);
  for (const [rel, body] of Object.entries(BASE_FILES)) write(mainClone, rel, body);
  commitAll(mainClone, 'base');
  git(mainClone, ['remote', 'add', 'origin', bare]);
  git(mainClone, ['push', '--quiet', '-u', 'origin', 'main']);
  return { url: `file://${bare}`, mainClone };
}

function cloneOf(fx: Fixture, name: string): string {
  const dir = path.join(root, `${name}-${seq}`);
  git(root, ['clone', '--quiet', fx.url, dir]);
  return dir;
}

/** Another session's PR lands on main. */
function landOnMain(fx: Fixture, files: Record<string, string | null>, message: string): void {
  git(fx.mainClone, ['pull', '--quiet', '--ff-only', 'origin', 'main']);
  // null deletes the file, as a PR that removes it would.
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) git(fx.mainClone, ['rm', '--quiet', rel]);
    else write(fx.mainClone, rel, body);
  }
  commitAll(fx.mainClone, message);
  git(fx.mainClone, ['push', '--quiet', 'origin', 'main']);
}

/** A session: a clone on its own branch, one commit, pushed. */
function session(fx: Fixture, branch: string, files: Record<string, string>): string {
  const dir = cloneOf(fx, branch.replace(/\W+/g, '-'));
  git(dir, ['checkout', '--quiet', '-b', branch]);
  for (const [rel, body] of Object.entries(files)) write(dir, rel, body);
  commitAll(dir, `${branch} work`);
  git(dir, ['push', '--quiet', '-u', 'origin', branch]);
  return dir;
}

/** Bring main into a session branch; returns git merge's exit code. */
function mergeMain(dir: string): number {
  git(dir, ['fetch', '--quiet', 'origin', 'main']);
  return gitStatus(dir, ['merge', '--quiet', '--no-edit', 'origin/main']);
}

const sha = (file: string): string => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

beforeAll(() => {
  // Every case needs `merge-tree --write-tree`; say so once instead of nine bare exit 3s.
  const [major, minor] = (execFileSync('git', ['version'], { encoding: 'utf8' }).match(/(\d+)\.(\d+)/) ?? [])
    .slice(1)
    .map(Number);
  if (!(major > 2 || (major === 2 && minor >= 38))) {
    throw new Error(`merge-check needs git 2.38 or newer; this runner has ${major}.${minor}`);
  }
  root = createFixtureRoot('merge-check');
  ghBin = path.join(root, 'bin');
  fs.mkdirSync(ghBin, { recursive: true });
  fs.writeFileSync(
    path.join(ghBin, 'gh'),
    [
      '#!/usr/bin/env bash',
      '# A stand-in for `gh api`: main\'s runs or this branch\'s, from files the case names.',
      'for a in "$@"; do case "$a" in repos/*) endpoint=$a ;; esac; done',
      'case "${endpoint:-}" in',
      '  *edge-deploy.yml*) src=${FAKE_GH_DEPLOY:-} ;;',
      '  *sim-smoke.yml*) src=${FAKE_GH_SIM:-} ;;',
      // One PR (CUL-2925): FAKE_GH_PULLS/<n>.json, else a 404.
      '  */pulls/*) src=${FAKE_GH_PULLS:+$FAKE_GH_PULLS/${endpoint##*/}.json}; [ -f "${src:-/nonexistent}" ] || src= ;;',
      // GitHub answers head_sha with status= by an empty page (measured 2026-11-22), so the stub does too.
      '  *head_sha=*status=*) echo \'{"total_count":0,"workflow_runs":[]}\'; exit 0 ;;',
      '  *head_sha=*) src=${FAKE_GH_OWN:-} ;;',
      '  *branch=*) src=${FAKE_GH_MAIN:-} ;;',
      '  *) src= ;;',
      'esac',
      'if [ -z "$src" ]; then echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi',
      'cat "$src"',
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(ghBin, 'deno'),
    [
      '#!/usr/bin/env bash',
      '# A stand-in for `deno` (see the header): --version, and a toy `deno check`.',
      'if [ "${1:-}" = "--version" ]; then echo "deno ${FAKE_DENO_VERSION:-2.9.4} (stub)"; exit 0; fi',
      '[ "${1:-}" = "check" ] || { echo "stub deno: unexpected $*" >&2; exit 64; }',
      'shift',
      'if [ -n "${FAKE_DENO_LOG:-}" ]; then echo "$PWD :: $*" >>"$FAKE_DENO_LOG"; fi',
      'if [ -n "${FAKE_DENO_OFFLINE:-}" ]; then echo "error: Import \'https://deno.land/std/x.ts\' failed: connection refused" >&2; exit 1; fi',
      'files=()',
      'for a in "$@"; do',
      '  case "$a" in --*) continue ;; esac',
      '  if [ -d "$a" ]; then while IFS= read -r f; do files+=("$f"); done < <(find "$a" -type f -name "*.ts" | sort)',
      '  elif [ -f "$a" ]; then files+=("$a")',
      '  else echo "error: Module not found \"$a\"" >&2; exit 1; fi',
      'done',
      'for f in ${files[@]+"${files[@]}"}; do',
      '  for m in $(grep -hoE "import:[a-z]+" "$f" | sed "s/import://"); do',
      '    if [ ! -f "supabase/functions/$m.ts" ]; then echo "error: Module not found \\"file://$PWD/supabase/functions/$m.ts\\"."; echo "    at file://$PWD/$f:1:1"; exit 1; fi',
      '  done',
      'done',
      'defs=$(grep -rhoE "def:[a-z]+" supabase scripts 2>/dev/null | sed "s/def://" | sort -u)',
      'bad=0',
      'for f in ${files[@]+"${files[@]}"}; do',
      '  for u in $(grep -hoE "use:[a-z]+" "$f" | sed "s/use://"); do',
      '    if ! printf "%s\\n" "$defs" | grep -qx "$u"; then echo "TS2304 [ERROR]: Cannot find name \'$u\'."; echo "    at file://$PWD/$f:1:1"; bad=1; fi',
      '  done',
      'done',
      'if [ "$bad" -ne 0 ]; then echo "error: Type checking failed."; exit 1; fi',
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o755 },
  );
  greenMain = runsFile('green', [{ id: 11, conclusion: 'success', sha: 'a'.repeat(40) }]);
  greenDeploy = runsFile('deploy-green', [{ id: 21, conclusion: 'success', sha: 'a'.repeat(40) }]);
});

afterAll(() => {
  removeFixtureRoot(root);
  root = '';
});

describe('scripts/steward/merge-check.sh', () => {
  // Under pipefail, `printf … | grep -q` answers no when grep leaves while printf still writes. A good
  // verdict read that way was held once in thousands of runs, and a hold could lose its own warning.
  // Whatever feeds it and however the answer is asked for: eight other spellings failed the same way.
  const early = (script: string) =>
    script
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .join('\n')
      .replace(/([|\\])\n\s*/g, '$1 ')
      .split('\n')
      .filter((l) => /[^|]\|\s*(?:\\\s*)?grep\b[^|]*\s(?:-[A-Za-z]*[qm]|--(?:quiet|silent|max-count))/.test(l));
  it('asks no question through a pipe that can close early', () => {
    const script = fs.readFileSync(SCRIPT, 'utf8');
    expect(script).toContain('set -uo pipefail');
    expect(early(script)).toEqual([]);
  });
  it.each(['printf "%s\\n" "$1" | grep -q x', 'echo "$1" | grep -q x', 'echo "$1" | grep -E -q x', 'cat "$f" | grep -Eq x', 'echo "$1" | grep --quiet x', 'echo "$1" | grep -m1 x', 'echo "$1" | grep -e x -q', 'echo "$1" |\n    grep -q x', 'echo "$1" \\\n    | grep -q x'])('and knows one when it sees it: %j', (line) => {
    expect(early(`if ${line}; then\n  :\nfi`)).toHaveLength(1);
  });
  it.each(['grep -q x <<<"$1"', 'a || grep -q x "$f"', 'printf "%s\\n" "$1" | grep -c x', '# echo "$1" | grep -q x', 'echo "$1" | grep x | sort -m'])('and no other for one: %j', (line) => {
    expect(early(`${line}\n`)).toEqual([]);
  });

  it('a branch that adds a file and deletes a line it saw lands CLEAN while main moves elsewhere, and touches nothing', () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });
    write(s, 'list.txt', lines('alpha', 'bravo', 'charlie', 'echo')); // `delta` was there at the fork
    commitAll(s, 'a second commit');
    landOnMain(fx, { 'app.txt': lines('one', 'two', 'three', 'four') }, 'another PR lands');

    // A stale stat on a tracked file is what makes a plain `git status` rewrite the index.
    fs.utimesSync(path.join(s, 'app.txt'), new Date(2001, 0, 1), new Date(2001, 0, 1));
    const index = sha(path.join(s, '.git', 'index'));
    const headBefore = git(s, ['rev-parse', 'HEAD']);

    const r = check(s);
    expect(r.code).toBe(0);
    expect(r.out).toContain('(2 ahead, 1 behind)');
    expect(r.out).toContain('main: clean (lands 2 files)');
    // A deletion of a line the session saw at its fork point is its own edit, not a loss.
    expect(r.out).toContain('lost lines: none');
    expect(r.out).toContain('migration numbers: no new duplicates');
    expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
    expect(sha(path.join(s, '.git', 'index'))).toBe(index);
    expect(git(s, ['rev-parse', 'HEAD'])).toBe(headBefore);
  });

  it('both sides editing one line is a CONFLICT that names the file, exit 1', () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'list.txt': lines('alpha', 'bravo', 'charlie (branch)', 'delta', 'echo') });
    landOnMain(fx, { 'list.txt': lines('alpha', 'bravo', 'charlie (main)', 'delta', 'echo') }, 'another PR lands');

    const r = check(s);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/main: CONFLICT in 1 files\n {2}list\.txt\n/);
    expect(r.out).toContain('lost lines: skipped until the conflict is resolved');
    expect(lastLine(r.out)).toBe('MERGE CHECK: CONFLICT');
  });

  // THE REGRESSION. One history, two resolutions. Both sessions inserted an entry after
  // `bravo`; main inserted its own there and appended `foxtrot-m` and a lone `}` further
  // down. Taking the branch side of the file wholesale (`git checkout --ours`) is the
  // careless resolution: it reverts main's entry AND drops the append that never conflicted
  // at all. Keeping both entries is the careful one. The script must tell them apart, name
  // what the careless one dropped (outright deletions first), and say the same thing from
  // a subdirectory and with a warning on stderr: the three ways its first draft said CLEAN.
  it('a resolution that takes its own side wholesale is REVIEW and names each line it dropped; keeping both is CLEAN', () => {
    const fx = fixture();
    const branchSide = lines('alpha', 'bravo', 'bravo-b', 'charlie', 'delta', 'echo');
    const careless = session(fx, 'claude/careless', { 'list.txt': branchSide });
    const careful = session(fx, 'claude/careful', { 'list.txt': branchSide });
    landOnMain(
      fx,
      { 'list.txt': lines('alpha', 'bravo', 'bravo-m', 'charlie', 'delta', 'echo', 'foxtrot-m', '}') },
      'another PR lands',
    );

    expect(mergeMain(careless)).not.toBe(0);
    expect(mergeMain(careful)).not.toBe(0);
    git(careless, ['checkout', '--ours', '--', 'list.txt']);
    commitAll(careless, 'merge main, take ours');
    write(careful, 'list.txt', lines('alpha', 'bravo', 'bravo-b', 'bravo-m', 'charlie', 'delta', 'echo', 'foxtrot-m', '}'));
    commitAll(careful, 'merge main, keep both');

    const a = check(careless);
    expect(a.code).toBe(2);
    expect(a.out).toContain('main: clean (lands 1 files)');
    // Two, not three: the lone `}` carries no letter or digit (a stated blind spot).
    expect(a.out).toContain('lost lines: 2 in 1 file(s) (list.txt 2)');
    expect(a.out).toContain('1 deleted outright, 1 replaced in their hunk');
    expect(a.out).toMatch(/\n {2}deleted {3}list\.txt: foxtrot-m\n {2}replaced {2}list\.txt: bravo-m\n/);
    expect(lastLine(a.out)).toBe('MERGE CHECK: REVIEW');

    const fromSubdir = check(path.join(careless, 'supabase'));
    expect(fromSubdir.code).toBe(2);
    expect(fromSubdir.out).toContain('lost lines: 2 in 1 file(s) (list.txt 2)');

    const traced = check(careless, [], { GIT_TRACE: '1' });
    expect(traced.code).toBe(2);
    expect(traced.out).toContain('lost lines: 2 in 1 file(s) (list.txt 2)');

    const b = check(careful);
    expect(b.code).toBe(0);
    expect(b.out).toContain('lost lines: none');
    expect(lastLine(b.out)).toBe('MERGE CHECK: CLEAN');
  });

  it('a resolution committed with its conflict markers in is REVIEW, though it loses nothing', () => {
    const fx = fixture();
    const s = session(fx, 'claude/markers', { 'list.txt': lines('alpha', 'bravo', 'charlie (branch)', 'delta', 'echo') });
    landOnMain(fx, { 'list.txt': lines('alpha', 'bravo', 'charlie (main)', 'delta', 'echo') }, 'another PR lands');
    expect(mergeMain(s)).not.toBe(0);
    commitAll(s, 'merge main, markers and all');

    const r = check(s);
    expect(r.code).toBe(2);
    expect(r.out).toContain('lost lines: none');
    expect(r.out).toContain('conflict markers: landing adds 2 line(s) opening or closing a conflict');
    expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');
  });

  it("a line of main's that the session only MOVED within its file is kept, not lost", () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'list.txt': lines('alpha (b)', 'bravo', 'charlie', 'delta', 'echo') });
    landOnMain(fx, { 'list.txt': lines('alpha', 'bravo', 'charlie', 'delta', 'echo', 'golf-m') }, 'another PR lands');
    expect(mergeMain(s)).toBe(0);
    write(s, 'list.txt', lines('golf-m', 'alpha (b)', 'bravo', 'charlie', 'delta', 'echo'));
    commitAll(s, 'move golf-m to the top');

    const r = check(s);
    expect(r.out).toContain('lost lines: none');
    expect(r.code).toBe(0);
  });

  // A file main added after the fork, deleted by the branch: the fork side and the landed
  // side are both empty, which is exactly the input NR==FNR mistakes for its first set. The
  // non-ASCII name is the case core.quotePath would otherwise hide, and 25 lines is past
  // the default list of 20.
  it('a file main added and the branch deleted is lost line by line, named raw, and --all lists every line', () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });
    const added = Array.from({ length: 25 }, (_, i) => `entry ${i + 1}`);
    landOnMain(fx, { 'notes/café.txt': lines(...added) }, 'another PR adds a file');
    expect(mergeMain(s)).toBe(0);
    git(s, ['rm', '--quiet', 'notes/café.txt']);
    commitAll(s, 'drop it');

    const r = check(s);
    expect(r.code).toBe(2);
    expect(r.out).toContain('lost lines: 25 in 1 file(s) (notes/café.txt 25)');
    expect(r.out).toContain('25 deleted outright, 0 replaced in their hunk');
    expect(r.out).toContain('  deleted   notes/café.txt: entry 1\n');
    expect(r.out).toContain('(+5 more; --all lists them)');
    expect(r.out).not.toContain('entry 25\n');

    const all = check(s, ['--all']);
    expect(all.out).toContain('  deleted   notes/café.txt: entry 25\n');
    expect(all.out).not.toContain('more; --all lists them');
  });

  it('a new duplicate migration number is REVIEW; the duplicate main already carries is not', () => {
    const fx = fixture();
    const dup = session(fx, 'claude/dup', { 'supabase/migrations/003_branch.sql': 'create table d ();\n' });
    const ok = session(fx, 'claude/ok', { 'supabase/migrations/004_branch.sql': 'create table e ();\n' });
    landOnMain(fx, { 'supabase/migrations/003_main.sql': 'create table f ();\n' }, 'another PR lands');
    // Cut after 003_main landed, so it carries main's file: that is main's number, not its.
    session(fx, 'claude/later', { 'feature.txt': 'later\n' });

    const a = check(dup, ['claude/later']);
    expect(a.code).toBe(2);
    expect(a.out).toContain('migration numbers: landing adds a duplicate 003');
    expect(a.out).not.toMatch(/duplicate .*002/);
    expect(a.out).not.toContain('shared with another open PR');

    // Numbers compare as numbers: 3_ is slot 003, beside main's 003_main and o1's 003.
    const short = session(fx, 'claude/short', { 'supabase/migrations/3_short.sql': 'create table g ();\n' });
    const c = check(short, ['claude/dup']);
    expect(c.out).toContain('migration numbers: landing adds a duplicate 003');
    expect(c.out).toContain('migration 003: this branch adds 3_short.sql and claude/dup adds 003_branch.sql');
    expect(c.code).toBe(2);
    expect(lastLine(a.out)).toBe('MERGE CHECK: REVIEW');

    // The PM's `apply 004` is the merge word for a migration PR alone (CUL-2874).
    const b = check(ok, ['--applied', '004']);
    expect(b.code).toBe(0);
    expect(b.out).toContain('migration numbers: no new duplicates');
  });

  it('reports shared files and the conflicts landing would cause, as a squash, and other PRs never move the verdict', () => {
    const fx = fixture();
    const o1 = session(fx, 'claude/o1', { 'list.txt': lines('alpha (o1)', 'bravo', 'charlie', 'delta', 'echo') });
    session(fx, 'claude/o2', { 'app.txt': lines('one', 'two', 'three (o2)') });
    session(fx, 'claude/o3', { 'list.txt': lines('alpha', 'bravo', 'charlie', 'delta', 'echo (o3)') });
    // Cut before main moves, so the landing is simulated rather than read off a ref.
    const s = session(fx, 'claude/s', { 'list.txt': lines('alpha (s)', 'bravo', 'charlie', 'delta', 'echo') });
    // A PR stacked on this one, editing the same line again: harmless while the two share
    // commits, a conflict once this one is squashed onto main under a new id.
    const part2 = cloneOf(fx, 'part2');
    git(part2, ['checkout', '--quiet', 'claude/s']);
    git(part2, ['checkout', '--quiet', '-b', 'claude/part2']);
    write(part2, 'list.txt', lines('alpha (part2)', 'bravo', 'charlie', 'delta', 'echo'));
    commitAll(part2, 'part 2');
    git(part2, ['push', '--quiet', '-u', 'origin', 'claude/part2']);
    // Main also touches app.txt, a file only o2 edits: it must not read as shared with s.
    landOnMain(
      fx,
      { 'list.txt': lines('alpha', 'bravo', 'charlie', 'delta', 'echo (main)'), 'app.txt': lines('one (main)', 'two', 'three') },
      'another PR lands',
    );

    const others = ['claude/o1', 'claude/o2', 'origin/claude/o3', 'claude/part2', 'claude/s'];
    const r = check(s, others);
    expect(r.code).toBe(0);
    expect(r.out).toContain('(1 ahead, 1 behind)');
    expect(r.out).toContain(
      '  claude/o1: shares 1 file(s) (list.txt); conflicts with main now: none; new conflicts if you land: list.txt',
    );
    expect(r.out).toContain('  claude/o2: shares nothing; conflicts with main now: none; new conflicts if you land: none');
    // o3 already conflicts with main on its own; landing this branch adds nothing to that.
    expect(r.out).toContain(
      '  claude/o3: shares 1 file(s) (list.txt); conflicts with main now: list.txt; new conflicts if you land: none',
    );
    expect(r.out).toContain(
      '  claude/part2: shares 1 file(s) (list.txt); conflicts with main now: none; new conflicts if you land: list.txt',
    );
    expect(r.out).not.toMatch(/ {2}claude\/s:/); // the branch itself is skipped
    expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');

    // A PR the session named and the check could not read is REVIEW: its migrations went
    // unchecked (the code review's false CLEAN).
    const gone = check(s, [...others, 'claude/gone']);
    expect(gone.out).toContain('  claude/gone: not found on origin');
    expect(gone.out).toContain('note: could not fetch claude/gone');
    expect(gone.out).toContain('other open PRs not read: claude/gone; their migration numbers went unchecked');
    expect(gone.code).toBe(2);

    // o1 is rewritten and force-pushed; the next run must see the new tip, not the old one.
    // `charlie` is two lines from `alpha (s)` and two from `echo (main)`: no conflict either way.
    write(o1, 'list.txt', lines('alpha', 'bravo', 'charlie (o1)', 'delta', 'echo'));
    git(o1, ['add', '-A']);
    git(o1, ['commit', '--quiet', '--amend', '-m', 'claude/o1 work, rewritten']);
    git(o1, ['push', '--quiet', '--force', 'origin', 'claude/o1']);
    const again = check(s, others);
    expect(again.out).not.toContain('could not fetch claude/o1');
    expect(again.out).toContain('  claude/o1: shares 1 file(s) (list.txt); conflicts with main now: none; new conflicts if you land: none');
  });

  it('after a merge, --head origin/main reports which open PRs now conflict with main', () => {
    const fx = fixture();
    session(fx, 'claude/o1', { 'list.txt': lines('alpha (o1)', 'bravo', 'charlie', 'delta', 'echo') });
    landOnMain(fx, { 'list.txt': lines('alpha (s)', 'bravo', 'charlie', 'delta', 'echo') }, 'the session PR, squash-merged');
    const any = cloneOf(fx, 'post-merge');

    const r = check(any, ['--head', 'origin/main', 'claude/o1']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('main: clean (lands 0 files)');
    expect(r.out).toContain('  claude/o1: conflicts with main now: list.txt\n');
    expect(r.out).not.toContain('new conflicts if you land');
    expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
  });

  it('says so when uncommitted work is not part of the check', () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });
    write(s, 'scratch.txt', 'not committed\n');

    const r = check(s);
    expect(r.out).toContain('note: uncommitted changes are not checked');
    expect(r.code).toBe(0);
  });

  // A check that could not run is never a pass. A branch whose first-parent history never
  // reaches main's is what a clone too shallow to hold the fork looks like (the merge base
  // is still found through the merge of main); an orphan branch builds it deterministically.
  it('exits 3, never CLEAN, when it cannot find a merge base or a fork point', () => {
    const fx = fixture();
    const orphan = cloneOf(fx, 'orphan');
    git(orphan, ['checkout', '--quiet', '--orphan', 'claude/orphan']);
    git(orphan, ['rm', '-r', '--quiet', '-f', '.']);
    write(orphan, 'other.txt', 'unrelated\n');
    git(orphan, ['add', 'other.txt']);
    git(orphan, ['commit', '--quiet', '-m', 'an unrelated root']);

    const noBase = check(orphan, ['--no-fetch']);
    expect(noBase.code).toBe(3);
    expect(noBase.out).toContain('no merge base');

    git(orphan, ['merge', '--quiet', '--no-edit', '--allow-unrelated-histories', 'origin/main']);
    const noFork = check(orphan, ['--no-fetch']);
    expect(noFork.code).toBe(3);
    expect(noFork.out).toContain('no fork point');
    expect(noFork.out).not.toContain('MERGE CHECK: CLEAN');
  });

  // Git quotes such a name, and a quoted path matches nothing on the deny list.
  it('exits 3 on a changed path git quotes, so a kept file never lands under an odd name', () => {
    const s = session(fixture(), 'claude/odd', { 'supabase/migrations/099_a"b.sql': 'select 1;\n' });
    const r = check(s, ['--no-fetch']);
    expect(r.code).toBe(3);
    expect(r.out).toContain('a changed path has a character git quotes');
    expect(r.out).not.toContain('MERGE CHECK: CLEAN');
  });

  it('exits 3 outside a repository, on an unknown option, and on a ref that does not exist', () => {
    const outside = path.join(root, 'not-a-repo');
    fs.mkdirSync(outside, { recursive: true });
    const a = check(outside, [], { GIT_CEILING_DIRECTORIES: root });
    expect(a.code).toBe(3);
    expect(a.out).toContain('not inside a git work tree');

    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });
    const b = check(s, ['--bogus']);
    expect(b.code).toBe(3);
    expect(b.out).toContain('unknown option --bogus');

    const c = check(s, ['--no-fetch', '--base', 'origin/nope']);
    expect(c.code).toBe(3);
    expect(c.out).toContain('no such ref: origin/nope');

    // A base with no migration listing would read as "no duplicates": refused instead.
    git(fx.mainClone, ['pull', '--quiet', '--ff-only', 'origin', 'main']);
    git(fx.mainClone, ['rm', '-r', '--quiet', 'supabase/migrations']);
    commitAll(fx.mainClone, 'no migrations');
    git(fx.mainClone, ['push', '--quiet', 'origin', 'main']);
    const d = check(s);
    expect(d.code).toBe(3);
    expect(d.out).toContain('no migrations listed under supabase/migrations/');
  });
  // RESURRECTED LINES (CUL-1522). Main deletes `delta` and a lone `}`; the branch rewrote
  // `charlie`, the line beside them, so the two conflict. Taking the branch's side
  // wholesale brings `delta` back, a line main deleted after this branch forked that no
  // clean merge would keep, and loses nothing, so the resurrection is the ONLY finding
  // (the `}` has no letter or digit and is not reported). The careful resolution keeps
  // main's deletions and moves `echo`, a line main still has, to the top.
  it('a resolution that brings back a line main deleted after the fork is REVIEW and names it; combining is CLEAN', () => {
    const fx = fixture();
    landOnMain(fx, { 'res.txt': lines('alpha', 'bravo', 'charlie', 'delta', '}', 'echo') }, 'a file to fork from');
    const branchSide = lines('alpha', 'bravo', 'charlie (b)', 'delta', '}', 'echo');
    const careless = session(fx, 'claude/careless', { 'res.txt': branchSide });
    const careful = session(fx, 'claude/careful', { 'res.txt': branchSide });
    landOnMain(fx, { 'res.txt': lines('alpha', 'bravo', 'charlie', 'echo') }, 'main deletes delta');

    expect(mergeMain(careless)).not.toBe(0);
    expect(mergeMain(careful)).not.toBe(0);
    git(careless, ['checkout', '--ours', '--', 'res.txt']);
    commitAll(careless, 'merge main, take ours');
    write(careful, 'res.txt', lines('echo', 'alpha', 'bravo', 'charlie (b)'));
    commitAll(careful, 'merge main, keep its deletions');

    const a = check(careless);
    expect(a.out).toContain('resurrected lines: 1 in 1 file(s) (res.txt 1), deleted on main after this branch forked');
    expect(a.out).toContain('\n  back      res.txt: delta\n');
    expect(a.out).toContain('lost lines: none');
    expect(a.out).not.toMatch(/back {6}res\.txt: \}/);
    expect(a.code).toBe(2);
    expect(lastLine(a.out)).toBe('MERGE CHECK: REVIEW');

    const b = check(careful);
    expect(b.out).toContain('resurrected lines: none');
    expect(b.code).toBe(0);
    expect(lastLine(b.out)).toBe('MERGE CHECK: CLEAN');
  });

  // THE 10/5 PAIR, in miniature (CUL-1522): two open PRs each add the next migration, in
  // different files. Git sees nothing; the check names both. A PR stacked on this one
  // carries the SAME file and is no clash, another PR's different number is none either,
  // and a stale PR that still carries a migration main already has is not holding it.
  // Renumbering clears it.
  it('a migration number another open PR adds is REVIEW naming both; the same file, another number or main\'s own file is not', () => {
    const fx = fixture();
    session(fx, 'claude/o1', { 'supabase/migrations/003_o1.sql': 'create table o1 ();\n' });
    session(fx, 'claude/o2', { 'supabase/migrations/004_o2.sql': 'create table o2 ();\n' });
    session(fx, 'claude/stale', { 'supabase/migrations/005_main.sql': 'create table m ();\n' });
    const s = session(fx, 'claude/s', { 'supabase/migrations/003_s.sql': 'create table s ();\n' });
    const part2 = cloneOf(fx, 'part2');
    git(part2, ['checkout', '--quiet', 'claude/s']);
    git(part2, ['checkout', '--quiet', '-b', 'claude/part2']);
    write(part2, 'feature.txt', 'part 2\n');
    commitAll(part2, 'part 2');
    git(part2, ['push', '--quiet', '-u', 'origin', 'claude/part2']);
    landOnMain(fx, { 'supabase/migrations/005_main.sql': 'create table m ();\n' }, 'the stale PR\'s migration lands');

    const others = ['claude/o1', 'claude/o2', 'claude/stale', 'claude/part2'];
    const a = check(s, others);
    expect(a.out).toContain('migration numbers: no new duplicates');
    expect(a.out).toContain('migration numbers shared with another open PR:\n  migration 003: this branch adds 003_s.sql and claude/o1 adds 003_o1.sql\n');
    expect(a.out).not.toMatch(/migration 00[45]:/);
    expect(a.out).not.toContain('claude/part2 adds');
    expect(a.code).toBe(2);
    expect(lastLine(a.out)).toBe('MERGE CHECK: REVIEW');

    git(s, ['mv', 'supabase/migrations/003_s.sql', 'supabase/migrations/006_s.sql']);
    commitAll(s, 'renumber 003 -> 006');
    const b = check(s, [...others, '--applied', '006']);
    expect(b.out).not.toContain('migration numbers shared with another open PR');
    expect(b.code).toBe(0);
    expect(lastLine(b.out)).toBe('MERGE CHECK: CLEAN');
  });

  // A RED MAIN (CUL-1522). Main went red when a PR changed app.txt, and one more PR
  // (more.txt) landed on top of the red. Its CI is read through `gh api`, newest run
  // first, with a cancelled run (main's concurrency cancels superseded pushes) on top.
  it('a red main is REVIEW naming the run and the files changed since it was green, unless this branch is the fix and its CI passed', () => {
    const fx = fixture();
    const unrelated = session(fx, 'claude/unrelated', { 'feature.txt': 'new\n' });
    const green = git(fx.mainClone, ['rev-parse', 'HEAD']).trim();
    landOnMain(fx, { 'app.txt': lines('one', 'two', 'three (broken)') }, 'the PR that turned main red');
    landOnMain(fx, { 'more.txt': 'more\n' }, 'one more PR lands on the red');
    const red = git(fx.mainClone, ['rev-parse', 'HEAD']).trim();
    // Cut from the red main, so the fix replaces a line it saw: nothing is lost.
    const fix = session(fx, 'claude/fix', { 'app.txt': lines('one', 'two', 'three (fixed)') });
    const fixHead = git(fix, ['rev-parse', 'HEAD']).trim();

    const redMain = runsFile('red', [
      { id: 23, conclusion: 'cancelled', sha: red },
      { id: 22, conclusion: 'failure', sha: red },
      { id: 21, conclusion: 'success', sha: green },
    ]);
    const ownGreen = runsFile('own-green', [{ id: 31, conclusion: 'success', sha: fixHead }]);
    const ownRed = runsFile('own-red', [{ id: 32, conclusion: 'failure', sha: fixHead }]);

    const a = check(unrelated, [], { FAKE_GH_MAIN: redMain });
    expect(a.out).toContain(`main's CI: RED (run https://ci.example.invalid/runs/22 on ${red.slice(0, 7)}, failure)`);
    expect(a.out).toContain('changed since main was last green: app.txt, more.txt');
    expect(a.code).toBe(2);
    expect(lastLine(a.out)).toBe('MERGE CHECK: REVIEW');

    const b = check(fix, [], { FAKE_GH_MAIN: redMain, FAKE_GH_OWN: ownGreen });
    expect(b.out).toContain('this branch touches app.txt and its own CI passed (run 31): treated as the fix');
    expect(b.code).toBe(0);
    expect(lastLine(b.out)).toBe('MERGE CHECK: CLEAN');

    const c = check(fix, [], { FAKE_GH_MAIN: redMain, FAKE_GH_OWN: ownRed });
    expect(c.out).toContain("main's CI: RED");
    expect(c.code).toBe(2);

    // Touches the file and its CI passed, but it was cut BEFORE main went red: its green
    // run never met the breakage, so it is not the fix (the code review's wrong grant).
    const stale = cloneOf(fx, 'stale-fix');
    git(stale, ['checkout', '--quiet', '-b', 'claude/stale-fix', green]);
    write(stale, 'app.txt', lines('one', 'two', 'three (stale)'));
    commitAll(stale, 'touch app.txt before main went red');
    const staleHead = git(stale, ['rev-parse', 'HEAD']).trim();
    const staleGreen = runsFile('stale-green', [{ id: 33, conclusion: 'success', sha: staleHead }]);
    const e = check(stale, ['--no-fetch'], { FAKE_GH_MAIN: redMain, FAKE_GH_OWN: staleGreen });
    expect(e.out).toContain("main's CI: RED");
    expect(e.out).not.toContain('treated as the fix');
    expect(e.code).not.toBe(0);

    // Cancelled on top of a green run is green: the cancelled run says nothing.
    const cancelledThenGreen = runsFile('cancelled-green', [
      { id: 42, conclusion: 'cancelled', sha: red },
      { id: 41, conclusion: 'success', sha: red },
    ]);
    const d = check(unrelated, [], { FAKE_GH_MAIN: cancelledThenGreen });
    expect(d.out).toContain(`main's CI: green (run 41 on ${red.slice(0, 7)})`);
    expect(d.code).toBe(0);
  });

  // CUL-2860: ci-rerun.yml reruns a failed main run once, in place, so while it runs the
  // red run is not completed. Read past, main would read as the older green run.
  it("a failed main run being rerun is REVIEW until it completes; a new push in flight is not", () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });
    const rerunning = runsFile('rerunning', [
      { id: 62, conclusion: '', status: 'in_progress', attempt: 2, sha: 'd'.repeat(40) },
      { id: 61, conclusion: 'success', sha: 'e'.repeat(40) },
    ]);
    const r = check(s, [], { FAKE_GH_MAIN: rerunning });
    expect(r.out).toContain(`main's CI: RERUNNING (run https://ci.example.invalid/runs/62 on ddddddd is being run again)`);
    expect(r.code).toBe(2);
    expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');

    // A first attempt in flight is a new push: still not read, as before.
    const newPush = runsFile('new-push', [
      { id: 64, conclusion: '', status: 'in_progress', attempt: 1, sha: 'd'.repeat(40) },
      { id: 63, conclusion: 'success', sha: 'e'.repeat(40) },
    ]);
    const n = check(s, [], { FAKE_GH_MAIN: newPush });
    expect(n.out).toContain("main's CI: green (run 63 on eeeeeee)");
    expect(n.code).toBe(0);

    // The rerun that completes red is the red it was.
    const rerunRed = runsFile('rerun-red', [
      { id: 66, conclusion: 'failure', attempt: 2, sha: 'd'.repeat(40) },
      { id: 65, conclusion: 'success', sha: 'e'.repeat(40) },
    ]);
    expect(check(s, [], { FAKE_GH_MAIN: rerunRed }).out).toContain("main's CI: RED");
  });

  // The simulator's run on main holds nothing (CUL-2854, D6), so it moves no verdict. It is said
  // to whoever merges next, since nothing may wake dispatch after the run ends (CUL-3367).
  it('a red simulator run on main, or a cancelled one, is a note beside a CLEAN verdict; a green or unread one is silent', () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });
    const sim = (...runs: CiRun[]) => {
      const r = check(s, [], { FAKE_GH_SIM: runsFile('sim', runs) });
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      return r.out.split('\n').filter((l) => /simulator/.test(l));
    };
    const run = (id: number, conclusion: string, status = 'completed'): CiRun => ({ id, conclusion, status, sha: 'd'.repeat(40) });
    const ask = (id: number) => `nothing has run the app since, so ask for it again: gh api -X POST repos/${slugOf(s)}/actions/runs/${id}/rerun-failed-jobs`;
    // GitHub ends a run no Mac took as a failure, so a red one says how to tell the two apart.
    // Its words, and every other way it can end, are `simNotes`' own (scripts/steward/checks.test.ts).
    const red = (then: string) => `note: the simulator run on main says failure at ddddddddd (https://ci.example.invalid/runs/71). It holds nothing. If steps of it ran, read it, and file what it found if nobody has. If none did, no Mac was free${then}`;
    expect(sim(run(71, 'failure'), run(70, 'success'))).toEqual([red(` and ${ask(71)}`)]);
    // Read past a run still going and one a newer merge replaced, to the newest that ended.
    expect(sim(run(73, '', 'in_progress'), run(72, 'cancelled'), run(71, 'failure'))).toEqual([red(', and a newer run is on its way (https://ci.example.invalid/runs/73)')]);
    const cut = `note: the newest simulator run on main was cancelled (https://ci.example.invalid/runs/74): it ran out of time or was stopped, and ${ask(74)}`;
    expect(sim(run(74, 'cancelled'), run(70, 'success'))).toEqual([cut]);
    expect(sim(run(74, 'cancelled'), run(71, 'failure'))).toEqual([red(''), cut]);
    expect(sim(run(71, 'success'), run(70, 'failure'))).toEqual([]);
    expect(sim()).toEqual([]);
    expect(check(s).out).not.toMatch(/simulator/);
  });

  // Never read silence as green: a failed read, and a page with no run that passed or
  // failed, are both REVIEW.
  it('main\'s CI that cannot be read is REVIEW, never CLEAN', () => {
    const fx = fixture();
    const s = session(fx, 'claude/feature', { 'feature.txt': 'new\n' });

    const unread = check(s, [], { FAKE_GH_MAIN: '' });
    expect(unread.out).toContain("main's CI: could not read (gh: Not Found (HTTP 404)");
    expect(unread.code).toBe(2);
    expect(lastLine(unread.out)).toBe('MERGE CHECK: REVIEW');

    const onlyCancelled = runsFile('cancelled', [
      { id: 51, conclusion: 'cancelled', sha: 'b'.repeat(40) },
      { id: 50, conclusion: '', status: 'in_progress', sha: 'c'.repeat(40) },
    ]);
    const silent = check(s, [], { FAKE_GH_MAIN: onlyCancelled });
    expect(silent.out).toContain('silence is not green');
    expect(silent.code).toBe(2);
  });

  // CUL-1654: merging to main deploys every Edge Function whose shipping code changed, so
  // a landing that deploys, or that edits the gate's own files, is REVIEW and never
  // clears in writing. The fixture's functions import `lib/` the way the real ones do, so
  // the closure walk exercised is the deploy workflow's own.
  describe('production writes (CUL-1654)', () => {
    const FUNCTIONS: Record<string, string> = {
      'supabase/functions/fn-a/index.ts': "import { shared } from '../../../lib/shared.ts';\nexport const a = shared;\n",
      'supabase/functions/fn-held/index.ts': "export const held = 1;\n",
      'supabase/functions/deploy-manifest.json': JSON.stringify({ holds: { 'fn-held': { ref: 'CUL-1' } } }),
      'lib/shared.ts': 'export const shared = 1;\n',
      'lib/haptics.ts': 'export const unused = 1;\n',
    };

    /** A fixture whose main already carries the functions above. */
    function withFunctions(): Fixture {
      const fx = fixture();
      landOnMain(fx, FUNCTIONS, 'functions');
      return fx;
    }

    it('a landing that changes no function and no gate file says so and stays CLEAN', () => {
      const fx = withFunctions();
      const s = session(fx, 'claude/feature', { 'docs/notes.md': 'notes\n', 'feature.txt': 'x\n' });
      const r = check(s);
      expect(r.out).toContain('production: landing deploys no Edge Function and edits nothing of the production gate');
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      expect(r.code).toBe(0);
    });

    it('a change inside a function\'s closure (a shared lib file) is REVIEW naming the function', () => {
      const fx = withFunctions();
      const s = session(fx, 'claude/feature', { 'lib/shared.ts': 'export const shared = 2;\n' });
      const r = check(s);
      expect(r.out).toContain("production: landing it is a production write; a self-merge waits for the PM's typed merge");
      expect(r.out).toContain('  deploys   fn-a (shipping code changed)\n');
      expect(r.out).toContain('never cleared in writing');
      expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');
      expect(r.code).toBe(2);
    });

    it('a held function\'s change does not deploy; releasing the hold does', () => {
      const fx = withFunctions();
      const held = session(fx, 'claude/held', { 'supabase/functions/fn-held/index.ts': 'export const held = 2;\n' });
      const r = check(held);
      expect(r.out).toContain('production: landing deploys no Edge Function');
      // Deploying nothing does not open it: an Edge Function opens only on its reviews (A12).
      expect(r.out).toContain('  held      rule 10: no plan was passed (--plan)');
      expect(r.code).toBe(2);

      const release = session(fx, 'claude/release', { 'supabase/functions/deploy-manifest.json': JSON.stringify({ holds: {} }) });
      const q = check(release);
      expect(q.out).toContain('  deploys   fn-held (hold released)\n');
      expect(q.code).toBe(2);
    });

    it('a new function deploys on the merge that adds it', () => {
      const fx = withFunctions();
      const s = session(fx, 'claude/new', { 'supabase/functions/fn-new/index.ts': 'export const n = 1;\n' });
      const r = check(s);
      expect(r.out).toContain('  deploys   fn-new (new function)\n');
      expect(r.code).toBe(2);
    });

    it('an import the walk cannot resolve is treated as deploying, never as none', () => {
      const fx = withFunctions();
      const s = session(fx, 'claude/far', {
        'supabase/functions/fn-a/index.ts': "import { far } from '../../../types/far.ts';\nexport const a = far;\n",
        'types/far.ts': 'export const far = 1;\n',
      });
      const r = check(s);
      expect(r.out).toContain('  deploys   could not tell, treated as deploying: deploys: fn-a imports ../../../types/far.ts');
      expect(r.code).toBe(2);
    });

    it.each([
      ['.claude/hooks/productionGate.ts'],
      ['.claude/settings.json'],
      ['.claude/settings.local.json'],
      ['.github/workflows/edge-deploy.yml'],
      ['scripts/deploy-edge.sh'],
      ['scripts/edge-deploy/plan.ts'],
      ['scripts/steward/merge-check.sh'],
      ['scripts/steward/deploys.ts'],
      ['scripts/steward/rollback.ts'],
      ['scripts/steward/rollback-cli.ts'],
      ['scripts/steward/reviewEvidence.ts'],
      ['scripts/steward/planRead.ts'],
      ['scripts/steward/a-new-helper.ts'],
      ['.claude/skills/steward/SKILL.md'],
      ['.claude/commands/dispatch.md'],
      ['.claude/commands/wrap.md'],
    ])('an edit to %s is REVIEW naming the file', (rel) => {
      const fx = fixture();
      const s = session(fx, 'claude/gate', { [rel]: 'changed\n' });
      const r = check(s);
      expect(r.out).toContain(`  edits     ${rel}\n`);
      expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');
      expect(r.code).toBe(2);
    });

    it.each([['docs/notes.md']])('an edit to %s is not a gate file', (rel) => {
      const fx = fixture();
      const s = session(fx, 'claude/not-gate', { [rel]: 'changed\n' });
      const r = check(s);
      expect(r.out).toContain('production: landing deploys no Edge Function and edits nothing of the production gate');
      expect(r.out).toContain('self-merge: open\n');
      expect(r.code).toBe(0);
    });

    // A skill other than the steward is no production write, but every skill is what future
    // clinical work is held to, so it holds the self merge (CUL-3002, rule 5).
    it('an edit to .claude/skills/other/SKILL.md is not a gate file and still holds', () => {
      const rel = '.claude/skills/other/SKILL.md';
      const fx = fixture();
      const s = session(fx, 'claude/not-gate', { [rel]: 'changed\n' });
      const r = check(s);
      expect(r.out).toContain('production: landing deploys no Edge Function and edits nothing of the production gate');
      expect(r.out).toContain(`self-merge: held\n  held      ${rel}: a rule, reviewer or skill that clinical or privacy work is held to\n`);
    });

    // CI and the steward's other scripts are no production write, but they are the gate's
    // own files on the self merge deny list (CUL-2874): green is what CI says it is.
    it.each([['.github/workflows/ci.yml'], ['scripts/steward/migration-numbers.sh'], ['.claude/commands/kickoff.md']])('an edit to %s prints no production line and still holds', (rel) => {
      const fx = fixture();
      const s = session(fx, 'claude/not-gate', { [rel]: 'changed\n' });
      const r = check(s);
      expect(r.out).toContain('production: landing deploys no Edge Function and edits nothing of the production gate');
      expect(r.out).toContain(`self-merge: held\n  held      ${rel}: the gate's own files\n`);
      expect(r.code).toBe(2);
    });

    // The review's false CLEAN: a helper killed by a signal prints nothing on stderr, and
    // silence must never read as "deploys nothing".
    it('a helper that fails without a word is treated as deploying', () => {
      const fx = withFunctions();
      const s = session(fx, 'claude/feature', { 'feature.txt': 'x\n' });
      const bin = path.join(root, `silent-node-${(seq += 1)}`);
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(bin, 'node'), '#!/usr/bin/env bash\nexit 137\n', { encoding: 'utf8', mode: 0o755 });
      const r = check(s, [], { PATH: `${bin}:${ghBin}:${process.env.PATH ?? ''}` });
      expect(r.out).toContain('  deploys   could not tell, treated as deploying: the helper exited 137 with no message');
      expect(r.code).toBe(2);
    });

    // The workflow deploys what main changed since its last RECORDED deploy, so a failed
    // or manual run leaves functions a docs-only merge would still deploy.
    it('main\'s last deploy run that failed, was manual, or cannot be read is REVIEW on any landing', () => {
      const fx = fixture();
      const s = session(fx, 'claude/docs', { 'feature.txt': 'x\n' });

      const failed = runsFile('deploy-red', [
        { id: 62, conclusion: 'cancelled', sha: 'b'.repeat(40) },
        { id: 61, conclusion: 'failure', sha: 'b'.repeat(40) },
      ]);
      const f = check(s, [], { FAKE_GH_DEPLOY: failed });
      expect(f.out).toContain("  deploys   main's last deploy run did not pass (https://ci.example.invalid/runs/61, failure)");
      expect(f.code).toBe(2);

      const manual = runsFile('deploy-manual', [{ id: 71, conclusion: 'success', sha: 'b'.repeat(40), event: 'workflow_dispatch' }]);
      const m = check(s, [], { FAKE_GH_DEPLOY: manual });
      expect(m.out).toContain("  deploys   main's last deploy run was a manual one (https://ci.example.invalid/runs/71)");
      expect(m.code).toBe(2);

      const unread = check(s, [], { FAKE_GH_DEPLOY: '' });
      expect(unread.out).toContain("  deploys   main's last deploy run could not be read (gh: Not Found (HTTP 404)");
      expect(unread.code).toBe(2);

      const pushed = check(s);
      expect(pushed.out).toContain('production: landing deploys no Edge Function and edits nothing of the production gate');
      expect(pushed.code).toBe(0);
    });

    it('after the merge (--head origin/main) there is nothing left to land, so no production line', () => {
      const fx = withFunctions();
      const r = check(fx.mainClone, ['--head', 'origin/main']);
      expect(r.out).not.toContain('production:');
      expect(r.code).toBe(0);
    });
  });

  // CUL-2874: wide self merge. The Done-when fixtures, end to end through the real script:
  // a deploying copy change on open paths merges itself, a clinical path never does, and a
  // migration PR merges on the PM's `apply <NNN>` alone. Mutation proof:
  // scripts/steward/selfMerge-mutants.ts.
  describe('self merge (CUL-2874)', () => {
    const FNS: Record<string, string> = {
      'supabase/functions/generate-signal/index.ts': "import { say } from '../../../lib/utils.ts';\nimport { tier } from '../../../lib/signalCopy.ts';\nexport const a = [say, tier];\n",
      'lib/utils.ts': "export const say = 'Something went wrong. Try again.';\n",
      'lib/signalCopy.ts': "export const tier = 'Worth a call';\n",
    };
    function withFns(): Fixture {
      const fx = fixture();
      landOnMain(fx, FNS, 'functions');
      return fx;
    }

    /**
     * A12 (CUL-2994): this branch's PR #900 as GitHub holds it, its body carrying `lines`, and
     * the plan comment saved to a file. Returns the args and env merge-check needs.
     */
    function reviewed(s: string, lines: string[], plan: string, own: { sha?: string; base?: string; state?: string } = {}): { args: string[]; env: Record<string, string> } {
      const dir = path.join(root, `reviewed-${(seq += 1)}`);
      fs.mkdirSync(dir, { recursive: true });
      const slug = slugOf(s);
      const body = `## What changed\n\nWhy.\n\n## Definition of Done\n\n${lines.join('\n')}\n`;
      fs.writeFileSync(path.join(dir, '900.json'), JSON.stringify({ number: 900, title: 'Work', body, state: own.state ?? 'open', base: { ref: own.base ?? 'main' }, head: { sha: own.sha ?? head(s), ref: 'claude/work', repo: { full_name: slug } }, merge_commit_sha: null }));
      const planFile = path.join(dir, 'plan.md');
      fs.writeFileSync(planFile, plan);
      return { args: ['--pr', '900', '--plan', planFile], env: { FAKE_GH_PULLS: dir } };
    }
    const head = (dir: string) => git(dir, ['rev-parse', 'HEAD']).trim();
    const at = (s: string) => head(s).slice(0, 9);

    // Every function is clinical or privacy, so a deploy is a lifted hit: it merges on the
    // reviews its plan names and not without them (A12 lifted rule 4 for functions).
    it('a deploy holds without its reviews, and merges itself on a PASS at the head', () => {
      const fx = withFns();
      const s = session(fx, 'claude/copy', { 'lib/utils.ts': "export const say = 'That did not save. Try again.';\n" });
      const r = check(s);
      expect(r.out).toContain("production: landing it is a production write; a self-merge waits for the PM's typed merge");
      expect(r.out).toContain('  held      rule 10: no plan was passed (--plan)');
      expect(r.code).toBe(2);
      const ok = reviewed(s, [`Review: code-reviewer · PASS · at ${at(s)} · pass 1 of 1`], '**Plan** Edit `lib/utils.ts`. **Reviews.** `code-reviewer`.');
      const o = check(s, ok.args, ok.env);
      expect(o.out).toContain('self-merge: open\n  reviewed  ');
      expect(o.out).toContain('  deploys   generate-signal');
      expect(lastLine(o.out)).toBe('MERGE CHECK: CLEAN');
      expect(o.code).toBe(0);
    });

    it('a change that deploys nothing on open paths merges itself, with no review line', () => {
      const fx = withFns();
      const s = session(fx, 'claude/fonts', { 'docs/notes.md': 'notes\n', 'docs/sessions/2026-11-26-x.md': 'record\n' });
      const r = check(s);
      expect(r.out).toContain('production: landing deploys no Edge Function and edits nothing of the production gate\nself-merge: open\n');
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      expect(r.code).toBe(0);
    });

    // The verdict is for one commit into one branch, and the merge lands what GitHub holds. The
    // session puts either right itself, so the PM is asked for no word.
    const REDO = "next: do what that held line says, then run this again; it says then what is the PM's\nMERGE CHECK: REVIEW";
    it('open paths are held while GitHub holds another commit of the PR, or another base, and no typed merge is asked for', () => {
      const fx = withFns();
      const s = session(fx, 'claude/notes', { 'docs/notes.md': 'notes\n' });
      const at900 = reviewed(s, [], 'no plan');
      const right = check(s, at900.args, at900.env);
      expect(right.out).toContain('self-merge: open\n');
      expect(right.out).not.toMatch(/ {2}note {6}/);
      expect(lastLine(right.out)).toBe('MERGE CHECK: CLEAN');
      const ahead = reviewed(s, [], 'no plan', { sha: 'e'.repeat(40) });
      const r = check(s, ahead.args, ahead.env);
      expect(r.out).toContain(`self-merge: held\n  held      #900's head on GitHub is eeeeeee, not the head checked (${head(s).slice(0, 7)}): push yours, or fetch the one on GitHub, then run this again; no typed merge clears it\n`);
      expect(r.out.match(/#900's head on GitHub/g)).toHaveLength(1); // and no note says it again
      expect(r.out.trimEnd().endsWith(REDO)).toBe(true);
      expect(r.out).not.toContain("only the PM's typed merge");
      expect(r.code).toBe(2);
      const elsewhere = reviewed(s, [], 'no plan', { base: 'claude/other' });
      const b = check(s, elsewhere.args, elsewhere.env);
      expect(b.out).toContain('self-merge: held\n  held      #900 merges into claude/other, not main: point it at main, or check it against the branch it lands on; no typed merge clears it\n');
      expect(b.out.trimEnd().endsWith(REDO)).toBe(true);
      expect(b.code).toBe(2);
      // Closed, at the commit checked: compared, so there is no head left to name.
      const shut = reviewed(s, [], 'no plan', { state: 'closed' });
      expect(check(s, shut.args, shut.env).out).toContain('self-merge: open\n  note      #900 is closed, not open\n');
    });

    // The PM types a word on these lines. The first line cut was the review that ended FAIL.
    it('a held list that is cut says so, and the reviews come first', () => {
      const fx = withFns();
      const s = session(fx, 'claude/wide', { 'lib/signalCopy.ts': "export const tier = 'Call your vet today';\n", ...Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`scripts/dispatch/f${i}.ts`, `export const x = ${i};\n`])) });
      const own = reviewed(s, [`Review: adversarial-reviewer · FAIL · at ${at(s)} · pass 2 of 2`], '**Plan** Edit `lib/signalCopy.ts` and `scripts/dispatch/`. **Reviews.** `adversarial-reviewer`.');
      const lines = (...args: string[]) => check(s, [...own.args, ...args], own.env).out.split('\n').filter((l) => /^ {2}(held|\(\+\d+ more; --all)/.test(l));
      const all = lines('--all');
      const cut = lines();
      expect(all.length).toBeGreaterThan(21);
      expect(all.at(-1)).toMatch(/^ {2}held/);
      expect(cut[0]).toContain('rule 10: review adversarial-reviewer ended FAIL (pass 2 of 2)');
      expect(cut).toEqual([...all.slice(0, 20), `  (+${all.length - 20} more; --all lists them)`]);
    });

    // The PM is asked for a word there, so the PM is told what nobody compared.
    it('a held verdict says the PR was not read, or is closed, just as an open one does', () => {
      const fx = withFns();
      const s = session(fx, 'claude/gate', { 'scripts/steward/checks.ts': 'export const mine = 1;\n' });
      const held = "self-merge: held\n  held      scripts/steward/checks.ts: ";
      const gone = check(s, ['--pr', '900'], { FAKE_GH_PULLS: path.join(root, 'no-such-folder') }).out;
      expect(gone).toContain(held.replace('self-merge: held\n', ''));
      expect(gone).not.toContain('more; --all lists them');
      expect(gone).toMatch(/\n {2}note {6}#900 could not be read \(.+\), so nothing here was compared with it: name the head's sha in the merge call\n {2}held {6}/);
      const shut = reviewed(s, [], 'no plan', { state: 'closed' });
      expect(check(s, shut.args, shut.env).out).toMatch(/self-merge: held\n {2}note {6}#900 is closed, not open\n {2}held {6}scripts\/steward\/checks\.ts: /);
      // Said once: beside the line it explains, or as the note.
      const clinical = session(fx, 'claude/clinical-unread', { 'lib/signalCopy.ts': "export const tier = 'Call your vet today';\n" });
      const c = check(clinical, ['--pr', '900'], { FAKE_GH_PULLS: path.join(root, 'no-such-folder') }).out;
      expect(c.match(/#900 could not be read/g)).toHaveLength(1);
      expect(check(s).out).not.toMatch(/ {2}note {6}/);
    });

    // Run from a checkout of main with the branch left out, it said CLEAN for a PR it never saw.
    it('a PR whose head is not the one checked, that one being inside main already, is never CLEAN', () => {
      const fx = withFns();
      const s = session(fx, 'claude/migration', { 'supabase/migrations/151_x.sql': 'select 1;\n' });
      const own = reviewed(s, [], 'no plan');
      git(s, ['checkout', '--quiet', '--detach', 'origin/main']);
      const r = check(s, ['--pr', '900'], own.env);
      expect(r.out).toContain(`self-merge: held\n  held      the head checked (${head(s).slice(0, 7)}) is already inside origin/main, so nothing of #900 was: name its branch with --head; no typed merge clears it\n`);
      expect(r.out.trimEnd().endsWith(REDO)).toBe(true);
      expect(r.code).toBe(2);
      // The run after a merge names no PR, and asks about main alone.
      expect(lastLine(check(s, ['--head', 'origin/main']).out)).toBe('MERGE CHECK: CLEAN');
    });

    it('a PR that could not be read holds nothing on open paths, and the verdict says so', () => {
      const fx = withFns();
      const s = session(fx, 'claude/notes', { 'docs/notes.md': 'notes\n' });
      const r = check(s, ['--pr', '900'], { FAKE_GH_PULLS: path.join(root, 'no-such-folder') });
      expect(r.out).toMatch(/self-merge: open\n {2}note {6}#900 could not be read \(.+\), so nothing here was compared with it: name the head's sha in the merge call\n/);
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      expect(r.code).toBe(0);
    });

    it('a clinical path merges on its reviews and its plan, and holds on anything short of them', () => {
      const fx = withFns();
      const s = session(fx, 'claude/clinical', { 'lib/signalCopy.ts': "export const tier = 'Call your vet today';\n" });
      const plan = '**Plan** Edit `lib/signalCopy.ts`. **Reviews.** `adversarial-reviewer`.';
      const r = check(s);
      expect(r.out).toContain("production: landing it is a production write; a self-merge waits for the PM's typed merge");
      expect(r.out).toContain("next: a production line or a held self merge is never cleared in writing; only the PM's typed merge");
      expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');
      expect(r.code).toBe(2);

      const pass = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${at(s)} · pass 2 of 2`], plan);
      const o = check(s, pass.args, pass.env);
      expect(o.out).toContain('self-merge: open\n  reviewed  lib/signalCopy.ts: ');
      expect(o.code).toBe(0);

      const fail = reviewed(s, [`Review: adversarial-reviewer · FAIL · at ${at(s)} · pass 2 of 2`], plan);
      expect(check(s, fail.args, fail.env).out).toContain('  held      rule 10: review adversarial-reviewer ended FAIL (pass 2 of 2)');
      const prose = reviewed(s, [`Adversarial: PASS at ${at(s)}, two passes, nothing quiet.`], plan);
      expect(check(s, prose.args, prose.env).out).toContain('has no `Review:` line for it');
      const none = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${at(s)} · pass 1 of 1`], '**Plan** Edit `lib/signalCopy.ts`.');
      expect(check(s, none.args, none.env).out).toContain('  held      rule 10: the plan names no review');
      const outside = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${at(s)} · pass 1 of 1`], '**Plan** Edit `lib/other.ts`. **Reviews.** `adversarial-reviewer`.');
      expect(check(s, outside.args, outside.env).out).toContain("  held      rule 11: outside the plan's files: lib/signalCopy.ts");
      // A body GitHub holds at another head is not this PR's body.
      const stale = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${at(s)} · pass 1 of 1`], plan, { sha: 'e'.repeat(40) });
      const st = check(s, stale.args, stale.env).out;
      expect(st).toMatch(/rule 10: the PR body was not read \(--pr\), so no `Review:` line is \(#900's head on GitHub is eeeeeee/);
      // The push comes first: the run after it says whether the PM's word is still needed.
      expect(st.trimEnd().endsWith(REDO)).toBe(true);
    });

    it('a review that read an earlier commit holds unless only tests changed after it', () => {
      const fx = withFns();
      const s = session(fx, 'claude/later', { 'lib/signalCopy.ts': "export const tier = 'Call your vet today';\n" });
      const first = at(s);
      const plan = '**Plan** Edit `lib/signalCopy.ts`. **Reviews.** `adversarial-reviewer`.';
      write(s, 'lib/signalCopy.test.ts', 'it("x", () => {});\n');
      commitAll(s, 'a test after the review');
      const tests = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${first} · pass 1 of 1`], plan);
      expect(check(s, tests.args, tests.env).out).toContain('self-merge: open');
      write(s, 'lib/signalCopy.ts', "export const tier = 'Worth a look';\n");
      commitAll(s, 'a fix after the review');
      const moved = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${first} · pass 1 of 1`], plan);
      expect(check(s, moved.args, moved.env).out).toContain(`  held      rule 10: review adversarial-reviewer read ${first}, and lib/signalCopy.ts changed after it`);
      const onMain = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${head(fx.mainClone).slice(0, 9)} · pass 1 of 1`], plan);
      expect(check(s, onMain.args, onMain.env).out).toContain('is already on the base');
      const ghost = reviewed(s, ['Review: adversarial-reviewer · PASS · at abcdef12 · pass 1 of 1'], plan);
      expect(check(s, ghost.args, ghost.env).out).toContain('commit abcdef12 is not a commit this clone holds');
      // A commit on another branch: never an ancestor of the head checked.
      git(s, ['checkout', '--quiet', '-b', 'side', first]);
      write(s, 'lib/signalCopy.ts', "export const tier = 'Somewhere else';\n");
      commitAll(s, 'a side commit');
      const side = at(s);
      git(s, ['checkout', '--quiet', 'claude/later']);
      const off = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${side} · pass 1 of 1`], plan);
      expect(check(s, off.args, off.env).out).toContain(`commit ${side} is not on this branch`);
    });

    // CUL-3385, on real commits: the fix is placed on the branch, from the commit that failed.
    it('a failed last review merges itself on one passing look at its fix, and only on that fix', () => {
      const fx = withFns();
      const s = session(fx, 'claude/look', { 'lib/signalCopy.ts': "export const tier = 'Worth a look';\n" });
      const plan = '**Plan** Edit `lib/signalCopy.ts`. **Reviews.** `adversarial-reviewer`.';
      const from = at(s);
      const FAIL = `Review: adversarial-reviewer · FAIL · at ${from} · pass 2 of 2`;
      const look = (a: string, b: string) => `Second look: adversarial-reviewer · PASS · fix ${a}..${b} · main ${git(s, ['rev-parse', 'origin/main']).trim().slice(0, 9)} · quieter: none · louder: none · same: none`;
      const run = (...lines: string[]) => {
        const r = reviewed(s, lines, plan);
        return check(s, r.args, r.env).out;
      };
      const NO_FIX = 'does not answer it: its fix changes no file of this PR but tests and session records';
      expect(run(FAIL, look(from, from))).toContain(NO_FIX);
      // Nor does a test make one.
      write(s, 'lib/signalCopy.test.ts', 'it("x", () => {});\n');
      commitAll(s, 'a test, no fix');
      expect(run(FAIL, look(from, from))).toContain(NO_FIX);
      expect(run(FAIL, look(from, at(s)))).toContain(NO_FIX);
      write(s, 'lib/signalCopy.ts', "export const tier = 'Call your vet today';\n");
      commitAll(s, 'the fix');
      const to = at(s);
      expect(run(FAIL)).toContain('  held      rule 10: review adversarial-reviewer ended FAIL (pass 2 of 2)\n');
      expect(run(FAIL, look(from, to))).toContain('self-merge: open');
      // The fix is what lies between the look's own ends, never what came after it.
      expect(run(FAIL, look(from, from))).toContain(NO_FIX);
      expect(run(FAIL, look(from, to).replace('PASS', 'FAIL'))).toContain("  held      rule 10: the second look at adversarial-reviewer's fix ended FAIL");
      expect(run(FAIL, look(from, 'abcdef12'))).toContain('its fix ends at abcdef12, which is not a commit this clone holds');
      const main = head(fx.mainClone).slice(0, 9);
      expect(run(FAIL.replace(from, main), look(main, to))).toContain(`the failed pass's commit ${main} is already on the base`);
      expect(run(FAIL, look(`${from}ffff`, to))).toContain(`its fix starts at ${from}ffff, which is not a commit this clone holds`);
      expect(run(FAIL.replace(from, to), look(to, from))).toContain('its fix runs backwards');
      write(s, 'lib/signalCopy.ts', "export const tier = 'Monitor';\n");
      commitAll(s, 'another change after the look');
      expect(run(FAIL, look(from, to))).toContain(`does not answer it: it read ${to}, and ${git(s, ['rev-parse', 'HEAD']).trim().slice(0, 9)} is what merges`);
    });

    // CUL-3707, on real commits: a failed look is fixed and read again, and unchanged code is not.
    it('a second look that failed is answered by the next one, at a real fix', () => {
      const s = session(withFns(), 'claude/look-again', { 'lib/signalCopy.ts': "export const tier = 'Worth a look';\n" });
      const main = git(s, ['rev-parse', 'origin/main']).trim().slice(0, 9);
      const step = (text: string) => {
        write(s, 'lib/signalCopy.ts', `export const tier = '${text}';\n`);
        commitAll(s, text);
        return at(s);
      };
      const from = at(s);
      const one = step('Call your vet');
      const look = (v: string, a: string, b: string) => `Second look: adversarial-reviewer · ${v} · fix ${a}..${b} · main ${main} · quieter: ${v === 'PASS' ? 'none' : 1} · louder: none · same: none`;
      const run = (...lines: string[]) => {
        const r = reviewed(s, [`Review: adversarial-reviewer · FAIL · at ${from} · pass 2 of 2`, ...lines], '**Plan** Edit `lib/signalCopy.ts`. **Reviews.** `adversarial-reviewer`.');
        return check(s, r.args, r.env).out;
      };
      expect(run(look('FAIL', from, one))).toContain('ended FAIL (look 1 of 3)');
      expect(run(look('FAIL', from, one), look('PASS', one, one))).toContain('the fix look 2 read changes no code of this PR but tests and session records');
      const two = step('Call your vet today');
      expect(run(look('FAIL', from, one), look('PASS', one, two))).toContain('self-merge: open');
      // Adversarial pass 1: the fix backed out is the code that failed, whatever each step changed.
      const back = step('Worth a look');
      expect(run(look('FAIL', from, one), look('PASS', one, back))).toContain(`lib/signalCopy.ts at ${back} has back what a fix took out since ${from}, which failed`);
      // Nor does another file changed beside it hide that, or make a round by itself (pass 2).
      write(s, 'docs/open-questions.md', 'a line\n');
      commitAll(s, 'a doc');
      expect(run(look('FAIL', from, one), look('PASS', one, at(s)))).toContain(`took out since ${from}, which failed`);
      const three = step('Call your vet now');
      write(s, 'docs/open-questions.md', 'two lines\n');
      commitAll(s, 'a doc again');
      expect(run(look('FAIL', from, one), look('FAIL', one, three), look('PASS', three, at(s)))).toContain('the fix look 3 read changes no code, only prose and tests');
      expect(run(look('PASS', one, two))).toContain(`its fix starts at ${one}, and the failed pass read ${from}`);
    });

    // Four reviews' ways to bring back code a reader failed, each on real commits (CUL-3707).
    describe('code a reader failed comes back', () => {
      const F = 'lib/signalCopy.ts';
      const file = (...l: string[]) => `${l.map((x, i) => `export const v${i} = '${x}';`).join('\n')}\n`;
      const start = (name: string, first: string) => {
        const fx = withFns();
        landOnMain(fx, { [F]: file('a', 'b', 'c', 'd', 'e'), 'lib/other.ts': 'export const o = 1;\n' }, 'five lines');
        const s = session(fx, `claude/back-${name}`, { [F]: first });
        const put = (text: string | null, rel = F) => {
          if (text === null) git(s, ['rm', '--quiet', rel]);
          else write(s, rel, text);
          commitAll(s, 'a step');
          return at(s);
        };
        const main = (files: Record<string, string>) => {
          landOnMain(fx, files, 'another PR');
          git(s, ['fetch', '--quiet', 'origin']);
          gitStatus(s, ['merge', '--quiet', '--no-edit', 'origin/main']);
        };
        // The review failed at `from`, look 1 failed at `one`, and look 2 passes at the head.
        const run = (from: string, one: string, first?: string) => {
          const m = git(s, ['rev-parse', 'origin/main']).trim().slice(0, 9);
          const look = (v: string, a: string, b: string) => `Second look: adversarial-reviewer · ${v} · fix ${a}..${b} · main ${m} · quieter: ${v === 'PASS' ? 'none' : 1} · louder: none · same: none`;
          const r = reviewed(s, [...(first ? [`Review: adversarial-reviewer · FAIL · at ${first} · pass 1 of 2`] : []), `Review: adversarial-reviewer · FAIL · at ${from} · pass 2 of 2`, look('FAIL', from, one), look('PASS', one, at(s))], '**Plan** Edit `lib/signalCopy.ts`, `lib/moved.ts` and `lib/fixed.ts`. **Reviews.** `adversarial-reviewer`.');
          return check(s, r.args, r.env).out;
        };
        const merges = () => git(s, ['rev-list', '--count', '--merges', 'HEAD']).trim();
        return { fx, s, put, main, run, merges, from: at(s) };
      };
      const failed = (sha: string) => `has back what a fix took out since ${sha}, which failed`;

      it('one bad line of two, or with a line beside it', () => {
        const t = start('part', file('BUG1', 'b', 'c', 'd', 'BUG2'));
        const one = t.put(file('FIX1', 'b', 'c', 'd', 'FIX2'));
        t.put(file('BUG1', 'b', 'c', 'd', 'FIX2'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(`${file('BUG1', 'b', 'c', 'd', 'FIX2')}// a word\n`);
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(file('FIX3', 'b', 'c', 'd', 'FIX2'));
        expect(t.run(t.from, one)).toContain('self-merge: open');
      });
      it('a line of main the failed code had dropped, put back and dropped again', () => {
        const t = start('cut', file('a', 'b', 'c', 'd', 'e').replace("export const v2 = 'c';\n", ''));
        const one = t.put(file('a', 'b', 'c', 'd', 'e2'));
        t.put(file('a', 'b', 'c', 'd', 'e3').replace("export const v2 = 'c';\n", ''));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        // Its neighbours rewritten too, the line itself tells.
        t.put(file('a', 'b2', 'c', 'd2', 'e3').replace("export const v2 = 'c';\n", ''));
        expect(t.run(t.from, one)).toContain(failed(t.from));
      });
      it('what the first pass failed, after the second', () => {
        const t = start('pass1', file('BUG1', 'b', 'c', 'd', 'e'));
        const two = t.put(file('BUG2', 'b', 'c', 'd', 'e'));
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e'));
        t.put(file('BUG1', 'b', 'c', 'd', 'e'));
        expect(t.run(two, one, t.from)).toContain(failed(t.from));
      });
      it('in a file of another name', () => {
        const t = start('moved', file('BUG', 'b', 'c', 'd', 'e'));
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e'));
        write(t.s, 'lib/moved.ts', file('BUG', 'b', 'c', 'd', 'e'));
        t.put(file('FIX 2', 'b', 'c', 'd', 'e'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
      });
      it('joined with an edit main made to the same file', () => {
        const t = start('joined', file('BUG', 'b', 'c', 'd', 'e'));
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e'));
        t.main({ [F]: file('main', 'b', 'c', 'd', 'e') });
        write(t.s, 'lib/moved.ts', 'export const m = 2;\n'); // a real fix beside it
        t.put(file('main BUG', 'b', 'c', 'd', 'e'));
        expect(t.merges()).toBe('1');
        expect(t.run(t.from, one)).toContain(failed(t.from));
      });
      // The PR first touches lib/fixed.ts in a fix, and the next one puts it back.
      it('in a file the fix was the first to touch', () => {
        const t = start('new', file('BUG', 'b', 'c', 'd', 'e'));
        t.main({ 'lib/fixed.ts': 'export const check = false;\n' });
        const from = t.put(file('BUG', 'b', 'c', 'd', 'e2'));
        write(t.s, 'lib/fixed.ts', 'export const check = true;\n');
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e2'));
        t.put('export const check = false;\n', 'lib/fixed.ts');
        expect(t.run(from, one)).toContain(`lib/fixed.ts at ${at(t.s)} ${failed(from)}`);
      });
      it('by dropping what a fix added, or its order, with only a comment beside it', () => {
        const guard = "if (v0) throw v1;\n";
        const t = start('guard', file('a1', 'b', 'c', 'd', 'e'));
        const one = t.put(file('a1', 'b', 'c', 'd', 'e') + guard);
        t.put(`${file('a1', 'b', 'c', 'd', 'e')}// x\n`);
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(`${file('a1', 'b', 'c', 'd', 'e')}if (v0) throw v2;\n`);
        expect(t.run(t.from, one)).toContain('self-merge: open');
      });
      it('in another file that was there already', () => {
        const t = start('there', file('BUG', 'b', 'c', 'd', 'e'));
        const from = t.put('export const m = 1;\n', 'lib/moved.ts');
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e'));
        write(t.s, 'lib/moved.ts', "export const m = 1;\nexport const v0 = 'BUG';\n");
        t.put(file('FIX 2', 'b', 'c', 'd', 'e'));
        expect(t.run(from, one)).toContain(failed(from));
      });
      // The third look's ways round: another comment, and a like line elsewhere in the file.
      it('beside a comment written any other way', () => {
        const body = file('a1', 'b', 'c', 'd', 'e');
        const t = start('jsx', body);
        const one = t.put(`${body}if (v0) throw v1;\n`);
        for (const x of ['{/* x */}\n', ';// x\n', ';\n']) {
          t.put(body + x);
          expect(t.run(t.from, one)).toContain(failed(t.from));
        }
        t.put(body.replace("'e';", "'e'; /* x */"));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(body.replace('v4 = ', 'v4 =\n  '));
        expect(t.run(t.from, one)).toContain(failed(t.from));
      });
      it('where a like line stands all along, and a real change goes with it', () => {
        const fn = (a: string, b: string, c: string) => `if (v0) {\n  throw '${a}';\n}\nif (v1) {\n  throw '${b}';\n}\nexport const end = '${c}';\n`;
        const t = start('like', fn('monitor', 'monitor', 'e'));
        const one = t.put(fn('monitor', 'urgent', 'e'));
        t.put(fn('monitor', 'monitor', 'f'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(fn('monitor', 'call now', 'f'));
        expect(t.run(t.from, one)).toContain('self-merge: open');
        // Its neighbours rewritten too, the count alone tells.
        const calls = (l: string, p: string, n: string) => `p1();\nbad();\np2();\n${p}();\n${l}();\n${n}();\n`;
        const u = start('count', calls('bad', 'q', 'r'));
        const two = u.put(calls('good', 'q', 'r'));
        u.put(calls('bad', 'q2', 'r2'));
        expect(u.run(u.from, two)).toContain(failed(u.from));
      });
      it('as an order put back, or a guard gone, beside a real change', () => {
        const order = (mid: string, last: string) => `export const a = 1;\n${mid}export const z = '${last}';\n`;
        const t = start('order', order('save();\ncheck();\n', 'e'));
        const one = t.put(order('check();\nsave();\n', 'e'));
        t.put(order('save();\ncheck();\n', 'f'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        const u = start('gone', order('', 'e'));
        const two = u.put(order('guard();\n', 'e2'));
        u.put(order('', 'e3').replace('= 1', '= 2'));
        expect(u.run(u.from, two)).toContain(failed(u.from)); // both neighbours rewritten (CUL-3716)
        u.put(`${order('', 'e')}export const more = 1;\n`);
        expect(u.run(u.from, two)).toContain(failed(u.from));
      });
      it('and a comment over a merge of main is no fix either', () => {
        const t = start('over', file('BUG', 'b', 'c', 'd', 'e'));
        const one = t.put(file('STILL BAD', 'b', 'c', 'd', 'e'));
        t.main({ [F]: file('a', 'b', 'c', 'd', 'from main') });
        t.put(`// x\n${file('STILL BAD', 'b', 'c', 'd', 'from main')}`);
        expect(t.merges()).toBe('1');
        expect(t.run(t.from, one)).toContain('the fix look 2 read changes no code of this PR but tests and session records');
      });
      // CUL-3716: the ways left once text was read line by line, each found by PR #1999's fourth read.
      const NO_CODE = 'the fix look 2 read changes no code of this PR but tests and session records';
      it('beside a comment that only looks like the start of another', () => {
        const body = `${file('a1', 'b', 'c', 'd', 'e')}export const end = 1; /* the end */\n`;
        const t = start('glob', body);
        const one = t.put(body.replace("'a1'", "'STILL BAD'"));
        for (const x of ['// see lib/*.ts\n', "// it's `odd`\n", '/* // */\n']) {
          t.put(x + body.replace("'a1'", "'STILL BAD'"));
          expect(t.run(t.from, one)).toContain(NO_CODE);
        }
        const guarded = t.put(body + 'if (v0) throw v1;\n');
        t.put(`// see lib/*.ts\n${body}`);
        expect(t.run(one, guarded)).toContain(failed(one));
      });
      it('beside a comment only the parser can tell', () => {
        const quote = (v: string, c = '') => `export const q = /"/;${c}\n${file(v, 'b', 'c', 'd', 'e')}export const end = 1; /* the end */\n`;
        const t = start('quote', quote('BUG'));
        const one = t.put(quote('STILL BAD'));
        t.put(quote('STILL BAD', ' // see "lib/*.ts'));
        expect(t.run(t.from, one)).toContain(NO_CODE);
      });
      it('and a string that holds a comment mark is code', () => {
        const t = start('string', file('https://a', 'b', 'c', 'd', 'e'));
        const one = t.put(file('https://b', 'b', 'c', 'd', 'e'));
        t.put(file('https://c', 'b', 'c', 'd', 'e')); // the line reading cannot see it, as on main: it holds
        expect(t.run(t.from, one)).toContain(NO_CODE);
        t.put('export const m = 2;\n', 'lib/moved.ts'); // nor with a real fix in another file
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(file('https://c', 'b', 'c', 'd', 'f'));
        expect(t.run(t.from, one)).toContain('self-merge: open');
        t.put(file('https://a', 'b', 'c', 'd', 'e').replace("a';", "a'; // why") + 'export const more = 1;\n');
        expect(t.run(t.from, one)).toContain(failed(t.from));
      });
      it('and a reworded comment over a merge of main that edited the file is no fix', () => {
        const doc = (word: string, last: string, tail = '') => `/**\n * ${word}\n */\n${file('a', 'b', 'c', 'd', last).replace("'b';", `'b';${tail}`)}`;
        const fx = start('doc', file('a', 'b', 'STILL BAD', 'd', 'e'));
        fx.main({ [F]: doc('One word.', 'e') });
        const from = at(fx.s);
        const one = fx.put('export const m = 2;\n', 'lib/moved.ts');
        fx.main({ [F]: doc('One word.', 'from main') });
        for (const [word, tail] of [['Another word.', ''], ['One word.', ' // why']]) {
          fx.put(doc(word, 'from main', tail).replace("'c'", "'STILL BAD'"));
          expect(fx.run(from, one)).toContain(NO_CODE);
        }
        // Nor is a real one there: main edited the file, so whose change is whose is not known.
        fx.put(doc('One word.', 'from main').replace("'c'", "'FIXED'"));
        expect(fx.run(from, one)).toContain(NO_CODE);
      });
      it('split over two lines, joined into one, or with a word between that is a comment', () => {
        const lines = (bad: string, last: string) => `export const a = 1;\n${bad}export const z = '${last}';\n`;
        const t = start('split', lines("tell(a, 'monitor at home');\n", 'e'));
        const one = t.put(lines("tell(a, 'call your vet');\n", 'e'));
        for (const back of ["tell(a,\n  'monitor at home');\n", "tell(\n  a,\n  'monitor at home',\n);\n", "tell(a, /* why */ 'monitor at home');\n", "if (a) tell(a, 'monitor at home'); else tell(a, 'call your vet');\n"]) {
          t.put(lines(back, 'f'));
          expect(t.run(t.from, one)).toContain(failed(t.from));
        }
        t.put(lines("tell(a, 'call your vet now');\n", 'f'));
        expect(t.run(t.from, one)).toContain('self-merge: open');
        const go = (v: string, last: string) => `export const l = [\n  '${v}',\n  'call',\n];\nexport const z = '${last}';\n`;
        const w = start('list', go('give twice', 'e'));
        const three = w.put(go('give once', 'e'));
        w.put("export const l = ['call', 'give twice'];\nexport const z = 'f';\n");
        expect(w.run(w.from, three)).toContain(failed(w.from));
        const u = start('join', lines("const t =\n  quiet(a);\n", 'e'));
        const two = u.put(lines('const t =\n  loud(a);\n', 'e'));
        u.put(lines('const t = quiet(a);\n', 'f'));
        expect(u.run(u.from, two)).toContain(failed(u.from));
      });
      it('as a guard gone, its neighbours rewritten, or an order put back with a line between', () => {
        const order = (mid: string, last: string) => `export const a = 1;\n${mid}export const z = '${last}';\n`;
        const t = start('gone2', order('', 'e'));
        const one = t.put(order('guard(a);\n', 'e2'));
        t.put(order('', 'e3').replace('= 1', '= 2')); // both rewritten
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(order('guard(a, 2);\n', 'e3').replace('= 1', '= 2')); // still there, changed
        expect(t.run(t.from, one)).toContain('self-merge: open');
        const n = start('gone3', order('show(a);\n', 'e'));
        const three = n.put(order('guard(a);\nshow(a);\n', 'e'));
        n.put(order('print(b);\n', 'e')); // the neighbour is another call now
        expect(n.run(n.from, three)).toContain(failed(n.from));
        // The fix changed the line beside the guard as well; then only the guard goes, or moves below.
        const beside = (...l: string[]) => `load(pet);\n${l.map((x) => `${x};\n`).join('')}end();\n`;
        const G = 'if (isUrgent(pet)) callVet(pet)';
        const b = start('beside', beside('setDose(pet)'));
        const four = b.put(beside(G, 'saveDose(pet)'));
        b.put(beside('saveDose(pet)'));
        expect(b.run(b.from, four)).toContain(failed(b.from));
        b.put(beside(G, 'saveDose(pet, now)'));
        expect(b.run(b.from, four)).toContain('self-merge: open');
        const d = start('below', beside('give(pet)'));
        const five = d.put(beside(G, 'give(pet)'));
        d.put(beside('log(pet)', 'give(pet)', G));
        expect(d.run(d.from, five)).toContain(failed(d.from));
        const u = start('order2', order('save();\ncheck();\n', 'e'));
        const two = u.put(order('check();\nsave();\n', 'e'));
        u.put(order('save();\nlog();\ncheck();\n', 'f').replace('= 1', '= 2'));
        expect(u.run(u.from, two)).toContain(failed(u.from));
        u.put(order('check();\nlog();\nsave();\n', 'f'));
        expect(u.run(u.from, two)).toContain('self-merge: open');
      });
      // CUL-3722: one word more beside it, and a step taken out again was reported by nothing.
      it('as a step gone, the line beside it a word longer', () => {
        const dose = (...l: string[]) => `load(pet);\none(pet);\n${l.map((x) => `${x};\n`).join('')}end();\n`;
        const G = 'if (isUrgent(pet)) return callVet(pet)';
        const t = start('grew-word', dose('give(dose)'));
        const one = t.put(dose(G, 'give(dose)'));
        t.put(dose('await give(dose)'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(dose('const r = give(dose)')); // two words on six, still under half
        expect(t.run(t.from, one)).toContain(failed(t.from));
        // The step kept beside the longer line, or said another way, is not gone.
        for (const kept of [G, 'if (isUrgent(pet)) return await callVet(pet)', 'if (needsVet(pet, now)) return phone(clinic)']) {
          t.put(dose(kept, 'await give(dose)'));
          expect(t.run(t.from, one)).toContain('self-merge: open');
        }
        // A step of two words, whole; one of them changed is the step still there.
        const u = start('grew-two', dose('give(dose)'));
        const two = u.put(dose('guard(a)', 'give(dose)'));
        u.put(dose('await give(dose)'));
        expect(u.run(u.from, two)).toContain(failed(u.from));
        u.put(dose('guard(b)', 'give(dose)'));
        expect(u.run(u.from, two)).toContain('self-merge: open');
      });
      it('in a page or a script, by their own comments and line ends', () => {
        const t = start('page2', file('a1', 'b', 'c', 'd', 'e'));
        const P = 'scripts/x/page.html';
        const html = (v: string, c = '') => `<script>\n${c}${v}(1);\n/* k */\n</script>\n`;
        const from = t.put(html('bad'), P);
        const one = t.put(html('good'), P);
        t.put(html('good', '// see lib/*.ts\n'), P);
        expect(t.run(from, one)).toContain(NO_CODE);
        const H = 'scripts/x/push.sh';
        const s = t.put('db push --linked --yes\necho one\n', H);
        const c = t.put('echo skipped\necho one\n', H);
        t.put('db push \\\n  --linked --yes\necho two\n', H);
        expect(t.run(s, c)).toContain(failed(s));
      });
      // Adversarial pass 1: what a reading in tokens alone let through, and main did not.
      it('as a guard put before the failed line and dropped again, with a comment after', () => {
        const at3 = (mid: string, one: string) => `export const a = ${one};\n${mid}\nexport const z = 'e';\n`;
        for (const [name, bad, fix] of [['if', 'show(a);', 'if (a) show(a);'], ['await', 'save();', 'await save();'], ['and', 'use(a);', 'use(a) && ok();']]) {
          const t = start(`put-${name}`, at3(bad, '1'));
          const one = t.put(at3(fix, '1'));
          t.put(at3(`${bad} // ok here`, '1 + 2'));
          expect(t.run(t.from, one)).toContain(failed(t.from));
          t.put(`// see lib/*.ts\n${at3(`${bad} // ok here`, '1 + 2')}`);
          expect(t.run(t.from, one)).toContain(failed(t.from));
          t.put(at3(fix, '1 + 2'));
          expect(t.run(t.from, one)).toContain('self-merge: open');
        }
      });
      // Each of these is caught by one rule alone.
      it('as that line where its neighbours grew, a like one stands elsewhere, or it is in another file', () => {
        const near = (mid: string, p: string, n: string) => `show(a);\none();\ntwo();\n${p}\n${mid}\n${n}\n/* k */\n`;
        const t = start('grew', near('show(a);', 'p(1);', 'n(1);'));
        const one = t.put(near('if (a) show(a);', 'p(1);', 'n(1);'));
        t.put(near('show(a); // c', 'p(1, b, c, d, e);', 'm(b, c, d, e, f);'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        // The line reading blind as well, by a comment that runs on to the next `*/`.
        t.put(`// see lib/*.ts\n${near('show(a); // c', 'p(1, b, c, d, e);', 'm(b, c, d, e, f);')}`);
        expect(t.run(t.from, one)).toContain(failed(t.from));
        write(t.s, 'lib/moved.ts', 'export function g() {\n  show(a); // c\n}\n');
        t.put(near('if (a) show(a);', 'p(2);', 'n(1);'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        const v = start('split-there', near("tell(a, 'monitor at home');", 'p(1);', 'n(1);'));
        const three = v.put(near("tell(a, 'call your vet');", 'p(1);', 'n(1);'));
        write(v.s, 'lib/moved.ts', "export function g() {\n  tell(a,\n    'monitor at home');\n}\n");
        v.put(near("tell(a, 'call your vet');", 'p(2);', 'n(1);'));
        expect(v.run(v.from, three)).toContain(failed(v.from));
        // A word less of what a fix added is not the whole of it gone.
        const w = start('less', near('go();', 'p(1);', 'n(1);'));
        const four = w.put(near('guard(a, b, now);\ngo();', 'p(1);', 'n(1);'));
        w.put(near('guard(a, b);\ngo();', 'p(1);', 'n(1);'));
        expect(w.run(w.from, four)).toContain('self-merge: open');
        const u = start('part-gone', near('if (a) go(x);', 'p(1);', 'n(1);'));
        const two = u.put(near('if (a && safe) go(x);', 'p(1);', 'n(1);'));
        u.put(near('if (a) go(x, 1);', 'p(1);', 'n(1);'));
        expect(u.run(u.from, two)).toContain(failed(u.from));
        u.put(near('if (a && safe) go(x, 1);', 'p(1);', 'n(1);'));
        expect(u.run(u.from, two)).toContain('self-merge: open');
      });
      it('as two lines turned back where one stands twice, or a line of main gone beside one that grew', () => {
        const two = (x: string, y: string, last: string) => `${x}\n${y}\nz1();\nsave(a);\nend(${last});\n`;
        const t = start('twice', two('save(a);', 'check(a);', '1'));
        const one = t.put(two('check(a);', 'save(a);', '1'));
        t.put(two('save(a);', 'check(a);', '2'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        const cut = (...l: string[]) => file(...l).replace("export const v2 = 'c';\n", '');
        const u = start('grew-main', cut('a', 'b', 'c', 'd', 'e'));
        const next = u.put(file('a', 'b', 'c', 'd', 'e2'));
        u.put(cut('a', 'b and more of it', 'c', 'd', 'e3'));
        expect(u.run(u.from, next)).toContain(failed(u.from));
      });
      it('and a comment only the line reading can tell is no fix', () => {
        const Q = 'modules/x/A.swift';
        const swift = (v: string, c: string, x = ' ') => `let a = "${v}"\nlet s = ${'"'.repeat(3)}\none\n${'"'.repeat(3)}${x}/* the "${c}" note */\n`;
        const t = start('swift', file('a1', 'b', 'c', 'd', 'e'));
        const from = t.put(swift('bad', 'x'), Q);
        const one = t.put(swift('good', 'x'), Q);
        for (const [c, x] of [['y', ' '], ['x', ';'], ['x', '{}'], ['x', '']]) {
          t.put(swift('good', c, x), Q);
          expect(t.run(from, one)).toContain(NO_CODE);
        }
        // Over a merge, the branch's own lines are the same ones, wherever they now stand.
        const L = 'lib/fixed.ts';
        const at2 = (...l: string[]) => l.map((x) => `${x}\n`).join('');
        const u = start('own', file('a1', 'b', 'c', 'd', 'e'));
        u.main({ [L]: at2('a();', 'b();') });
        const had = u.put(at2('mine(); // one', 'a();', 'b();'), L);
        const then = u.put('export const m = 2;\n', 'lib/moved.ts');
        u.main({ 'lib/other.ts': 'export const o = 2;\n' });
        u.put(at2('a();', 'mine(); // two', 'b();'), L);
        expect(u.run(had, then)).toContain(NO_CODE);
      });
      it('in a source file that holds a NUL', () => {
        const nul = (bad: string, last: string) => `export const k = "\0";\n${bad};\n${last};\n`;
        const t = start('nul', nul('bad()', 'f()'));
        const one = t.put(nul('good()', 'f()'));
        t.put(nul('bad()', 'g()'));
        expect(t.run(t.from, one)).toContain(failed(t.from));
        t.put(nul('good()', 'f() // why'));
        expect(t.run(t.from, one)).toContain(NO_CODE);
        // Nor is code no parser can read a fix.
        const two = t.put('export const m = 1;\n', 'lib/moved.ts');
        t.put('export const m = (;\n', 'lib/moved.ts');
        expect(t.run(t.from, two)).toContain(NO_CODE);
      });
      it('and a comment reworded where a merge kept both sides, or a page laid out again, is no fix', () => {
        const list = (...l: string[]) => `export const l = [\n${l.map((x) => `  ${x}\n`).join('')}];\n`;
        const L = 'lib/fixed.ts';
        const t = start('both', file('BUG', 'b', 'c', 'd', 'e'));
        t.main({ [L]: list("'a',") });
        const from = t.put(list("'a',", "'mine', // one"), L);
        const one = t.put('export const m = 2;\n', 'lib/moved.ts');
        landOnMain(t.fx, { [L]: list("'a',", "'theirs',") }, 'another PR');
        git(t.s, ['fetch', '--quiet', 'origin']);
        expect(gitStatus(t.s, ['merge', '--quiet', '--no-edit', 'origin/main'])).not.toBe(0);
        t.put(list("'a',", "'mine', // two", "'theirs',"), L);
        expect(t.merges()).toBe('2');
        expect(t.run(from, one)).toContain(NO_CODE);
        // On one line, each side's word beside the other's.
        const I = (w: string, c = '') => `import { ${w} } from 'x';\n${c}`;
        const v = start('one-line', file('BUG', 'b', 'c', 'd', 'e'));
        v.main({ [L]: I('a') });
        const bad = v.put(I('a, mine', '// one\n'), L);
        const next = v.put('export const m = 2;\n', 'lib/moved.ts');
        landOnMain(v.fx, { [L]: I('a, theirs') }, 'another PR');
        git(v.s, ['fetch', '--quiet', 'origin']);
        gitStatus(v.s, ['merge', '--quiet', '--no-edit', 'origin/main']);
        v.put(I('a, mine, theirs', '// two\n'), L);
        expect(v.run(bad, next)).toContain(NO_CODE);
        // main took the branch's own line too, and more.
        const w = start('took', file('BUG', 'b', 'c', 'd', 'e'));
        w.main({ [L]: 'a();\nb();\n' });
        const had = w.put('a();\nmine();\nb();\n// 1\n', L);
        const then = w.put('export const m = 2;\n', 'lib/moved.ts');
        landOnMain(w.fx, { [L]: 'a();\nmine();\nmore();\nb();\n' }, 'another PR');
        git(w.s, ['fetch', '--quiet', 'origin']);
        gitStatus(w.s, ['merge', '--quiet', '--no-edit', 'origin/main']);
        w.put('a();\nmine();\nmore();\nb();\n// 2\n', L);
        expect(w.run(had, then)).toContain(NO_CODE);
        const u = start('page', 'export const p = `<div><p>x</p></div>`;\n');
        const two = u.put('export const p = `<div><p>y</p></div>`;\n');
        u.put('export const p = `<div>\n  <p>y</p>\n</div>`;\n');
        expect(u.run(u.from, two)).toContain(NO_CODE);
      });
      it('in a file that is not TypeScript, by its own comments and strings', () => {
        const sql = (v: string, tail = '') => `select '${v}' as tier; ${tail}\nselect 1;\n`;
        const t = start('sql', file('a1', 'b', 'c', 'd', 'e'));
        const Q = 'lib/moved.sql';
        const from = t.put(sql('a -- b'), Q);
        const one = t.put(sql('STILL -- BAD'), Q);
        for (const x of ['-- why', "-- it's lib/*", '/* why */']) {
          t.put(sql('STILL -- BAD', x), Q);
          expect(t.run(from, one)).toContain(NO_CODE);
        }
        t.put(sql('a -- b', '-- why') + 'select 2;\n', Q);
        expect(t.run(from, one)).toContain(`${Q} at ${at(t.s)} ${failed(from)}`);
      });
      it('but a like line another file had all along is not it', () => {
        const t = start('along', file('BUG', 'b', 'c', 'd', 'e'));
        const from = t.put("export const v0 = 'BUG';\n", 'lib/moved.ts');
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e'));
        t.put(file('FIX 2', 'b', 'c', 'd', 'e'));
        expect(t.run(from, one)).toContain('self-merge: open');
      });
      it('and a comment, or a space, is no fix to read again', () => {
        const t = start('comment', file('BUG', 'b', 'c', 'd', 'e'));
        const one = t.put(file('STILL BAD', 'b', 'c', 'd', 'e'));
        for (const x of ['// x\n', '/* x\n y */\n', '\n\n', '{/* x */}\n', ';// x\n', ';\n']) {
          t.put(`${file('STILL BAD', 'b', 'c', 'd', 'e')}${x}`);
          expect(t.run(t.from, one)).toContain('the fix look 2 read changes no code of this PR but tests and session records');
        }
      });
      it('and a real fix over a merge of main that left the file alone is none of these', () => {
        const t = start('clean', file('BUG', 'b', 'c', 'd', 'e'));
        const one = t.put(file('FIX', 'b', 'c', 'd', 'e'));
        t.main({ 'lib/other.ts': 'export const o = 2;\n' });
        t.put(file('FIX 2', 'b', 'c', 'd', 'e'));
        expect(t.merges()).toBe('1');
        expect(t.run(t.from, one)).toContain('self-merge: open');
      });
    });

    // CUL-3706, adversarial pass 1: "the same as main" stops being true when main is fixed.
    it('a look with something the same as main left holds once product code lands on main, and only then', () => {
      const fx = withFns();
      const s = session(fx, 'claude/look-moved', { 'lib/signalCopy.ts': "export const tier = 'Worth a look';\n" });
      const from = at(s);
      write(s, 'lib/signalCopy.ts', "export const tier = 'Call your vet today';\n");
      commitAll(s, 'the fix');
      const main = git(s, ['rev-parse', 'origin/main']).trim().slice(0, 9);
      const run = (same: string, against = main) => {
        const r = reviewed(s, [`Review: adversarial-reviewer · FAIL · at ${from} · pass 2 of 2`, `Second look: adversarial-reviewer · PASS · fix ${from}..${at(s)} · main ${against} · quieter: none · louder: none · same: ${same}`], '**Plan** Edit `lib/signalCopy.ts`. **Reviews.** `adversarial-reviewer`.');
        return check(s, r.args, r.env).out;
      };
      expect(run('1')).toContain('self-merge: open');
      expect(run('1', at(s))).toContain(`the main it compared with, ${at(s)}, is not on main`);
      expect(run('1', 'abcdef12')).toContain('the main it compared with, abcdef12, is not a commit this clone holds');
      landOnMain(fx, { 'docs/note.md': 'a note\n', 'lib/oldRead.test.ts': 'it("x", () => {});\n' }, 'no product code');
      expect(run('1')).toContain('self-merge: open');
      landOnMain(fx, { 'lib/oldRead.ts': 'export const loud = true;\n' }, 'main fixes what was left');
      expect(run('1')).toContain(`against main at ${main}, and main has changed lib/oldRead.ts since`);
      expect(run('none')).toContain('self-merge: open');
    });

    it("main's own edit to the PR's file, merged in, is no fix; a fix merged over it is", () => {
      const fx = withFns();
      const lines = (first: string, last: string) => `export const a = '${first}';\nexport const b = 'b';\nexport const c = 'c';\nexport const d = 'd';\nexport const e = '${last}';\n`;
      landOnMain(fx, { 'lib/signalCopy.ts': lines('a', 'e') }, 'five lines');
      const s = session(fx, 'claude/look-main', { 'lib/signalCopy.ts': lines('Worth a look', 'e') });
      const from = at(s);
      const run = () => {
        const r = reviewed(s, [`Review: adversarial-reviewer · FAIL · at ${from} · pass 2 of 2`, `Second look: adversarial-reviewer · PASS · fix ${from}..${at(s)} · main ${git(s, ['rev-parse', 'origin/main']).trim().slice(0, 9)} · quieter: none · louder: none · same: none`], '**Plan** Edit `lib/signalCopy.ts`. **Reviews.** `adversarial-reviewer`.');
        return check(s, r.args, r.env).out;
      };
      // A line moved, its words unchanged, is a fix: the order can be what was wrong.
      git(s, ['checkout', '--quiet', '-b', 'moved']);
      write(s, 'lib/signalCopy.ts', "export const b = 'b';\nexport const a = 'Worth a look';\nexport const c = 'c';\nexport const d = 'd';\nexport const e = 'e';\n");
      commitAll(s, 'the order');
      expect(run()).toContain('self-merge: open');
      git(s, ['checkout', '--quiet', 'claude/look-main']);
      landOnMain(fx, { 'lib/signalCopy.ts': lines('a', 'from main') }, 'another PR');
      expect(mergeMain(s)).toBe(0);
      expect(git(s, ['diff', '--name-only', from, 'HEAD'])).toContain('lib/signalCopy.ts');
      expect(run()).toContain('its fix changes no file of this PR but tests and session records');
      write(s, 'lib/signalCopy.ts', lines('Call your vet today', 'from main'));
      commitAll(s, 'the fix');
      expect(run()).toContain('self-merge: open');
    });

    it('a change the review read, taken back out after it, holds', () => {
      const fx = withFns();
      const s = session(fx, 'claude/undo', { 'lib/signalCopy.ts': "export const tier = 'Call your vet today';\n", 'lib/utils.ts': "export const say = 'Call now.';\n" });
      const first = at(s);
      write(s, 'lib/utils.ts', FNS['lib/utils.ts']);
      commitAll(s, 'take the utils change back out');
      const r = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${first} · pass 1 of 1`], '**Plan** Edit `lib/signalCopy.ts` and `lib/utils.ts`. **Reviews.** `adversarial-reviewer`.');
      expect(check(s, r.args, r.env).out).toContain(`read ${first}, and lib/utils.ts changed after it`);
    });

    it('labels left out send open paths to their reviews, and so does a Live harm label', () => {
      const fx = withFns();
      const s = session(fx, 'claude/copy', { 'docs/notes.md': 'Try again.\n' });
      const unread = check(s, [NO_LABELS]);
      expect(unread.out).toContain('rule 10: no plan was passed');
      expect(unread.code).toBe(2);
      expect(check(s, ['--labels', '']).code).toBe(2);
      expect(check(s, ['--labels', 'none']).code).toBe(0);
      const harm = check(s, ['--labels', 'Area: Copy/Voice,Live harm']);
      expect(harm.out).toContain('  held      rule 10: no plan was passed');
      expect(harm.code).toBe(2);
      const ok = reviewed(s, [`Review: code-reviewer · PASS · at ${at(s)} · pass 1 of 1`], '**Plan** Edit `docs/notes.md`. **Reviews.** `code-reviewer`.');
      const r = check(s, ['--labels', 'Live harm', ...ok.args], ok.env);
      expect(r.out).toContain('self-merge: open\n  reviewed  a named issue is labelled Live harm');
      expect(r.code).toBe(0);
    });

    // CUL-3709, end to end: git, the parser and the body. What each change does is guardChange.test.ts.
    describe('a guard test', () => {
      const GUARD = "const EXEMPT = new Set(['a.tsx']);\nit('names no cause', () => {\n  expect(EXEMPT.size).toBe(1);\n});\n";
      const F = 'guards/recordCopy.test.ts';
      const main = (s: string) => git(s, ['rev-parse', 'origin/main']).trim().slice(0, 9);
      const lineAt = (c: string, m: string) => `Guard: ${F} · adversarial-reviewer · PASS · at ${c} · main ${m} · passes now: none · planted: 2, caught: 2: an exempt file, a cause`;
      const run = (s: string, line: string | null = lineAt(at(s), main(s))) => {
        const r = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${at(s)} · pass 1 of 1`, ...(line === null ? [] : [line])], `**Plan** Edit \`${F}\`. **Reviews.** \`adversarial-reviewer\`.`);
        return check(s, r.args, r.env).out;
      };

      it('a new one merges itself on its reader\'s line, for that commit and that main alone', () => {
        const fx = fixture();
        landOnMain(fx, { 'guards/other.test.ts': GUARD, 'guards/words.ts': 'export const w = 1;\n' }, 'the guards');
        const s = session(fx, 'claude/guard', { [F]: GUARD });
        expect(run(s)).toContain(`self-merge: open\n  reviewed  ${F}: a guard that is new, or changed in its comments alone`);
        expect(run(s, null)).toContain(`  held      ${F}: a guard test: it is new, or its comments alone changed, and the body has no \`Guard:\` line for it\n`);
        expect(check(s).out).toContain(`  held      ${F}: a guard test: the PR body was not read (--pr)`); // no pull request, so no line
        const [c, m] = [at(s), main(s)];
        // Another guard landing on main changes nothing; a helper does.
        landOnMain(fx, { 'guards/other.test.ts': `${GUARD}// more\n` }, 'another guard');
        git(s, ['fetch', '--quiet', 'origin', 'main']);
        expect(run(s, lineAt(c, m))).toContain('self-merge: open');
        landOnMain(fx, { 'guards/words.ts': 'export const w = 2;\n' }, 'the helper');
        git(s, ['fetch', '--quiet', 'origin', 'main']);
        expect(run(s, lineAt(c, m))).toContain(`compared with main at ${m}, and main has changed guards/words.ts since`);
        expect(run(s, lineAt(c, c))).toContain(`compared with, ${c}, is not on main`);
        // A guard pushed after the read is unread.
        write(s, F, GUARD.replace('toBe(1)', 'toBe(2)'));
        commitAll(s, 'after the read');
        expect(run(s, lineAt(c, m))).toContain(`line read ${c}, and ${at(s)} is what merges`);
      });

      it('one main has opens on a comment, and never on a weakening, its reader passing it all the same', () => {
        const fx = fixture();
        landOnMain(fx, { [F]: GUARD, 'guards/words.ts': 'export const w = 1;\n' }, 'the guards');
        const s = session(fx, 'claude/old-guard', { [F]: `// Why it is here.\n${GUARD}` });
        expect(run(s)).toContain('self-merge: open');
        const planted: [string, (() => void) | string, RegExp][] = [
          ['a wider exemption', GUARD.replace("['a.tsx']", "['a.tsx', 'b.tsx']").replace('toBe(1)', 'toBe(2)'), /a guard test: line 1 on main is changed, gone/],
          ['a skipped case', GUARD.replace('it(', 'it.skip('), /a guard test: line 2 on main is changed, gone/],
          ['a removed case', `${GUARD.split('\n')[0]}\n`, /a guard test: line 2 on main is changed, gone/],
          ['a lowered count', GUARD.replace('toBe(1)', 'toBeGreaterThan(0)'), /a guard test: line 2 on main is changed, gone/],
          ['a case added', `${GUARD}it('b', () => {});\n`, /a guard test: line 5 is new/],
          ['a deleted guard', () => git(s, ['rm', '--quiet', '-f', F]), /a guard test: it is deleted, or moved/],
          ['a link in its place', () => fs.symlinkSync('words.ts', path.join(s, F)), /a guard test: it is no plain file/],
        ];
        for (const [name, to, why] of planted) {
          if (typeof to === 'string') write(s, F, to);
          else to();
          git(s, ['add', '-A']);
          commitAll(s, name);
          const out = run(s);
          expect([name, out]).toEqual([name, expect.stringMatching(why)]);
          expect(out).toContain('self-merge: held');
        }
      });
    });

    it('the gate\'s own files hold whatever the reviews say', () => {
      const fx = withFns();
      const s = session(fx, 'claude/gate', { 'scripts/steward/selfMerge.ts': 'export const x = 1;\n', 'lib/utils.ts': "export const say = 'x';\n" });
      const ok = reviewed(s, [`Review: adversarial-reviewer · PASS · at ${at(s)} · pass 2 of 2`], '**Plan** Edit `scripts/steward/selfMerge.ts` and `lib/utils.ts`. **Reviews.** `adversarial-reviewer`.');
      const r = check(s, ok.args, ok.env);
      expect(r.out).toContain("  held      scripts/steward/selfMerge.ts: the gate's own files");
      expect(r.code).toBe(2);
    });

    it('an applied, green migration PR merges on `apply` alone; an unapplied one does not', () => {
      const fx = fixture();
      const s = session(fx, 'claude/schema', { 'supabase/migrations/004_add.sql': 'create table e ();\n' });
      const unapplied = check(s);
      expect(unapplied.out).toContain("  held      supabase/migrations/004_add.sql: a migration (merges on the PM's `apply <NNN>`)\n");
      expect(lastLine(unapplied.out)).toBe('MERGE CHECK: REVIEW');
      expect(unapplied.code).toBe(2);

      const applied = check(s, ['--applied', '004']);
      expect(applied.out).toContain('self-merge: open\n');
      expect(lastLine(applied.out)).toBe('MERGE CHECK: CLEAN');
      expect(applied.code).toBe(0);

      expect(check(s, ['--applied', '005']).code).toBe(2);
      const mixed = session(fx, 'claude/mixed', { 'supabase/migrations/004_add.sql': 'create table e ();\n', 'lib/haptics.ts': 'export const h = 1;\n' });
      const m = check(mixed, ['--applied', '004']);
      expect(m.out).toContain('covers a migration PR alone');
      expect(m.code).toBe(2);
    });

    it('a verdict the helper cannot give holds, whatever it exits with', () => {
      const fx = withFns();
      const s = session(fx, 'claude/copy', { 'docs/notes.md': 'Try again.\n' });
      // Killed; crashed (1 is also its word for held); silent (0 is its word for open).
      for (const code of [137, 1, 0]) {
        const bin = path.join(root, `half-node-${(seq += 1)}`);
        fs.mkdirSync(bin, { recursive: true });
        // A node that answers the deploy helper and dies on the verdict.
        fs.writeFileSync(path.join(bin, 'node'), `#!/usr/bin/env bash\ncase "$*" in *selfMerge-cli*) exit ${code} ;; esac\nexec ${process.execPath} "$@"\n`, { encoding: 'utf8', mode: 0o755 });
        const r = check(s, [], { PATH: `${bin}:${ghBin}:${process.env.PATH ?? ''}` });
        expect(r.out).toContain(`self-merge: held\n  held      the verdict could not be read (the helper exited ${code} with no message), so it holds`);
        expect(r.code).toBe(2);
      }
    });
  });

  // CUL-2885: rollback in one step. The Done-when fixtures: a deploying self merge whose
  // deploy check fails is reverted and redeployed with no input, and a rollback of a PR
  // that carried a migration is refused. Mutation proof: scripts/steward/rollback-mutants.ts.
  describe('rollback (CUL-2885)', () => {
    const FILES: Record<string, string> = {
      'supabase/functions/fn-a/index.ts': "import { shared } from '../../../lib/shared.ts';\nexport const a = shared;\n",
      'supabase/functions/deploy-manifest.json': JSON.stringify({ holds: {} }),
      'lib/shared.ts': lines('export const one = 1;', 'export const two = 2;', 'export const three = 3;', 'export const four = 4;', 'export const shared = 1;'),
      'scripts/steward/rollbacks.json': '{\n  "rollbacks": []\n}\n',
    };
    const BAD = lines('export const one = 1;', 'export const two = 2;', 'export const three = 3;', 'export const four = 4;', 'export const shared = 2;');

    function rollback(cwd: string, args: string[], stdin = ''): Run {
      try {
        const out = execFileSync('node', ['--experimental-strip-types', '--no-warnings', ROLLBACK, ...args], {
          cwd,
          encoding: 'utf8',
          env: gitEnv(),
          input: stdin,
          stdio: 'pipe',
        });
        return { code: 0, out };
      } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { code: err.status ?? -1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    }

    const head = (dir: string) => git(dir, ['rev-parse', 'HEAD']).trim();

    /** main with the functions, then PR #41's deploying squash merge on top. */
    function deployedBadChange(): { fx: Fixture; good: string; bad: string } {
      const fx = fixture();
      landOnMain(fx, FILES, 'functions (#40)');
      const good = head(fx.mainClone);
      landOnMain(fx, { 'lib/shared.ts': BAD }, 'Make shared two (#41)');
      return { fx, good, bad: head(fx.mainClone) };
    }

    /**
     * The two PRs as GitHub holds them (CUL-2925), served by the gh stub: this branch's own
     * PR #900 with `text` as its body, and the reverted PR its newest ledger line names.
     */
    function prs(s: string, text: string, reverted: { title?: string; body?: string; ref?: string; merged?: string } = {}, own: { sha?: string; state?: string; base?: string; repo?: string } = {}): { dir: string; args: string[]; env: Record<string, string> } {
      const dir = path.join(root, `pulls-${(seq += 1)}`);
      fs.mkdirSync(dir, { recursive: true });
      const pull = (n: number, p: object) => fs.writeFileSync(path.join(dir, `${n}.json`), JSON.stringify({ number: n, ...p }));
      // The slug as merge-check's repo_slug reads it off origin.
      const slug = git(s, ['remote', 'get-url', 'origin']).trim().replace(/\.git\/?$/, '').replace(/\/+$/, '').replace(/^.*[:/]([^/:]+\/[^/:]+)$/, '$1');
      pull(900, { title: 'Rollback', body: text, state: own.state ?? 'open', base: { ref: own.base ?? 'main' }, head: { sha: own.sha ?? head(s), ref: 'claude/rollback', repo: { full_name: own.repo ?? slug } }, merge_commit_sha: null });
      const ledger = path.join(s, 'scripts/steward/rollbacks.json');
      const last = fs.existsSync(ledger) ? JSON.parse(fs.readFileSync(ledger, 'utf8')).rollbacks.at(-1) : undefined;
      if (last) pull(last.pr, { title: reverted.title ?? last.subject, body: reverted.body ?? '', head: { sha: 'f'.repeat(40), ref: reverted.ref ?? 'claude/fix' }, merge_commit_sha: reverted.merged ?? last.sha });
      return { dir, args: ['--pr', '900'], env: { FAKE_GH_PULLS: dir } };
    }
    /** merge-check with --pr 900, its body `text` (CUL-2925). */
    function checkPr(s: string, text: string, extra: Record<string, string> = {}, reverted: Parameters<typeof prs>[2] = {}): Run {
      const p = prs(s, text, reverted);
      return check(s, p.args, { ...p.env, ...extra });
    }

    function rollbackBranch(fx: Fixture): string {
      const dir = cloneOf(fx, 'rollback');
      git(dir, ['checkout', '--quiet', '-b', 'claude/rollback']);
      return dir;
    }

    it('a deploying self merge whose deploy run fails is reverted and redeployed with no input', () => {
      const { fx, good, bad } = deployedBadChange();
      // 1. Detection: the deploy run for the merge failed its checks.
      const runs = JSON.stringify({ workflow_runs: [{ head_sha: bad, event: 'push', status: 'completed', conclusion: 'failure', created_at: '2026-11-24T10:01:00Z', html_url: 'https://ci.example.invalid/runs/90' }] });
      const d = rollback(fx.mainClone, ['deployed', bad, '--merged-at', '2026-11-24T10:00:00Z', '--now', '2026-11-24T10:10:00Z'], runs);
      expect(d.out).toContain('FAIL: the deploy run ended failure (https://ci.example.invalid/runs/90)');
      expect(d.out).toContain(`Needs you · rolled back ${bad.slice(0, 7)}`);
      expect(d.code).toBe(1);

      // 2. The rollback: one command makes the revert, the ledger line and the trailer.
      const s = rollbackBranch(fx);
      const a = rollback(s, ['apply', '41', '--why', 'deploy check failed']);
      expect(a.out).toContain(`ROLLED BACK ${bad} #41 Make shared two (#41)`);
      expect(a.out).toContain('digest: rollback · #41 Make shared two (#41) · deploy check failed');
      expect(a.code).toBe(0);
      expect(fs.readFileSync(path.join(s, 'lib/shared.ts'), 'utf8')).toBe(FILES['lib/shared.ts']);
      expect(JSON.parse(fs.readFileSync(path.join(s, 'scripts/steward/rollbacks.json'), 'utf8')).rollbacks).toEqual([
        expect.objectContaining({ pr: 41, sha: bad, files: ['lib/shared.ts'], why: 'deploy check failed', reopens: 1 }),
      ]);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);

      // 3. It reverts a protected fix, so it holds until its body records the reopen
      // (CUL-2914): no body, a body without the line, and a body with the wrong N.
      const red = runsFile('deploy-red', [{ id: 90, conclusion: 'failure', sha: bad }]);
      const digest = 'rollback · #41 Make shared two (#41) · deploy check failed';
      for (const [text, why] of [
        [null, 'its PR was not named (merge-check.sh --pr <n>)'],
        [digest, 'its PR body has no "reopens 1 issue" line in its prose'],
        [`${digest} · reopens 2 issues`, 'its PR body says reopens 2 issues, but apply recorded reopens 1 issue'],
      ] as [string | null, string][]) {
        const held = text === null ? check(s, [], { ...prs(s, '').env, FAKE_GH_DEPLOY: red }) : checkPr(s, text, { FAKE_GH_DEPLOY: red });
        expect(held.out).toContain(`self-merge: held\n  held      a protected rollback of ${bad} (#41) whose reopens are not recorded: it owes 1 reopen`.slice(0, 80));
        expect(held.out).toContain(why);
        expect(held.out).not.toContain('production: a rollback of');
        expect(held.out).toContain('never cleared in writing');
        expect(lastLine(held.out)).toBe('MERGE CHECK: REVIEW');
        expect(held.code).toBe(2);
      }

      // 4. Recorded, its merge needs no typed word, though it deploys and main's last deploy run is red.
      const r = checkPr(s, `${digest} · reopens 1 issue`, { FAKE_GH_DEPLOY: red });
      expect(r.out).toContain(`production: a rollback of ${bad} (#41) restores code main held; its deploy needs no typed word (CUL-2885)`);
      expect(r.out).toContain('  redeploys fn-a\n');
      expect(r.out).not.toContain('a self-merge waits for the PM');
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      expect(r.code).toBe(0);

      // 5. The redeploy: main is back on what last deployed, and the failed attempt since
      // makes the planner put it back over the broken upload.
      const prints = (dir: string) => fingerprintFunctions(dir)['fn-a'].fingerprint;
      const goodClone = cloneOf(fx, 'good');
      git(goodClone, ['checkout', '--quiet', good]);
      const old = prints(goodClone);
      expect(prints(s)).toBe(old);
      const last = { schema: 1 as const, function: 'fn-a', sourceSha: good, fingerprint: old, mainSha: good, mainFingerprint: old, version: 3, bundleSha256: 'c'.repeat(64), runUrl: 'u', trigger: 't', deploymentId: 1, createdAt: '' };
      const plan = (failedSince: Record<string, boolean>) =>
        planDeploys({ functions: ['fn-a'], fingerprints: { 'fn-a': prints(s) }, ledger: { order: [], holds: {} }, records: { 'fn-a': last }, failedSince, headSha: head(s), request: { kind: 'changed', bootstrapGate: true } });
      expect(plan({ 'fn-a': true }).deploys).toEqual([{ fn: 'fn-a', sourceSha: head(s), reason: 'after-failure' }]);
      expect(plan({}).deploys).toEqual([]);
    });

    it('a rollback of a PR that carried a migration is refused, and a hand made revert of it still waits for the PM', () => {
      const fx = fixture();
      landOnMain(fx, FILES, 'functions (#40)');
      landOnMain(fx, { 'lib/shared.ts': BAD, 'supabase/migrations/003_add.sql': 'create table d ();\n' }, 'Add a table (#42)');
      const bad = head(fx.mainClone);
      const s = rollbackBranch(fx);
      const c = rollback(s, ['check', '42']);
      expect(c.out).toContain('REFUSED: it carried a migration (supabase/migrations/003_add.sql)');
      expect(c.code).toBe(1);
      expect(rollback(s, ['apply', '42', '--why', 'x']).code).toBe(1);
      expect(head(s)).toBe(bad);

      // A perfect landing in every other respect: the revert and its one ledger line.
      git(s, ['revert', '--no-commit', bad]);
      write(s, 'scripts/steward/rollbacks.json', JSON.stringify({ rollbacks: [{ pr: 42, sha: bad, subject: 'Add a table (#42)', files: ['lib/shared.ts', 'supabase/migrations/003_add.sql'], why: 'x', date: '2026-11-24', reopens: 1 }] }, null, 2) + '\n');
      commitAll(s, `Revert by hand\n\nRollback-Of: ${bad}`);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = check(s);
      // Refused before the reopens step: a landing that reached it would say so (CUL-2914).
      expect(r.out).not.toContain('reopens are not recorded');
      expect(r.out).not.toContain('production: a rollback of');
      expect(r.out).toContain("production: landing it is a production write; a self-merge waits for the PM's typed merge");
      expect(r.code).toBe(2);
    });

    it('a later merge on the same lines is refused; one elsewhere in the file is not', () => {
      const { fx } = deployedBadChange();
      const near = cloneOf(fx, 'near');
      landOnMain(fx, { 'lib/shared.ts': BAD.replace('shared = 2', 'shared = 3') }, 'Touch the same line (#43)');
      expect(rollback(near, ['check', '41']).out).toContain('REFUSED: a later merge touched the same lines');

      const far = deployedBadChange();
      landOnMain(far.fx, { 'lib/shared.ts': BAD.replace('one = 1', 'one = 10') }, 'Touch another line (#44)');
      const ok = rollback(cloneOf(far.fx, 'far'), ['check', '41']);
      expect(ok.out).toContain(`ROLLBACK ${far.bad} #41`);
      expect(ok.code).toBe(0);
    });

    it('a rollback branch that also changes something else is not a rollback', () => {
      const { fx } = deployedBadChange();
      const s = rollbackBranch(fx);
      expect(rollback(s, ['apply', '41', '--why', 'deploy check failed']).code).toBe(0);
      write(s, 'lib/shared.ts', FILES['lib/shared.ts'].replace('four = 4', 'four = 5'));
      commitAll(s, 'and a fix');
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = check(s);
      // Held as a hand made revert, never judged as an ordinary PR (CUL-2918, adversarial pass 1).
      expect(r.out).toMatch(/held      a hand made revert of [0-9a-f]{40} \(#41\), held as a rollback: .*\(the landing changes more than the revert: lib\/shared\.ts\)/);
      // Refused before the reopens step: a landing that reached it would say so (CUL-2914).
      expect(r.out).not.toContain('reopens are not recorded');
      expect(r.out).not.toContain('production: a rollback of');
      expect(r.code).toBe(2);
    });

    // The isolated review's bypasses: a trailer naming a commit `apply` would never pick,
    // undoing a rollback, a later migration, and a ledger that is not one new line.
    it('a trailer naming a side branch commit is no rollback', () => {
      const fx = fixture();
      landOnMain(fx, FILES, 'functions (#40)');
      const side = cloneOf(fx, 'side');
      git(side, ['checkout', '--quiet', '-b', 'side']);
      write(side, 'lib/shared.ts', BAD);
      commitAll(side, 'Side change (#46)');
      const sideSha = head(side);
      git(fx.mainClone, ['pull', '--quiet', '--ff-only', 'origin', 'main']);
      git(fx.mainClone, ['fetch', '--quiet', side, 'side']);
      git(fx.mainClone, ['merge', '--quiet', '--no-ff', '-m', 'Merge side (#46)', 'FETCH_HEAD']);
      git(fx.mainClone, ['push', '--quiet', 'origin', 'main']);
      const s = rollbackBranch(fx);
      git(s, ['revert', '--no-commit', sideSha]);
      write(s, 'scripts/steward/rollbacks.json', JSON.stringify({ rollbacks: [{ pr: 46, sha: sideSha, subject: 'Side change (#46)', files: ['lib/shared.ts'], why: 'x', date: '2026-11-24', reopens: 1 }] }, null, 2) + '\n');
      commitAll(s, `Rollback\n\nRollback-Of: ${sideSha}`);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = check(s);
      // Refused before the reopens step: a landing that reached it would say so (CUL-2914).
      expect(r.out).not.toContain('reopens are not recorded');
      expect(r.out).not.toContain('production: a rollback of');
      expect(r.code).toBe(2);
    });

    it('undoing a rollback is refused', () => {
      const { fx } = deployedBadChange();
      const s = rollbackBranch(fx);
      expect(rollback(s, ['apply', '41', '--why', 'deploy check failed']).code).toBe(0);
      git(s, ['commit', '--quiet', '--amend', '-m', `${git(s, ['log', '-1', '--format=%B']).trim().replace(/^Rollback #41: Make shared two \(#41\)/, 'Rollback #41: Make shared two (#41) (#47)')}`]);
      git(s, ['push', '--quiet', 'origin', 'HEAD:main']);
      const again = cloneOf(fx, 'again');
      const c = rollback(again, ['check', '47']);
      expect(c.out).toContain('REFUSED: it is itself a rollback or a revert');
      expect(c.code).toBe(1);
    });

    it('a later merge that carried a migration is refused', () => {
      const { fx } = deployedBadChange();
      landOnMain(fx, { 'supabase/migrations/003_drop.sql': 'alter table a drop column x;\n' }, 'Drop a column (#48)');
      const c = rollback(cloneOf(fx, 'later'), ['check', '41']);
      expect(c.out).toContain('REFUSED: a later merge carried a migration (supabase/migrations/003_drop.sql)');
      expect(c.code).toBe(1);
    });

    it('a rollback whose ledger is not exactly one new line for it is no rollback', () => {
      const { fx, bad } = deployedBadChange();
      const s = rollbackBranch(fx);
      git(s, ['revert', '--no-edit', bad]);
      git(s, ['commit', '--quiet', '--amend', '-m', `Rollback by hand\n\nRollback-Of: ${bad}`]);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = check(s);
      expect(r.out).toContain(`a hand made revert of ${bad} (#41), held as a rollback`);
      // Refused before the reopens step: a landing that reached it would say so (CUL-2914).
      expect(r.out).not.toContain('reopens are not recorded');
      expect(r.out).not.toContain('production: a rollback of');
      expect(r.code).toBe(2);
    });

    // CUL-2914: the hold is asked whatever the landing deploys, so a reverted fix on open
    // paths (a docs fix whose issue is Live harm) cannot land past its reopen unseen.
    it('a rollback that deploys nothing holds on its reopens, protected or not (CUL-2918)', () => {
      const fx = fixture();
      landOnMain(fx, { ...FILES, 'docs/notes.md': 'one\n' }, 'functions (#40)');
      landOnMain(fx, { 'docs/notes.md': 'two\n' }, 'Notes (#48)');
      const bad = head(fx.mainClone);

      // Not protected on its paths, words or labels: it owes its reopen all the same, since
      // labels live in Linear (CUL-2918, ruled (a)). Held on it until recorded; recorded, it
      // still waits for the PM on its ledger line, a gate file.
      const open = rollbackBranch(fx);
      const a = rollback(open, ['apply', '48', '--why', 'wrong notes', '--issues', 'none', '--labels', 'none']);
      expect(a.out).toContain('linear.sh issue create (team Culprit, #48 named no issue)');
      git(open, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const owed = check(open);
      expect(owed.out).toContain(`a protected rollback of ${bad} (#48) whose reopens are not recorded`);
      const r = checkPr(open, 'rollback · #48 Notes (#48) · wrong notes · reopens 1 issue');
      expect(r.out).toContain('held      scripts/steward/rollbacks.json');
      expect(r.out).not.toContain('reopens are not recorded');

      // The same revert with a Live harm issue owes its reopen: held on it until recorded.
      const prot = cloneOf(fx, 'rollback-live');
      git(prot, ['checkout', '--quiet', '-b', 'claude/rollback-live']);
      expect(rollback(prot, ['apply', '48', '--why', 'wrong notes', '--issues', 'CUL-90', '--labels', 'Live harm']).out).toContain('linear.sh issue update CUL-90');
      git(prot, ['push', '--quiet', '-u', 'origin', 'claude/rollback-live']);
      const held = checkPr(prot, 'rollback · #48 Notes (#48) · wrong notes');
      expect(held.out).toContain(`self-merge: held\n  held      a protected rollback of ${bad} (#48) whose reopens are not recorded: its PR body has no "reopens 1 issue" line in its prose (code and quotes do not count): make the writes apply printed, then add it (CUL-2914)\n  held      scripts/steward/rollbacks.json`);
      expect(held.code).toBe(2);
      const done = checkPr(prot, 'rollback · #48 Notes (#48) · wrong notes · reopens 1 issue');
      expect(done.out).not.toContain('reopens are not recorded');
    });

    // CUL-2918: a plain `git revert` (no trailer, no ledger line) is not an ordinary PR. Its
    // reverted fix may be protected by labels alone, which the check cannot read, so it is
    // held as a rollback whether its paths are protected or open.
    it('a hand made revert of a protected or an unprotected squash merge is held as a rollback', () => {
      const fx = fixture();
      landOnMain(fx, { ...FILES, 'docs/notes.md': 'one\n' }, 'functions (#40)');
      landOnMain(fx, { 'lib/shared.ts': BAD }, 'Make shared two (#41)');
      const prot = head(fx.mainClone);
      landOnMain(fx, { 'docs/notes.md': 'two\n' }, 'Notes (#48)');
      const open = head(fx.mainClone);
      const held = (sha: string, pr: string, branch: string) => {
        const s = cloneOf(fx, branch);
        git(s, ['checkout', '--quiet', '-b', `claude/${branch}`]);
        git(s, ['revert', '--no-edit', sha]);
        git(s, ['push', '--quiet', '-u', 'origin', `claude/${branch}`]);
        for (const args of [[], ['--labels', 'none', '--pr', '900']]) {
          const r = check(s, args);
          expect(r.out).toContain(`self-merge: held\n  held      a hand made revert of ${sha} (${pr}), held as a rollback: the branch reverts it by hand, not with rollback-cli.ts apply`);
          expect(r.out).not.toContain('production: a rollback of');
          expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');
          expect(r.code).toBe(2);
        }
        return s;
      };
      held(prot, '#41', 'revert-prot');
      held(open, '#48', 'revert-open');
    });

    // Adversarial pass 1: a trailer that names the hand revert itself, and a revert brought
    // in by `git merge --squash`, which indents git's line.
    it('a fake trailer or a squash merged revert is still held', () => {
      const fx = fixture();
      landOnMain(fx, { ...FILES, 'docs/notes.md': 'one\n' }, 'functions (#40)');
      landOnMain(fx, { 'docs/notes.md': 'two\n' }, 'Notes (#48)');
      const notes = head(fx.mainClone);
      const fake = cloneOf(fx, 'fake');
      git(fake, ['checkout', '--quiet', '-b', 'claude/fake']);
      git(fake, ['revert', '--no-commit', notes]);
      commitAll(fake, `Revert notes\n\nThis reverts commit ${notes}.\n\nRollback-Of: ${notes}`);
      git(fake, ['push', '--quiet', '-u', 'origin', 'claude/fake']);
      const f = check(fake);
      expect(f.out).toContain(`a hand made revert of ${notes} (#48), held as a rollback`);
      expect(lastLine(f.out)).toBe('MERGE CHECK: REVIEW');

      const sq = cloneOf(fx, 'squash');
      git(sq, ['checkout', '--quiet', '-b', 'side']);
      git(sq, ['revert', '--no-edit', notes]);
      git(sq, ['checkout', '--quiet', '-b', 'claude/squash', 'origin/main']);
      git(sq, ['merge', '--quiet', '--squash', 'side']);
      git(sq, ['commit', '--quiet', '--no-edit']);
      expect(git(sq, ['log', '-1', '--format=%B'])).toMatch(/^[ \t]+This reverts commit/m);
      git(sq, ['push', '--quiet', '-u', 'origin', 'claude/squash']);
      const q = check(sq);
      expect(q.out).toContain(`a hand made revert of ${notes} (#48), held as a rollback`);
      expect(lastLine(q.out)).toBe('MERGE CHECK: REVIEW');

      // Adversarial pass 2: the feature commit a squash merge was made from is not on main,
      // but its revert takes the squash's change off main. Held.
      const feat = cloneOf(fx, 'feat');
      git(feat, ['checkout', '--quiet', '-b', 'feat-notes']);
      write(feat, 'docs/notes.md', 'three\n');
      commitAll(feat, 'notes three');
      const featSha = head(feat);
      git(feat, ['push', '--quiet', '-u', 'origin', 'feat-notes']);
      landOnMain(fx, { 'docs/notes.md': 'three\n' }, 'Notes three (#49)');
      const pre = cloneOf(fx, 'pre');
      git(pre, ['fetch', '--quiet', 'origin', 'feat-notes']);
      git(pre, ['checkout', '--quiet', '-b', 'claude/pre']);
      git(pre, ['revert', '--no-edit', featSha]);
      git(pre, ['push', '--quiet', '-u', 'origin', 'claude/pre']);
      const pr = check(pre);
      expect(pr.out).toContain(`the branch reverts ${featSha.slice(0, 7)}, which is neither on main nor its own commit`);
      expect(lastLine(pr.out)).toBe('MERGE CHECK: REVIEW');

      // A sha this clone cannot resolve may be on main: held, never skipped.
      const lost = cloneOf(fx, 'lost');
      git(lost, ['checkout', '--quiet', '-b', 'claude/lost']);
      write(lost, 'docs/other.md', 'x\n');
      commitAll(lost, 'Revert old notes\n\nThis reverts commit 1234567890abcdef1234.');
      git(lost, ['push', '--quiet', '-u', 'origin', 'claude/lost']);
      const l = check(lost);
      expect(l.out).toContain('the branch says it reverts 1234567890abcdef1234, which this clone cannot resolve');
      expect(lastLine(l.out)).toBe('MERGE CHECK: REVIEW');
    });

    it('a hand made revert beside an apply commit is still held; a revert of a branch commit is not', () => {
      const fx = fixture();
      landOnMain(fx, { ...FILES, 'docs/notes.md': 'one\n' }, 'functions (#40)');
      landOnMain(fx, { 'docs/notes.md': 'two\n' }, 'Notes (#48)');
      const notes = head(fx.mainClone);
      landOnMain(fx, { 'lib/shared.ts': BAD }, 'Make shared two (#41)');
      const s = rollbackBranch(fx);
      expect(rollback(s, ['apply', '41', '--why', 'deploy check failed']).code).toBe(0);
      git(s, ['revert', '--no-edit', notes]);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = checkPr(s, 'reopens 1 issue');
      expect(r.out).toContain(`a hand made revert of ${notes} (#48), held as a rollback`);
      expect(r.code).toBe(2);

      // The branch undoing its own work is no revert of main.
      const own = cloneOf(fx, 'own');
      git(own, ['checkout', '--quiet', '-b', 'claude/own']);
      write(own, 'docs/notes.md', 'three\n');
      commitAll(own, 'wip');
      git(own, ['revert', '--no-edit', 'HEAD']);
      write(own, 'docs/other.md', 'x\n');
      commitAll(own, 'Other notes');
      git(own, ['push', '--quiet', '-u', 'origin', 'claude/own']);
      const o = check(own);
      expect(o.out).not.toContain('hand made revert');
      expect(lastLine(o.out)).toBe('MERGE CHECK: CLEAN');
    });

    it('a hand built ledger line cannot record 0 reopens for a protected revert', () => {
      const { fx } = deployedBadChange();
      const s = rollbackBranch(fx);
      expect(rollback(s, ['apply', '41', '--why', 'deploy check failed']).code).toBe(0);
      const ledger = path.join(s, 'scripts/steward/rollbacks.json');
      fs.writeFileSync(ledger, fs.readFileSync(ledger, 'utf8').replace('"reopens": 1', '"reopens": 0'));
      git(s, ['commit', '--quiet', '-a', '--amend', '--no-edit']);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = checkPr(s, 'reopens 0 issues');
      expect(r.out).toContain('records 0 reopens, but the reverted PR is protected and owes at least 1');
      expect(r.out).not.toContain('production: a rollback of');
      expect(r.code).toBe(2);
    });

    // CUL-2925: the reopens line and the floor come from GitHub, never a file the session saved.
    describe('a rollback is read from GitHub (CUL-2925)', () => {
      const notRecorded = (r: Run, bad: string, why: string) => {
        expect(r.out).toContain(`self-merge: held\n  held      a protected rollback of ${bad} (#41) whose reopens are not recorded: `);
        expect(r.out.split('\n').find((l) => l.includes('whose reopens are not recorded'))).toContain(why);
        expect(r.out).not.toContain('production: a rollback of');
        expect(lastLine(r.out)).toBe('MERGE CHECK: REVIEW');
        expect(r.code).toBe(2);
      };
      function applied(issues = 'none'): { s: string; bad: string } {
        const { fx, bad } = deployedBadChange();
        const s = rollbackBranch(fx);
        expect(rollback(s, ['apply', '41', '--why', 'deploy check failed', '--issues', issues, '--labels', 'none']).code).toBe(0);
        git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
        return { s, bad };
      }

      it('the line inside a code block, a quote or a comment holds; in prose it lands', () => {
        const { s, bad } = applied();
        for (const text of ['digest\n\n```\nreopens 1 issue\n```', '> reopens 1 issue', 'digest `reopens 1 issue`', '<!-- reopens 1 issue -->', '    reopens 1 issue']) {
          notRecorded(checkPr(s, text), bad, 'its PR body has no "reopens 1 issue" line in its prose');
        }
        const r = checkPr(s, 'digest · reopens 1 issue\n\n```\nreopens 1 issue\n```');
        expect(r.out).not.toContain('reopens are not recorded');
        expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      });

      it('a read that fails holds: the rollback PR, the reverted PR, or gh itself', () => {
        const { s, bad } = applied();
        // The rollback PR is not on GitHub.
        const own = prs(s, 'reopens 1 issue');
        fs.rmSync(path.join(own.dir, '900.json'));
        notRecorded(check(s, own.args, own.env), bad, 'its PR body was not read from GitHub: #900 could not be read (gh: Not Found (HTTP 404))');
        // The reverted PR is not on GitHub: its title and body are uncounted, so it holds.
        const gone = prs(s, 'reopens 1 issue');
        fs.rmSync(path.join(gone.dir, '41.json'));
        notRecorded(check(s, gone.args, gone.env), bad, 'the reverted PR #41 could not be read from GitHub (gh: Not Found (HTTP 404)), so the issues its title and body name are uncounted');
        // No gh on PATH at all.
        const p = prs(s, 'reopens 1 issue');
        const noGh = path.join(root, `nogh-${(seq += 1)}`);
        fs.mkdirSync(noGh);
        fs.writeFileSync(path.join(noGh, 'gh'), '#!/usr/bin/env bash\necho "gh: connection refused" >&2\nexit 1\n', { mode: 0o755 });
        const r = check(s, p.args, { ...p.env, PATH: `${noGh}:${ghBin}:${process.env.PATH ?? ''}` });
        expect(r.out).toContain('a protected rollback of');
        expect(r.out).toContain('could not be read from GitHub (gh: connection refused)');
        expect(r.code).toBe(2);
      });

      it("another PR's body, or a reverted PR GitHub merged as another commit, holds", () => {
        const { s, bad } = applied();
        const other = prs(s, 'reopens 1 issue', {}, { sha: 'e'.repeat(40) });
        notRecorded(check(s, other.args, other.env), bad, `#900's head on GitHub is eeeeeee, not the head checked (${head(s).slice(0, 7)})`);
        notRecorded(checkPr(s, 'reopens 1 issue', {}, { merged: 'd'.repeat(40) }), bad, `GitHub says #41 merged as ddddddd, not ${bad.slice(0, 7)}`);
        // Adversarial pass 1: another PR at the same head (closed, into another base, a fork's).
        for (const [own, why] of [
          [{ state: 'closed' }, '#900 is closed, not open'],
          [{ base: 'release' }, '#900 merges into release, not main'],
          [{ repo: 'someone/fork' }, "#900's head is in someone/fork, not "],
        ] as [Parameters<typeof prs>[3], string][]) {
          const p = prs(s, 'reopens 1 issue', {}, own);
          notRecorded(check(s, p.args, p.env), bad, why);
        }
      });

      it("an issue named only in the reverted PR's body or branch raises the floor", () => {
        const { s, bad } = applied();
        notRecorded(checkPr(s, 'reopens 1 issue', {}, { body: 'Fixes CUL-77 and CUL-78.' }), bad, 'the ledger line records 1 reopens, but the reverted PR is protected and owes at least 2');
        notRecorded(checkPr(s, 'reopens 1 issue', {}, { title: 'Make shared two (CUL-76) (#41)', ref: 'claude/cul-79-fix' }), bad, 'owes at least 2');
        // apply told the issues: recorded and said, it lands.
        const ok = applied('CUL-77,CUL-78');
        const r = checkPr(ok.s, 'reopens 2 issues', {}, { body: 'Fixes CUL-77 and CUL-78.' });
        expect(r.out).not.toContain('reopens are not recorded');
        expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      });

      it('--body is a usage error, never quietly read past', () => {
        const { s } = applied();
        const file = path.join(root, `body-${(seq += 1)}.md`);
        fs.writeFileSync(file, 'reopens 1 issue');
        const r = check(s, ['--body', file]);
        expect(r.out).toContain('--body is gone (CUL-2925)');
        expect(r.code).toBe(3);
      });
    });

    it('a rollback that restores a gate file still waits for the PM', () => {
      const fx = fixture();
      landOnMain(fx, { ...FILES, '.claude/settings.json': '{}\n' }, 'functions (#40)');
      landOnMain(fx, { 'lib/shared.ts': BAD, '.claude/settings.json': '{"x":1}\n' }, 'Gate and code (#45)');
      const s = rollbackBranch(fx);
      expect(rollback(s, ['apply', '45', '--why', 'deploy check failed']).code).toBe(0);
      git(s, ['push', '--quiet', '-u', 'origin', 'claude/rollback']);
      const r = checkPr(s, 'reopens 1 issue');
      expect(r.out).toContain('production: a rollback of');
      expect(r.out).toContain('  edits     .claude/settings.json\n');
      expect(r.code).toBe(2);
    });
  });

  describe('--verify, the landing type check (CUL-2234)', () => {
    // ci.yml as the script reads it: the pin, and the two Deno steps by name, the first with
    // a comment between its name and its run: line (the shape the real file has).
    const CI_YML = lines(
      'jobs:',
      '  edge-functions:',
      '    steps:',
      '      - uses: denoland/setup-deno@0000000000000000000000000000000000000000 # v2',
      '        with:',
      '          deno-version: 2.9.4',
      '      - name: Deno check (functions)',
      '        # the whole tree',
      '        run: deno check --lock=deno.lock supabase/functions/',
      '      - name: Deno check (scripts)',
      '        run: deno check --lock=deno.lock scripts/*.deno.ts',
    );
    const TYPED: Record<string, string> = {
      '.github/workflows/ci.yml': CI_YML,
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ['scripts/web-capture'] }),
      'scripts/web-capture/greet.ts': 'export function greet(name: string): string {\n  return `hi ${name}`;\n}\n',
      'supabase/functions/notify/index.ts': 'def:send\nuse:send\n',
      'scripts/tool.deno.ts': 'use:send\n',
    };

    function typedFixture(): Fixture {
      const fx = fixture();
      landOnMain(fx, TYPED, 'a typed base');
      return fx;
    }

    /** A session whose clone carries this repo's node_modules, as `npm ci` would leave it. */
    function typedSession(fx: Fixture, branch: string, files: Record<string, string>, modules = true): string {
      const s = session(fx, branch, files);
      if (modules) {
        fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(s, 'node_modules'));
        fs.appendFileSync(path.join(s, '.git', 'info', 'exclude'), 'node_modules\n');
      }
      return s;
    }

    const denoLog = (): string => path.join(root, `deno-log-${(seq += 1)}.txt`);
    const read = (file: string): string => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
    const verify = (dir: string, extra: Record<string, string> = {}): Run =>
      check(dir, ['--verify'], { MERGE_CHECK_DENO: path.join(ghBin, 'deno'), ...extra });

    it('skips a landing that is the branch\'s own tree, before and after main is brought in', () => {
      const fx = typedFixture();
      const s = typedSession(fx, 'claude/feature', { 'scripts/web-capture/extra.ts': 'export const extra = 1;\n' });
      const log = denoLog();
      const r = verify(s, { FAKE_DENO_LOG: log });
      expect(r.out).toContain("landing types: skipped (current: landing it lands this branch's own tree, which its CI type checked)");
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      expect(r.code).toBe(0);

      landOnMain(fx, { 'app.txt': lines('one', 'two', 'three', 'four') }, 'another PR lands');
      expect(mergeMain(s)).toBe(0);
      const after = verify(s, { FAKE_DENO_LOG: log });
      expect(after.out).toContain('(2 ahead, 0 behind)');
      expect(after.out).toContain('landing types: skipped (current');
      expect(after.code).toBe(0);
      // A skip that still ran the checker would be no skip.
      expect(read(log)).toBe('');
    });

    it('a landing main moved under that still types is CLEAN, checked in the landing with each CI step and its glob expanded', () => {
      const fx = typedFixture();
      const s = typedSession(fx, 'claude/feature', { 'scripts/web-capture/use.ts': "import { greet } from './greet';\nexport const msg: string = greet('Nyx');\n" });
      landOnMain(fx, { 'app.txt': lines('one', 'two', 'three', 'four') }, 'another PR lands');
      const index = sha(path.join(s, '.git', 'index'));
      const headBefore = git(s, ['rev-parse', 'HEAD']);
      const log = denoLog();

      const r = verify(s, { FAKE_DENO_LOG: log });
      expect(r.out).toContain('landing types: tsc and 2 deno check step(s) pass on the simulated landing (1 behind, deno 2.9.4)');
      expect(lastLine(r.out)).toBe('MERGE CHECK: CLEAN');
      expect(r.code).toBe(0);
      const calls = read(log).trimEnd().split('\n');
      expect(calls).toHaveLength(2);
      for (const c of calls) expect(c.startsWith(`${s} ::`)).toBe(false);
      expect(calls[0]).toMatch(/ :: --lock=deno\.lock supabase\/functions\/$/);
      expect(calls[1]).toMatch(/ :: --lock=deno\.lock scripts\/tool\.deno\.ts$/);
      expect(sha(path.join(s, '.git', 'index'))).toBe(index);
      expect(git(s, ['rev-parse', 'HEAD'])).toBe(headBefore);
      expect(git(s, ['status', '--porcelain'])).toBe('');
    });

    // THE CASE THE FLAG EXISTS FOR. The branch calls greet(); main renames it. Each tree
    // types on its own, git merges them without a word, and the landing does not compile.
    it('a branch and main that type check apart and fail together are CONFLICT naming the error; fixing it after merging main is CLEAN', () => {
      const fx = typedFixture();
      const s = typedSession(fx, 'claude/feature', { 'scripts/web-capture/use.ts': "import { greet } from './greet';\nexport const msg: string = greet('Nyx');\n" });
      landOnMain(fx, { 'scripts/web-capture/greet.ts': 'export function salute(name: string): string {\n  return `hi ${name}`;\n}\n' }, 'rename greet');

      const plain = check(s);
      expect(plain.out).toContain('main: clean');
      expect(plain.out).not.toContain('landing types');
      expect(plain.code).toBe(0);

      const r = verify(s);
      expect(r.out).toContain('landing types: BROKEN; this branch and origin/main pass apart and fail together (1 behind)');
      expect(r.out).toMatch(/\n {2}tsc: scripts\/web-capture\/use\.ts\(1,10\): error TS2305: [^\n]*greet/);
      expect(r.out).toContain('next: git merge origin/main, fix the type errors above, push, let CI pass, then run this again with --verify');
      expect(lastLine(r.out)).toBe('MERGE CHECK: CONFLICT');
      expect(r.code).toBe(1);

      expect(mergeMain(s)).toBe(0);
      write(s, 'scripts/web-capture/use.ts', "import { salute } from './greet';\nexport const msg: string = salute('Nyx');\n");
      commitAll(s, 'follow the rename');
      const fixed = verify(s);
      expect(fixed.out).toContain('landing types: skipped (current');
      expect(fixed.code).toBe(0);
    });

    it('a landing that fails deno check alone is CONFLICT naming the missing name', () => {
      const fx = typedFixture();
      const s = typedSession(fx, 'claude/feature', { 'supabase/functions/remind/index.ts': 'use:send\n' });
      landOnMain(
        fx,
        { 'supabase/functions/notify/index.ts': 'def:post\nuse:post\n', 'scripts/tool.deno.ts': 'use:post\n' },
        'rename send',
      );
      const r = verify(s);
      expect(r.out).toContain('landing types: BROKEN');
      expect(r.out).toContain("  deno: TS2304 [ERROR]: Cannot find name 'send'.");
      expect(r.out).not.toContain('  tsc:');
      expect(r.code).toBe(1);
    });

    it('a landing that loses a local module the branch imports is CONFLICT, never "did not run"', () => {
      const fx = typedFixture();
      landOnMain(fx, { 'supabase/functions/shared.ts': 'def:fmt\n' }, 'a shared module');
      const s = typedSession(fx, 'claude/feature', { 'supabase/functions/remind/index.ts': 'import:shared\n' });
      landOnMain(fx, { 'supabase/functions/shared.ts': null }, 'delete the shared module');
      const r = verify(s);
      expect(r.out).toContain('landing types: BROKEN');
      expect(r.out).toMatch(/\n {2}deno: error: Module not found "file:\/\/[^\n]*supabase\/functions\/shared\.ts"/);
      expect(r.code).toBe(1);
    });

    it('a landing that changes the dependencies, or whose ci.yml lost the scripts step by its exact name, is exit 3', () => {
      const fx = typedFixture();
      const s = typedSession(fx, 'claude/feature', { 'scripts/web-capture/extra.ts': 'export const extra = 1;\n' });
      landOnMain(fx, { 'package-lock.json': '{"lockfileVersion": 3}\n' }, 'main bumps a dependency');
      const deps = verify(s);
      expect(deps.code).toBe(3);
      expect(deps.out).toContain('--verify: the landing changes package-lock.json');

      const fx2 = typedFixture();
      const s2 = typedSession(fx2, 'claude/feature', { 'scripts/web-capture/extra.ts': 'export const extra = 1;\n' });
      landOnMain(fx2, { '.github/workflows/ci.yml': CI_YML.replace('- name: Deno check (scripts)', '- name: "Deno check (scripts)"') }, 'quote the step name');
      const step = verify(s2);
      expect(step.code).toBe(3);
      expect(step.out).toContain('--verify: ci.yml has no "Deno check (scripts)" step');
    });

    it('never passes when it cannot run: no deno, the wrong deno, no node_modules, an offline registry, a run: line with shell syntax', () => {
      const fx = typedFixture();
      const files = { 'scripts/web-capture/extra.ts': 'export const extra = 1;\n' };
      const s = typedSession(fx, 'claude/feature', files);
      const bare = typedSession(fx, 'claude/bare', files, false);
      landOnMain(fx, { 'app.txt': lines('one', 'two', 'three', 'four') }, 'another PR lands');

      const cases: Array<[string, Run, RegExp]> = [
        ['no deno', verify(s, { MERGE_CHECK_DENO: path.join(root, 'no-such-deno') }), /--verify: no .*no-such-deno on PATH/],
        ['the wrong deno', verify(s, { FAKE_DENO_VERSION: '2.9.3' }), /--verify: deno 2\.9\.3 here, CI pins 2\.9\.4/],
        ['no node_modules', verify(bare), /--verify: no node_modules\/typescript under /],
        ['an offline registry', verify(s, { FAKE_DENO_OFFLINE: '1' }), /--verify: deno check --lock=deno\.lock supabase\/functions\/ did not run on the landing \(exit 1\)/],
      ];
      for (const [label, r, why] of cases) {
        expect([label, r.code]).toEqual([label, 3]);
        expect([label, why.test(r.out)]).toEqual([label, true]);
        expect(r.out).not.toContain('MERGE CHECK: CLEAN');
      }

      landOnMain(
        fx,
        { '.github/workflows/ci.yml': CI_YML.replace('supabase/functions/\n', 'supabase/functions/; curl example.invalid\n') },
        'a ci.yml with shell syntax',
      );
      const shell = verify(s);
      expect(shell.code).toBe(3);
      expect(shell.out).toContain('run: line has shell syntax; refusing to run it');

      // The same landings without --verify: the flag is what runs the check.
      expect(check(bare).code).toBe(0);
    });
  });
});
