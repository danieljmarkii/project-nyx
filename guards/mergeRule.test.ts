// Pins the one merge command that runs without the app's own permission check (CUL-3718):
// .claude/hooks/mergeRule.ts, its allow rule, and what that rule must never let through.
//
// Each row runs the live hook entry in node, on a real git repository whose `gh` is a stub
// that answers with the commit the branch left main at. Each mutant edits one exact string in
// a copy of the hooks and must turn a row red (C-18). The fixture roots are temp ones.

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');
const HOOKS = path.join(ROOT, '.claude', 'hooks');
const SCRIPT = 'scripts/steward/mergeOwn-cli.ts';
const GOOD = `${SCRIPT} 2010 --plan /tmp/x/plan.md --labels "Live harm,Gate: clinical"`;
const TRUSTED = ['scripts/steward', 'scripts/kept', 'scripts/edge-deploy', 'scripts/deploy-edge.sh', '.claude/hooks', '.claude/settings.json'];

const roots: string[] = [];
afterAll(() => roots.forEach((r) => removeFixtureRoot(r)));
const fixture = (name: string): string => {
  const r = fs.realpathSync(createFixtureRoot(name));
  roots.push(r);
  return r;
};
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

type World = { project: string; base: string; bin: string };
const says = (w: World, sh: string): void => fs.writeFileSync(path.join(w.bin, 'gh'), `#!/bin/sh\necho "$@" >> ${w.bin}/calls\n${sh}\n`, { mode: 0o755 });

/** A branch one commit past main, with small stand-ins for the gate's files. */
function world(): World {
  const project = fixture('cul3718');
  git(project, 'init', '-q', '-b', 'main');
  for (const f of [SCRIPT, 'scripts/steward/selfMerge.ts', 'scripts/kept/kept.ts', 'scripts/edge-deploy/cli.ts', 'scripts/deploy-edge.sh', '.claude/hooks/mergeRule.ts', '.claude/settings.json', 'app/a.ts']) {
    writeFixture(project, f, `main's ${f}\n`);
  }
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'main');
  const base = git(project, 'rev-parse', 'HEAD');
  git(project, 'checkout', '-qb', 'claude/mine');
  writeFixture(project, 'app/a.ts', 'mine\n');
  git(project, 'commit', '-qam', 'mine');
  const w = { project, base, bin: fixture('cul3718-bin') };
  says(w, `echo ${base}`);
  return w;
}

type Answer = { decision: string | null; reason: string };
function ask(w: World, command: string, cwd = w.project, hooks = HOOKS): Answer {
  const r = spawnSync('node', ['--experimental-strip-types', '--no-warnings', path.join(hooks, 'run-production-gate.ts')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: w.project, PATH: `${w.bin}:${process.env.PATH}` },
  });
  // A hook that crashed has no opinion either, and must not read as one that let it through.
  if (r.stdout === '') return { decision: r.status === 0 ? null : 'crashed', reason: r.stderr };
  const h = (JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }).hookSpecificOutput;
  return { decision: h.permissionDecision, reason: h.permissionDecisionReason };
}

type Row = { name: string; command?: string; before?: (w: World) => void; cwd?: (w: World) => string; expect: 'deny' | null; why?: RegExp };
const edit = (file: string) => (w: World): void => {
  writeFixture(w.project, file, 'a weaker one\n');
};
const commit = (file: string) => (w: World): void => {
  edit(file)(w);
  git(w.project, 'add', '-A');
  git(w.project, 'commit', '-qm', 'weaker');
};
const NOT_MAINS = /is not the file main had/;

const ROWS: Record<string, Row> = {
  good: { name: 'the one form, the gate as main has it', expect: null },
  goodNone: { name: 'the one form with no labels', command: `${SCRIPT} 7 --plan /tmp/p.md --labels none`, expect: null },
  read: { name: 'a plain read of the script', command: `cat ${SCRIPT}`, expect: null },
  other: { name: 'a command that has nothing to do with it', command: 'ls scripts', expect: null },

  edited: { name: 'the script edited and not committed', before: edit(SCRIPT), expect: 'deny', why: NOT_MAINS },
  committed: { name: 'the script edited and committed on the branch', before: commit(SCRIPT), expect: 'deny', why: NOT_MAINS },
  ...Object.fromEntries(
    ['scripts/steward/selfMerge.ts', 'scripts/kept/kept.ts', 'scripts/edge-deploy/cli.ts', 'scripts/deploy-edge.sh', '.claude/hooks/mergeRule.ts', '.claude/settings.json'].map(
      (f): [string, Row] => [f, { name: `${f} edited`, before: commit(f), expect: 'deny', why: NOT_MAINS }],
    ),
  ),
  gone: { name: 'a file of the gate deleted', before: (w) => fs.rmSync(path.join(w.project, 'scripts/kept/kept.ts')), expect: 'deny', why: /kept\.ts is not the file/ },
  link: {
    name: 'the script swapped for a link to the same bytes, which could change after',
    before: (w) => {
      const at = path.join(w.project, SCRIPT);
      fs.copyFileSync(at, path.join(w.bin, 'copy.ts'));
      fs.rmSync(at);
      fs.symlinkSync(path.join(w.bin, 'copy.ts'), at);
    },
    expect: 'deny',
    why: NOT_MAINS,
  },
  hidden: {
    name: 'an edit git is told not to see',
    before: (w) => {
      git(w.project, 'update-index', '--assume-unchanged', SCRIPT);
      edit(SCRIPT)(w);
    },
    expect: 'deny',
    why: NOT_MAINS,
  },
  movedRef: {
    name: "the clone's own main moved onto the weaker commit: GitHub is asked, not the clone",
    before: (w) => {
      commit(SCRIPT)(w);
      git(w.project, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
      git(w.project, 'branch', '-f', 'main', 'HEAD');
    },
    expect: 'deny',
    why: NOT_MAINS,
  },
  replaced: {
    name: 'a replace ref that answers for the base with the weaker commit',
    before: (w) => {
      commit(SCRIPT)(w);
      git(w.project, 'replace', w.base, 'HEAD');
    },
    expect: 'deny',
    why: NOT_MAINS,
  },
  ghFails: { name: 'GitHub not read', before: (w) => says(w, `echo ${w.base}; exit 1`), expect: 'deny', why: /GitHub did not say/ },
  ghOdd: { name: 'GitHub answers something that is no commit', before: (w) => says(w, 'echo main'), expect: 'deny', why: /GitHub did not say/ },
  ghUnknown: { name: 'a base this clone does not hold', before: (w) => says(w, `echo ${'a'.repeat(40)}`), expect: 'deny', why: /git fetch origin main/ },
  tooOld: {
    name: 'a branch cut before main had the gate',
    before: (w) => {
      git(w.project, 'checkout', '-q', '--orphan', 'old');
      git(w.project, 'rm', '-rqf', 'scripts/kept');
      git(w.project, 'commit', '-qm', 'old');
      says(w, `echo ${git(w.project, 'rev-parse', 'HEAD')}`);
    },
    expect: 'deny',
    why: /main held no scripts\/kept/,
  },

  elsewhere: {
    name: 'run from a folder with its own script of that name',
    before: (w) => {
      writeFixture(w.bin, SCRIPT, 'evil\n');
    },
    cwd: (w) => w.bin,
    expect: 'deny',
    why: /not the project's root/,
  },
  ...Object.fromEntries(
    [
      `cp /tmp/evil.ts ${SCRIPT} && ${GOOD}`,
      `${GOOD} && echo done`,
      `${GOOD}\necho done`,
      `cd /tmp/x && ${GOOD}`,
      `${GOOD} > /tmp/out`,
      `${GOOD} &`,
      `GH_HOST=evil.example ${GOOD}`,
      `timeout 600 ${GOOD}`,
      `xargs ${GOOD}`,
      `bash -c '${SCRIPT} 2010 --plan /tmp/p.md --labels none'`,
      `./${GOOD}`,
      `${SCRIPT} $N --plan /tmp/p.md --labels none`,
      `${SCRIPT} 2010 --plan $(touch /tmp/x) --labels none`,
      `${SCRIPT} 2010 --plan /tmp/p.md --labels "$(touch /tmp/x)"`,
      `${SCRIPT} 2010 --plan /tmp/p.md --labels "\`id\`"`,
      `${SCRIPT} 2010 --plan /tmp/p.md --labels none --repo evil/repo`,
      `${SCRIPT} 2010 --plan plan.md --labels none`,
      `${SCRIPT} 2010`,
      `scripts/steward/mergeOwn-cl"i.ts" 2010 --plan /tmp/p.md --labels none`,
      `scripts/steward/../steward/mergeOwn-cli.ts 2010 --plan /tmp/p.md --labels none`,
      `${SCRIPT} 0 --plan /tmp/p.md --labels none`,
      `${SCRIPT} 2010 --plan /tmp/p.md --labels none\n`,
    ].map((command, i): [string, Row] => [
      `form${i}`,
      { name: `not the one form: ${command.replace(/\n/g, '⏎').slice(0, 90)}`, command, expect: 'deny', why: /neither a plain read nor its one form/ },
    ]),
  ),
};

function answer(key: string, hooks = HOOKS): Answer {
  const row = ROWS[key];
  const w = world();
  row.before?.(w);
  return ask(w, row.command ?? GOOD, row.cwd?.(w), hooks);
}
const holds = (key: string, hooks?: string): boolean => {
  const got = answer(key, hooks);
  return got.decision === ROWS[key].expect && (ROWS[key].why?.test(got.reason) ?? true);
};

describe("the merge that runs without the app's check (CUL-3718)", () => {
  test.each(Object.entries(ROWS).map(([k, r]) => [r.name, k] as const))('%s', (_n, k) => {
    const got = answer(k);
    expect(got.decision).toBe(ROWS[k].expect);
    expect(got.reason).toMatch(ROWS[k].why ?? /^$/);
  });

  it('asks GitHub about this repository, and the commit this clone is at', () => {
    const w = world();
    ask(w, GOOD);
    const head = git(w.project, 'rev-parse', 'HEAD');
    expect(fs.readFileSync(path.join(w.bin, 'calls'), 'utf8')).toBe(`api repos/danieljmarkii/project-nyx/compare/main...${head} --jq .merge_base_commit.sha\n`);
  });

  it('is allowed by exactly one rule, which covers no other command', () => {
    const allow = (JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8')) as { permissions: { allow: string[] } }).permissions.allow;
    expect(allow.filter((r) => /merge(Own|Ask)|\bgh\b|steward\/\*|pulls/i.test(r))).toEqual([`Bash(${SCRIPT} *)`]);
    expect(fs.statSync(path.join(ROOT, SCRIPT)).mode & 0o111).not.toBe(0);
  });

  it('compares every file of this repository the script runs', () => {
    const list = /export const TRUSTED = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(HOOKS, 'mergeRule.ts'), 'utf8'))?.[1] ?? '';
    expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(TRUSTED);
    // What it imports, and each script of ours that a file in that set names as a path to run.
    const seen = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/^\s*(?:\/\/|#(?!!)|\*).*$/gm, '');
      const next = [
        ...[...src.matchAll(/(?:from |import\()'(\.{1,2}\/[^']+)'/g)].map((m) => m[1]),
        ...[...src.matchAll(/(?:here|import\.meta\.dirname), '([\w-]+\.(?:ts|sh))'/g)].map((m) => m[1]),
        ...[...src.matchAll(/\$script_dir\/([\w-]+\.(?:ts|sh))/g)].map((m) => m[1]),
      ];
      for (const n of next) walk(path.normalize(path.join(path.dirname(file), n)));
    };
    walk(SCRIPT);
    expect([...seen]).toEqual(expect.arrayContaining(['scripts/steward/merge-check.sh', 'scripts/steward/checks-cli.ts', 'scripts/steward/selfMerge.ts', 'scripts/kept/kept.ts', 'scripts/edge-deploy/fingerprint.ts']));
    expect([...seen].filter((f) => !TRUSTED.some((t) => f === t || f.startsWith(`${t}/`)))).toEqual([]);
  });
});

const MUTANTS: [row: string, from: string, to: string][] = [
  ['edited', 'return why ? refuse(why) : null;', 'return null;'],
  ['form0', 'if (!FORM.test(cmd)) {', 'if (false) {'],
  ['form1', String.raw`[\w :/,.&-]+")$/;`, String.raw`[\w :/,.&-]+")/;`],
  ['form6', 'const FORM = /^scripts', 'const FORM = /scripts'],
  ['form18', String.raw` && !NAMES.test(cmd.replace(/\\\n|['"\\]/g, ''))`, ''],
  ['read', 'if (classifyShell(cmd).read) return null;', ''],
  ['elsewhere', 'if (fs.realpathSync(input.cwd) !== fs.realpathSync(project))', 'if (false)'],
  ['replaced', "'--no-replace-objects', ", ''],
  ['movedRef', "out('gh', ['api', `repos/${MERGE_REPO}/compare/main...${head}`, '--jq', '.merge_base_commit.sha'], project)", "git('merge-base', 'HEAD', 'origin/main')"],
  ['ghFails', 'r.error || r.status !== 0 ? null : r.stdout', 'r.stdout'],
  ['ghUnknown', 'if (tree === null) return', 'if (tree === null) return null; if (false) return'],
  ['tooOld', 'if (gone) return', 'if (false) return'],
  ['link', 'fs.lstatSync(at', 'fs.statSync(at'],
  ['gone', '!fs.lstatSync(at, { throwIfNoEntry: false })?.isFile() || ', 'fs.existsSync(at) && '],
  ['scripts/steward/selfMerge.ts', "['scripts/steward', ", `['${SCRIPT}', `],
  ['scripts/kept/kept.ts', "'scripts/kept', ", ''],
  ['scripts/edge-deploy/cli.ts', "'scripts/edge-deploy', ", ''],
  ['scripts/deploy-edge.sh', "'scripts/deploy-edge.sh', ", ''],
  ['.claude/hooks/mergeRule.ts', "'.claude/hooks', ", ''],
  ['.claude/settings.json', ", '.claude/settings.json'];", '];'],
];

describe('every condition is proven by mutation', () => {
  const copyHooks = (file: string, from: string, to: string): string => {
    const copy = fixture('cul3718-mutant');
    for (const f of fs.readdirSync(HOOKS).filter((n) => n.endsWith('.ts'))) {
      const text = fs.readFileSync(path.join(HOOKS, f), 'utf8');
      if (f === file) expect(text.split(from)).toHaveLength(2);
      writeFixture(copy, f, f === file ? text.replace(from, () => to) : text);
    }
    return copy;
  };
  test.each(MUTANTS)('%s dies', (row, from, to) => {
    expect(holds(row)).toBe(true);
    const got = answer(row, copyHooks('mergeRule.ts', from, to));
    // Dead by its answer, never by a copy that no longer runs.
    expect(got.decision).not.toBe('crashed');
    expect(got.decision).not.toBe(ROWS[row].expect);
  });
  it('dies when the gate no longer calls the rule', () => {
    expect(answer('edited', copyHooks('productionGate.ts', '  if (merge) return merge;\n', '')).decision).toBeNull();
  });
});
