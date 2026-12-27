// The CI shape guard (CUL-2860). The `main` ruleset requires checks BY NAME, and the docs
// only skip and the timezone matrix each have a way to make a required check pass without
// running what it names. This holds the four properties that stop it:
//   (1) the three check names the ruleset knows are each still a job's name;
//   (2) the timezone matrix runs the three zones B-514 chose, every zone to the end, and
//       each one the WHOLE suite (`npm test -- --ci`, nothing narrower);
//   (3) every job that reads `docs_only` skips only on the literal 'true' (`!= 'true'`), and
//       every job that needs `changes` still runs when `changes` failed (`!cancelled()` or
//       `always()`): a failed decision is a full run, never a skipped required check;
//   (4) the roll-up that carries the timezone name passes only on success, or on a skip
//       in a docs only run.
//   (5) which checks hold a merge is their NAME (scripts/steward/checks.ts, CUL-3367): the
//       jobs carrying `(reported, not gating)` are exactly the three below, so a rename
//       cannot take a check out of the gate, and the simulator's job, its two build steps
//       and its native paths are the ones the rule reads;
//   (6) the simulator's flow step says when its driver never started, which is no word on
//       the app (CUL-2945). This one RUNS the step's shell, with stand-ins for a Mac's tools.
// Plus the rerun: main only, push only, attempt 1 only, failed jobs only.
//
// Blind spot, stated: this reads the YAML, it does not run Actions. That a skipped job
// reports success to the ruleset is GitHub's documented behaviour, checked on this PR's
// own docs only commit, not here.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import YAML from 'yaml';

import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

import { COLD_BUILD, nativeFiles, REPORTED, REQUIRED_CHECKS, SIM_CHECK, WARM_BUILD } from '../scripts/steward/checks';

const ROOT = path.resolve(__dirname, '..');

interface Step {
  name?: string;
  run?: string;
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  name?: string;
  needs?: string | string[];
  if?: string;
  env?: Record<string, string>;
  permissions?: Record<string, string>;
  'continue-on-error'?: boolean;
  environment?: string;
  strategy?: { 'fail-fast'?: boolean; matrix?: { tz?: string[] } };
  steps?: Step[];
}
const load = (rel: string) =>
  YAML.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as { jobs: Record<string, Job>; on: unknown; permissions?: unknown; concurrency?: unknown };

const ci = load('.github/workflows/ci.yml');
const jobs = ci.jobs;
const needsOf = (j: Job): string[] => (j.needs === undefined ? [] : Array.isArray(j.needs) ? j.needs : [j.needs]);

describe('ci.yml (CUL-2860)', () => {
  // Typed out here, never derived: a name dropped from the rule's list must red this guard.
  const REQUIRED = ['App (typecheck + jest)', 'Edge Functions (deno test)', 'App (jest, non-UTC timezones)'];
  it('the merge rule requires these three, and none of them is a check that never holds', () => {
    expect([...REQUIRED_CHECKS]).toEqual(REQUIRED);
    for (const n of REQUIRED) expect(n).not.toContain(REPORTED);
  });

  it.each(REQUIRED)(
    'a job still reports as the required check %s',
    (name) => {
      expect(Object.values(jobs).filter((j) => j.name === name)).toHaveLength(1);
    },
  );

  it('the timezone matrix runs all three zones to the end, each over the whole suite', () => {
    const tz = jobs['app-timezone'];
    expect(tz.strategy?.matrix?.tz).toEqual(['Pacific/Kiritimati', 'Pacific/Chatham', 'Pacific/Honolulu']);
    expect(tz.strategy?.['fail-fast']).toBe(false);
    const jest = (tz.steps ?? []).filter((s) => /\b(jest|npm test)\b/.test(s.run ?? ''));
    expect(jest).toHaveLength(1);
    expect(jest[0].run?.trim()).toBe('npm test -- --ci');
    expect(jest[0].env?.TZ).toBe('${{ matrix.tz }}');
    expect(jest[0].if).toBeUndefined();
  });

  it('every docs only skip fails open, and nothing downstream of `changes` is skipped by its failure', () => {
    const readers: string[] = [];
    for (const [id, job] of Object.entries(jobs)) {
      const conds = [job.if ?? '', ...(job.steps ?? []).map((s) => s.if ?? '')];
      for (const c of conds) {
        if (!c.includes('docs_only')) continue;
        readers.push(id);
        // The only allowed spellings: skip on != 'true', or the docs only branch on == 'true'.
        expect(c).toMatch(/needs\.changes\.outputs\.docs_only (!=|==) 'true'/);
      }
      if (needsOf(job).includes('changes')) {
        expect(job.if ?? '').toMatch(/!cancelled\(\)|always\(\)/);
        if (job.if?.includes("docs_only == 'true'")) throw new Error(`${id} runs only on docs only runs`);
      }
    }
    expect(readers).toEqual(expect.arrayContaining(['app', 'app-timezone', 'edge-functions']));
    // The app job itself never skips: it carries the guards over the docs.
    expect(jobs.app.if).not.toContain('docs_only');
  });

  it("the full jest step and the docs only step are each other's exact complement", () => {
    const steps = jobs.app.steps ?? [];
    const full = steps.find((s) => s.run?.trim() === 'npm test -- --ci');
    const docsOnly = steps.find((s) => s.run?.includes('docsOnlyCli.ts suites'));
    expect(full?.if).toBe("${{ needs.changes.outputs.docs_only != 'true' }}");
    expect(docsOnly?.if).toBe("${{ needs.changes.outputs.docs_only == 'true' }}");
  });

  it('the timezone roll-up passes only on success, or on a skip in a docs only run', () => {
    const roll = jobs['app-timezones'];
    expect(needsOf(roll)).toEqual(expect.arrayContaining(['changes', 'app-timezone']));
    // Never `always()`: it reported every cancelled run as a failure (CUL-3367).
    expect(roll.if).toBe('${{ !cancelled() }}');
    const run = roll.steps?.[0].run ?? '';
    expect(run).toContain('[ "$RESULT" = "success" ]');
    expect(run).toContain('[ "$RESULT" = "skipped" ] && [ "$DOCS_ONLY" = "true" ]');
    expect(run.trim().endsWith('exit 1')).toBe(true);
  });
});

// CUL-3367, R1. The name decides whether a check holds a merge, so the names are pinned.
describe('the checks that report and never hold (CUL-3367)', () => {
  const DIR = path.join(ROOT, '.github/workflows');
  const named = fs
    .readdirSync(DIR)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => Object.values(load(`.github/workflows/${f}`).jobs).map((j) => ({ file: f, job: j })))
    .filter(({ job }) => job.name?.includes('not gating'));

  it('are exactly these three, each ending in the marker the rule reads', () => {
    expect(named.map(({ file, job }) => `${file}: ${job.name}`).sort()).toEqual([
      `engine-scorecard.yml: Engine scorecard ${REPORTED}`,
      `layout-captures.yml: Layout captures ${REPORTED}`,
      `sim-smoke.yml: ${SIM_CHECK}`,
    ]);
  });

  it('the simulator job still has the two build steps a native change waits for, and the reuse is keyed on the native code', () => {
    const steps = named.find(({ job }) => job.name === SIM_CHECK)!.job.steps ?? [];
    const at = (n: string) => steps.filter((s) => s.name === n);
    expect(at(COLD_BUILD)).toHaveLength(1);
    expect(at(COLD_BUILD)[0].if).toBe("steps.cache.outputs.cache-hit != 'true'");
    expect(at(COLD_BUILD)[0].run).toContain('xcodebuild');
    expect(at(WARM_BUILD)).toHaveLength(1);
    expect(at(WARM_BUILD)[0].if).toBe("steps.cache.outputs.cache-hit == 'true'");
    const key = at('Restore the built app')[0].with?.key;
    expect(key).toContain('steps.fp.outputs.hash');
    // The fingerprint does not read the share extension's Swift (CUL-3367).
    expect(key).toContain("hashFiles('modules/**', 'plugins/**', 'widgets/**')");
  });

  // Read both ways: a native path that starts no run would never compile, and a path that
  // starts one and is not native would merge over a build that failed.
  it('on a PR the simulator runs for native code and its own harness, and for nothing else', () => {
    const on = load('.github/workflows/sim-smoke.yml').on as { pull_request: { paths: string[] }; push: { branches: string[]; paths: string[] } };
    const HARNESS = ['.maestro/**', 'scripts/sim/**', '.github/workflows/sim-smoke.yml'];
    const native = on.pull_request.paths.filter((p) => !HARNESS.includes(p));
    expect(native.sort()).toEqual(['app.json', 'assets/**', 'eas.json', 'modules/**', 'package-lock.json', 'package.json', 'patches/**', 'plugins/**', 'widgets/**']);
    for (const p of native) expect(nativeFiles([p.replace('**', 'x.swift')])).toHaveLength(1);
    for (const p of on.push.paths.filter((x) => !native.includes(x))) expect(nativeFiles([p.replace('**', 'x.ts')])).toEqual([]);
  });

  // GitHub wakes a waiting session when every check is over, so one that never holds still
  // costs a merge its running time; and an app saved on a PR's branch reaches no other branch.
  it('after a merge it runs on main for all that can change what launches, and a run there is never cut short', () => {
    const wf = load('.github/workflows/sim-smoke.yml');
    const on = wf.on as { pull_request: { paths: string[] }; push: { branches: string[]; paths: string[] } };
    expect(on.push.branches).toEqual(['main']);
    expect(on.push.paths).toEqual(expect.arrayContaining([...on.pull_request.paths, 'app/**', 'components/**', 'lib/**', 'store/**', 'hooks/**', 'constants/**', 'index.ts', 'babel.config.js', 'metro.config.js', 'tsconfig.json']));
    expect(wf.concurrency).toEqual({ group: 'sim-smoke-${{ github.ref }}', 'cancel-in-progress': "${{ github.event_name == 'pull_request' }}" });
  });

  describe('the golden flow', () => {
    const { job } = named.find(({ job: j }) => j.name === SIM_CHECK)!;
    const shell = (name: string) => job.steps!.find((s) => s.name?.startsWith(name))!.run!;
    const NO_DRIVER = "echo 'xcuitest.installer.LocalXCTestInstaller$IOSDriverTimeoutException: iOS driver not ready in time'";
    // What Maestro does on a try. It writes its report once a flow has run, passed or failed.
    const MAESTRO = {
      'no driver': `${NO_DRIVER}; exit 1`,
      'driver lost midway': `echo x > "$5"; ${NO_DRIVER}; exit 1`,
      crashed: 'echo boom; exit 1',
      failed: 'echo x > "$5"; exit 1',
      passed: 'echo x > "$5"',
    };
    type Try = keyof typeof MAESTRO;
    let root: string;
    beforeEach(() => { root = createFixtureRoot('golden-flow', ['bin', 'sim', 'shots']); });
    afterEach(() => { removeFixtureRoot(root); });

    function run(first: Try, second: Try) {
      const tools: Record<string, string> = {
        node: "echo ' write meals '", // the fixture owner's name, and the fixture host's log
        curl: '',
        sleep: '',
        xcrun: 'for last; do :; done; echo x > "$last"',
        maestro: `case "$5" in *maestro-1.xml) ${MAESTRO[first]} ;; *) ${MAESTRO[second]} ;; esac`,
      };
      for (const [name, body] of Object.entries(tools)) fs.chmodSync(writeFixture(root, `bin/${name}`, `#!/bin/sh\n${body}\n`), 0o755);
      const env = {
        ...process.env, PATH: `${root}/bin:${process.env.PATH}`, SIM: `${root}/sim`, SHOTS: `${root}/shots`, GITHUB_WORKSPACE: root,
        GITHUB_ENV: `${root}/env`, GITHUB_STEP_SUMMARY: `${root}/summary`, FIXTURE_PORT: '1', SIM_UDID: 'x', APP_ID: 'x', JOB_START: '0',
      };
      const bash = (step: string, flags: string[], more = {}) => spawnSync('bash', [...flags, writeFixture(root, 'step.sh', shell(step))], { env: { ...env, ...more }, encoding: 'utf8' });
      const flow = bash('Golden flow', ['-eo', 'pipefail']); // as Actions runs a step that names bash
      const kept = Object.fromEntries(fs.readFileSync(env.GITHUB_ENV, 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
      expect(bash('Summary', ['-e'], kept).status).toBe(0);
      const summary = fs.readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
      return { exit: flow.status, says: /^::error::([^:]*)/m.exec(flow.stdout)?.[1], row: /Golden meal \| (.*) \|/.exec(summary)?.[1], note: /^> ([^,:]*)/m.exec(summary)?.[1] };
    }
    const NEVER = { exit: 1, says: 'no step of the golden flow ran', row: 'never started (attempt 2 of 2)', note: 'The driver that moves the simulator did not start in time on either attempt' };
    const FAILED = { exit: 1, says: 'the golden flow failed on both attempts', row: 'failed (attempt 2 of 2)', note: 'The first attempt failed and the retry ran' };

    it.each<[Try, Try, object]>([
      ['no driver', 'no driver', NEVER],
      ['no driver', 'failed', FAILED],
      ['failed', 'no driver', FAILED],
      ['driver lost midway', 'driver lost midway', FAILED],
      ['crashed', 'crashed', FAILED],
      ['no driver', 'passed', { exit: 0, row: 'passed (attempt 2 of 2)', note: FAILED.note }],
      ['passed', 'failed', { exit: 0, row: 'passed (attempt 1 of 2)' }],
    ])('%s, then %s', (first, second, want) => {
      expect(run(first, second)).toEqual(want);
    });

    it('its driver gets five minutes, not the two Maestro gives it', () => {
      expect(job.env?.MAESTRO_DRIVER_STARTUP_TIMEOUT).toBe('300000');
    });
  });
});

describe('ci-rerun.yml (CUL-2860)', () => {
  const rerun = load('.github/workflows/ci-rerun.yml');
  it('reruns a failed main push run once, failed jobs only', () => {
    expect((rerun.on as Record<string, unknown>).workflow_run).toEqual({ workflows: ['CI'], types: ['completed'], branches: ['main'] });
    // The only other trigger is the triage pilot's manual run (CUL-3012), which the rerun's `if` cannot match.
    expect(Object.keys(rerun.on as object).sort()).toEqual(['workflow_dispatch', 'workflow_run']);
    const job = rerun.jobs.rerun;
    expect(job.if).toContain("github.event.workflow_run.conclusion == 'failure'");
    expect(job.if).toContain("github.event.workflow_run.event == 'push'");
    expect(job.if).toContain('github.event.workflow_run.run_attempt == 1');
    expect(job.steps?.[0].run).toMatch(/gh run rerun "\$RUN_ID" --failed/);
    expect(job.permissions).toEqual({ actions: 'write' });
    expect(job.steps).toHaveLength(1);
  });
});

// The triage pilot (CUL-3012) sits in the same file as the rerun and must never touch it,
// and its key must never share a step with a GitHub token or a tool Claude could use.
describe('ci-rerun.yml triage pilot (CUL-3012)', () => {
  const wf = load('.github/workflows/ci-rerun.yml');
  const triage = wf.jobs.triage;
  const steps = triage.steps ?? [];
  const KEY = '${{ secrets.CI_TRIAGE_ANTHROPIC_API_KEY }}';

  it('the workflow grants nothing at the top, and triage only reads, plus one comment', () => {
    expect(wf.permissions).toEqual({});
    expect(triage.permissions).toEqual({ actions: 'read', contents: 'read', 'pull-requests': 'write' });
  });

  it('the job runs in the ci-triage environment, so only main can reach the key (a repository secret reaches every branch)', () => {
    expect(triage.environment).toBe('ci-triage');
  });

  it('reports only: its own job, never needed by the rerun, and its failure never reds the run', () => {
    expect(triage['continue-on-error']).toBe(true);
    expect(needsOf(wf.jobs.rerun)).toEqual([]);
    expect(Object.keys(wf.jobs).sort()).toEqual(['rerun', 'triage']);
    // The rerun's condition is unchanged by the dispatch trigger: it reads workflow_run only.
    expect(wf.jobs.rerun.if).not.toContain('workflow_dispatch');
  });

  it('the Claude key is in exactly one step, with no GitHub token, and Claude has no tools', () => {
    const holders = steps.filter((s) => JSON.stringify(s).includes('CI_TRIAGE_ANTHROPIC_API_KEY'));
    expect(holders).toHaveLength(1);
    const ask = holders[0];
    expect(ask.env).toEqual({ ANTHROPIC_API_KEY: KEY });
    expect(JSON.stringify(ask)).not.toMatch(/github\.token|GH_TOKEN|GITHUB_TOKEN/);
    expect(ask.run).toMatch(/claude -p [^\n]*--bare --tools ""/);
    expect(ask.run).not.toMatch(/--allowedTools|--allowed-tools|--dangerously|--permission-mode/);
    // The install runs before the key exists in any step.
    const install = steps.findIndex((s) => /npm install --global[^\n]*@anthropic-ai\/claude-code@\d+\.\d+\.\d+/.test(s.run ?? ''));
    expect(install).toBeGreaterThanOrEqual(0);
    expect(install).toBeLessThan(steps.indexOf(ask));
  });

  it('every action is pinned to a full commit SHA and the checkout keeps no token', () => {
    const uses = steps.filter((s) => s.uses);
    expect(uses.length).toBeGreaterThan(0);
    for (const s of uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    const checkout = uses.find((s) => s.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with?.['persist-credentials']).toBe(false);
  });
});
