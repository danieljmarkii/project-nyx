// Which checks hold a merge, and what one head commit's checks add up to (CUL-3367, R1).
// Pure. `checks-cli.ts` reads GitHub and prints the answer for the session that is about to
// merge; the stuck session finder (`scripts/dispatch/stall.ts`) reads the same functions, so
// the two cannot disagree about whether a PR is green.
//
// WHY. The simulator run was ruled "reports, never blocks" on 2026-11-21 (CUL-2854, D6) and
// its own file says "Red here holds no merge". The merge gate said "every check", so every
// session waited for it anyway: 17 of the 37 hours the Links project took went to that wait
// and what followed it, and the finder misread 28 of 135 merged changes as failed.
//
// THE RULE IS THE NAME. A check whose name ends `(reported, not gating)` never holds a merge,
// whether it finished, failed or never started. Every other name holds, one nobody has seen
// before included: a new check holds until its own name says it does not. The simulator also
// runs on `main` after a merge and on few PRs, because GitHub tells a waiting session its
// checks are done only when every one is, the ones that never hold included.
//
// THE ONE EXCEPTION. Nothing but the simulator run compiles native iPhone code, so a change to
// it waits for that run's BUILD step, and never for the flow that comes after it. GitHub gives
// up after 15 minutes when no Mac is free. It calls the job cancelled, with no step run, and the
// whole run a failure: that is "no machine", never a failure of the change. A run that got its
// Mac and died before the build ended is "cut short": it compiled nothing and says nothing of
// the change, so it is run again.

export const REPORTED = '(reported, not gating)';

// The checks CI must report on every PR (`guards/ciShape.test.ts` holds each to a job in
// ci.yml). One that has not REPORTED is pending, never green: at 17:28:11Z on 2026-10-06
// #1084's check runs held only migration-numbers, all of it passed, and "every check passed"
// was true of the list and false of the PR (CUL-1623).
export const REQUIRED_CHECKS = ['App (typecheck + jest)', 'Edge Functions (deno test)', 'App (jest, non-UTC timezones)'] as const;

export type CheckRun = { name: string; status: string; conclusion?: string | null; started_at?: string | null; completed_at?: string | null };
/**
 * `unsure`: all but the native build passed, and the simulator run that builds it ended without a pass.
 * `since`: when the newest of those still to finish began, for one run again long after the push.
 */
export type Checks = { state: 'pending' | 'success' | 'failure' | 'unsure'; doneAt?: string; since?: string };

/**
 * The website, by name: its branches run no checks, so it has none to wait for and no native
 * code. Any other repository, one nobody has heard of included, is held to the full list.
 */
export const isWebsite = (repo: string): boolean => /^danieljmarkii\/culprit-web$/i.test(repo);
export const requiredFor = (repo: string): readonly string[] => (isWebsite(repo) ? [] : REQUIRED_CHECKS);

/** Does a check of this name hold a merge? */
export const holdsMerge = (name: string): boolean => !name.trim().endsWith(REPORTED);

const PASS = new Set(['success', 'neutral', 'skipped']);
const passed = (r: CheckRun): boolean => PASS.has(r.conclusion ?? '');
const finished = (r: CheckRun): boolean => r.status === 'completed' && !!r.conclusion;
const endOf = (r: CheckRun): number => (r.completed_at ? new Date(r.completed_at).getTime() : NaN);

// ---- native code --------------------------------------------------------------------------

export const SIM_CHECK = `Simulator smoke ${REPORTED}`;
/** The two steps of sim-smoke.yml that put a compiled app in place (guards/ciShape.test.ts). */
export const COLD_BUILD = 'Build for the simulator (cold)';
export const WARM_BUILD = "Repack this commit's JS (warm)";

const NATIVE = /^(app\.json|eas\.json|package(-lock)?\.json)$|^(assets|modules|patches|plugins|widgets)\//;
const NEVER_COMPILED = /\.test\.tsx?$|\.md$/;
/** The files of a change that only the simulator run compiles. */
export const nativeFiles = (files: readonly string[]): string[] => files.filter((f) => NATIVE.test(f) && !NEVER_COMPILED.test(f));

export type Step = { name: string; status: string; conclusion?: string | null };
export type NativeBuild = 'compiled' | 'waiting' | 'failed' | 'cut short' | 'no machine';

/** Did the native code compile? `steps` are the simulator job's own. */
export function nativeBuild(run: CheckRun | undefined, steps: readonly Step[]): NativeBuild {
  const at = (name: string) => steps.find((s) => s.name === name);
  const cold = at(COLD_BUILD);
  const warm = at(WARM_BUILD);
  if (cold?.conclusion === 'success') return 'compiled';
  // The cached app is keyed on the native code, so reusing it means this exact native code has
  // compiled before. A skipped cold step alone proves nothing: a step before it may have failed.
  if (cold?.conclusion === 'skipped' && warm && /^(in_progress|completed)$/.test(warm.status) && warm.conclusion !== 'skipped') return 'compiled';
  if (cold?.conclusion && !/^(skipped|cancelled)$/.test(cold.conclusion)) return 'failed';
  if (!run || !finished(run)) return 'waiting';
  return steps.length ? 'cut short' : 'no machine';
}

// ---- one reading of a head commit ---------------------------------------------------------

/**
 * One reading of a head commit's check runs. `files` are the PR's changed files: with native
 * code among them, green waits for the simulator run to pass. This reading has no job steps, so
 * a run that ended any other way is `unsure`, never pending: GitHub had no Mac, or the build
 * failed, or only the flow after it did, and `verdict` below reads which.
 */
export function checksOf(runs: readonly CheckRun[], files: readonly string[] = [], required: readonly string[] = REQUIRED_CHECKS): Checks {
  const holding = runs.filter((r) => holdsMerge(r.name));
  const at = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z');
  const red = holding.filter((r) => finished(r) && !passed(r));
  if (red.length) {
    const ended = red.map(endOf).filter((t) => !Number.isNaN(t));
    return { state: 'failure', ...(ended.length ? { doneAt: at(Math.max(...ended)) } : {}) };
  }
  const sim = nativeFiles(files).length ? runs.filter((r) => r.name === SIM_CHECK) : undefined;
  const begun = [...holding, ...(sim ?? [])].filter((r) => !finished(r)).map((r) => new Date(r.started_at ?? '').getTime()).filter((t) => !Number.isNaN(t));
  const pending: Checks = { state: 'pending', ...(begun.length ? { since: at(Math.max(...begun)) } : {}) };
  const names = new Set(holding.map((r) => r.name));
  if (required.some((n) => !names.has(n))) return pending;
  // Green is dated by the LAST completion, parsed, never lexical (C-40). A run with no
  // readable completion time (queued, running, or a bad stamp) is pending: the PR is not
  // done, and a grace could not be measured from it.
  const times = holding.map(endOf);
  if (times.some((t) => Number.isNaN(t))) return pending;
  if (sim && !sim.some((r) => r.conclusion === 'success')) {
    const ended = sim.length && sim.every(finished) ? Math.max(...sim.map(endOf), ...times) : NaN;
    return Number.isNaN(ended) ? pending : { state: 'unsure', doneAt: at(ended) };
  }
  return { state: 'success', doneAt: at(Math.max(...times)) };
}

/** How often a session asks GitHub for a Mac before the change goes to the PM: about 45 minutes. */
export const MACHINE_TRIES = 3;

// ---- the simulator's own runs on main -----------------------------------------------------

export type MainRun = { id?: number; status?: string; conclusion?: string | null; head_sha?: string; html_url?: string; run_attempt?: number };
/**
 * What they say, newest first. They hold nothing, so nobody sees one red, or never run, unless
 * this says so: `merge-check.sh` to whoever merges next, `/dispatch` at each wake. GitHub ends a
 * run no Mac took as a failure with no step run, so a red one names both. Only the newest is asked
 * for again: an older one would take the place of the run that waits behind it.
 */
export function simNotes(runs: readonly MainRun[], repo: string): string[] {
  const [newest] = runs;
  const ended = (r?: MainRun) => (r?.status === 'completed' ? r.conclusion : undefined);
  const link = (r: MainRun) => (r.html_url ? ` (${r.html_url})` : '');
  const again = (r: MainRun) => ` and nothing has run the app since${(r.run_attempt ?? 1) < MACHINE_TRIES
    ? `, so ask for it again: gh api -X POST repos/${repo}/actions/runs/${r.id ?? '<run id>'}/rerun-failed-jobs`
    : `. It was tried ${r.run_attempt} times: leave it to the next merge that starts one`}`;
  const passed = runs.findIndex((r) => ended(r) === 'success');
  const [red, ...before] = runs.slice(0, passed < 0 ? runs.length : passed).filter((r) => ended(r) && !/^(cancelled|skipped)$/.test(ended(r)!));
  const out: string[] = [];
  if (red) {
    const next = red === newest ? again(red) : newest.status === 'completed' ? '' : `, and a newer run is on its way${link(newest)}`;
    const what = red.conclusion === 'startup_failure' ? 'Read it, and file what is wrong with it if nobody has' : `If steps of it ran, read it, and file what it found if nobody has. If none did, no Mac was free${next}`;
    out.push(`the simulator run on main says ${red.conclusion} at ${(red.head_sha ?? '').slice(0, 9)}${link(red)}. It holds nothing. ${what}`);
  }
  if (before.length) out.push(`the simulator runs on main before it failed too (${before.slice(0, 2).map((r) => r.html_url ?? r.id).join(', ')}${before.length > 2 ? ' and older ones' : ''}), and none has passed since: read each whose steps ran, and file what it found if nobody has`);
  // An older one that was cancelled made way for a newer.
  if (newest && ended(newest) === 'cancelled') out.push(`the newest simulator run on main was cancelled${link(newest)}: it ran out of time or was stopped,${again(newest)}`);
  return out;
}

// ---- what holds one head commit -----------------------------------------------------------

export type HeadReading = {
  sha: string;
  runs: CheckRun[];
  files: string[];
  sim?: { runId: number; attempt: number; steps: Step[] }; // the simulator job, when it exists
};
export type Verdict = { state: 'READY' | 'WAITING' | 'FAILED' | 'NO MACHINE'; why: string[]; notHolding: string[] };

const word = (r: CheckRun): string => (finished(r) ? (r.conclusion as string) : r.status.replace(/_/g, ' '));

/** What still holds this head, in words a session can act on. */
export function verdict(h: HeadReading, required: readonly string[] = REQUIRED_CHECKS): Verdict {
  const holding = h.runs.filter((r) => holdsMerge(r.name));
  const notHolding = h.runs.filter((r) => !holdsMerge(r.name)).map((r) => `${r.name.replace(` ${REPORTED}`, '')} (${word(r)})`);
  const out = (state: Verdict['state'], why: string[]): Verdict => ({ state, why, notHolding });

  const red = holding.filter((r) => finished(r) && !passed(r));
  if (red.length) return out('FAILED', red.map((r) => `${r.name}: ${word(r)}`));

  const native = nativeFiles(h.files);
  const build = native.length ? nativeBuild(h.runs.find((r) => r.name === SIM_CHECK), h.sim?.steps ?? []) : 'compiled';
  const changed = `${native.slice(0, 3).join(', ')}${native.length > 3 ? ` and ${native.length - 3} more` : ''}`;
  if (build === 'failed') return out('FAILED', [`the app did not compile, and this change touches native code (${changed})`]);
  const again = `gh api -X POST repos/{owner}/{repo}/actions/runs/${h.sim?.runId ?? '<run id>'}/rerun-failed-jobs`;
  if (build === 'cut short') {
    const step = h.sim?.steps.find((s) => s.conclusion && !PASS.has(s.conclusion))?.name;
    return out('FAILED', [`the simulator run ended${step ? ` at its step "${step}"` : ''} before the app was built, so nothing has compiled this change's native code (${changed}). Run it again: ${again}. Ended there twice, that step is the one to fix`]);
  }

  const waiting = [
    ...required.filter((n) => !holding.some((r) => r.name === n)).map((n) => `${n} has not reported`),
    ...holding.filter((r) => !finished(r)).map((r) => `${r.name} is ${word(r)}`),
    ...holding.filter((r) => finished(r) && Number.isNaN(endOf(r))).map((r) => `${r.name} finished with no readable end time`),
  ];
  if (build === 'no machine') {
    const tries = h.sim?.attempt ?? 1;
    const next =
      tries < MACHINE_TRIES
        ? `ask again (try ${tries} of ${MACHINE_TRIES}): ${again}`
        : `${MACHINE_TRIES} tries ended without a build, the last because no Mac was free: it is the PM's, whose \`merge\` typed after this line lands this head`;
    return out(waiting.length ? 'WAITING' : 'NO MACHINE', [...waiting, `native code changed (${changed}) and nothing has compiled it; ${next}`]);
  }
  if (build === 'waiting') waiting.push(`native code changed (${changed}), so this waits for the app to compile (${SIM_CHECK})`);
  if (waiting.length) return out('WAITING', waiting);
  if (!holding.length) return out('READY', ['this repository runs no check on a branch, so there is none to wait for']);
  return out('READY', [`${holding.length} checks passed${native.length ? ', and the app compiled' : ''}`]);
}

/** The lines `checks-cli.ts` prints. The first is the one a session reads. */
export function renderVerdict(h: HeadReading, v: Verdict): string[] {
  const out = [`checks: ${v.state} at ${h.sha.slice(0, 7)}`, ...v.why.map((w) => `  ${w}`)];
  if (v.notHolding.length) out.push(`  never holds: ${v.notHolding.join(', ')}`);
  return out;
}
