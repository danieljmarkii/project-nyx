// The grooming agents stay scored, read only and earned (CUL-3355).
//
// WHY A GUARD. The groomer moves issues off the board, some of them with nobody watching.
// Four things keep that safe, and each is one careless edit away from being gone:
//   1. A changed prompt or model is scored again before it merges (score.json names the
//      sha256 of the workflow it scored).
//   2. The rules still pass on that scored run. It is replayed here through decide.ts, so an
//      edit to the rules is scored on every push without running an agent.
//   3. Every seat runs as `groom-seat`, which holds read tools only: text planted in an
//      issue has nothing to act with.
//   4. The committed key and score carry ids and fixed answers only. This repo is public,
//      the issues are not, and some of them describe weaknesses that are still open.
//
// STATED BLIND SPOTS (C-38): it cannot tell whether the key's answers are right, nor that a
// score was produced by really running the agents. It proves the files agree.

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { KINDS, decide } from '../scripts/groom/decide.ts';
import { replay, type Gold, type Recorded } from '../scripts/groom/score.ts';

const ROOT = path.resolve(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const WORKFLOW = '.claude/workflows/backlog-groom.js';
const gold = JSON.parse(read('scripts/groom/gold.json')) as Gold;
const run = JSON.parse(read('scripts/groom/score.json')) as Recorded;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('the grooming agents are scored', () => {
  it('the workflow is the one that was scored', () => {
    if (sha(read(WORKFLOW)) !== run.workflow) {
      throw new Error(`${WORKFLOW} changed since its last score. Run it over the scored set and record the result: .claude/skills/backlog-groomer/SKILL.md § Changing the agents. Never edit score.json by hand.`);
    }
  });

  it('that run passes under the rules as they are now: every issue read, no harm moved', () => {
    const s = replay(gold, run);
    expect(s).toMatchObject({ read: gold.answers.length, harmMoved: [], pass: true });
    expect(gold.answers.length).toBeGreaterThanOrEqual(60); // non-vacuity: the set only grows
    expect(gold.answers.filter((a) => a.harm).length).toBeGreaterThanOrEqual(9);
    expect(s.removed).toBeGreaterThan(0); // agents that keep everything would pass the rest
  });

  it('a rule that stops listening for harm, or removes what an owner would notice, fails it', () => {
    const deaf: typeof decide = (i, r, c, o) => decide(i, r.map((x) => ({ ...x, harm: 'none' as const })), c.map((x) => ({ ...x, verdict: 'agree' as const, harm: 'none' as const })), o);
    expect(replay(gold, run, deaf).pass).toBe(false);
    const eager: typeof decide = (i, r, c, o) => decide(i, r, c, o).map((d) => ({ ...d, door: 'not-now' as const }));
    expect(replay(gold, run, eager).pass).toBe(false);
  });
});

describe('the seats can only read', () => {
  const seat = read('.claude/agents/groom-seat.md');
  it('holds Read, Grep and Glob, and nothing else', () => expect(/^tools: (.*)$/m.exec(seat)?.[1]).toBe('Read, Grep, Glob'));
  it('is the only kind of agent the workflow starts', () => {
    const code = read(WORKFLOW).replace(/\/\/.*$/gm, '');
    expect(code.match(/\bagent\(/g)).toHaveLength(1);
    expect(code).toContain("agent(prompt, { agentType: 'groom-seat', ...opts })");
    expect(code).not.toMatch(/agentType: (?!'groom-seat')/);
  });
});

describe('trust is the PM’s to give', () => {
  it('names every kind of move, each ungranted or dated', () => {
    const { granted } = JSON.parse(read('scripts/groom/autonomy.json')) as { granted: Record<string, string | null> };
    expect(Object.keys(granted).sort()).toEqual([...KINDS].sort());
    for (const v of Object.values(granted)) expect(v === null || /^\d{4}-\d{2}-\d{2}$/.test(v)).toBe(true);
  });
});

describe('what is committed says nothing about an issue but its answer', () => {
  const WORDS = /^(CUL-\d+|keep|not-now|done|gone|duplicate|live|fix|idea|task|weekly|sometimes|sessions|rare|S|M|L)$/;
  const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  it('the key and the recorded run hold ids and fixed words only', () => {
    expect(strings([gold.answers, run.reads, run.challenges]).filter((s) => !WORDS.test(s))).toEqual([]);
    expect(Object.keys(gold).sort()).toEqual(['answers', 'checked', 'sha']);
    expect(Object.keys(run).sort()).toEqual(['challenges', 'date', 'reads', 'workflow']);
  });
});

describe('the skill keeps the order the PM asked for', () => {
  const skill = read('.claude/skills/backlog-groomer/SKILL.md');
  it('opens the report with the health card, and never sets harm aside', () => {
    expect(skill.slice(skill.indexOf('## The report')).split('\n').find((l) => /^1\./.test(l))).toBe('1. The health card.');
    expect(skill).toContain('**Harm is never `Not now` and never expires.**');
    expect(skill).toContain("**Only the PM's typed word edits that file.**");
  });
});
