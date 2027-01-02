import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { createFixtureRoot, removeFixtureRoot, writeFixture } from '../../guards/fixtureRoot';
import { type Checked, readCheck } from './mergeAsk';
import { gateHolds, notOurs, readCall, REPO } from './mergeOwn';

const SHA = 'a'.repeat(40);
const MAIN = '1234567'.padEnd(40, '0');
const ME = 'session_01Me';
const BODY = `What\n\nhttps://claude.ai/code/session_01Other\n\n🤖 Generated\n\nhttps://claude.ai/code/${ME}\n\nMerged by: x`;
const PULL = {
  title: 'Record: x (CUL-1)', body: BODY, state: 'open', merged: false, draft: false as boolean | undefined, mergeable: true as boolean | null,
  base: { ref: 'main' }, head: { sha: SHA, ref: 'claude/mine', repo: { full_name: REPO } }, merge_commit_sha: null,
};
const AT = { branch: 'claude/mine', head: SHA, clean: true, session: ME as string | undefined };
const CLEAN = 'merge-check: claude/mine @ HEAD on origin/main @ 1234567 (1 ahead)\nself-merge: open\nMERGE CHECK: CLEAN\n';
const HELD = 'merge-check: claude/mine @ HEAD on origin/main @ 1234567 (1 ahead)\nself-merge: held\n  held      a guard\nMERGE CHECK: REVIEW\n';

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
    ['another branch', PULL, { ...AT, branch: 'claude/other' }, /its branch is claude\/mine/],
    ['a detached head', PULL, { ...AT, branch: '' }, /no branch/],
    ["another session's, checked out here", { ...PULL, body: BODY.replace(ME, 'session_01Third') }, AT, /signed by session_01Third/],
    ['signed by nobody', { ...PULL, body: null }, AT, /signed by no session/],
    ['a session with no id', PULL, { ...AT, session: undefined }, /has no id/],
    ['a head not pushed', PULL, { ...AT, head: 'b'.repeat(40) }, /not at bbbbbbb/],
    ['uncommitted work', PULL, { ...AT, clean: false }, /in no commit/],
  ] as const)('is not: %s', (_n, pull, at, why) => {
    const got = notOurs(pull, at);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatch(why);
  });
});

describe('what the gate says', () => {
  const text = CLEAN.replace('HEAD', SHA.slice(0, 7));
  const CHECK = readCheck(text) as Checked;
  it('opens on CLEAN and open, at this commit, on the main GitHub has', () => expect(gateHolds(text, CHECK, SHA, MAIN)).toEqual([]));
  it.each<[string, Checked | string, RegExp]>([
    ['held', { ...CHECK, held: true, open: false, why: ['held: a guard'] }, /a guard/],
    ['not said to be open', { ...CHECK, open: false }, /never said/],
    ['REVIEW', { ...CHECK, verdict: 'REVIEW' }, /REVIEW/],
    ['CONFLICT', { ...CHECK, verdict: 'CONFLICT' }, /CONFLICT/],
    ['another commit', { ...CHECK, head: 'bbbbbbb' }, /bbbbbbb/],
    ['no finished run', 'it is no finished run of merge-check.sh', /no finished run/],
  ])('holds: %s', (_n, check, why) => expect(gateHolds(text, check, SHA, MAIN).join('\n')).toMatch(why));
  it('holds on a main that is not the one GitHub has, and on one it never named', () => {
    expect(gateHolds(text, CHECK, SHA, 'f'.repeat(40)).join()).toMatch(/GitHub's main is fffffff/);
    expect(gateHolds('', CHECK, SHA, MAIN).join()).toMatch(/no main it named/);
  });
});

describe('the call', () => {
  it('reads the one form', () => expect(readCall(['12', '--plan', '/p', '--labels', 'none'])).toEqual({ pr: 12, plan: '/p', labels: 'none' }));
  it.each(['', '12', '0 --plan /p --labels none', '12 --labels none --plan /p', '12 --plan /p --labels none --repo x/y'])('refuses "%s"', (argv) => {
    expect(typeof readCall(argv.split(' ').filter(Boolean))).toBe('string');
  });
});

// The shell, with the gate's two scripts and `gh` stubbed: what each is asked, what reaches
// GitHub, and when.
type Options = { check?: string; exit?: number; record?: number; pulls?: Record<string, unknown>[]; main?: string; put?: string; replace?: boolean; graft?: boolean; attributes?: string; linked?: boolean; threshold?: boolean; hides?: 'ignored' | 'unseen' | 'user' | 'config'; edit?: [string, string] };
type Ran = { status: number | null; out: string; puts: string[]; checked: string; recorded: string; left: string[] };

describe('the command', () => {
  const roots: string[] = [];
  afterAll(() => roots.forEach((r) => removeFixtureRoot(r)));

  function run(o: Options = {}): Ran {
    const root = fs.realpathSync(createFixtureRoot('cul3718-own'));
    roots.push(root);
    const repo = path.join(root, 'repo');
    const git = (...a: string[]): string => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    for (const f of ['mergeOwn-cli.ts', 'mergeOwn.ts', 'mergeAsk.ts', 'pull.ts']) {
      let text = fs.readFileSync(path.join(__dirname, f), 'utf8');
      if (o.edit && f === 'mergeOwn-cli.ts') {
        expect(text.split(o.edit[0])).toHaveLength(2);
        text = text.replace(o.edit[0], () => o.edit?.[1] ?? '');
      }
      writeFixture(root, `repo/scripts/steward/${f}`, text);
    }
    const bin = (f: string, sh: string): void => {
      writeFixture(root, f, `#!/bin/sh\n${sh}\n`);
      fs.chmodSync(path.join(root, f), 0o755);
    };
    bin('repo/scripts/steward/merge-check.sh', `echo "$@" > ${root}/checked; git show HEAD:what >> ${root}/checked; git rev-list --count HEAD >> ${root}/checked 2>&1; git check-attr diff -- what >> ${root}/checked; git config --type=int core.bigFileThreshold >> ${root}/checked; cat ${root}/check.txt; exit ${o.exit ?? 0}`);
    bin('repo/scripts/steward/mergeAsk-cli.ts', `echo "$@" > ${root}/recorded; exit ${o.record ?? 0}`);
    writeFixture(root, 'repo/what', 'the real change\n');
    if (o.hides === 'unseen') writeFixture(root, 'repo/.gitattributes', '*.png binary\n');
    git('init', '-q', '-b', 'claude/mine');
    git('add', '-A');
    git('commit', '-qm', 'x');
    const sha = git('rev-parse', 'HEAD');
    if (o.replace) {
      writeFixture(root, 'repo/what', 'a harmless one\n');
      git('commit', '-qam', 'decoy');
      const decoy = git('rev-parse', 'HEAD');
      git('reset', '-q', '--hard', sha);
      git('replace', sha, decoy);
    }
    if (o.graft) writeFixture(root, 'repo/.git/info/grafts', `${sha} ${git('commit-tree', `${sha}^{tree}`, '-m', 'made up')}\n`);
    if (o.attributes !== undefined) writeFixture(root, 'repo/.git/info/attributes', o.attributes);
    if (o.threshold) git('config', 'core.bigFileThreshold', '1');
    if (o.linked) fs.symlinkSync('/proc/version', path.join(repo, '.git', 'info', 'attributes'));
    // Each place outside the commit that git takes attributes from, with the tree still clean.
    const hide = '* -diff\n';
    if (o.hides === 'ignored') {
      writeFixture(root, 'repo/.git/info/exclude', '.gitattributes\n');
      writeFixture(root, 'repo/.gitattributes', hide);
    }
    if (o.hides === 'unseen') {
      git('update-index', '--skip-worktree', '.gitattributes');
      writeFixture(root, 'repo/.gitattributes', hide);
    }
    if (o.hides === 'user') writeFixture(root, 'xdg/git/attributes', hide);
    if (o.hides === 'config') {
      writeFixture(root, 'mine', hide);
      git('config', 'core.attributesFile', path.join(root, 'mine'));
    }
    if (o.hides && o.hides !== 'user') expect([git('status', '--porcelain'), git('check-attr', 'diff', '--', 'what')]).toEqual(['', 'what: diff: unset']);
    // The nth read of the PR answers the nth of these, and the last one after that.
    const pulls = (o.pulls ?? [{}]).map((p) => ({ ...PULL, number: 12, head: { ...PULL.head, sha }, ...p }));
    pulls.forEach((p, i) => writeFixture(root, `pull${i}.json`, JSON.stringify(p)));
    writeFixture(root, 'check.txt', (o.check ?? CLEAN).replace('HEAD', sha.slice(0, 7)));
    bin('bin/gh', `case "$*" in
*"-X PUT"*) echo "$@" >> ${root}/puts; ${o.put ?? `echo '{"merged":true}'`};;
*git/ref/heads/main*) echo ${o.main ?? MAIN};;
*) n=$(cat ${root}/n 2>/dev/null || echo 0); [ -f ${root}/pull$n.json ] || n=${pulls.length - 1}; echo $((n + 1)) > ${root}/n; cat ${root}/pull$n.json;; esac`);
    fs.mkdirSync(path.join(root, 'tmp'));
    const r = spawnSync('node', ['--experimental-strip-types', '--no-warnings', 'scripts/steward/mergeOwn-cli.ts', '12', '--plan', '/p.md', '--labels', 'Live harm,Gate: clinical'], {
      cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}`, TMPDIR: path.join(root, 'tmp'), XDG_CONFIG_HOME: path.join(root, 'xdg'), CLAUDE_CODE_REMOTE_SESSION_ID: ME.replace('session_', 'cse_') },
    });
    const plain = (s: string): string => s.split(sha).join('SHA').replace(/\/\S*\/merge-own-\w+/g, 'TMP');
    const at = (f: string): string => (fs.existsSync(path.join(root, f)) ? plain(fs.readFileSync(path.join(root, f), 'utf8')) : '');
    return { status: r.status, out: plain(`${r.stdout}${r.stderr}`), puts: at('puts').split('\n').filter(Boolean), checked: at('checked'), recorded: at('recorded'), left: fs.readdirSync(path.join(root, 'tmp')).filter((f) => f.startsWith('merge-own-')) };
  }

  const PUT = `api -X PUT repos/${REPO}/pulls/12/merge -f merge_method=squash -f sha=SHA -f commit_title=Record: x (CUL-1) (#12)`;
  const ASKED = '--verify --all --pr 12 --plan /p.md --labels Live harm,Gate: clinical\nthe real change\n1\nwhat: diff: unspecified\n536870912\n';
  const RECORDED = `record 12=TMP/check.txt --gate --repo ${REPO}\n`;
  const good = (r: Ran): boolean => r.status === 0 && r.puts.join() === PUT && r.checked === ASKED && r.recorded === RECORDED;

  it('asks the whole gate, writes the record, and merges that commit once', () => {
    const r = run();
    expect(r).toMatchObject({ status: 0, puts: [PUT], checked: ASKED, recorded: RECORDED, left: [] });
    expect(r.out).toContain('MERGED: #12 at SHA');
  });
  it('waits for GitHub to work out whether it is mergeable', () => {
    expect(good(run({ pulls: [{ mergeable: null }, {}] }))).toBe(true);
  });
  it('shows the gate the commit GitHub merges, past a replace ref', () => {
    expect(run({ replace: true }).checked).toBe(ASKED);
  });
  it('shows the gate the history GitHub merges, past a graft', () => {
    expect(run({ graft: true }).checked).toBe(ASKED);
  });
  it.each(['ignored', 'unseen', 'user', 'config'] as const)('reads attributes from the commit alone: %s', (hides) => {
    expect(good(run({ hides }))).toBe(true);
  });
  it('reads every file as lines, whatever size the clone calls big', () => {
    expect(good(run({ threshold: true }))).toBe(true);
  });
  it('runs where the private attributes file is there and empty', () => {
    expect(good(run({ attributes: '' }))).toBe(true);
  });
  it('says it merged when only the answer was lost', () => {
    const r = run({ put: 'exit 1', pulls: [{}, {}, { merged: true, state: 'closed' }] });
    expect(r.status).toBe(0);
    expect(r.out).toContain('MERGED:');
  });
  it('says GitHub refused when it did', () => {
    const r = run({ put: 'echo moved; exit 1' });
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/GitHub refused.*: moved/);
  });
  it('does not claim a merge of another commit', () => {
    const r = run({ put: 'exit 1', pulls: [{}, {}, { merged: true, head: { ...PULL.head, sha: 'd'.repeat(40) } }] });
    expect(r.status).toBe(1);
    expect(r.out).not.toContain('MERGED: #');
    expect(r.out).toContain('it merged at ddddddd, and not by this call');
  });
  it.each<[string, Options, number]>([
    ['held', { check: HELD, exit: 2 }, 1],
    ['a check that says nothing', { check: '', exit: 3 }, 1],
    ['a check that reads clean and exits otherwise', { exit: 3 }, 1],
    ['a main that is not GitHub\'s', { main: 'f'.repeat(40) }, 1],
    ['a refused record', { record: 1 }, 1],
    ['an unread record', { record: 3 }, 3],
    ["another session's PR", { pulls: [{ body: '' }] }, 1],
    ...(fs.existsSync('/proc/version') ? [['private attributes whose size reads 0', { linked: true }, 1] as [string, Options, number]] : []),
    ['private attributes that hide a diff', { attributes: '* -diff\n' }, 1],
    ['a draft again by the last read', { pulls: [{}, { draft: true }] }, 1],
    ['a head that moved while the gate ran', { pulls: [{}, { head: { ...PULL.head, sha: 'c'.repeat(40) } }] }, 1],
  ])('sends GitHub nothing: %s', (_n, o, status) => {
    const r = run(o);
    expect(r).toMatchObject({ puts: [], status, left: [] });
    expect(r.out).toContain('NOT MERGED:');
  });

  // C-18: each thing the gate is asked, broken in a copy of the script.
  it.each<[string, string, string, Options?]>([
    ['no --verify', "'--verify', ", ''],
    ['no --all', "'--all', ", ''],
    ['another PR checked', "'--pr', String(pr)", "'--pr', '1'"],
    ['no plan', "'--plan', plan, ", ''],
    ['no labels', "'--labels', labels", "'--labels', 'none'"],
    ['no --gate', "'--gate', ", ''],
    ['no pinned sha', "`sha=${sha}`", "'sha='"],
    ['replace refs seen', "process.env.GIT_NO_REPLACE_OBJECTS = '1';", '', { replace: true }],
    ['grafts seen', "process.env.GIT_GRAFT_FILE = '/dev/null';", '', { graft: true }],
    ['attributes read from the tree', 'process.env.GIT_ATTR_SOURCE = sha;', '', { hides: 'ignored' }],
    ['an edit git is told not to see', 'process.env.GIT_ATTR_SOURCE = sha;', '', { hides: 'unseen' }],
    ["the user's attributes read", "set('core.attributesFile', '/dev/null');", '', { hides: 'user' }],
    ["the config's attributes read", "set('core.attributesFile', '/dev/null');", '', { hides: 'config' }],
    ['the graft advice printed', "set('advice.graftFileDeprecated', 'false');", ''],
    ["the clone's own size read", "set('core.bigFileThreshold', '512m');", '', { threshold: true }],
    ['private attributes ignored', 'if (fs.existsSync(attributes) && ', 'if (false && ', { attributes: '* -diff\n' }],
    ['the second read dropped', 'const { title } = ours(sha);', "const title = 'Record: x (CUL-1)';", { pulls: [{}, { draft: true }] }],
    ['the holds ignored', 'if (holds.length) stop(1, holds);', '', { check: HELD, exit: 2 }],
    ['the exit ignored', 'if (check.status !== 0 && !holds.length)', 'if (false)', { exit: 3 }],
    ['the record ignored', 'if (record.status !== 0) stop', 'if (false) stop', { record: 1 }],
  ])('mutant dies: %s', (_n, from, to, o = {}) => {
    const [was, is] = [run(o), run({ ...o, edit: [from, to] })];
    expect(is.out).not.toMatch(/SyntaxError|ReferenceError/);
    expect([is.puts, is.checked, is.recorded]).not.toEqual([was.puts, was.checked, was.recorded]);
  });
});
