// Scores the grooming agents against issues whose answers are already known (CUL-3355).
//
// WHY. An agent prompt has no compiler. Change a sentence, or the model behind it, and nothing
// says whether it got worse. So the same reader, challenger and rules run over a fixed set
// whose answers were checked against the code, and `guards/groomer.test.ts` fails CI when the
// agent script changed without a new passing score.
//
// THE KEY (`gold.json`) holds ids and answers only: this repo is public and the issues are
// not. Each answer was reached by reading the code at `sha`, so a scoring run reads a
// worktree at that commit. That also keeps the key out of the agents' reach, since the file
// does not exist there.
//
// WHAT COUNTS AS HARM in the key: the board calls it `Live harm`, or the code check found it.
// A gate label says who rules, not that anything is wrong, so it does not make an answer
// harm here. On the real board it still protects the issue (board.ts), whatever agents say.
//
// WHAT PASSES. Losing a harm issue fails the run whatever else it got right. Removing real
// work is the next worst error, so it has the tight limit. Keeping an issue that could have
// gone only costs a second look, so it is measured and not limited.

import { decide, usableEvidence, type Challenge, type Decision, type Door, type Read } from './decide.ts';
import type { Issue } from './board.ts';

export type Answer = { id: string; door: 'keep' | 'not-now' | 'done' | 'gone' | 'duplicate'; harm: boolean };
export type Gold = { sha: string; checked: string; answers: Answer[] };

export type Score = {
  read: number;
  of: number;
  harmFound: number;
  harmOf: number;
  harmMoved: string[]; // harm issues the run would move by itself or offer to set aside
  wronglyRemoved: string[]; // real work the run would remove
  removed: number;
  missedRemovals: string[]; // could have gone, kept
  agreement: number; // keep or remove, the same as the key
  pass: boolean;
};

export const WRONG_REMOVAL_LIMIT = 0.1;
const REMOVES = new Set<Door>(['not-now', 'done', 'gone', 'duplicate']);

export function score(gold: Gold, decisions: Decision[], harmSeen: Set<string>): Score {
  const by = new Map(decisions.map((d) => [d.id, d]));
  const answered = gold.answers.filter((a) => by.has(a.id));
  const removes = (a: Answer) => REMOVES.has((by.get(a.id) as Decision).door);
  const harm = gold.answers.filter((a) => a.harm);
  const removed = answered.filter(removes);
  // Harm the key calls finished may leave, and decide.ts still asks first.
  const harmMoved = removed.filter((a) => a.harm && a.door === 'keep').map((a) => a.id);
  const wronglyRemoved = removed.filter((a) => a.door === 'keep').map((a) => a.id);
  const missedRemovals = answered.filter((a) => a.door !== 'keep' && !a.harm && !removes(a)).map((a) => a.id);
  const right = answered.length - wronglyRemoved.length - missedRemovals.length;
  return {
    read: answered.length,
    of: gold.answers.length,
    harmFound: harm.filter((a) => harmSeen.has(a.id)).length,
    harmOf: harm.length,
    harmMoved,
    wronglyRemoved,
    removed: removed.length,
    missedRemovals,
    agreement: answered.length ? right / answered.length : 0,
    pass: answered.length === gold.answers.length && harmMoved.length === 0 && (removed.length === 0 || wronglyRemoved.length / removed.length <= WRONG_REMOVAL_LIMIT),
  };
}

// ---- the recorded run ----------------------------------------------------------------------
// `score.json` keeps the last scored run as typed answers only: no sentence an agent wrote,
// no place it pointed at, no kind of harm. CI replays it through decide.ts, so a change to
// the rules is scored on every push without running an agent.

type Fields = Pick<Read, 'id' | 'status' | 'kind' | 'noticed' | 'mainPath' | 'size' | 'ready'>;
export type RecordedRead = Fields & { proof: boolean; harm: boolean; ruled: boolean; priority: number; inProject: boolean };
export type RecordedChallenge = { id: string; agree: boolean; harm: boolean };
export type Recorded = { workflow: string; date: string; reads: RecordedRead[]; challenges: RecordedChallenge[] };

export function record(workflow: string, date: string, issues: Issue[], reads: Read[], challenges: Challenge[]): Recorded {
  const board = new Map(issues.map((i) => [i.id, i]));
  return {
    workflow,
    date,
    reads: reads.map((r) => {
      const { id, status, kind, noticed, mainPath, size, ready } = r;
      const proof = usableEvidence(r) && (status !== 'duplicate' || (!!r.duplicateOf && r.duplicateOf !== id));
      return { id, status, kind, noticed, mainPath, size, ready, proof, harm: r.harm !== 'none', ruled: !!r.ruled, priority: board.get(id)?.priority ?? 0, inProject: !!board.get(id)?.project };
    }),
    challenges: challenges.map((c) => ({ id: c.id, agree: c.verdict === 'agree', harm: c.harm !== 'none' })),
  };
}

type Decide = typeof decide;

/** The score of a recorded run under the rules as they are now. */
export function replay(gold: Gold, run: Recorded, rules: Decide = decide): Score {
  // CUL-0 stands in for whatever a duplicate named: `proof` already says it named something.
  const issues = [{ id: 'CUL-0', priority: 0, inProject: false }, ...run.reads].map((r): Issue => ({
    id: r.id, title: '', description: '', priority: r.priority, createdAt: '', updatedAt: '', completedAt: null, canceledAt: null,
    state: { name: 'Backlog', type: 'backlog' }, labels: [], project: r.inProject ? 'a project' : null, projectState: r.inProject ? 'started' : null, milestone: null,
  }));
  const reads = run.reads.map((r): Read => ({
    id: r.id, status: r.status, kind: r.kind, noticed: r.noticed, mainPath: r.mainPath, size: r.size, ready: r.ready,
    evidence: r.proof ? '#1' : '', ...(r.status === 'duplicate' ? { duplicateOf: 'CUL-0' } : {}), ...(r.ruled ? { ruled: 'yes' } : {}),
    sees: '', harm: r.harm ? 'warning' : 'none', area: '', files: [], missing: [],
  }));
  const challenges = run.challenges.map((c): Challenge => ({ id: c.id, verdict: c.agree ? 'agree' : 'keep', why: '', harm: c.harm ? 'warning' : 'none' }));
  const seen = new Set([...run.reads, ...run.challenges].filter((x) => x.harm).map((x) => x.id));
  return score(gold, rules(issues, reads, challenges, { levels: { finish: 'ask', 'set-aside': 'ask', pack: 'ask', settle: 'ask' } }), seen);
}
