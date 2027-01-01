import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { createFixtureRoot, removeFixtureRoot, writeFixture } from '../../guards/fixtureRoot';
import type { Checked } from './mergeAsk';
import { gateHolds, notOurs, readCall, REPO } from './mergeOwn';

const SHA = 'a'.repeat(40);
const PULL = {
  title: 'Record: x (CUL-1)', body: '', state: 'open', merged: false, draft: false as boolean | undefined, mergeable: true as boolean | null,
  base: { ref: 'main' }, head: { sha: SHA, ref: 'claude/mine', repo: { full_name: REPO } }, merge_commit_sha: null,
};
const AT = { branch: 'claude/mine', head: SHA, clean: true };
const CHECK: Checked = { head: SHA.slice(0, 7), held: false, open: true, why: [], verdict: 'CLEAN' };

describe('whose PR it is', () => {
  it('is ours when GitHub and this clone agree', () => expect(notOurs(PULL, AT)).toEqual([]));
  it.each([
    ['closed', { ...PULL, state: 'closed' }, AT, /closed/],
    ['merged', { ...PULL, merged: true }, AT, /merged already/],
    ['a draft', { ...PULL, draft: true }, AT, /draft/],
    ['draft unsaid', { ...PULL, draft: undefined }, AT, /did not say/],
    ['not mergeable', { ...PULL, mergeable: false }, AT, /mergeable/],
    ['mergeable not known yet', { ...PULL, mergeable: null }, AT, /mergeable/],
    ['another base', { ...PULL, base: { ref: 'dev' } }, AT, /not main/],
    ['a fork', { ...PULL, head: { ...PULL.head, repo: { full_name: 'x/project-nyx' } } }, AT, /not in this repository/],
    ["another session's", PULL, { ...AT, branch: 'claude/other' }, /only its own/],
    ['a detached head', PULL, { ...AT, branch: '' }, /no branch/],
    ['a head not pushed', PULL, { ...AT, head: 'b'.repeat(40) }, /this clone is at bbbbbbb/],
    ['uncommitted work', PULL, { ...AT, clean: false }, /in no commit/],
  ] as const)('is not: %s', (_n, pull, at, why) => {
    const got = notOurs(pull, at);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatch(why);
  });
});

describe('what the gate says', () => {
  it('opens on CLEAN and open at this commit', () => expect(gateHolds(CHECK, SHA)).toEqual([]));
  it.each<[string, Checked | string, RegExp]>([
    ['held', { ...CHECK, held: true, open: false, why: ['held: a guard'] }, /a guard/],
    ['not said to be open', { ...CHECK, open: false }, /never said/],
    ['REVIEW', { ...CHECK, verdict: 'REVIEW' }, /REVIEW/],
    ['CONFLICT', { ...CHECK, verdict: 'CONFLICT' }, /CONFLICT/],
    ['another commit', { ...CHECK, head: 'bbbbbbb' }, /bbbbbbb/],
    ['no finished run', 'it is no finished run of merge-check.sh', /no finished run/],
  ])('holds: %s', (_n, check, why) => expect(gateHolds(check, SHA).join('\n')).toMatch(why));
});

describe('the call', () => {
  it('reads the one form', () => expect(readCall(['12', '--plan', '/p', '--labels', 'none'])).toEqual({ pr: 12, plan: '/p', labels: 'none' }));
  it.each(['', '12', '0 --plan /p --labels none', '12 --labels none --plan /p', '12 --plan /p --labels none --repo x/y'])('refuses "%s"', (argv) => {
    expect(typeof readCall(argv.split(' ').filter(Boolean))).toBe('string');
  });
});

// The shell, with the gate's two scripts and `gh` stubbed: what reaches GitHub, and when.
describe('the command', () => {
  let root = '';
  beforeEach(() => {
    root = fs.realpathSync(createFixtureRoot('cul3718-own'));
  });
  afterEach(() => removeFixtureRoot(root));

  type Options = { check?: string; exit?: number; record?: number; second?: Record<string, unknown>; origin?: string };
  function run(o: Options = {}): { status: number | null; out: string; puts: string[]; record: boolean } {
    const repo = path.join(root, 'repo');
    const git = (...a: string[]): string => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    for (const f of ['mergeOwn-cli.ts', 'mergeOwn.ts', 'mergeAsk.ts', 'pull.ts']) writeFixture(root, `repo/scripts/steward/${f}`, fs.readFileSync(path.join(__dirname, f), 'utf8'));
    const bin = (f: string, sh: string): void => {
      writeFixture(root, f, `#!/bin/sh\n${sh}\n`);
      fs.chmodSync(path.join(root, f), 0o755);
    };
    bin('repo/scripts/steward/merge-check.sh', `cat ${root}/check.txt; exit ${o.exit ?? 0}`);
    bin('repo/scripts/steward/mergeAsk-cli.ts', `echo "$@" > ${root}/recorded; exit ${o.record ?? 0}`);
    git('init', '-q', '-b', 'claude/mine');
    git('remote', 'add', 'origin', o.origin ?? `https://github.com/${REPO}`);
    git('add', '-A');
    git('commit', '-qm', 'x');
    const sha = git('rev-parse', 'HEAD');
    const pull = { ...PULL, number: 12, head: { ...PULL.head, sha } };
    writeFixture(root, 'pull1.json', JSON.stringify(pull));
    writeFixture(root, 'pull2.json', JSON.stringify({ ...pull, ...o.second }));
    const clean = 'merge-check: claude/mine @ HEAD on origin/main @ 1234567 (1 ahead)\nself-merge: open\nMERGE CHECK: CLEAN\n';
    writeFixture(root, 'check.txt', (o.check ?? clean).replace('HEAD', sha.slice(0, 7)));
    bin('bin/gh', `case "$*" in *"-X PUT"*) echo "$@" >> ${root}/puts; echo '{"merged":true}';; *) n=$(cat ${root}/n 2>/dev/null || echo 1); echo 2 > ${root}/n; cat ${root}/pull$n.json;; esac`);
    const r = spawnSync('node', ['--experimental-strip-types', '--no-warnings', 'scripts/steward/mergeOwn-cli.ts', '12', '--plan', '/p.md', '--labels', 'none'], {
      cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}` },
    });
    const at = (f: string): string => (fs.existsSync(path.join(root, f)) ? fs.readFileSync(path.join(root, f), 'utf8') : '');
    const plain = (s: string): string => s.split(sha).join('SHA');
    return { status: r.status, out: plain(`${r.stdout}${r.stderr}`), puts: plain(at('puts')).split('\n').filter(Boolean), record: at('recorded') !== '' };
  }

  it('merges that commit once, after the record', () => {
    const r = run();
    expect(r.puts).toEqual([`api -X PUT repos/${REPO}/pulls/12/merge -f merge_method=squash -f sha=SHA -f commit_title=Record: x (CUL-1) (#12)`]);
    expect(r).toMatchObject({ status: 0, record: true });
    expect(r.out).toContain('MERGED: #12 at SHA');
  });
  it.each<[string, Options, number]>([
    ['held', { check: 'merge-check: claude/mine @ HEAD on origin/main @ 1234567 (1 ahead)\nself-merge: held\n  held      a guard\nMERGE CHECK: REVIEW\n', exit: 2 }, 1],
    ['a check that says nothing', { check: '', exit: 3 }, 1],
    ['a check that reads clean and exits otherwise', { exit: 3 }, 1],
    ['a refused record', { record: 1 }, 1],
    ['an unread record', { record: 3 }, 3],
    ['a draft again by the last read', { second: { draft: true } }, 1],
    ['a head that moved while the gate ran', { second: { head: { ...PULL.head, sha: 'c'.repeat(40) } } }, 1],
    ['another origin', { origin: 'https://github.com/evil/project-nyx' }, 3],
  ])('sends GitHub nothing: %s', (_n, o, status) => {
    const r = run(o);
    expect(r.puts).toEqual([]);
    expect(r.status).toBe(status);
    expect(r.out).toContain('NOT MERGED:');
  });
});
