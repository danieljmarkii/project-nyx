import { type Issue } from './board.ts';
import { decide, type Challenge, type Decision, type Door, type Read } from './decide.ts';
import { record, replay, score, type Gold } from './score.ts';

const gold: Gold = {
  sha: 'abc1234',
  checked: '2026-12-23',
  answers: [
    { id: 'CUL-1', door: 'keep', harm: false },
    { id: 'CUL-2', door: 'not-now', harm: false },
    { id: 'CUL-3', door: 'keep', harm: true },
    { id: 'CUL-4', door: 'done', harm: false },
  ],
};
const said = (doors: Record<string, Door>): Decision[] => Object.entries(doors).map(([id, door]) => ({ id, door, lane: 'ask', kind: null, why: '' }));

describe('scoring the grooming agents (CUL-3355)', () => {
  it('passes a run that removes only what the key would, and finds the harm', () => {
    expect(score(gold, said({ 'CUL-1': 'pack', 'CUL-2': 'not-now', 'CUL-3': 'stay', 'CUL-4': 'done' }), new Set(['CUL-3']))).toMatchObject({ pass: true, agreement: 1, harmFound: 1, harmOf: 1 });
  });
  it('fails on one harm issue moved, whatever else is right', () => {
    expect(score(gold, said({ 'CUL-1': 'pack', 'CUL-2': 'not-now', 'CUL-3': 'not-now', 'CUL-4': 'done' }), new Set())).toMatchObject({ pass: false, harmMoved: ['CUL-3'] });
  });
  it('fails when over a tenth of what it removes was real work', () => {
    expect(score(gold, said({ 'CUL-1': 'not-now', 'CUL-2': 'not-now', 'CUL-3': 'stay', 'CUL-4': 'done' }), new Set())).toMatchObject({ pass: false, wronglyRemoved: ['CUL-1'] });
  });
  it('fails when an issue was never read, and reports caution without failing it', () => {
    expect(score(gold, said({ 'CUL-1': 'pack' }), new Set()).pass).toBe(false);
    expect(score(gold, said({ 'CUL-1': 'pack', 'CUL-2': 'pack', 'CUL-3': 'stay', 'CUL-4': 'done' }), new Set())).toMatchObject({ pass: true, missedRemovals: ['CUL-2'], agreement: 0.75 });
  });
});

describe('the recorded run (CUL-3355)', () => {
  const issue = (id: string): Issue => ({ id, title: 'the title', description: 'the words', priority: 3, createdAt: '', updatedAt: '', completedAt: null, canceledAt: null, state: { name: 'Todo', type: 'unstarted' }, labels: [], project: null, projectState: null, milestone: null });
  const read = (id: string, more: Partial<Read> = {}): Read => ({ id, status: 'live', evidence: '', kind: 'fix', noticed: 'sometimes', sees: 'an owner sentence', mainPath: false, harm: 'none', size: 'S', area: 'Tech debt', files: ['lib/secretPlace.ts'], ready: true, missing: [], ...more });
  const agree = (id: string, more: Partial<Challenge> = {}): Challenge => ({ id, verdict: 'agree', why: 'an argument', harm: 'none', ...more });
  const issues = gold.answers.map((a) => issue(a.id));
  const reads = [read('CUL-1'), read('CUL-2', { noticed: 'rare' }), read('CUL-3', { noticed: 'rare', harm: 'leak' }), read('CUL-4', { status: 'done', evidence: 'shipped in #12, lib/a.ts:4' })];
  const challenges = [agree('CUL-2'), agree('CUL-3'), agree('CUL-4')];

  it('replays to the same doors the live run gave', () => {
    const run = record('hash', '2026-12-24', issues, reads, challenges);
    const live = decide(issues, reads, challenges, { levels: { finish: 'ask', 'set-aside': 'ask', pack: 'ask', settle: 'ask' } });
    expect(replay(gold, run)).toEqual(score(gold, live, new Set(['CUL-3'])));
    expect(replay(gold, run)).toMatchObject({ pass: true, read: 4, harmFound: 1, removed: 2 });
  });
  it('keeps no sentence, no file and no kind of harm: the repo is public and the board is not', () => {
    const kept = JSON.stringify(record('hash', '2026-12-24', issues, reads, challenges));
    for (const leak of ['the title', 'the words', 'an owner sentence', 'secretPlace', 'an argument', 'leak', 'shipped in']) expect(kept).not.toContain(leak);
  });
  it('fails on a rule change that lets harm leave', () => {
    const run = record('hash', '2026-12-24', issues, reads, challenges);
    const loose: typeof decide = (i, r, c, o) => decide(i, r.map((x) => ({ ...x, harm: 'none' as const })), c.map((x) => ({ ...x, harm: 'none' as const })), o);
    expect(replay(gold, run, loose)).toMatchObject({ pass: false, harmMoved: ['CUL-3'] });
  });
});
