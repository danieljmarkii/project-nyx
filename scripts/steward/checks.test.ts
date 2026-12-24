// Which checks hold a merge (CUL-3367, R1). The check runs below are the shapes GitHub
// returned for real PRs: #1853 (green, no Mac free), #1819 (native, compiled cold), #1792
// (native, no Mac ever came) and a run a newer push cancelled.

import {
  type CheckRun,
  checksOf,
  COLD_BUILD,
  type HeadReading,
  holdsMerge,
  MACHINE_TRIES,
  nativeBuild,
  nativeFiles,
  renderVerdict,
  REQUIRED_CHECKS,
  SIM_CHECK,
  type Step,
  verdict,
  WARM_BUILD,
} from './checks.ts';

const run = (name: string, conclusion: string | null = 'success', completed_at: string | null = '2026-12-24T15:08:56Z'): CheckRun => ({
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  completed_at: conclusion ? completed_at : null,
});
const GREEN: CheckRun[] = [
  run('App (jest, non-UTC timezones)'),
  run('App (jest, TZ=Pacific/Chatham)', 'success', '2026-12-24T15:08:45Z'),
  run('Edge Functions (deno test)', 'success', '2026-12-24T15:04:35Z'),
  run('App (typecheck + jest)', 'success', '2026-12-24T15:07:27Z'),
  run('migration-numbers', 'success', '2026-12-24T15:00:13Z'),
];
const without = (name: string) => GREEN.filter((r) => r.name !== name);
const step = (name: string, conclusion: string | null, status = 'completed'): Step => ({ name, status, conclusion });
const COLD = [step('Restore the built app', 'success'), step(COLD_BUILD, 'success'), step(WARM_BUILD, 'skipped')];
const NATIVE = ['modules/switch-control/ios/SwitchControlModule.swift'];
const head = (over: Partial<HeadReading> = {}): HeadReading => ({ sha: '55fddc55b47b', runs: GREEN, files: ['lib/a.ts'], ...over });

describe('the name is the rule', () => {
  it('a check marked (reported, not gating) never holds; every other name does', () => {
    expect(holdsMerge('Simulator smoke (reported, not gating)')).toBe(false);
    expect(holdsMerge('Layout captures (reported, not gating)')).toBe(false);
    for (const n of [...REQUIRED_CHECKS, 'migration-numbers', 'Claude Approvals', 'A check added tomorrow']) expect(holdsMerge(n)).toBe(true);
  });

  it('the marker counts only at the end of the name', () => {
    expect(holdsMerge('Edge Functions (reported, not gating) v2')).toBe(true);
  });
});

describe('the finder\'s reading', () => {
  // Every state the simulator run can be in, on a change with no native code.
  it.each(['cancelled', 'failure', 'timed_out', 'success', null])('a simulator run that is %s changes nothing', (c) => {
    const alone = checksOf(GREEN);
    expect(alone).toEqual({ state: 'success', doneAt: '2026-12-24T15:08:56Z' });
    // A later completion, so a green dated by the simulator would show.
    expect(checksOf([...GREEN, run(SIM_CHECK, c, '2026-12-24T15:59:00Z')])).toEqual(alone);
  });

  it('a check nobody knows holds: red is red, running is pending', () => {
    expect(checksOf([...GREEN, run('A check added tomorrow', 'failure')]).state).toBe('failure');
    expect(checksOf([...GREEN, run('A check added tomorrow', null)]).state).toBe('pending');
  });

  it.each([...REQUIRED_CHECKS])('with %s not reported it is pending, whatever else passed', (n) => {
    expect(checksOf(without(n)).state).toBe('pending');
  });

  it('a run a newer push cancelled is not green', () => {
    expect(checksOf([...without('App (jest, non-UTC timezones)'), run('App (jest, non-UTC timezones)', 'cancelled')]).state).toBe('failure');
  });

  it('native code waits for the simulator run to pass; its tests and notes do not', () => {
    expect(checksOf(GREEN, NATIVE).state).toBe('pending');
    expect(checksOf([...GREEN, run(SIM_CHECK, 'cancelled')], NATIVE).state).toBe('pending');
    expect(checksOf([...GREEN, run(SIM_CHECK)], NATIVE).state).toBe('success');
    expect(checksOf(GREEN, ['widgets/CulpritWidget.test.ts', 'plugins/README.md', 'app/index.tsx']).state).toBe('success');
  });
});

describe('what counts as native', () => {
  it.each(['app.json', 'eas.json', 'package.json', 'package-lock.json', 'modules/clip-backup/index.ts', 'plugins/withX.js', 'widgets/CulpritWidget.tsx', 'patches/a.patch'])(
    '%s',
    (f) => expect(nativeFiles([f])).toEqual([f]),
  );
  it.each(['lib/app.json', 'app/plugins/x.tsx', 'supabase/functions/a/package.json', 'components/widgets/x.tsx'])('not %s', (f) => expect(nativeFiles([f])).toEqual([]));
});

describe('did the native code compile', () => {
  const sim = (c: string | null) => run(SIM_CHECK, c);
  it('yes, when the cold build passed, even if the flow after it failed', () => {
    expect(nativeBuild(sim('failure'), [...COLD, step('Golden flow (sign in, log a meal, see it on Home)', 'failure')])).toBe('compiled');
    expect(nativeBuild(sim(null), [...COLD, step('Install Maestro', null, 'in_progress')])).toBe('compiled');
  });
  it('yes, when the cached app was reused: the same native code compiled before', () => {
    expect(nativeBuild(sim('success'), [step(COLD_BUILD, 'skipped'), step(WARM_BUILD, 'success')])).toBe('compiled');
    expect(nativeBuild(sim(null), [step(COLD_BUILD, 'skipped'), step(WARM_BUILD, null, 'in_progress')])).toBe('compiled');
  });
  it('no, when a step before the build failed and both build steps were skipped', () => {
    expect(nativeBuild(sim('failure'), [step('Install dependencies', 'failure'), step(COLD_BUILD, 'skipped'), step(WARM_BUILD, 'skipped')])).toBe('failed');
  });
  it('not yet, while the cold step was skipped and the reuse has not started', () => {
    expect(nativeBuild(sim(null), [step(COLD_BUILD, 'skipped'), step(WARM_BUILD, null, 'queued')])).toBe('waiting');
  });
  it('no, when the build failed or was stopped, and at once: not when the job ends', () => {
    expect(nativeBuild(sim('failure'), [step(COLD_BUILD, 'failure')])).toBe('failed');
    expect(nativeBuild(sim(null), [step(COLD_BUILD, 'failure')])).toBe('failed');
    expect(nativeBuild(sim('cancelled'), [step(COLD_BUILD, 'cancelled')])).toBe('failed');
  });
  it('waiting, before it starts and while it builds', () => {
    expect(nativeBuild(undefined, [])).toBe('waiting');
    expect(nativeBuild(sim(null), [])).toBe('waiting');
    expect(nativeBuild(sim(null), [step(COLD_BUILD, null, 'in_progress')])).toBe('waiting');
  });
  it('no machine, when GitHub cancelled the job before any step ran (#1853, #1792)', () => {
    expect(nativeBuild(sim('cancelled'), [])).toBe('no machine');
  });
});

describe('what a session reads before it merges', () => {
  it('#1853: ready with the simulator cancelled, which it names as never holding', () => {
    const h = head({ runs: [...GREEN, run(SIM_CHECK, 'cancelled')] });
    expect(verdict(h).state).toBe('READY');
    expect(renderVerdict(h)).toEqual(['checks: READY at 55fddc5', '  5 checks passed', '  never holds: Simulator smoke (cancelled)']);
  });

  it('a red check is FAILED and named, beside one still running', () => {
    const v = verdict(head({ runs: [...GREEN.slice(1), run('App (jest, non-UTC timezones)', 'failure'), run('Vet report extraction', null)] }));
    expect(v).toMatchObject({ state: 'FAILED', why: ['App (jest, non-UTC timezones): failure'] });
  });

  it('a check that has not reported, one still running and one with no end time are each named', () => {
    const runs = [...without('Edge Functions (deno test)').slice(1), run('App (jest, non-UTC timezones)', null), { ...run('Vet report extraction'), completed_at: null }];
    const v = verdict(head({ runs }));
    expect(v.state).toBe('WAITING');
    expect(v.why).toEqual(['Edge Functions (deno test) has not reported', 'App (jest, non-UTC timezones) is in progress', 'Vet report extraction finished with no readable end time']);
  });

  it('#1819: native code that compiled is ready', () => {
    const v = verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK)], sim: { runId: 1, attempt: 1, steps: COLD } }));
    expect(v).toMatchObject({ state: 'READY', why: ['5 checks passed, and the app compiled'] });
  });

  it('native code still building waits, and the flow after the build does not hold it', () => {
    const building = { runId: 1, attempt: 1, steps: [step(COLD_BUILD, null, 'in_progress')] };
    expect(verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, null)], sim: building })).state).toBe('WAITING');
    const flow = { runId: 1, attempt: 1, steps: [...COLD, step('Golden flow (sign in, log a meal, see it on Home)', null, 'in_progress')] };
    expect(verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, null)], sim: flow })).state).toBe('READY');
  });

  it('native code whose simulator run never started waits: a missing run is not a compile', () => {
    expect(verdict(head({ files: NATIVE })).state).toBe('WAITING');
  });

  it('native code that did not compile is FAILED, though the check itself never holds', () => {
    const v = verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, 'failure')], sim: { runId: 1, attempt: 1, steps: [step(COLD_BUILD, 'failure')] } }));
    expect(v.state).toBe('FAILED');
    expect(v.why[0]).toMatch(/did not compile/);
  });

  it('#1792: no Mac came. It says how to ask again, and after the last try whose it is', () => {
    const at = (attempt: number) => verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, 'cancelled')], sim: { runId: 50098233655, attempt, steps: [] } }));
    expect(at(1).state).toBe('NO MACHINE');
    expect(at(1).why[0]).toMatch(/try 1 of 3.*runs\/50098233655\/rerun-failed-jobs/);
    expect(at(MACHINE_TRIES).why[0]).toMatch(/it is the PM's, with that reason/);
    expect(at(MACHINE_TRIES).why[0]).not.toMatch(/rerun-failed-jobs/);
  });

  it('no Mac while another check still runs is WAITING, and says both', () => {
    const v = verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, 'cancelled'), run('Vet report extraction', null)], sim: { runId: 1, attempt: 1, steps: [] } }));
    expect(v.state).toBe('WAITING');
    expect(v.why).toHaveLength(2);
  });
});
