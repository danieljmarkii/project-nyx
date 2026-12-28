// Which checks hold a merge (CUL-3367, R1). The check runs below are the shapes GitHub
// returned for real PRs: #1853 (green, no Mac free), #1819 (native, compiled cold), #1792
// (native, no Mac ever came) and a run a newer push cancelled.

import {
  type CheckRun,
  checksOf,
  COLD_BUILD,
  type HeadReading,
  type MainRun,
  holdsMerge,
  isWebsite,
  MACHINE_TRIES,
  nativeBuild,
  nativeFiles,
  renderVerdict,
  REQUIRED_CHECKS,
  requiredFor,
  SIM_CHECK,
  simNotes,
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

  // #1901's was run again three hours after its last push: called late in its first five minutes.
  it('while it is pending it says when the newest check still to finish began, of those it waits for', () => {
    const at = (name: string, started_at?: string | null, over: Partial<CheckRun> = {}): CheckRun => ({ ...run(name, null), started_at, ...over });
    const since = (runs: CheckRun[], files: string[] = []) => checksOf(runs, files).since;
    const first = at('App (typecheck + jest)', '2026-12-24T18:00:00Z');
    expect(since([...without('App (typecheck + jest)'), first])).toBe('2026-12-24T18:00:00Z');
    expect(since([...without('App (typecheck + jest)'), first, at('A check added tomorrow', '2026-12-24T18:04:00Z'), at('Another', '2026-12-24T17:00:00Z')])).toBe('2026-12-24T18:04:00Z');
    // The same while a required one has not reported at all.
    expect(since([at('Edge Functions (deno test)', '2026-12-24T18:00:00Z')])).toBe('2026-12-24T18:00:00Z');
    // One that ended, or never holds a merge, is none of them; a native change waits for the simulator too.
    for (const r of [run('A check added tomorrow'), at(SIM_CHECK, '2026-12-24T19:00:00Z')]) expect(since([...without('App (typecheck + jest)'), first, { ...r, started_at: '2026-12-24T19:00:00Z' }])).toBe('2026-12-24T18:00:00Z');
    expect(since([...GREEN, at(SIM_CHECK, '2026-12-24T19:00:00Z')], NATIVE)).toBe('2026-12-24T19:00:00Z');
    for (const bad of [undefined, null, 'soon']) expect(checksOf([...GREEN, at('A check added tomorrow', bad)])).toEqual({ state: 'pending' });
  });

  it.each([...REQUIRED_CHECKS])('with %s not reported it is pending, whatever else passed', (n) => {
    expect(checksOf(without(n)).state).toBe('pending');
  });

  it('a run a newer push cancelled is not green', () => {
    expect(checksOf([...without('App (jest, non-UTC timezones)'), run('App (jest, non-UTC timezones)', 'cancelled')]).state).toBe('failure');
  });

  it('a failure says when it ended: the last red check to end, or nothing when none has a time', () => {
    const red = (name: string, at: string | null) => run(name, 'failure', at);
    // The green check that ended later dates nothing.
    const reds = [red('App (typecheck + jest)', '2026-12-24T15:03:00Z'), red('Edge Functions (deno test)', '2026-12-24T15:05:00Z')];
    expect(checksOf([run('App (jest, non-UTC timezones)'), ...reds])).toEqual({ state: 'failure', doneAt: '2026-12-24T15:05:00Z' });
    expect(checksOf([...reds, red('A check added tomorrow', null)])).toEqual({ state: 'failure', doneAt: '2026-12-24T15:05:00Z' });
    expect(checksOf([...GREEN, red('A check added tomorrow', null)])).toEqual({ state: 'failure' });
  });

  it('native code waits for the simulator run to pass; its tests and notes do not', () => {
    expect(checksOf(GREEN, NATIVE).state).toBe('pending');
    expect(checksOf([...GREEN, run(SIM_CHECK, null)], NATIVE).state).toBe('pending');
    expect(checksOf([...GREEN, run(SIM_CHECK)], NATIVE).state).toBe('success');
    expect(checksOf(GREEN, ['widgets/CulpritWidget.test.ts', 'plugins/README.md', 'app/index.tsx']).state).toBe('success');
  });
});

// #1792 read as "its checks are running" for 18 hours after GitHub had given up on a Mac.
describe('a simulator run its native change waits for, over without a pass', () => {
  it.each(['cancelled', 'failure', 'timed_out'])('%s is unsure, dated by whichever check ended last, never pending', (c) => {
    expect(checksOf([...GREEN, run(SIM_CHECK, c, '2026-12-24T15:59:00Z')], NATIVE)).toEqual({ state: 'unsure', doneAt: '2026-12-24T15:59:00Z' });
    expect(checksOf([...GREEN, run(SIM_CHECK, c, '2026-12-24T15:01:00Z')], NATIVE)).toEqual({ state: 'unsure', doneAt: '2026-12-24T15:08:56Z' });
  });
  it('asked for again, it is pending while the new try runs, and a red check is still red', () => {
    expect(checksOf([...GREEN, run(SIM_CHECK, 'cancelled'), run(SIM_CHECK, null)], NATIVE).state).toBe('pending');
    expect(checksOf([...GREEN, run(SIM_CHECK, 'cancelled', null)], NATIVE).state).toBe('pending');
    // Its status says it runs. An end time left on it from the last try does not end it.
    expect(checksOf([...GREEN, run(SIM_CHECK, 'cancelled'), { ...run(SIM_CHECK, null), completed_at: '2026-12-24T15:02:00Z' }], NATIVE).state).toBe('pending');
    expect(checksOf([...GREEN.slice(1), run('App (jest, non-UTC timezones)', 'failure'), run(SIM_CHECK, 'cancelled')], NATIVE).state).toBe('failure');
  });
});

describe('what a repository must report', () => {
  it('the website runs no check on a branch, so it waits for none; a red or running one still holds', () => {
    const site = requiredFor('danieljmarkii/culprit-web');
    expect(verdict(head({ runs: [], files: [] }), site)).toMatchObject({ state: 'READY', why: [expect.stringMatching(/runs no check on a branch/)] });
    expect(verdict(head({ runs: [run('Deploy preview', 'failure')], files: [] }), site).state).toBe('FAILED');
    expect(verdict(head({ runs: [run('Deploy preview', null)], files: [] }), site).state).toBe('WAITING');
  });
  it.each(['danieljmarkii/project-nyx', 'someone/project-nyx', 'someone/culprit-web', 'acme/app', ''])('%s is held to all three', (repo) => {
    expect(requiredFor(repo)).toEqual(REQUIRED_CHECKS);
    expect(isWebsite(repo)).toBe(false);
  });
});

describe('what counts as native', () => {
  it.each(['app.json', 'eas.json', 'package.json', 'package-lock.json', 'modules/clip-backup/index.ts', 'plugins/withX.js', 'widgets/CulpritWidget.tsx', 'patches/a.patch', 'assets/icon-tinted.png'])(
    '%s',
    (f) => expect(nativeFiles([f])).toEqual([f]),
  );
  it.each(['lib/app.json', 'app/plugins/x.tsx', 'supabase/functions/a/package.json', 'components/widgets/x.tsx', 'components/assets/x.png'])('not %s', (f) => expect(nativeFiles([f])).toEqual([]));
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
  it('cut short, when the run ended before the build did: a step before it failed, or the runner was lost', () => {
    expect(nativeBuild(sim('failure'), [step('Install dependencies', 'failure'), step(COLD_BUILD, 'skipped'), step(WARM_BUILD, 'skipped')])).toBe('cut short');
    expect(nativeBuild(sim('failure'), [step('Install dependencies', 'failure')])).toBe('cut short');
    expect(nativeBuild(sim('cancelled'), [step(COLD_BUILD, 'cancelled')])).toBe('cut short');
    // Still ending: nothing can be run again before it is over.
    expect(nativeBuild(sim(null), [step(COLD_BUILD, 'cancelled')])).toBe('waiting');
  });
  it('not yet, while the cold step was skipped and the reuse has not started', () => {
    for (const s of ['queued', 'pending', 'waiting']) expect(nativeBuild(sim(null), [step(COLD_BUILD, 'skipped'), step(WARM_BUILD, null, s)])).toBe('waiting');
  });
  it('no, when the build failed, and at once: not when the job ends', () => {
    expect(nativeBuild(sim('failure'), [step(COLD_BUILD, 'failure')])).toBe('failed');
    expect(nativeBuild(sim(null), [step(COLD_BUILD, 'failure')])).toBe('failed');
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
    expect(renderVerdict(h, verdict(h))).toEqual(['checks: READY at 55fddc5', '  5 checks passed', '  never holds: Simulator smoke (cancelled)']);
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

  it('a run that ended before it built anything is not READY, and never "did not compile": it names the step and how to run it again', () => {
    const at = (...steps: ReturnType<typeof step>[]) => verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, 'failure')], sim: { runId: 960, attempt: 1, steps } }));
    const early = at(step('Set up job', 'success'), step('Install dependencies', 'failure'), step(COLD_BUILD, 'skipped'), step(WARM_BUILD, 'skipped'));
    expect(early.state).toBe('FAILED');
    expect(early.why).toEqual([expect.stringMatching(/^the simulator run ended at its step "Install dependencies" before the app was built, .*runs\/960\/rerun-failed-jobs/)]);
    expect(at(step('Set up job', 'success')).why[0]).toMatch(/^the simulator run ended before the app was built/);
  });

  it('#1792: no Mac came. It says how to ask again, and after the last try whose it is', () => {
    const at = (attempt: number) => verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, 'cancelled')], sim: { runId: 50098233655, attempt, steps: [] } }));
    expect(at(1).state).toBe('NO MACHINE');
    expect(at(1).why[0]).toMatch(/try 1 of 3.*runs\/50098233655\/rerun-failed-jobs/);
    expect(at(MACHINE_TRIES).why[0]).toMatch(/3 tries ended without a build, the last because no Mac was free: it is the PM's, whose `merge` typed after this line lands this head/);
    expect(at(MACHINE_TRIES).why[0]).not.toMatch(/rerun-failed-jobs/);
  });

  it('no Mac while another check still runs is WAITING, and says both', () => {
    const v = verdict(head({ files: NATIVE, runs: [...GREEN, run(SIM_CHECK, 'cancelled'), run('Vet report extraction', null)], sim: { runId: 1, attempt: 1, steps: [] } }));
    expect(v.state).toBe('WAITING');
    expect(v.why).toHaveLength(2);
  });
});

// Two minutes after a merge a newer run is there, and the line asked for the older one again: in
// last month's merges 43 of the 70 times it was printed. GitHub then drops the newer one.
describe('what the simulator\'s runs on main say', () => {
  const run = (id: number, conclusion: string | null, over: Partial<MainRun> = {}): MainRun => ({ id, status: conclusion ? 'completed' : 'queued', conclusion, head_sha: 'b'.repeat(40), html_url: `https://ci.example/${id}`, ...over });
  const RED = (id: number, says = 'failure') => `the simulator run on main says ${says} at bbbbbbbbb (https://ci.example/${id}). It holds nothing. `;
  const READ = 'If steps of it ran, read it, and file what it found if nobody has. If none did, no Mac was free';
  const AGAIN = (id: number | string) => ` and nothing has run the app since, so ask for it again: gh api -X POST repos/acme/app/actions/runs/${id}/rerun-failed-jobs`;
  const CUT = (id: number | string) => `the newest simulator run on main was cancelled (https://ci.example/${id}): it ran out of time or was stopped,${AGAIN(id)}`;
  const BEFORE = (links: string) => `the simulator runs on main before it failed too (${links}), and none has passed since: read each whose steps ran, and file what it found if nobody has`;

  it.each<[string, MainRun[], string[]]>([
    ['none', [], []],
    ['the newest passed', [run(9, 'success'), run(8, 'failure')], []],
    ['one still to end, after one that passed', [run(9, null), run(8, 'success'), run(7, 'failure')], []],
    ['the newest is red', [run(9, 'failure'), run(8, 'success')], [`${RED(9)}${READ}${AGAIN(9)}`]],
    ['one that is waiting stands before the red one', [run(9, null), run(8, 'failure'), run(7, 'success')], [`${RED(8)}${READ}, and a newer run is on its way (https://ci.example/9)`]],
    ['and so does one that is running', [run(9, null, { status: 'in_progress' }), run(8, 'failure')], [`${RED(8)}${READ}, and a newer run is on its way (https://ci.example/9)`]],
    ['the newest was cut off', [run(9, 'cancelled'), run(8, 'success')], [CUT(9)]],
    ['it was, after a red one: only the newest is asked for again', [run(9, 'cancelled'), run(8, 'failure')], [`${RED(8)}${READ}`, CUT(9)]],
    ['one cut off made way for a newer one', [run(9, 'success'), run(8, 'cancelled')], []],
    ['the workflow could not start: no Mac was asked for', [run(9, 'startup_failure')], [`${RED(9, 'startup_failure')}Read it, and file what is wrong with it if nobody has`]],
    // The next one got no Mac, and what the flow had found was named nowhere.
    ['a red one behind a red one', [run(9, 'failure'), run(8, 'failure'), run(7, 'success'), run(6, 'failure')], [`${RED(9)}${READ}${AGAIN(9)}`, BEFORE('https://ci.example/8')]],
    ['more of them than a line should hold', [run(9, 'failure'), run(8, 'failure'), run(7, 'skipped'), run(6, 'timed_out'), run(5, 'failure')], [`${RED(9)}${READ}${AGAIN(9)}`, BEFORE('https://ci.example/8, https://ci.example/6 and older ones')]],
    ['tried three times already', [run(9, 'failure', { run_attempt: 3 })], [`${RED(9)}${READ} and nothing has run the app since. It was tried 3 times: leave it to the next merge that starts one`]],
    ['tried twice', [run(9, 'failure', { run_attempt: 2 })], [`${RED(9)}${READ}${AGAIN(9)}`]],
    ['cut off three times', [run(9, 'cancelled', { run_attempt: 3 })], ['the newest simulator run on main was cancelled (https://ci.example/9): it ran out of time or was stopped, and nothing has run the app since. It was tried 3 times: leave it to the next merge that starts one']],
    ['no number and no link', [run(9, 'failure', { id: undefined, html_url: undefined })], [`the simulator run on main says failure at bbbbbbbbb. It holds nothing. ${READ}${AGAIN('<run id>')}`]],
  ])('%s', (_, runs, want) => {
    expect(simNotes(runs, 'acme/app')).toEqual(want);
  });
});
