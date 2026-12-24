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
type Mutant = { check: string; file: string; from: string; to: string };

const S = 'scripts/steward/checks.ts';
const CLI = 'scripts/steward/checks-cli.ts';
const CI = '.github/workflows/ci.yml';
const SIM = '.github/workflows/sim-smoke.yml';
const FAILS = "if (holding.some((r) => finished(r) && !passed(r))) return { state: 'failure' };";

const MUTANTS: Mutant[] = [
  // Lets through what must hold.
  { check: 'a check nobody knows holds', file: S, from: '!name.trim().endsWith(REPORTED)', to: 'REQUIRED_CHECKS.some((n) => n === name)' },
  { check: 'the marker counts only at the end of the name', file: S, from: '.endsWith(REPORTED)', to: '.includes(REPORTED)' },
  { check: 'the timezone roll-up is required', file: S, from: ", 'App (jest, non-UTC timezones)'] as const", to: '] as const' },
  { check: 'one failed run is red', file: S, from: `  ${FAILS}\n`, to: '' },
  { check: 'cancelled is never a pass', file: S, from: "new Set(['success', 'neutral', 'skipped'])", to: "new Set(['success', 'neutral', 'skipped', 'cancelled'])" },
  { check: 'a required check that has not reported is pending', file: S, from: "  if (required.some((n) => !names.has(n))) return { state: 'pending' };\n", to: '' },
  { check: 'a queued, running or undated run is pending', file: S, from: "  if (times.some((t) => Number.isNaN(t))) return { state: 'pending' };\n", to: '' },
  { check: 'the finder waits for native code to pass the simulator', file: S, from: 'if (nativeFiles(files).length && ', to: 'if (false && ' },
  { check: 'a modules/ file is native', file: S, from: '(modules|patches|plugins|widgets)', to: '(patches|plugins|widgets)' },
  { check: 'a package file is native', file: S, from: '|package(-lock)?\\.json)$', to: ')$' },
  { check: 'a skipped cold build alone proves nothing', file: S, from: " && warm && warm.status !== 'queued' && warm.conclusion !== 'skipped')", to: ')' },
  { check: 'a failed build is failed while the job still runs', file: S, from: "  if (cold?.conclusion && cold.conclusion !== 'skipped') return 'failed';\n", to: '' },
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
  { check: 'a read that fails is never a pass', file: CLI, from: '  process.exit(3);', to: '  process.exit(0);' },
  { check: 'the second page of checks is read', file: CLI, from: '    if (rows.length < 100) return out;', to: '    return out;' },
  { check: 'only READY exits 0', file: CLI, from: "process.exit(v.state === 'READY' ? 0 : 1);", to: 'process.exit(0);' },
  { check: 'the changed files reach the verdict', file: CLI, from: 'const head = { sha, runs, files, sim:', to: 'const head = { sha, runs, files: [], sim:' },
  { check: 'a required job never carries the marker', file: CI, from: '    name: Edge Functions (deno test)\n', to: '    name: Edge Functions (deno test) (reported, not gating)\n' },
  { check: 'a cancelled run never reports as failed', file: CI, from: 'which no gate reads as a pass.\n    if: ${{ !cancelled() }}\n', to: 'which no gate reads as a pass.\n    if: ${{ always() }}\n' },
  { check: 'a native module starts the simulator run', file: SIM, from: "      - 'modules/**'\n", to: '' },
  { check: 'the cold build keeps the name the rule reads', file: SIM, from: '      - name: Build for the simulator (cold)\n', to: '      - name: Build the app\n' },
  { check: 'the warm build keeps the name the rule reads', file: SIM, from: "      - name: Repack this commit's JS (warm)\n", to: '      - name: Repack\n' },
  // Makes a merge wait for what must not hold it.
  { check: 'a marked check never holds', file: S, from: '!name.trim().endsWith(REPORTED)', to: 'true' },
  { check: 'the simulator keeps its marker', file: SIM, from: '    name: Simulator smoke (reported, not gating)\n', to: '    name: Simulator smoke\n' },
  { check: 'a test or a note under a native folder is not native', file: S, from: ' && !NEVER_COMPILED.test(f)', to: '' },
  { check: 'a native path is from the root', file: S, from: '|^(modules|', to: '|(modules|' },
  { check: 'a compiled app does not wait for the flow after it', file: S, from: "  if (cold?.conclusion === 'success') return 'compiled';\n", to: '' },
  { check: 'the reused app counts as compiled', file: S, from: "warm.status !== 'queued' && warm.conclusion !== 'skipped') return 'compiled';", to: "warm.status !== 'queued' && warm.conclusion !== 'skipped') return 'waiting';" },
  { check: 'no machine is not a failure', file: S, from: "return steps.length ? 'failed' : 'no machine';", to: "return 'failed';" },
  { check: 'green is dated by the last completion', file: S, from: 'new Date(Math.max(...times))', to: 'new Date(Math.min(...times))' },
];

const SUITES = ['scripts/steward/checks.test.ts', 'scripts/steward/checks-cli.test.ts', 'guards/ciShape.test.ts'];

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
    if (spawnSync('npx', ['jest', '--silent', ...SUITES], { cwd: ROOT, encoding: 'utf8' }).status !== 0) console.log(`✓ killed   ${m.check}`);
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
