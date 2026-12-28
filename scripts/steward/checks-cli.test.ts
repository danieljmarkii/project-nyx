// The command a session runs before it merges, end to end, against a `gh` that answers from
// files (CUL-3367, R1): the exit codes, the second page, and that a failed read never passes.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { COLD_BUILD, REQUIRED_CHECKS, SIM_CHECK, WARM_BUILD } from './checks.ts';

const CLI = path.join(__dirname, 'checks-cli.ts');
const REPO = 'acme/app';
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checks-cli-'));
  // Answers `gh api <path>` with the file named after the path; no file is GitHub's 404. A file
  // beside it is what the next ask gets, and every one after that.
  fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh\nf="${dir}/$(printf '%s' "$2" | tr '/?&=' '____').json"\nif [ -f "$f" ]; then cat "$f"; if [ -f "$f.then" ]; then mv "$f.then" "$f"; fi; else echo "gh: Not Found (HTTP 404)" >&2; exit 1; fi\n`, { mode: 0o755 });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const answer = (p: string, body: unknown) =>
  fs.writeFileSync(path.join(dir, `${p.replace(/[/?&=]/g, '_')}.json`), typeof body === 'string' ? body : JSON.stringify(body));
const check = (name: string, conclusion: string | null = 'success', id = 1) => ({
  id,
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  completed_at: conclusion ? '2026-12-24T15:08:56Z' : null,
});
const GREEN = REQUIRED_CHECKS.map((n) => check(n));

function github(runs: unknown[], files: (string | { filename: string; previous_filename: string })[] = ['lib/a.ts']) {
  answer(`repos/${REPO}/pulls/7`, { number: 7, state: 'open', title: 't', body: 'b', head: { sha: SHA, ref: 'x' }, base: { ref: 'main' } });
  for (let n = 1; n <= Math.floor(runs.length / 100) + 1; n++) answer(`repos/${REPO}/commits/${SHA}/check-runs?per_page=100&page=${n}`, { check_runs: runs.slice((n - 1) * 100, n * 100) });
  answer(`repos/${REPO}/pulls/7/files?per_page=100&page=1`, files.map((f) => (typeof f === 'string' ? { filename: f } : f)));
}
// Run as the merge gate's text names it, `scripts/steward/checks-cli.ts <n>`, with nothing before it.
function cli(...args: string[]) {
  const r = spawnSync(CLI, args, {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
  });
  return { code: r.status, out: r.stdout.trim().split('\n') };
}
const seven = () => cli('7', '--repo', REPO);

describe('checks-cli.ts', () => {
  it('READY exits 0, with the simulator cancelled', () => {
    github([...GREEN, check(SIM_CHECK, 'cancelled')]);
    expect(seven()).toEqual({ code: 0, out: [`checks: READY at a1b2c3d · ${REPO}#7`, '  3 checks passed', '  never holds: Simulator smoke (cancelled)'] });
  });

  it('a check still running exits 1', () => {
    github([...GREEN, check('Vet report extraction', null)]);
    expect(seven()).toEqual({ code: 1, out: [`checks: WAITING at a1b2c3d · ${REPO}#7`, '  Vet report extraction is in progress'] });
  });

  // GitHub starts no check on a head it cannot merge, so the wait it asked for had no end.
  it('a conflict with main is no wait for a check', () => {
    const conflict = (runs: unknown[], ...asked: (boolean | null)[]) => {
      github(runs);
      const at = path.join(dir, `repos_${REPO.replace('/', '_')}_pulls_7.json`);
      asked.forEach((mergeable, i) => fs.writeFileSync(`${at}${'.then'.repeat(i)}`, JSON.stringify({ number: 7, state: 'open', title: 't', body: 'b', head: { sha: SHA, ref: 'x' }, base: { ref: 'main' }, mergeable })));
      return seven();
    };
    const why = '  GitHub reports it in conflict with main, and starts no check before that is settled: bring main in (the steward skill §3)';
    expect(conflict([], false)).toMatchObject({ code: 1, out: [`checks: FAILED at a1b2c3d · ${REPO}#7`, why, ...REQUIRED_CHECKS.map((n) => `  ${n} has not reported`)] });
    // Checks that all passed say what they say: the merge check beside this one names the conflict.
    expect(conflict(GREEN, false)).toMatchObject({ code: 0 });
    // One stacked on another branch is brought level with that one.
    github([]);
    answer(`repos/${REPO}/pulls/7`, { number: 7, state: 'open', title: 't', body: 'b', head: { sha: SHA, ref: 'x' }, base: { ref: 'claude/base' }, mergeable: false });
    expect(seven().out[1]).toBe(why.replaceAll('main', 'claude/base'));
    // A red one is still the first thing to fix.
    expect(conflict([check(REQUIRED_CHECKS[0], 'failure')], false).out[1]).toBe(`  ${REQUIRED_CHECKS[0]}: failure`);
    expect(conflict([], true, false).out[0]).toBe(`checks: WAITING at a1b2c3d · ${REPO}#7`); // known, so not asked again
    // It works that out for an open one alone, so a merged one would be asked for again for ever.
    github([...GREEN, check('Vet report extraction', null)]);
    for (const mergeable of [null, false]) {
      answer(`repos/${REPO}/pulls/7`, { number: 7, state: 'closed', title: 't', body: 'b', head: { sha: SHA, ref: 'x' }, base: { ref: 'main' }, mergeable });
      expect(seven().out).toEqual([`checks: WAITING at a1b2c3d · ${REPO}#7`, '  Vet report extraction is in progress']);
    }
    // It works that out only once it is asked, so its first answer after a push is often "not yet".
    expect(conflict([], null, false).out.slice(0, 2)).toEqual([`checks: FAILED at a1b2c3d · ${REPO}#7`, why]);
    expect(conflict([], null, true).out).toEqual([`checks: WAITING at a1b2c3d · ${REPO}#7`, ...REQUIRED_CHECKS.map((n) => `  ${n} has not reported`)]);
    // Still not known is no conflict, and is said: the wait may be one that has no end.
    expect(conflict([], null).out).toEqual([`checks: WAITING at a1b2c3d · ${REPO}#7`, ...REQUIRED_CHECKS.map((n) => `  ${n} has not reported`), '  GitHub has not worked out yet whether it merges into main, and starts no check on one that does not: run this again in a minute']);
  });

  it('a red check on the second page is read', () => {
    github([...GREEN, ...Array.from({ length: 97 }, (_, i) => check(`shard ${i}`)), check('the last one', 'failure')]);
    expect(seven()).toMatchObject({ code: 1, out: [`checks: FAILED at a1b2c3d · ${REPO}#7`, '  the last one: failure'] });
  });

  it('native code reads the simulator job, and says how to ask for a Mac again', () => {
    github([...GREEN, check(SIM_CHECK, 'cancelled', 42)], ['modules/clip-backup/ios/A.swift']);
    answer(`repos/${REPO}/actions/jobs/42`, { run_id: 900, run_attempt: 2, steps: [] });
    const none = seven();
    expect(none.code).toBe(1);
    expect(none.out[0]).toBe(`checks: NO MACHINE at a1b2c3d · ${REPO}#7`);
    expect(none.out[1]).toContain(`gh api -X POST repos/${REPO}/actions/runs/900/rerun-failed-jobs`);

    const steps = [
      { name: COLD_BUILD, status: 'completed', conclusion: 'success' },
      { name: WARM_BUILD, status: 'completed', conclusion: 'skipped' },
    ];
    answer(`repos/${REPO}/actions/jobs/42`, { run_id: 900, run_attempt: 2, steps });
    expect(seven()).toMatchObject({ code: 0, out: [`checks: READY at a1b2c3d · ${REPO}#7`, '  3 checks passed, and the app compiled', expect.any(String)] });
  });

  it('a native file moved out of its folder is a native change, under the name it had', () => {
    github(GREEN, [{ filename: 'scripts/native/ShareViewController.swift', previous_filename: 'plugins/shareExtension/ShareViewController.swift' }]);
    expect(seven()).toMatchObject({ code: 1, out: [`checks: WAITING at a1b2c3d · ${REPO}#7`, expect.stringContaining('plugins/shareExtension/ShareViewController.swift')] });
    github(GREEN, [{ filename: 'lib/b.ts', previous_filename: 'lib/a.ts' }]);
    expect(seven().code).toBe(0);
  });

  it("the website's PR is READY with no checks, and its package.json is not native code here", () => {
    const site = 'danieljmarkii/culprit-web';
    answer(`repos/${site}/pulls/10`, { number: 10, state: 'open', title: 't', body: 'b', head: { sha: SHA, ref: 'x' }, base: { ref: 'main' } });
    answer(`repos/${site}/commits/${SHA}/check-runs?per_page=100&page=1`, { check_runs: [] });
    answer(`repos/${site}/pulls/10/files?per_page=100&page=1`, [{ filename: 'package.json' }]);
    expect(cli('10', '--repo', site)).toEqual({ code: 0, out: [`checks: READY at a1b2c3d · ${site}#10`, '  this repository runs no check on a branch, so there is none to wait for'] });
    // The same PR with no checks anywhere else is not ready.
    github([]);
    expect(seven().out[0]).toBe(`checks: WAITING at a1b2c3d · ${REPO}#7`);
  });

  it.each([
    ['a PR that does not exist', () => undefined],
    ['checks that could not be read', () => (github(GREEN), fs.rmSync(path.join(dir, `repos_${REPO.replace('/', '_')}_commits_${SHA}_check-runs_per_page_100_page_1.json`)))],
    ['files that could not be read', () => (github(GREEN), answer(`repos/${REPO}/pulls/7/files?per_page=100&page=1`, { message: 'Server Error' }))],
    ['an answer that is not JSON', () => (github(GREEN), answer(`repos/${REPO}/commits/${SHA}/check-runs?per_page=100&page=1`, '<html>'))],
    ['a native change whose job could not be read', () => github([...GREEN, check(SIM_CHECK, 'success', 42)], ['app.json'])],
  ])('%s is UNREAD, never a pass', (_n, set) => {
    set();
    const r = seven();
    expect(r.code).toBe(3);
    expect(r.out[0]).toMatch(/^checks: UNREAD, which is never a pass/);
  });

  it('no PR number is UNREAD', () => {
    expect(cli().code).toBe(3);
  });
});
