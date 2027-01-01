// One ask for a merge, and who said the word (CUL-3230). The rule by itself, then the command end
// to end against a `gh` that answers from files. Mutation proof: scripts/steward/mergeAsk-mutants.ts.

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { REQUIRED_CHECKS, SIM_CHECK } from './checks.ts';
import { LATE, askCode, beforeAsking, type Checked, readCheck, readWord, recordLine, renderAsk, shortReasons, whoMerged, withRecord } from './mergeAsk.ts';
import { selfMerge, type SelfMergeInput } from './selfMerge.ts';

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334';
const NEXT = 'b1b2c3d4e5f60718293a4b5c6d7e8f9001122334';
const GUARD = 'guards/x.test.ts: a guard test: it is over privacy';

/** What merge-check.sh prints, as far as this reads it. */
const printed = (held: string[], o: { at?: string; lines?: string[]; verdict?: string } = {}) =>
  [
    `merge-check: claude/x @ ${(o.at ?? SHA).slice(0, 7)} on origin/main @ 1797ede (3 ahead, 0 behind)`,
    'main: clean (lands 3 files)',
    ...(o.lines ?? []),
    held.length ? 'self-merge: held' : 'self-merge: open',
    ...held.map((h) => `  held      ${h}`),
    `MERGE CHECK: ${o.verdict ?? (held.length ? 'REVIEW' : 'CLEAN')}`,
    '',
  ].join('\n');
const check = (...a: Parameters<typeof printed>) => readCheck(printed(...a)) as Checked;

describe('what the merge check printed', () => {
  it('is its commit, its reasons and what it deploys', () => {
    const lines = ["production: landing it is a production write; a self-merge waits for the PM's typed merge", '  deploys   generate-report (shipping code changed)', '  edits     scripts/steward/pull.ts'];
    expect(check([GUARD], { lines })).toEqual({ head: 'a1b2c3d', held: true, open: false, verdict: 'REVIEW', why: ['deploys: generate-report (shipping code changed)', 'edits: scripts/steward/pull.ts', `held: ${GUARD}`] });
    expect(check([])).toEqual({ head: 'a1b2c3d', held: false, open: true, verdict: 'CLEAN', why: [] });
    // A conflict prints no self merge line, and a rollback says it another way.
    const none = printed([]).replace('self-merge: open\n', '');
    expect(readCheck(none)).toMatchObject({ held: false, open: false });
    expect(readCheck(none.replace('main: clean', 'production: a rollback of #7 (abc1234) restores code main held; its deploy needs no typed word (CUL-2885)\nmain: clean'))).toMatchObject({ open: true });
  });

  it('a rollback that edits the gate prints no self merge line, and is held', () => {
    const out = printed([]).replace('self-merge: open', "production: landing it is a production write; a self-merge waits for the PM's typed merge\n  edits     scripts/steward/pull.ts");
    expect(readCheck(out)).toMatchObject({ held: true, why: ['edits: scripts/steward/pull.ts'] });
  });

  it.each([
    ['nothing', ''],
    ['a run that never ended', printed([GUARD]).replace(/MERGE CHECK.*/, '')],
    ['a list cut short', printed([GUARD]).replace('MERGE CHECK', '  (+4 more; --all lists them)\nMERGE CHECK')],
    ['a hold with no reason', printed([]).replace('self-merge: open', 'self-merge: held')],
  ])('%s is not read', (_n, out) => {
    expect(typeof readCheck(out)).toBe('string');
  });
});

describe('what is put right before anybody is asked', () => {
  // The reasons come from the gate itself, so its wording cannot drift from what is read here.
  const gate = (o: Partial<Parameters<typeof selfMerge>[0]>) =>
    selfMerge({ files: ['lib/a.ts'], deploys: [], labels: [], plan: '**Files.** `lib/a.ts`\n\n**Reviews.** `code-reviewer`', body: 'b', afterReview: { abc1234: [] }, ...o }).reasons;

  it.each([
    ['a review nobody ran', { body: 'b' }, 'run that review'],
    ['a verdict line in another form', { body: 'Review: code-reviewer PASS' }, 'write it in the form'],
    ['a failed review with a pass left', { body: 'Review: code-reviewer · FAIL · at abc1234 · pass 1 of 2' }, 'run the pass it has left'],
    ['one that planned a single pass', { body: 'Review: code-reviewer · BROKEN · at abc1234 · pass 1 of 1' }, 'run the pass it has left'],
    ['one of three', { body: 'Review: code-reviewer · FAIL · at abc1234 · pass 2 of 3' }, 'run the pass it has left'],
    ['a review of an earlier commit', { body: 'Review: code-reviewer · PASS · at abc1234 · pass 1 of 1', afterReview: { abc1234: ['lib/a.ts', 'docs/sessions/x.md'] } }, 'have it read this commit'],
    ['a review at a commit nobody here holds', { body: 'Review: code-reviewer · PASS · at abc1234 · pass 1 of 1', afterReview: { abc1234: 'is not a commit this clone holds, or is ambiguous' } }, 'fetch the branch'],
    ['no plan passed', { plan: null }, '--plan'],
    ['no body read', { body: null }, '--pr'],
  ])('%s', (_n, o, says) => {
    const first = beforeAsking(check(gate(o)));
    expect(first.join('\n')).toContain(says);
  });

  // Eleven of December's merges came from sessions that posted none (the replay in the PR).
  it('with no plan on its issue there is none to pass, and every other step still comes first', () => {
    const c = check(gate({ plan: null }));
    expect(beforeAsking(c, true)).toEqual([]);
    expect(beforeAsking(check(gate({ plan: null, body: null })), true)).toEqual([expect.stringContaining('--pr')]);
  });

  it('a conflict, and a hold no typed merge clears', () => {
    expect(beforeAsking(check([GUARD], { verdict: 'CONFLICT' }))).toEqual([expect.stringContaining('conflicts')]);
    expect(beforeAsking(check(["#7's head on GitHub is b1b2c3d, not the head checked (a1b2c3d): push yours; no typed merge clears it"]))).toHaveLength(1);
  });

  // CUL-3709: a guard that was only added to waits for its reader, not for the PM.
  it('a guard nobody read, or read at another commit, is read before anybody is asked', () => {
    const at = { files: ['lib/a.ts', 'guards/x.test.ts'], plan: '**Files.** `lib/a.ts`, `guards/x.test.ts`\n\n**Reviews.** `code-reviewer`', afterReview: { abc1234: [] }, guards: { 'guards/x.test.ts': null }, guardsSince: { fff9999: ['guards/x.test.ts'] } };
    const PASS = 'Review: code-reviewer · PASS · at abc1234 · pass 1 of 1';
    const line = (sha: string) => `Guard: guards/x.test.ts · adversarial-reviewer · PASS · at ${sha} · main fff9999 · passes now: none · planted: a cause in the strip`;
    const first = (o: Partial<SelfMergeInput>) => beforeAsking(check(gate({ ...at, head: SHA, ...o })));
    expect(first({ body: PASS })).toEqual([expect.stringMatching(/^have a fresh adversarial-reviewer read that guard here.*has no `Guard:` line/)]);
    expect(first({ body: `${PASS}\n${line('abc1234')}` })).toEqual([expect.stringMatching(/^have a fresh .* read abc1234/)]);
    expect(first({ body: `${PASS}\n${line(SHA.slice(0, 9))}` })).toEqual([expect.stringMatching(/^have a fresh .*main has changed/)]);
    expect(first({ body: `${PASS}\nGuard: fine` })).toEqual([expect.stringMatching(/^write it in the form/)]);
    // Anything that is the PM's whatever a reader says asks at once: the read would clear nothing.
    expect(first({ body: PASS, guards: { 'guards/x.test.ts': 'it is over privacy' } })).toEqual([]);
    expect(first({ body: PASS, files: [...at.files, 'CLAUDE.md'] })).toEqual([]);
    expect(first({ body: `${PASS}\n${line(SHA.slice(0, 9)).replace('· PASS', '· FAIL')}` })).toEqual([]);
  });

  // CUL-3707: a failed look is the session's to fix and have read again, until the third.
  it('a look at a fix that failed goes round again before anybody is asked, and the last does not', () => {
    const look = (n: number) => {
      const shas = ['abc1234', 'aaa1111', 'bbb2222', 'ccc3333', 'ddd4444', 'eee5555'];
      const lines = Array.from({ length: n }, (_, i) => `Second look: code-reviewer · FAIL · fix ${shas[i]}..${shas[i + 1]} · main fff9999 · quieter: 1 · louder: none · same: none`);
      return check(gate({ body: ['Review: code-reviewer · FAIL · at abc1234 · pass 2 of 2', ...lines].join('\n') }));
    };
    for (const n of [1, 2]) {
      expect(beforeAsking(look(n))).toEqual([expect.stringMatching(/^fix what it found and have a fresh one read that fix.*ended FAIL/), expect.stringMatching(/left 1 quieter/)]);
      expect(beforeAsking(look(n), false, true)).toEqual([]);
    }
    expect(look(3).why.join('\n')).toContain('ended FAIL (look 3 of 3)');
    // A fourth or a fifth is past the last too (adversarial pass 1: it went round without end).
    for (const n of [3, 4, 5]) expect(beforeAsking(look(n))).toEqual([]);
    expect(beforeAsking(check(gate({ body: null })), false, true)).toHaveLength(2);
  });

  it('a review that failed, and a file the plan left out, are the PM\'s', () => {
    const failed = gate({ body: 'Review: code-reviewer · FAIL · at abc1234 · pass 2 of 2' });
    const outside = gate({ files: ['lib/a.ts', 'lib/b.ts'], body: 'Review: code-reviewer · PASS · at abc1234 · pass 1 of 1' });
    const after = (agent: string, moved: string[]) => gate({ plan: `**Files.** \`lib/a.ts\`\n\n**Reviews.** \`${agent}\``, body: `Review: ${agent} · PASS · at abc1234 · pass 1 of 1`, afterReview: { abc1234: moved } });
    const record = after('code-reviewer', ['docs/sessions/x.md']);
    const capped = after('adversarial-reviewer', ['lib/a.ts']);
    const third = ['rule 10: review adversarial-reviewer ended FAIL (pass 2 of 3)', 'rule 10: adversarial-reviewer ran past the two pass cap'];
    expect(beforeAsking(check(['rule 10: review adversarial-reviewer ended BROKEN (pass 1 of 2)']))).toHaveLength(1);
    for (const why of [failed, outside, record, capped, third, [GUARD]]) {
      expect(why.length).toBeGreaterThan(0);
      expect(beforeAsking(check(why))).toEqual([]);
    }
  });
});

describe('the ask', () => {
  const one = (pr: number, o: Partial<{ sha: string; checks: string; held: string[] }> = {}) => ({ pr, title: `Row ${pr} (CUL-12)`, sha: o.sha ?? SHA, checks: o.checks ?? 'green', check: check(o.held ?? [GUARD]) });

  it('says why, and ends on one question that names it', () => {
    const c = one(1819, { checks: 'still running (App is in progress)' });
    expect(renderAsk([c])).toBe(
      [
        '**#1819 · Row 1819 ([CUL-12](https://linear.app/projectnyx/issue/CUL-12))**',
        '- Held: a guard test: it is over privacy: guards/x.test.ts',
        '- Checks: still running (App is in progress)',
        `- Asked at a1b2c3d, ask ${askCode(c)}`,
        '',
        'Your word counts from now, with checks still running. A new push or a new reason needs your word again.',
        '',
        '**Merge #1819 once its checks are green? Type `merge 1819`.**',
      ].join('\n'),
    );
  });

  it('asks about ten in one message, with one question', () => {
    const out = renderAsk(Array.from({ length: 10 }, (_, i) => one(1800 + i)));
    expect(out.match(/\?/g)).toHaveLength(1);
    expect(out.split('\n').at(-1)).toBe('**Merge #1800, #1801, #1802, #1803, #1804, #1805, #1806, #1807, #1808 and #1809? Type `merge 1800 1801 1802 1803 1804 1805 1806 1807 1808 1809`, or only the ones you want.**');
    expect(renderAsk([one(1), one(2)])).toContain('**Merge #1 and #2? ');
  });

  it('files held for one reason are one line, and a file it does not name still moves the code', () => {
    const gate = (n: number) => Array.from({ length: n }, (_, i) => `scripts/f${i}.ts: the gate's own files`);
    const why = check(['rule 10: review code-reviewer ended FAIL (pass 2 of 2)', ...gate(5), GUARD]).why;
    expect(shortReasons(why)).toEqual([
      'held: rule 10: review code-reviewer ended FAIL (pass 2 of 2)',
      "held: the gate's own files: scripts/f0.ts, scripts/f1.ts, scripts/f2.ts, and 2 more",
      'held: a guard test: it is over privacy: guards/x.test.ts',
    ]);
    expect(askCode(one(7, { held: gate(5) }))).not.toBe(askCode(one(7, { held: [...gate(4), "scripts/other.ts: the gate's own files"] })));
  });

  it('the code stands until the commit or a reason moves', () => {
    const code = askCode(one(7));
    expect(askCode(one(7, { checks: 'still running (x)' }))).toBe(code);
    expect(askCode(one(7, { held: [GUARD, 'b'] }))).toBe(askCode(one(7, { held: ['b', GUARD] })));
    for (const moved of [one(8), one(7, { sha: NEXT }), one(7, { held: [GUARD, 'one more'] }), one(7, { held: ['another'] })]) expect(askCode(moved)).not.toBe(code);
  });
});

describe("the PM's words", () => {
  // The first six are December's.
  it.each([
    ['merge 1819 when it’s green', [1819], [1819]],
    ['merge #1839', [1839], [1839]],
    ['Merge', [1869], [1869]],
    ['Merge both PRs', [1823, 1824], [1823, 1824]],
    ['merge #1856, go CUL-3378', [1856], [1856]],
    ['`merge #1847`', [1847], [1847]],
    ['merge', [1, 2], [1, 2]],
    ['merge 2', [1, 2], [2]],
    ['merge 1, 2 and 3 once they are all green', [1, 2, 3, 4], [1, 2, 3]],
    ['please merge it when CI passes', [5], [5]],
    ['merge 5 and go 06', [5], [5]],
    ['merge all once their checks are green. thanks', [5, 6], [5, 6]],
    ["merge both when they're both green", [5, 6], [5, 6]],
  ])('"%s"', (text, asked, got) => {
    expect(readWord(text, asked)).toEqual(got);
  });

  it.each([
    ['Merge whatever can be merged', [1823, 1824]],
    ['merge 1819 when the vet has read it', [1819]],
    ['merge 1819 when 1820 is green', [1819, 1820]],
    ['merge 1819, not 1820', [1819, 1820]],
    ['merge both, skip 1820', [1819, 1820]],
    ['merge, skip the second one', [1819, 1820]],
    ['merge all and skip the first', [1819, 1820]],
    ['merge both, skip PR-02', [1819, 1820]],
    ['merge both, skip eighteen twenty', [1819, 1820]],
    ['merge, go ahead with the second only', [1819, 1820]],
    ['merge, go with 2', [1819, 1820]],
    ['merge, go 2', [1819, 1820]],
    ['merge 1819, skip it', [1819]],
    ['merge 1819, skip for now', [1819]],
    ['merge, go slow', [1819]],
    ['merge. go back', [1819]],
    ["don't merge 1819", [1819]],
    ['merge 1821', [1819]],
    ['answer 7358 a', [1819]],
    ['answer 7358 not yet and merge 1819', [1819]],
    ['answer 7358 b, hold the merge', [1819]],
    ['answer 7358 a and merge 1819 tomorrow', [1819]],
    ['wait and merge 1819', [1819]],
    ['merge it', [1819, 1820]],
    ['merge 1819 tomorrow', [1819]],
    ['merge 1819, merge 1820 tomorrow', [1819, 1820]],
    ['yes', [1819]],
    ['go', [1819]],
    ['', [1819]],
  ])('"%s" is asked about, never guessed', (text, asked) => {
    expect(typeof readWord(text, asked)).toBe('string');
  });

  // #1974: refused, and it merged with no record of a word the PM had typed.
  it.each([['answer 7358 a and merge 1974'], ['merge 1974 and answer 7358 a'], ['answer 7358 go, then merge'], ['answer 7358 a\nanswer 2170 b\nmerge #1974']])('an answer beside it changes nothing: %j', (text) => {
    expect(readWord(text, [1974])).toEqual([1974]);
  });
});

describe('the record', () => {
  const pm = recordLine({ by: 'pm', session: 'session_01abc' }, SHA);
  const self = recordLine({ by: 'self' }, SHA);

  it('is one line, read back for the commit that merged and no other', () => {
    expect(pm).toBe(`Merged by: PM word, typed in session_01abc · at ${SHA}`);
    expect(self).toBe(`Merged by: session gate (self-merge: open) · at ${SHA}`);
    expect(whoMerged(`b\r\n\r\n${pm}\r\n`, SHA)).toBe('pm');
    expect(whoMerged(self, SHA)).toBe('self');
    for (const [b, h] of [[self, NEXT], [self, undefined], [null, SHA], ['b', SHA], [`${self}\n${pm}`, SHA], [`- ${self}`, SHA], [`${self} or so`, SHA], [`Merged by: me`, SHA]] as const) expect(whoMerged(b, h)).toBeUndefined();
  });

  it('takes the place of an older one, and stays above the signature', () => {
    const signed = '## What\n\nWhy.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nhttps://claude.ai/code/session_1';
    const once = withRecord(signed, self);
    expect(once).toBe(`## What\n\nWhy.\n\n${self}\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nhttps://claude.ai/code/session_1`);
    expect(withRecord(once, pm)).toBe(once.replace(self, pm));
    expect(withRecord(once.replace(self, `${self}\r`), pm)).toBe(once.replace(self, pm));
    expect(withRecord('Merged by: hand, last time.', self)).toBe(`Merged by: hand, last time.\n\n${self}\n`); // their own words stay
    expect(whoMerged(`Merged by: hand, last time.\n\n${self}\n`, SHA)).toBe('self');
    expect(withRecord('b', self)).toBe(`b\n\n${self}\n`);
    expect(withRecord('', self).trim()).toBe(self);
  });

  it('is no review and no look, so it holds nothing', () => {
    for (const line of [pm, self]) expect(selfMerge({ files: ['docs/a.md'], deploys: [], labels: [], body: line })).toMatchObject({ verdict: 'open' });
  });
});

// ---- the command ---------------------------------------------------------------------------------
const CLI = path.join(__dirname, 'mergeAsk-cli.ts');
const REPO = 'acme/app';

// Each case starts several processes, and a busy machine is no failure.
jest.setTimeout(60_000);

describe('mergeAsk-cli.ts', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-ask-'));
    // `gh api <path>` answers with the file named after the path; a PATCH writes the body it is sent.
    fs.writeFileSync(
      path.join(dir, 'gh'),
      `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(3);
const patch = a[0] === '-X';
const f = ${JSON.stringify(dir)} + '/' + (patch ? a[2] : a[0]).replace(/[/?&=]/g, '_') + '.json';
if (!fs.existsSync(f)) { console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
if (patch && !fs.existsSync(${JSON.stringify(dir)} + '/readonly')) fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f)), ...JSON.parse(fs.readFileSync(0)) }));
process.stdout.write(fs.readFileSync(f));
`,
      { mode: 0o755 },
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const put = (p: string, v: unknown) => fs.writeFileSync(path.join(dir, `${p.replace(/[/?&=]/g, '_')}.json`), JSON.stringify(v));
  const run = (name: string, conclusion: string | null = 'success') => ({ id: 42, name, status: conclusion ? 'completed' : 'in_progress', conclusion, completed_at: conclusion ? '2026-12-24T15:08:56Z' : null });
  const GREEN = REQUIRED_CHECKS.map((n) => run(n));
  /** A PR on GitHub, and what the check printed for it. */
  function pr(n: number, held: string[], o: { sha?: string; runs?: unknown[]; file?: string; state?: string; at?: string } = {}) {
    const sha = o.sha ?? SHA;
    put(`repos/${REPO}/pulls/${n}`, { number: n, state: o.state ?? 'open', title: `Row ${n}`, body: 'Why.', head: { sha, ref: 'x' }, base: { ref: 'main' }, mergeable: true });
    put(`repos/${REPO}/commits/${sha}/check-runs?per_page=100&page=1`, { check_runs: o.runs ?? GREEN });
    put(`repos/${REPO}/pulls/${n}/files?per_page=100&page=1`, [{ filename: o.file ?? 'lib/a.ts' }]);
    fs.writeFileSync(path.join(dir, `${n}.txt`), printed(held, { at: o.at ?? sha }));
    return `${n}=${dir}/${n}.txt`;
  }
  const cli = (...args: string[]) => {
    const r = spawnSync(CLI, [...args, '--repo', REPO], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const bodyOf = (n: number) => JSON.parse(fs.readFileSync(path.join(dir, `repos_${REPO.replace('/', '_')}_pulls_${n}.json`), 'utf8')).body as string;
  const codeIn = (out: string) => /, ask ([0-9a-f]{8})$/m.exec(out)![1];
  const PM = ['--in', 'session_01abc'];

  it('asks while the checks run, and that word merges it once they are green', () => {
    const running = pr(7, [GUARD], { runs: [...GREEN, run('Vet report extraction', null)] });
    const asked = cli('ask', running);
    expect(asked.code).toBe(0);
    expect(asked.out).toContain('- Checks: still running (Vet report extraction is in progress)');
    const word = ['--typed', "merge 7 when it's green", ...PM, '--ask', codeIn(asked.out)];
    expect(cli('record', running, ...word)).toMatchObject({ code: 1, out: expect.stringContaining('nothing merges yet') });
    expect(bodyOf(7)).toBe('Why.');
    expect(cli('record', pr(7, [GUARD]), ...word).code).toBe(0);
    expect(whoMerged(bodyOf(7), SHA)).toBe('pm');
    expect(bodyOf(7)).toContain('typed in session_01abc');
  });

  it('a push, or a new reason, needs the word again', () => {
    const word = ['--typed', 'merge', ...PM, '--ask', codeIn(cli('ask', pr(7, [GUARD])).out)];
    for (const moved of [() => pr(7, [GUARD], { sha: NEXT }), () => pr(7, [GUARD, 'a new reason'])]) {
      expect(cli('record', moved(), ...word)).toMatchObject({ code: 1, out: expect.stringContaining('ask again') });
      expect(bodyOf(7)).toBe('Why.');
    }
  });

  it('one message for all that can be asked, and what to do first for the rest', () => {
    const noReview = 'rule 10: review code-reviewer is named in the plan and the body has no `Review:` line for it';
    const r = cli('ask', pr(7, [GUARD]), pr(8, [noReview], { sha: NEXT }), pr(9, [GUARD]), pr(10, []));
    expect(r.code).toBe(1);
    expect(r.out.split('\n').at(-1)).toContain('Merge #7 and #9?');
    expect(r.out).not.toContain('#8');
    expect(r.err).toContain("#8 is not the PM's yet:\n  run that review");
    expect(r.err).toContain('#10 needs no word');
    expect(cli('ask', pr(7, [GUARD], { runs: [run(REQUIRED_CHECKS[0], 'failure')] }))).toMatchObject({ code: 1, out: '', err: expect.stringContaining('its checks are failed') });
  });

  it('--no-plan names the ones with none, in the ask and in the record', () => {
    const none = 'rule 10: no plan was passed (--plan), so the reviews and files the row names are unread';
    const held = pr(7, [none]);
    expect(cli('ask', held).code).toBe(1);
    expect(cli('ask', held, '--no-plan', '8').code).toBe(1);
    const asked = cli('ask', held, pr(8, [GUARD]), '--no-plan', '7');
    expect(asked).toMatchObject({ code: 0, out: expect.stringContaining('Merge #7 and #8?') });
    const word = ['--typed', 'merge', ...PM, '--ask', codeIn(asked.out)];
    expect(cli('record', held, ...word).code).toBe(1);
    expect(cli('record', held, ...word, '--no-plan', '7').code).toBe(0);
  });

  it('--no-round names the ones whose look left what only a ruling settles, in the ask and in the record', () => {
    const held = pr(7, ["rule 10: the second look at code-reviewer's fix ended FAIL (look 1 of 3)"]);
    expect(cli('ask', held)).toMatchObject({ code: 1, out: '' });
    expect(cli('ask', held, '--no-round', '8').code).toBe(1);
    const asked = cli('ask', held, pr(8, [GUARD]), '--no-round', '7');
    expect(asked).toMatchObject({ code: 0, out: expect.stringContaining('Merge #7 and #8?') });
    expect(asked.out.match(/takes your ruling, not a fix/g)).toHaveLength(1);
    const word = ['--typed', 'merge', ...PM, '--ask', codeIn(asked.out)];
    expect(cli('record', held, ...word).code).toBe(1);
    expect(cli('record', held, ...word, '--no-round', '7').code).toBe(0);
    // The command it prints carries the flag, and a flag with no round left behind it says nothing.
    expect(asked.err).toMatch(/record 7=.* --no-round 7$/m);
    expect(asked.err).not.toContain('--no-round 8');
    expect(cli('ask', pr(8, [GUARD]), '--no-round', '8').out).not.toContain('takes your ruling');
  });

  // CUL-3703: #1994 merged when the record had failed, and the command refused a closed one.
  it('records one that merged without it, for that commit alone, and says it came after', () => {
    const closed = (arg: string, over: object = {}) => {
      const p = `repos/${REPO}/pulls/7`;
      put(p, { ...JSON.parse(fs.readFileSync(path.join(dir, `${p.replace(/\//g, '_')}.json`), 'utf8')), state: 'closed', merged: true, ...over });
      return arg;
    };
    const ask = codeIn(cli('ask', pr(7, [GUARD])).out);
    const word = ['--typed', 'answer 7358 a and merge 7', ...PM, '--ask', ask];
    const merged = closed(pr(7, [GUARD]));
    expect(cli('record', merged, '--gate').code).toBe(1);
    expect(cli('record', merged, ...word)).toMatchObject({ code: 0, out: expect.stringContaining('It merged already') });
    expect(whoMerged(bodyOf(7), SHA)).toBe('pm');
    expect(bodyOf(7)).toContain(`${LATE}\n\nMerged by: PM word`);
    // One that holds its record keeps it.
    expect(cli('record', merged, ...word)).toMatchObject({ code: 1, out: expect.stringContaining('which stands') });
    expect(cli('record', closed(pr(7, [GUARD], { sha: NEXT, at: SHA })), ...word).code).toBe(3);
    // Closed and never merged, and an ask about one that merged.
    expect(cli('record', closed(pr(7, [GUARD]), { merged: false }), ...word).code).toBe(3);
    expect(cli('ask', closed(pr(7, [GUARD]))).code).toBe(3);
    expect(bodyOf(7)).toBe('Why.');
  });

  it('the gate alone records an open one, and never a held one', () => {
    expect(cli('record', pr(7, []), '--gate').code).toBe(0);
    expect(whoMerged(bodyOf(7), SHA)).toBe('self');
    expect(cli('record', pr(7, [GUARD]), '--gate')).toMatchObject({ code: 1, out: expect.stringContaining('is held') });
    expect(bodyOf(7)).toBe('Why.');
  });

  it('records nothing for one that conflicts, breaks its types, or was never said to be open', () => {
    const arg = pr(7, []);
    const file = path.join(dir, '7.txt');
    const clean = fs.readFileSync(file, 'utf8');
    for (const out of [clean.replace('MERGE CHECK: CLEAN', 'landing types: BROKEN\nMERGE CHECK: CONFLICT'), clean.replace('self-merge: open\n', '').replace('CLEAN', 'REVIEW')]) {
      fs.writeFileSync(file, out);
      expect(cli('record', arg, '--gate').code).toBe(1);
      expect(cli('record', arg, '--typed', 'apply 88', ...PM).code).toBe(1);
    }
    fs.writeFileSync(file, clean.replace('CLEAN', 'CONFLICT'));
    expect(cli('record', arg, '--typed', 'merge', ...PM).code).toBe(1);
    expect(bodyOf(7)).toBe('Why.');
  });

  it('says what to run once they answer, and one answer merges every one it names', () => {
    const args = [pr(7, [GUARD]), pr(8, [GUARD], { sha: NEXT })];
    const asked = cli('ask', ...args);
    const lines = asked.err.split('\n').filter((l) => l.startsWith('when they answer'));
    expect(lines).toHaveLength(2);
    args.forEach((arg, i) => {
      const flags = /--ask (\w+) --asked ([\d,]+)$/.exec(lines[i])!;
      const typed = ['record', arg, '--typed', 'merge 7 8', ...PM, '--ask', flags[1]];
      expect(cli(...typed)).toMatchObject({ code: 1, out: expect.stringContaining('--asked') });
      expect(cli(...typed, '--asked', flags[2]).code).toBe(0);
    });
    expect([whoMerged(bodyOf(7), SHA), whoMerged(bodyOf(8), NEXT)]).toEqual(['pm', 'pm']);
  });

  it('refuses words that do not cover it, and a held one with no ask', () => {
    const held = pr(7, [GUARD]);
    const code = codeIn(cli('ask', held).out);
    const say = (text: string, ...more: string[]) => cli('record', held, '--typed', text, ...PM, ...more).code;
    expect(say('merge whatever you like', '--ask', code)).toBe(1);
    expect(say('merge 7 tomorrow', '--ask', code)).toBe(1);
    expect(say('merge 8', '--asked', '7,8', '--ask', code)).toBe(1);
    expect(say('apply 88', '--ask', code)).toBe(1);
    expect(say('merge 7')).toBe(3);
    expect(cli('record', held, '--typed', 'merge 7', '--ask', code).code).toBe(3); // typed nowhere
    expect(cli('record', held).code).toBe(3); // nobody said it
    expect(cli('record', held, '--gate', '--typed', 'merge 7', ...PM, '--ask', code).code).toBe(3);
    expect(bodyOf(7)).toBe('Why.');
    expect(say('merge both', '--asked', '7,8', '--ask', code)).toBe(0);
  });

  it("an applied migration is the PM's word", () => {
    expect(cli('record', pr(7, []), '--typed', 'apply 088', ...PM).code).toBe(0);
    expect(whoMerged(bodyOf(7), SHA)).toBe('pm');
  });

  it('no Mac after three tries is asked about, and a word typed before that was known does not cover it', () => {
    const native = { file: 'app.json', runs: [...GREEN, run(SIM_CHECK, 'cancelled')] };
    const job = (n: number) => put(`repos/${REPO}/actions/jobs/42`, { run_id: 900, run_attempt: n, steps: [] });
    job(1);
    const before = cli('ask', pr(7, [GUARD], native));
    expect(before.out).toContain('- Checks: still running');
    job(3);
    const gone = pr(7, [GUARD], native);
    const word = (code: string) => cli('record', gone, '--typed', 'merge', ...PM, '--ask', code).code;
    expect(word(codeIn(before.out))).toBe(1);
    const after = cli('ask', gone);
    expect(after.out).toContain('because no Mac was free');
    expect(after.out).toContain('**Merge #7? ');
    expect(word(codeIn(after.out))).toBe(0);
    // It holds one the merge check opened, too.
    expect(cli('record', pr(7, [], native), '--gate').code).toBe(1);
    expect(cli('ask', pr(7, [], native)).code).toBe(0);
  });

  it.each([
    ['a check of another commit', () => pr(7, [GUARD], { at: NEXT })],
    ['a closed one', () => pr(7, [GUARD], { state: 'closed' })],
    ['one GitHub does not hold', () => (pr(7, [GUARD]), `8=${dir}/7.txt`)],
    ['a file that is not there', () => (pr(7, [GUARD]), `7=${dir}/none.txt`)],
  ])('%s is unread, never an ask', (_n, arg) => {
    expect(cli('ask', arg())).toMatchObject({ code: 3, out: '' });
  });

  it('a record GitHub did not take is no record', () => {
    const open = pr(7, []);
    fs.writeFileSync(path.join(dir, 'readonly'), '');
    expect(cli('record', open, '--gate').code).toBe(3);
  });
});
