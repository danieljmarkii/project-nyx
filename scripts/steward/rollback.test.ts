// The pure rules behind a rollback (CUL-2885). The I/O half is driven end to end against
// fixture repositories in guards/mergeCheck.test.ts § rollback.

import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { deployVerdict, digestLine, issueWrites, LEDGER, ledgerAddsOne, ledgerProblems, namedIssues, NO_RUN_MINUTES, protection, proseOf, refusal, reopensFloor, reopensLine, reopensProblem, revertedShas, withoutIssues, writeLines, type Commit, type Run } from './rollback.ts';

const SHA = 'a'.repeat(40);
const LATER = 'b'.repeat(40);

const commit = (over: Partial<Commit> = {}): Commit => ({
  sha: SHA,
  subject: 'Change (#41)',
  body: '',
  parents: 1,
  files: ['lib/shared.ts'],
  revertTree: 't1',
  mainTree: 't2',
  laterMigrations: [],
  ...over,
});

describe('refusal', () => {
  it('a clean revert of a squash commit with no migration may roll back', () => {
    expect(refusal(commit())).toBeNull();
  });

  it('a migration, a conflicting later merge, a merge commit or nothing left to revert goes to the PM', () => {
    expect(refusal(commit({ files: ['lib/a.ts', 'supabase/migrations/090_x.sql'] }))).toMatch(/carried a migration \(supabase\/migrations\/090_x\.sql\)/);
    expect(refusal(commit({ revertTree: null }))).toMatch(/a later merge touched the same lines/);
    expect(refusal(commit({ parents: 2 }))).toMatch(/not a squash commit/);
    expect(refusal(commit({ revertTree: 't2' }))).toMatch(/already rolled back/);
  });

  it('any SQL file counts as a migration, its own or a later merge\'s', () => {
    expect(refusal(commit({ files: ['scripts/backfill/fix.sql'] }))).toMatch(/carried a migration/);
    expect(refusal(commit({ laterMigrations: ['supabase/migrations/091_drop.sql'] }))).toMatch(/a later merge carried a migration \(supabase\/migrations\/091_drop\.sql\)/);
  });

  it('a rollback or a revert is never undone without the PM', () => {
    expect(refusal(commit({ subject: 'Rollback #41: Change (#41) (#50)' }))).toMatch(/itself a rollback or a revert/);
    expect(refusal(commit({ subject: 'Revert "Change (#41)" (#50)' }))).toMatch(/itself a rollback or a revert/);
    expect(refusal(commit({ subject: 'Undo it (#50)', body: `x\n\nRollback-Of: ${SHA}` }))).toMatch(/itself a rollback or a revert/);
  });
});

describe('deployVerdict', () => {
  const at = new Date('2026-11-24T10:00:00Z');
  const mins = (n: number) => new Date(at.getTime() + n * 60_000);
  const run = (over: Run): Run => ({ head_sha: SHA, event: 'push', status: 'completed', conclusion: 'success', created_at: '2026-11-24T10:01:00Z', html_url: 'u', ...over });
  const v = (runs: Run[], now = mins(5), contains = (s: string) => s === LATER) => deployVerdict(runs, SHA, contains, at, now).verdict;

  it("the merge's own run decides: passed, failed or still going", () => {
    expect(v([run({})])).toBe('PASS');
    expect(v([run({ conclusion: 'failure' })])).toBe('FAIL');
    expect(v([run({ conclusion: 'timed_out' })])).toBe('FAIL');
    expect(v([run({ status: 'in_progress', conclusion: null })])).toBe('WAIT');
  });

  it('a run replaced while queued is covered by the later run that holds the merge, never by an unrelated one', () => {
    const cancelled = run({ conclusion: 'cancelled' });
    expect(v([cancelled, run({ head_sha: LATER })])).toBe('PASS');
    expect(v([cancelled, run({ head_sha: LATER, conclusion: 'failure' })])).toBe('FAIL');
    expect(v([cancelled, run({ head_sha: 'c'.repeat(40) })])).toBe('WAIT');
  });

  it('only push runs count: a manual run is someone else deploying', () => {
    expect(v([run({ event: 'workflow_dispatch' })])).toBe('WAIT');
  });

  it('a check that cannot run counts as a failure once the window has passed', () => {
    expect(v([], mins(NO_RUN_MINUTES - 1))).toBe('WAIT');
    expect(v([], mins(NO_RUN_MINUTES))).toBe('FAIL');
    expect(v([run({ conclusion: 'cancelled' })], mins(NO_RUN_MINUTES))).toBe('FAIL');
  });
});

describe('the ledger', () => {
  const entry = { pr: 41, sha: SHA, subject: 'Change (#41)', files: ['lib/shared.ts'], why: 'deploy check failed', date: '2026-11-24', reopens: 0 };

  it('accepts a full entry and prints the digest line', () => {
    expect(ledgerProblems({ rollbacks: [entry] })).toEqual([]);
    expect(digestLine(entry)).toBe('rollback · #41 Change (#41) · deploy check failed · 2026-11-24');
  });

  it('refuses a missing list or an entry without a reason', () => {
    expect(ledgerProblems({})).toHaveLength(1);
    expect(ledgerProblems({ rollbacks: [{ ...entry, why: ' ' }] })).toHaveLength(1);
    expect(ledgerProblems({ rollbacks: [{ ...entry, sha: 'abc' }] })).toHaveLength(1);
  });

  it('refuses an entry that does not record its reopens (CUL-2914)', () => {
    const { reopens: _dropped, ...without } = entry;
    expect(ledgerProblems({ rollbacks: [without] })).toHaveLength(1);
    expect(ledgerProblems({ rollbacks: [{ ...entry, reopens: -1 }] })).toHaveLength(1);
    expect(ledgerProblems({ rollbacks: [{ ...entry, reopens: 1.5 }] })).toHaveLength(1);
    expect(ledgerProblems({ rollbacks: [{ ...entry, reopens: 2 }] })).toEqual([]);
  });

  it("a landing adds exactly one entry, for its own rollback, and keeps main's", () => {
    const base = { rollbacks: [{ ...entry, pr: 7, sha: LATER }] };
    expect(ledgerAddsOne(base, { rollbacks: [...base.rollbacks, entry] }, SHA)).toBeNull();
    expect(ledgerAddsOne(base, base, SHA)).toMatch(/gains 0 entries/);
    expect(ledgerAddsOne(base, { rollbacks: [...base.rollbacks, entry, entry] }, SHA)).toMatch(/gains 2 entries/);
    expect(ledgerAddsOne(base, { rollbacks: [{ ...entry, pr: 8, sha: LATER }, entry] }, SHA)).toMatch(/rewrites main's entries/);
    expect(ledgerAddsOne(base, { rollbacks: [...base.rollbacks, { ...entry, sha: LATER }] }, SHA)).toMatch(/new entry names/);
    expect(ledgerAddsOne(base, undefined, SHA)).toMatch(/no `rollbacks` array/);
  });

  // The fixtures the self merge gate's tests read (CUL-2874): every rollback lands one.
  it("the repository's ledger is well formed", () => {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(__dirname, '../..', LEDGER), 'utf8'));
    expect(ledgerProblems(raw)).toEqual([]);
  });
});

// CUL-2910, ruled (c): a rollback of a PR the deny list would hold reopens its issues.
describe('a protected rollback reopens its issues (CUL-2910)', () => {
  it('reads every issue the reverted squash commit names, once each', () => {
    expect(namedIssues('Fix the read (CUL-77) (#41)', '* part one (CUL-77)\n* part two (cul-9)\n\nCo-Authored-By: x')).toEqual(['CUL-9', 'CUL-77']);
    expect(namedIssues('Docs (#42)', '')).toEqual([]);
    // The squash body is the commit list, not the PR body: the session's --issues joins it.
    expect(namedIssues('Docs (#42)', '* docs', ['CUL-2871'])).toEqual(['CUL-2871']);
    expect(namedIssues('x', 'branch claude/cul-77_fix')).toEqual(['CUL-77']);
  });

  it('leaves no issue token in what the rollback carries, so its merge closes nothing', () => {
    expect(withoutIssues('Fix the read (CUL-77) (#41)')).toBe('Fix the read (#41)');
    expect(withoutIssues('Two (CUL-77, CUL-78) (#41)')).toBe('Two (#41)');
    expect(withoutIssues('see CUL-77 and [CUL-78](https://linear.app/x/issue/CUL-78)')).not.toMatch(/CUL-\d/i);
    expect(withoutIssues('Keep (#41) and (a note)')).toBe('Keep (#41) and (a note)');
  });

  it('is protected exactly when the deny list would hold the reverted PR', () => {
    expect(protection(commit({ files: ['docs/notes.md'] }), [])).toEqual([]);
    expect(protection(commit({ files: ['lib/shared.ts'] }), []).join()).toMatch(/lib\/shared\.ts/);
    expect(protection(commit({ files: ['docs/notes.md'] }), ['Live harm']).join()).toMatch(/Live harm/);
    expect(protection(commit({ files: ['docs/notes.md'] }), ['Gate: clinical']).join()).toMatch(/Gate: clinical/);
    expect(protection(commit({ files: ['docs/notes.md'] }), ['Gate: privacy']).join()).toMatch(/Gate: privacy/);
    // Labels not read count as protected: unsure holds.
    expect(protection(commit({ files: ['docs/notes.md'] }), null).join()).toMatch(/labels were not passed/);
  });

  const base = { pr: 41, sha: SHA, subject: 'Fix the read (CUL-77) (#41)', why: 'deploy check failed', date: '2026-11-28' };

  it('reopens each named issue with Live harm and Waiting on PM and a comment naming the rollback', () => {
    const w = issueWrites({ ...base, issues: ['CUL-77', 'CUL-78'], reasons: ['a named issue is labelled Live harm'] });
    expect(w.map((x) => x.issue)).toEqual(['CUL-77', 'CUL-78']);
    for (const x of w) {
      expect(x.state).toBe('Todo');
      expect(x.addLabels).toEqual(['Live harm', 'Waiting on PM']);
      expect(x.comment).toMatch(/^\*\*Reopened by a rollback\*\* of #41 \(`aaaaaaa`, Fix the read \(#41\)\) on 2026-11-28: deploy check failed\./);
      expect(x.comment).toContain('Protected because: a named issue is labelled Live harm');
    }
  });

  it('a protected PR that names no issue files a new one, so nothing reverts unseen', () => {
    const w = issueWrites({ ...base, issues: [], reasons: ['lib/shared.ts: product code'] });
    expect(w).toHaveLength(1);
    expect(w[0].issue).toBeNull();
    expect(writeLines(w, 41).join('\n')).toMatch(/linear.sh issue create .*labels \["Live harm","Waiting on PM"\]/);
  });

  // CUL-2918, ruled (a): labels-only protection is unreadable, so every rollback reopens.
  it('a rollback the deny list would not hold reopens its issues too', () => {
    const w = issueWrites({ ...base, issues: ['CUL-77'], reasons: [] });
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ issue: 'CUL-77', state: 'Todo', addLabels: ['Live harm', 'Waiting on PM'] });
    expect(w[0].comment).toContain("Protected because: every rollback counts as protected, since its issues' labels live in Linear (CUL-2918)");
    expect(issueWrites({ ...base, issues: [], reasons: [] })).toHaveLength(1);
  });

  // CUL-2914: the writes are printed, so the landing checks the session SAID it made them.
  describe('a protected rollback lands only once its reopens are recorded (CUL-2914)', () => {
    it('every rollback owes at least one, and one per squash commit issue (CUL-2918)', () => {
      expect(reopensFloor([])).toBe(1);
      expect(reopensFloor(['CUL-77'])).toBe(1);
      expect(reopensFloor(['CUL-77', 'CUL-78'])).toBe(2);
    });

    it('an unprotected rollback needs no line', () => {
      expect(reopensProblem(0, 0, null)).toBeNull();
      expect(reopensProblem(0, 0, 'digest only')).toBeNull();
    });

    it('a protected rollback holds until its body says the same N', () => {
      expect(reopensLine(1)).toBe('reopens 1 issue');
      expect(reopensLine(2)).toBe('reopens 2 issues');
      expect(reopensProblem(1, 1, null)).toMatch(/PR body was not read from GitHub: its PR was not named \(merge-check.sh --pr <n>\)/);
      expect(reopensProblem(1, 1, null, '#9 could not be read (HTTP 404)')).toMatch(/not read from GitHub: #9 could not be read \(HTTP 404\)/);
      expect(reopensProblem(1, 1, 'rollback · #41 x')).toMatch(/no "reopens 1 issue" line/);
      expect(reopensProblem(2, 1, 'rollback · #41 x · reopens 1 issue')).toMatch(/says reopens 1 issue, but apply recorded reopens 2 issues/);
      expect(reopensProblem(1, 1, 'reopens 1 issue\nreopens 3 issues')).toMatch(/says reopens 1 issue, reopens 3 issues/);
      expect(reopensProblem(1, 1, 'rollback · #41 x · Reopens 1 issue')).toBeNull();
      expect(reopensProblem(2, 1, 'reopens 2 issues')).toBeNull();
      expect(reopensProblem(1, 1, 'noreopens 1 issue')).toMatch(/no "reopens 1 issue" line/);
      expect(reopensProblem(1, 1, 'reopens 12 issues')).toMatch(/says reopens 12 issues/);
    });

    // CUL-2925: the line is the session's claim, so only the prose a reader sees counts.
    it('the line counts only in prose, never in code, a quote or a comment', () => {
      const held = [
        '```\nreopens 1 issue\n```',
        '~~~md\nreopens 1 issue\n~~~',
        '````\n```\nreopens 1 issue\n````',
        '- item\n  ```\n  reopens 1 issue\n  ```',
        '```\nnever closed\nreopens 1 issue',
        '    reopens 1 issue',
        '\treopens 1 issue',
        'see `reopens 1 issue` here',
        'see ``a ` reopens 1 issue`` here',
        '> reopens 1 issue',
        '   > quoted\nreopens 1 issue',
        '<!-- reopens 1 issue -->',
        '<!--\nreopens 1 issue\n-->',
        '<!-- never closed\nreopens 1 issue',
        '<code>reopens 1 issue</code>',
        '<pre>\nreopens 1 issue\n</pre>',
        '<blockquote>reopens 1 issue</blockquote>',
        // Adversarial pass 1's breaks: hidden or non-rendered HTML and Markdown.
        '[x]: http://a "reopens 1 issue"',
        '[x]:\n  http://a\n  "reopens 1 issue"',
        '<!X reopens 1 issue>',
        '<?x reopens 1 issue ?>',
        '<![CDATA[reopens 1 issue]]>',
        '<script>\nreopens 1 issue\n</script>',
        '<style>reopens 1 issue</style>',
        '<a title="reopens 1 issue">x</a>',
        '<div hidden>\nreopens 1 issue\n</div>',
        'x <span hidden>reopens 1 issue</span>',
        '![reopens 1 issue](x.png)',
        '- > reopens 1 issue',
        '* > reopens 1 issue',
        '-\t> reopens 1 issue',
        '1. > reopens 1 issue',
        '<blockquote><blockquote>x</blockquote>reopens 1 issue</blockquote>',
        '<blockquote>\n<blockquote>\nx\n</blockquote>\nreopens 1 issue\n</blockquote>',
        'see `a\nreopens 1 issue` here',
        // The same across a blank line, where no line rule reaches.
        '<script>\n\nreopens 1 issue\n\n</script>',
        '<blockquote>\n<blockquote>\nx\n</blockquote>\n\nreopens 1 issue\n\n</blockquote>',
        '<?x\n\nreopens 1 issue\n\n?>',
        '<![CDATA[\n\nreopens 1 issue\n\n]]>',
        '<!X\n\nreopens 1 issue\n\n>',
        // Adversarial pass 2's breaks.
        'Digest <span title="\nreopens 1 issue\n">x</span>',
        '<a title="x\nreopens 1 issue\ny" href="#">x</a>',
        'See [digest](https://example.com "reopens 1 issue").',
        'See [digest][d] · reopens 1 issue',
        'Digest\n\n \treopens 1 issue',
        '  \treopens 1 issue',
        '```\nx\n```js\nreopens 1 issue\n```',
        '`start\nreopens 1 issue\nend <b>x</b>`',
        '<div hidden>\n\nreopens 1 issue\n\n</div>',
        '<div hidden>\n\nreopens 1 issue',
        '~~reopens 1 issue~~',
        '~~struck\nreopens 1 issue~~',
        '[^1]: reopens 1 issue',
        // An image by its name alone, and a stray `<` no tag closes.
        '![reopens 1 issue]\n\n[reopens 1 issue]: x.png',
        'a < b · reopens 1 issue',
      ];
      for (const body of held) {
        expect([body, reopensProblem(1, 1, body)]).toEqual([body, expect.stringMatching(/no "reopens 1 issue" line in its prose/)]);
      }
      // Prose still counts: after a closed fence, after a quote's blank line, in a list.
      for (const body of ['```\ncode\n```\nreopens 1 issue', '> quoted\n\nreopens 1 issue', '- reopens 1 issue', 'digest · reopens 1 issue', '<!-- x -->reopens 1 issue', 'a `x` b · reopens 1 issue']) {
        expect([body, reopensProblem(1, 1, body)]).toEqual([body, null]);
      }
      // A coded count beside a prose one is not read as a second claim.
      expect(reopensProblem(1, 1, 'reopens 1 issue\n```\nreopens 3 issues\n```')).toBeNull();
      expect(proseOf('a\r\n```\r\nb\r\n```\r\nc')).toBe('a\nc');
    });

    it('a ledger line that counts below what the reverted PR proves is refused', () => {
      expect(reopensProblem(0, 1, 'reopens 0 issues')).toMatch(/records 0 reopens, but the reverted PR is protected and owes at least 1/);
      expect(reopensProblem(1, 2, 'reopens 1 issue')).toMatch(/owes at least 2/);
    });
  });

  // The Done-when fixture: `apply` end to end against a throwaway repository with an origin.
  describe('apply against a fixture repository', () => {
    const CLI = path.join(__dirname, 'rollback-cli.ts');
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
    const g = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
    const put = (dir: string, files: Record<string, string>) => {
      for (const [f, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.writeFileSync(path.join(dir, f), body);
      }
    };
    let work = '';
    let tmp = '';

    beforeAll(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-2910-'));
      const origin = path.join(tmp, 'origin.git');
      const main = path.join(tmp, 'main');
      g(tmp, ['init', '--quiet', '--bare', '-b', 'main', origin]);
      g(tmp, ['clone', '--quiet', origin, main]);
      const land = (files: Record<string, string>, msg: string) => {
        put(main, files);
        g(main, ['add', '-A']);
        g(main, ['commit', '--quiet', '-m', msg]);
      };
      land({ 'lib/shared.ts': 'export const a = 1;\n', 'docs/notes.md': 'one\n', [LEDGER]: '{\n  "rollbacks": []\n}\n' }, 'Start (#40)');
      land({ 'lib/shared.ts': 'export const a = 2;\n' }, 'Fix the read (CUL-77) (#41)\n\n* Fix the read (CUL-77)');
      land({ 'docs/notes.md': 'two\n' }, 'Notes (CUL-78) (#42)');
      g(main, ['push', '--quiet', 'origin', 'main']);
      work = path.join(tmp, 'work');
      g(tmp, ['clone', '--quiet', origin, work]);
    });
    afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const run = (args: string[], branch = 'rb') => {
      g(work, ['checkout', '--quiet', '-B', branch, 'origin/main']);
      try {
        return { code: 0, out: execFileSync('node', ['--experimental-strip-types', '--no-warnings', CLI, ...args], { cwd: work, env, encoding: 'utf8', stdio: 'pipe' }) };
      } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { code: err.status ?? -1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const apply = (pr: number, labels: string, issues = 'none') =>
      run(['apply', String(pr), '--why', 'deploy check failed (CUL-90)', '--issues', issues, '--labels', labels]).out;

    it('a rollback of a protected PR prints the reopen of its issue, and names no issue itself', () => {
      const out = apply(41, 'Gate: clinical');
      expect(out).toContain('REQUIRED before the rollback merges');
      expect(out).toContain('linear.sh issue update CUL-77: state Todo, add-label ["Live harm","Waiting on PM"]');
      expect(out).toMatch(/linear.sh comment CUL-77: \*\*Reopened by a rollback\*\* of #41 .*Protected because: lib\/shared\.ts: .*a named issue is labelled Gate: clinical/);
      expect(out).toMatch(/^digest: rollback · #41 Fix the read \(#41\) · deploy check failed · /m);
      expect(g(work, ['log', '-1', '--format=%B'])).not.toMatch(/CUL-\d/i);
      expect(fs.readFileSync(path.join(work, LEDGER), 'utf8')).not.toMatch(/CUL-\d/i);
      // The count owed rides in the ledger line, and the print names the line to add (CUL-2914).
      expect(JSON.parse(fs.readFileSync(path.join(work, LEDGER), 'utf8')).rollbacks.at(-1).reopens).toBe(1);
      expect(out).toContain('put "reopens 1 issue" beside the digest line');
    });

    it('a rollback of a PR the deny list would not hold still prints its writes (CUL-2918)', () => {
      const out = apply(42, 'none');
      expect(out).toContain('REQUIRED before the rollback merges');
      expect(out).toContain('linear.sh issue update CUL-78: state Todo, add-label ["Live harm","Waiting on PM"]');
      expect(out).toContain('every rollback counts as protected');
      expect(JSON.parse(fs.readFileSync(path.join(work, LEDGER), 'utf8')).rollbacks.at(-1).reopens).toBe(1);
    });

    it('the same unprotected PR with a Live harm issue, or labels unread, is protected', () => {
      expect(apply(42, 'Live harm')).toContain('linear.sh issue update CUL-78: state Todo, add-label ["Live harm","Waiting on PM"]');
      expect(apply(42, 'Area: Copy;Live harm')).toContain('linear.sh issue update CUL-78');
      expect(run(['apply', '42', '--why', 'x', '--issues', 'none']).out).toMatch(/linear.sh issue update CUL-78[^]*labels were not passed/);
      g(work, ['checkout', '--quiet', '-B', 'rb-42b', 'origin/main']);
      const unread = run(['apply', '42', '--why', 'x']).out;
      expect(unread).toContain('linear.sh issue update CUL-78');
      expect(unread).toContain("first read #42's PR title, body and head branch on GitHub");
      expect(unread).toMatch(/Protected because: .*--issues/);
      // Adversarial pass 2: an entry that is no issue id makes the list unread, not full.
      const wrong = apply(42, 'none', '1606,CUL 1700');
      expect(wrong).toContain("first read #42's PR title, body and head branch on GitHub");
      expect(wrong).toContain('linear.sh issue update CUL-78');
    });

    it("an issue named only in the PR body is reopened too (adversarial pass 1: #1606's shape)", () => {
      const out = apply(41, 'Gate: clinical', 'CUL-2871;CUL-77');
      expect(out).toContain('linear.sh issue update CUL-77: state Todo');
      expect(out).toContain('linear.sh issue update CUL-2871: state Todo, add-label ["Live harm","Waiting on PM"]');
      expect(out).not.toContain('first read');
      expect(JSON.parse(fs.readFileSync(path.join(work, LEDGER), 'utf8')).rollbacks.at(-1).reopens).toBe(2);
      expect(out).toContain('put "reopens 2 issues"');
    });

    it('refuses a branch whose name would close the reopened issue', () => {
      const r = run(['apply', '41', '--why', 'x', '--issues', 'none', '--labels', 'none'], 'claude/rollback-cul-77');
      expect(r.code).toBe(3);
      expect(r.out).toContain('names an issue');
      expect(g(work, ['log', '-1', '--format=%s'])).toBe('Notes (CUL-78) (#42)');
    });

    it('check prints the one issue list, and a subject that names none', () => {
      const out = run(['check', '41']).out;
      expect(out).toMatch(/^ROLLBACK [0-9a-f]{40} #41 Fix the read \(#41\)$/m);
      expect(out).toContain('issues: CUL-77 (');
    });
  });
});

describe('a hand made revert is held as a rollback (CUL-2918)', () => {
  it("finds git's own revert line, full or short, indented by a squash merge", () => {
    expect(revertedShas([{ message: `Revert "Notes (#48)"\n\nThis reverts commit ${SHA}.\n` }])).toEqual([SHA]);
    expect(revertedShas([{ message: 'Revert "x"\n\nThis reverts commit ABCDEF1.\n' }])).toEqual(['abcdef1']);
    expect(revertedShas([{ message: `Squashed commit of the following:\n\n    Revert "x"\n\n    This reverts commit ${SHA}.\n` }])).toEqual([SHA]);
    expect(revertedShas([{ message: `x\r\n\r\nThis reverts commit ${SHA}.\r\n` }])).toEqual([SHA]);
  });

  it("a trailer excuses nothing here: apply's own revert is proven by the landing", () => {
    expect(revertedShas([{ message: `Rollback #41: x\n\nThis reverts commit ${SHA}.\nwhy\n\nRollback-Of: ${SHA}` }])).toEqual([SHA]);
    expect(revertedShas([{ message: `x\n\nThis reverts commit ${SHA}.\nThis reverts commit ${LATER}.` }, { message: `This reverts commit ${LATER}.` }])).toEqual([SHA, LATER]);
  });

  it('a message that only mentions a revert mid line is none', () => {
    expect(revertedShas([{ message: `fix: as in "This reverts commit ${SHA}" upstream` }, { message: '' }])).toEqual([]);
  });
});
