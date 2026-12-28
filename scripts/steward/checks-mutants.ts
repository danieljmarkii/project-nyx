// Proves which checks hold a merge (CUL-3367, R1) by breaking the source it guards (C-18: a
// guard is proven by mutation, not by reading the test). Each mutant replaces ONE exact
// string, runs the rule's suite and the CI shape guard, expects them RED, and restores the
// file whatever happens. Both directions: a mutant that lets a red, missing or uncompiled
// change through, and one that makes a merge wait for the simulator again.
//
//   node --experimental-strip-types scripts/steward/checks-mutants.ts
//
// Exit 0 when every mutant is killed; 1 when one survives or an anchor no longer matches
// exactly once (fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
/** `cases`: the end to end cases that prove it, for a file the suites below never run. */
type Mutant = { check: string; file: string; from: string; to: string; cases?: string };

const S = 'scripts/steward/checks.ts';
const CLI = 'scripts/steward/checks-cli.ts';
const CI = '.github/workflows/ci.yml';
const SIM = '.github/workflows/sim-smoke.yml';
const STALL = 'scripts/dispatch/stall.ts';
const MC = 'scripts/steward/merge-check.sh';
const MC_SIM = 'simulator run on main';
const PROMPT = 'scripts/sweep/prompt.ts';

const MUTANTS: Mutant[] = [
  // Lets through what must hold.
  { check: 'a check nobody knows holds', file: S, from: '!name.trim().endsWith(REPORTED)', to: 'REQUIRED_CHECKS.some((n) => n === name)' },
  { check: 'the marker counts only at the end of the name', file: S, from: '.endsWith(REPORTED)', to: '.includes(REPORTED)' },
  { check: 'the timezone roll-up is required', file: S, from: ", 'App (jest, non-UTC timezones)'] as const", to: '] as const' },
  { check: 'one failed run is red', file: S, from: '  if (red.length) {\n', to: '  if (false) {\n' },
  { check: 'cancelled is never a pass', file: S, from: "new Set(['success', 'neutral', 'skipped'])", to: "new Set(['success', 'neutral', 'skipped', 'cancelled'])" },
  { check: 'a required check that has not reported is pending', file: S, from: '  if (required.some((n) => !names.has(n))) return pending;\n', to: '' },
  { check: 'a queued, running or undated run is pending', file: S, from: '  if (times.some((t) => Number.isNaN(t))) return pending;\n', to: '' },
  { check: 'the finder waits for native code to pass the simulator', file: S, from: 'const sim = nativeFiles(files).length ? ', to: 'const sim = false ? ' },
  { check: 'a run that ended without a pass is not a pass', file: S, from: "if (sim && !sim.some((r) => r.conclusion === 'success')) {", to: "if (sim && !sim.some((r) => r.conclusion)) {" },
  { check: 'a modules/ file is native', file: S, from: '(assets|modules|patches|plugins|widgets)', to: '(assets|patches|plugins|widgets)' },
  { check: "the app's icon is native", file: S, from: '(assets|modules|patches|plugins|widgets)', to: '(modules|patches|plugins|widgets)' },
  { check: 'only the website, by its full name, needs no named check', file: S, from: '/^danieljmarkii\\/culprit-web$/i.test(repo)', to: '/culprit-web$/i.test(repo)' },
  { check: 'a repository nobody knows is held to the full list', file: S, from: '(isWebsite(repo) ? [] : REQUIRED_CHECKS)', to: "(repo.endsWith('project-nyx') ? REQUIRED_CHECKS : [])" },
  { check: 'a package file is native', file: S, from: '|package(-lock)?\\.json)$', to: ')$' },
  { check: 'a skipped cold build alone proves nothing', file: S, from: " && warm && /^(in_progress|completed)$/.test(warm.status) && warm.conclusion !== 'skipped')", to: ')' },
  { check: 'a reuse that has not started proves nothing', file: S, from: "/^(in_progress|completed)$/.test(warm.status) && ", to: "warm.status !== 'queued' && " },
  { check: 'a failed build is failed while the job still runs', file: S, from: "  if (cold?.conclusion && !/^(skipped|cancelled)$/.test(cold.conclusion)) return 'failed';\n", to: '' },
  { check: 'a run that ended before the build is not "no machine"', file: S, from: "return steps.length ? 'cut short' : 'no machine';", to: "return 'no machine';" },
  { check: 'a run that ended before the build is never READY', file: S, from: "if (build === 'cut short') {", to: 'if (false) {' },
  { check: 'a native file moved out of its folder is read under its old name', file: CLI, from: '(f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])', to: '[f.filename]' },
  { check: 'a run still going is waiting', file: S, from: "  if (!run || !finished(run)) return 'waiting';\n", to: '' },
  { check: 'a red check is FAILED before anything else', file: S, from: "if (red.length) return out('FAILED'", to: "if (false) return out('FAILED'" },
  { check: 'a native change is read for its build', file: S, from: 'const build = native.length ? nativeBuild(', to: "const build = native.length > 99 ? nativeBuild(" },
  { check: 'code that did not compile is FAILED', file: S, from: "if (build === 'failed') return out(", to: 'if (false) return out(' },
  { check: 'no machine is never READY', file: S, from: "if (build === 'no machine') {", to: 'if (false) {' },
  { check: 'an uncompiled change waits', file: S, from: "if (build === 'waiting') waiting.push(", to: 'if (false) waiting.push(' },
  { check: 'a missing required check is named', file: S, from: '    ...required.filter((n) => !holding.some((r) => r.name === n)).map((n) => `${n} has not reported`),\n', to: '' },
  { check: 'a finished check with no end time is not green', file: S, from: '    ...holding.filter((r) => finished(r) && Number.isNaN(endOf(r))).map((r) => `${r.name} finished with no readable end time`),\n', to: '' },
  { check: 'a check still running is named', file: S, from: '    ...holding.filter((r) => !finished(r)).map((r) => `${r.name} is ${word(r)}`),\n', to: '' },
  { check: 'the asking stops after three tries', file: S, from: 'tries < MACHINE_TRIES', to: 'tries < 99' },
  { check: "it runs as the gate's text names it", file: CLI, from: '#!/usr/bin/env -S node --experimental-strip-types --no-warnings\n', to: '' },
  { check: 'a read that fails is never a pass', file: CLI, from: '  process.exit(3);', to: '  process.exit(0);' },
  { check: 'the second page of checks is read', file: CLI, from: '    if (rows.length < 100) return out;', to: '    return out;' },
  { check: 'only READY exits 0', file: CLI, from: "process.exit(v.state === 'READY' ? 0 : 1);", to: 'process.exit(0);' },
  { check: 'the changed files reach the verdict', file: CLI, from: 'const head = { sha, runs, files, sim:', to: 'const head = { sha, runs, files: [], sim:' },
  { check: 'a required job never carries the marker', file: CI, from: '    name: Edge Functions (deno test)\n', to: '    name: Edge Functions (deno test) (reported, not gating)\n' },
  { check: 'a cancelled run never reports as failed', file: CI, from: 'which no gate reads as a pass.\n    if: ${{ !cancelled() }}\n', to: 'which no gate reads as a pass.\n    if: ${{ always() }}\n' },
  { check: 'a native module starts the simulator run', file: SIM, from: "      # Native code and config (checks.ts NATIVE): nothing else compiles it.\n      - 'app.json'\n", to: "      # Native code and config (checks.ts NATIVE): nothing else compiles it.\n" },
  { check: 'the saved app is keyed on the Swift the fingerprint leaves out', file: SIM, from: "-${{ hashFiles('modules/**', 'plugins/**', 'widgets/**') }}", to: '' },
  { check: 'the cold build keeps the name the rule reads', file: SIM, from: '      - name: Build for the simulator (cold)\n', to: '      - name: Build the app\n' },
  { check: 'the warm build keeps the name the rule reads', file: SIM, from: "      - name: Repack this commit's JS (warm)\n", to: '      - name: Repack\n' },
  // Makes a merge wait for what must not hold it.
  { check: 'a marked check never holds', file: S, from: '!name.trim().endsWith(REPORTED)', to: 'true' },
  { check: 'the simulator keeps its marker', file: SIM, from: '    name: Simulator smoke (reported, not gating)\n', to: '    name: Simulator smoke\n' },
  { check: 'a test or a note under a native folder is not native', file: S, from: ' && !NEVER_COMPILED.test(f)', to: '' },
  { check: 'a native path is from the root', file: S, from: '|^(assets|', to: '|(assets|' },
  { check: 'a run that is over is never "still running"', file: S, from: "{ state: 'unsure', doneAt: at(ended) }", to: "{ state: 'pending' }" },
  { check: 'a run asked for again is waited for', file: S, from: 'sim.every(finished)', to: 'sim.some(finished)' },
  { check: "a screen's PR starts no simulator run", file: SIM, from: "      # The harness, so a change to it proves itself on its own run.\n", to: "      - 'app/**'\n" },
  { check: 'a run on main is never cut short', file: SIM, from: "cancel-in-progress: ${{ github.event_name == 'pull_request' }}", to: 'cancel-in-progress: true' },
  { check: 'a merge starts the simulator on main', file: SIM, from: '    branches: [main]\n', to: "    branches: ['release']\n" },
  { check: 'a session with no Mac is told each time a try ends', file: STALL, from: ' && !(again && ms(read.at!) > ms(n.at))', to: '' },
  { check: 'a session with no Mac is told at all', file: STALL, from: "if (checks === 'pending') return overdue(", to: "if (checks === 'pending' || checks === 'unsure') return overdue(" },
  { check: 'a compiled app does not wait for the flow after it', file: S, from: "  if (cold?.conclusion === 'success') return 'compiled';\n", to: '' },
  { check: 'the reused app counts as compiled', file: S, from: "warm.conclusion !== 'skipped') return 'compiled';", to: "warm.conclusion !== 'skipped') return 'waiting';" },
  { check: 'no machine is not a failure', file: S, from: "return steps.length ? 'cut short' : 'no machine';", to: "return 'cut short';" },
  { check: 'a stopped build is not a build that failed', file: S, from: '!/^(skipped|cancelled)$/.test(cold.conclusion)', to: '!/^skipped$/.test(cold.conclusion)' },
  { check: 'it names the step the run ended at', file: S, from: 's.conclusion && !PASS.has(s.conclusion)', to: "s.conclusion === 'cancelled'" },
  { check: 'and how to run it again', file: S, from: 'Run it again: ${again}. ', to: '' },
  { check: 'the third try says what the last one lacked, not that no try got a Mac', file: S, from: '`${MACHINE_TRIES} tries ended without a build, the last because no Mac was free: ', to: '`no Mac was free in ${MACHINE_TRIES} tries: ' },
  // A failure says when it ended, so a session told of it is told how long it has waited.
  { check: 'a failure says when it ended', file: S, from: "{ state: 'failure', ...(ended.length ? { doneAt: at(Math.max(...ended)) } : {}) }", to: "{ state: 'failure' }" },
  { check: 'by the last red check to end', file: S, from: 'at(Math.max(...ended))', to: 'at(Math.min(...ended))' },
  { check: 'and never by a green one', file: S, from: 'red.map(endOf)', to: 'holding.map(endOf)' },
  { check: 'a red check with no end time is still a failure', file: S, from: 'red.map(endOf).filter((t) => !Number.isNaN(t))', to: 'red.map(endOf)' },
  // How long one waits is counted from the run still going, and a conflict is waited for by nobody.
  { check: 'a wait is counted from when the newest check still to end began', file: S, from: '{ since: at(Math.max(...begun)) }', to: '{}' },
  { check: 'the newest of them', file: S, from: '{ since: at(Math.max(...begun)) }', to: '{ since: at(Math.min(...begun)) }' },
  { check: 'and none that has ended', file: S, from: '.filter((r) => !finished(r)).map((r) => new Date(r.started_at', to: '.map((r) => new Date(r.started_at' },
  { check: "the simulator's too, for a native change", file: S, from: '[...holding, ...(sim ?? [])]', to: '[...holding]' },
  { check: 'and only for one', file: S, from: 'nativeFiles(files).length ? runs.filter((r) => r.name === SIM_CHECK) : undefined;', to: 'runs.filter((r) => r.name === SIM_CHECK);' },
  { check: 'a start nobody can read is none', file: S, from: '.getTime()).filter((t) => !Number.isNaN(t));\n  const pending', to: '.getTime());\n  const pending' },
  { check: 'and no start says none', file: S, from: '...(begun.length ? { since: at(Math.max(...begun)) } : {})', to: 'since: `${begun[0]}`' },
  { check: 'with a check to come it is counted too', file: S, from: '!names.has(n))) return pending;', to: "!names.has(n))) return { state: 'pending' };" },
  { check: 'and with one running', file: S, from: 'Number.isNaN(t))) return pending;', to: "Number.isNaN(t))) return { state: 'pending' };" },
  { check: 'and with the simulator running alone', file: S, from: 'Number.isNaN(ended) ? pending :', to: "Number.isNaN(ended) ? { state: 'pending' } :" },
  { check: 'a conflict with main is no wait: GitHub starts no check on one', file: CLI, from: "if (v.state === 'WAITING' && merges === false) {", to: 'if (false) {' },
  { check: 'and says nothing of checks that passed, or failed', file: CLI, from: "if (v.state === 'WAITING' && merges === false) {", to: 'if (merges === false) {' },
  { check: 'one GitHub has not worked out is no conflict', file: CLI, from: "if (v.state === 'WAITING' && merges === false) {", to: "if (v.state === 'WAITING' && !merges) {" },
  { check: 'and is asked for again', file: CLI, from: 'merges === null && i < 3', to: 'merges === null && i < 0' },
  { check: 'only while it is not known', file: CLI, from: "v.state === 'WAITING' && merges === null && i < 3", to: "v.state === 'WAITING' && i < 3" },
  { check: 'one stacked on another branch is told of that one', file: CLI, from: "pull.base?.ref ?? 'main'", to: "'main'" },
  { check: 'still not known is said', file: CLI, from: "if (v.state === 'WAITING' && merges === null) v = ", to: 'if (false) v = ' },
  { check: 'a merged one is asked about no more', file: CLI, from: "pull.state === 'closed' ? undefined : pull.mergeable", to: 'pull.mergeable' },
  { check: 'the checks it lacks are still named', file: CLI, from: ', ...v.why] };', to: '] };' },
  // What builds and opens every screen starts a run on main: no other check bundles the app.
  { check: "the app's entry file starts the simulator on main", file: SIM, from: "      - 'index.ts'\n", to: '' },
  { check: "Babel's settings start the simulator on main", file: SIM, from: "      - 'babel.config.js'\n", to: '' },
  { check: "Metro's settings start the simulator on main", file: SIM, from: "      - 'metro.config.js'\n", to: '' },
  { check: "TypeScript's settings start the simulator on main", file: SIM, from: "      - 'tsconfig.json'\n", to: '' },
  // What a child session is told of the checks and of its plan.
  { check: 'a session waits on a read that failed too', file: PROMPT, from: ' or \\`UNREAD\\`, wait', to: ', wait' },
  { check: 'a routine plan names a review in its Reviews part alone', file: PROMPT, from: 'name and no "review" in any other line, the approach) on <CUL-NNN> and in this session. A fork', to: 'name, the approach) on <CUL-NNN> and in this session. A fork' },
  { check: 'and so does a gated one', file: PROMPT, from: '\nand no "review" in any other line, the approach) on <CUL-NNN> and in this session, then', to: ', the approach) on <CUL-NNN> and in this session, then' },
  // The simulator on main holds nothing, so whoever merges next is told of a red one.
  { check: 'a red simulator run on main is said', file: S, from: '  if (red) {\n', to: '  if (false) {\n' },
  { check: 'a run still going is read past', file: S, from: '.filter((r) => ended(r) && !/^(cancelled|skipped)$/.test(ended(r)!));', to: '.filter((r) => !/^(cancelled|skipped)$/.test(ended(r)!));' },
  { check: 'and one a newer merge replaced', file: S, from: '.filter((r) => ended(r) && !/^(cancelled|skipped)$/.test(ended(r)!));', to: '.filter((r) => ended(r));' },
  { check: 'and all from before the app last passed', file: S, from: 'passed < 0 ? runs.length : passed)', to: 'runs.length)' },
  { check: 'where none passed, all of them count', file: S, from: 'passed < 0 ? runs.length : passed)', to: 'passed)' },
  { check: 'a red one says what a run no Mac took looks like', file: S, from: ' If none did, no Mac was free${next}`;', to: '${next}`;' },
  { check: 'the newest is asked for again by its own number', file: S, from: "/actions/runs/${r.id ?? '<run id>'}/rerun-failed-jobs", to: '/actions/runs/<run id>/rerun-failed-jobs' },
  { check: 'or by one that is to be found', file: S, from: "${r.id ?? '<run id>'}", to: '${r.id}' },
  { check: 'an older one is not, since that would drop the newer', file: S, from: 'red === newest ? again(red) :', to: 'true ? again(red) :' },
  { check: 'the newer one on its way is named', file: S, from: '`, and a newer run is on its way${link(newest)}`', to: "''" },
  { check: 'and only one that is on its way', file: S, from: "newest.status === 'completed' ? '' : `", to: '`' },
  { check: "the fourth try is nobody's to ask for", file: S, from: '(r.run_attempt ?? 1) < MACHINE_TRIES', to: 'true' },
  { check: 'one that says no count was tried once', file: S, from: '(r.run_attempt ?? 1) < MACHINE_TRIES', to: 'r.run_attempt! < MACHINE_TRIES' },
  { check: 'a workflow that could not start asked for no Mac', file: S, from: "red.conclusion === 'startup_failure' ?", to: 'false ?' },
  { check: 'the red ones before it are named, for what the flow found', file: S, from: '  if (before.length) out.push(', to: '  if (false) out.push(' },
  { check: 'two of them', file: S, from: 'before.slice(0, 2)', to: 'before' },
  { check: 'and that there are more', file: S, from: "${before.length > 2 ? ' and older ones' : ''}", to: '' },
  { check: 'one that was cut off is said', file: S, from: "  if (newest && ended(newest) === 'cancelled') out.push(", to: '  if (false) out.push(' },
  { check: 'only the newest', file: S, from: "ended(newest) === 'cancelled'", to: "runs.some((r) => ended(r) === 'cancelled')" },
  { check: 'with what cuts one off', file: S, from: ': it ran out of time or was stopped,${again(newest)}`', to: ',${again(newest)}`' },
  { check: 'a run with no link has none', file: S, from: "(r.html_url ? ` (${r.html_url})` : '')", to: '` (${r.html_url})`' },
  { check: 'whoever merges next is told', file: MC, from: '  node --experimental-strip-types --no-warnings "$script_dir/checks-cli.ts" --main "$slug" <"$tmp/sim-runs.json" 2>/dev/null\n', to: '  :\n', cases: MC_SIM },
  { check: 'the lines come out of the tool', file: CLI, from: "  for (const l of simNotes(page.workflow_runs ?? [], args[1] ?? '')) console.log(`note: ${l}`);\n", to: '', cases: MC_SIM },
  { check: 'a note about the simulator moves no verdict', file: MC, from: '  node --experimental-strip-types --no-warnings "$script_dir/checks-cli.ts" --main "$slug" <"$tmp/sim-runs.json" 2>/dev/null\nfi\n', to: '  node --experimental-strip-types --no-warnings "$script_dir/checks-cli.ts" --main "$slug" <"$tmp/sim-runs.json" 2>/dev/null\n  ci_red=1\nfi\n', cases: MC_SIM },
  // A flow whose driver never started says nothing of the app, and only that reads as it (CUL-2945).
  { check: 'the driver gets longer than its own two minutes', file: SIM, from: "      MAESTRO_DRIVER_STARTUP_TIMEOUT: '300000'\n", to: '' },
  { check: 'a driver that never started is not a failed flow', file: SIM, from: `|| result='never started'`, to: '|| true' },
  { check: 'nor is it a pass', file: SIM, from: 'This says nothing about the app: run it again"; exit 1 ;;', to: 'This says nothing about the app: run it again"; exit 0 ;;' },
  { check: 'one try that ran a flow is a failed flow', file: SIM, from: '; then ran=yes; fi', to: '; then ran=yes; else ran=no; fi' },
  { check: 'a flow with a report ran', file: SIM, from: '[ -s "$SIM/maestro-$n.xml" ] || ! grep', to: '! grep' },
  { check: 'any other error is a flow that ran', file: SIM, from: ' || ! grep -q IOSDriverTimeoutException "$SIM/maestro-out-$n.log"; then', to: '; then' },
  { check: "Maestro's own exit is read, not the copy's", file: SIM, from: 'code=${PIPESTATUS[0]}', to: 'code=${PIPESTATUS[1]}' },
  { check: 'a flow that failed stays red', file: SIM, from: 'see the video and the Maestro debug output"; exit 1 ;;', to: 'see the video and the Maestro debug output"; exit 0 ;;' },
  { check: 'a pass is a pass', file: SIM, from: '[ "$result" = passed ] || [ "$ran" = yes ]', to: '[ "$ran" = yes ]' },
  { check: 'the summary says it too', file: SIM, from: `if [ "\${FLOW_RESULT:-}" = 'never started' ]; then`, to: 'if false; then' },
  { check: 'green is dated by the last completion', file: S, from: "doneAt: at(Math.max(...times))", to: "doneAt: at(Math.min(...times))" },
];

const SUITES = ['scripts/steward/checks.test.ts', 'scripts/steward/checks-cli.test.ts', 'guards/ciShape.test.ts', 'scripts/dispatch/stall.test.ts', 'scripts/sweep/prompt.test.ts'];

let survived = 0;
for (const m of MUTANTS) {
  const abs = path.join(ROOT, m.file);
  const original = fs.readFileSync(abs, 'utf8');
  if (original.split(m.from).length !== 2) {
    console.log(`✗ ANCHOR  ${m.check}: does not match exactly once in ${m.file}`);
    survived += 1;
    continue;
  }
  fs.writeFileSync(abs, original.replace(m.from, () => m.to));
  try {
    const suites = m.cases ? ['guards/mergeCheck.test.ts', '-t', m.cases] : SUITES;
    if (spawnSync('npx', ['jest', '--silent', ...suites], { cwd: ROOT, encoding: 'utf8' }).status !== 0) console.log(`✓ killed   ${m.check}`);
    else {
      console.log(`✗ SURVIVED ${m.check}`);
      survived += 1;
    }
  } finally {
    fs.writeFileSync(abs, original);
  }
}
console.log(survived ? `${survived} of ${MUTANTS.length} survived` : `all ${MUTANTS.length} killed`);
process.exit(survived ? 1 : 0);
