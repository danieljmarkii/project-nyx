// The writer, not the reader (CUL-3018, A25). Rule 10 reads `Review:` anywhere on a line
// on purpose (CUL-2994: `1. Review: … FAIL` holds rather than slips past), so the fix for
// a checklist line it cannot parse is in the format `/wrap` prescribes, not in the gate.
// Two halves: a body written to wrap.md's five-line Definition of Done passes rule 10
// with no held line, and #1668's real body (`3. **Review:** …`) still holds.
// Mutation proof: scripts/steward/selfMerge-mutants.ts.

import * as fs from 'node:fs';
import * as path from 'node:path';

import { reviewLines, selfMerge, type SelfMergeInput } from './selfMerge.ts';

const ROOT = path.resolve(__dirname, '..', '..');
const WRAP = fs.readFileSync(path.join(ROOT, '.claude/commands/wrap.md'), 'utf8');
const PR1668 = fs.readFileSync(path.join(__dirname, 'fixtures/pr1668-body.md'), 'utf8');

/** The fenced five-line DoD `--dispatched` step 2 prescribes, as its lines. */
function prescribed(): string[] {
  const m = /as five lines:\n\s*```\n([\s\S]*?)\n\s*```/.exec(WRAP);
  if (!m) throw new Error('wrap.md no longer prescribes the five-line Definition of Done');
  return m[1].split('\n').map((l) => l.trim());
}

const files = ['lib/visitBooking.ts'];
const plan = '**Plan** — PR-99.\n\n**Files.** Edited: `lib/visitBooking.ts`.\n\n**Reviews.** `adversarial-reviewer` on the gate, `code-reviewer` on the diff.';
const VERDICTS = ['Review: code-reviewer · FAIL · at 36ade91 · pass 1 of 2', 'Review: code-reviewer · PASS · at abc1234 · pass 2 of 2', 'Review: adversarial-reviewer · PASS · at abc1234 · pass 1 of 1'];
const body = (dod: string[]) => `## What changed\n\nWhy.\n\n## Definition of Done\n\n${dod.join('\n')}\n\n${VERDICTS.join('\n')}\n\n## Manual test steps\n\n1. Run it.\n`;
const gate = (b: string): SelfMergeInput => ({ files, deploys: [], changedLines: [], labels: [], applied: null, release: { shipped: false, reconfirmed: null }, plan, body: b, afterReview: { abc1234: [] } });

describe('the prescribed Definition of Done cannot hold a merge on its own (CUL-3018)', () => {
  it('wrap.md prescribes five labelled lines, none of them a `Review:` line', () => {
    const lines = prescribed();
    expect(lines.map((l) => l.split(':')[0])).toEqual(['Acceptance criteria', 'CI', 'Adversarial', 'QA script', 'PM actions filed']);
    expect(lines.filter((l) => /review\s*:/i.test(l))).toEqual([]);
  });

  // Each slot written the way a session writes it: the template verbatim, filled with the
  // reviewers' own names, and numbered and bold as #1668 numbered it.
  const filled = (l: string) => `${l.split(':')[0]}: adversarial-reviewer PASS on pass 1 at abc1234, code-reviewer FAIL then PASS; tried a numbered verdict line.`;
  it.each([
    ['verbatim', (l: string) => l],
    ['filled with the reviewers named', filled],
    ['numbered and bold', (l: string, i: number) => `${i + 1}. **${l.split(':')[0]}:**${filled(l).slice(l.split(':')[0].length + 1)}`],
  ])('written %s, it passes rule 10 with no held line', (_, write) => {
    const b = body(prescribed().map(write));
    expect(reviewLines(b).bad).toEqual([]);
    expect(selfMerge(gate(b))).toEqual(expect.objectContaining({ verdict: 'open', reasons: [] }));
  });

  it("#1668's real body still holds on its numbered `Review:` slot: the reader is unchanged", () => {
    const { lines, bad } = reviewLines(PR1668);
    expect(bad).toEqual([expect.stringMatching(/^3\. \*\*Review:\*\* code-reviewer FAIL on pass 1/)]);
    expect(lines.map((l) => `${l.review} ${l.verdict} ${l.pass}/${l.of}`)).toEqual(['code-reviewer FAIL 1/2', 'code-reviewer PASS 2/2']);
    const r = selfMerge({ ...gate(PR1668), afterReview: { '0287244': [] } });
    expect(r.verdict).toBe('held');
    expect(r.reasons).toContainEqual(expect.stringMatching(/^rule 10: a `Review:` line the gate cannot read: "3\. \*\*Review:\*\*/));
  });
});
