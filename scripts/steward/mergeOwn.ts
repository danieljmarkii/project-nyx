// Whether a session's own PR may merge with no word from the PM, pure (CUL-3718).
// mergeOwn-cli.ts is the shell that reads GitHub, runs the gate and merges.

import type { Checked } from './mergeAsk.ts';
import type { Pull } from './pull.ts';

export const REPO = 'danieljmarkii/project-nyx';

export type Call = { pr: number; plan: string; labels: string };

/** The one form `.claude/hooks/mergeRule.ts` lets through, read again here. */
export function readCall(argv: string[]): Call | string {
  const [n, p, plan, l, labels] = argv;
  if (argv.length !== 5 || !/^[1-9]\d*$/.test(n) || p !== '--plan' || l !== '--labels' || !plan || !labels) {
    return 'usage: mergeOwn-cli.ts <pr> --plan <file> --labels "<labels>"|none';
  }
  return { pr: Number(n), plan, labels };
}

/** Why this PR is not this session's to merge now, one line each; none when it is. */
export function notOurs(pull: Pull & { draft?: boolean }, at: { branch: string; head: string; clean: boolean }): string[] {
  const out: string[] = [];
  if (pull.state !== 'open' || pull.merged) out.push(`it is ${pull.merged ? 'merged already' : pull.state}`);
  // Missing is not "no": a field GitHub did not send is never read as a pass.
  if (pull.draft !== false) out.push('it is a draft, or GitHub did not say');
  if (pull.mergeable !== true) out.push('GitHub does not say it is mergeable: read it again in a moment, or bring main in');
  if (pull.base?.ref !== 'main') out.push(`it lands on ${pull.base?.ref ?? 'an unknown branch'}, not main`);
  if (pull.head.repo?.full_name !== REPO) out.push('its branch is not in this repository');
  if (!at.branch || pull.head.ref !== at.branch) out.push(`its branch is ${pull.head.ref} and this session is on ${at.branch || 'no branch'}: a session merges only its own`);
  if (pull.head.sha !== at.head) out.push(`GitHub has it at ${pull.head.sha.slice(0, 7)} and this clone is at ${at.head.slice(0, 7)}`);
  if (!at.clean) out.push('the working tree has changes that are in no commit');
  return out;
}

/** Why the gate does not open it, one line each. A REVIEW is a person's or a session's to read, so never this script's. */
export function gateHolds(check: Checked | string, head: string): string[] {
  if (typeof check === 'string') return [check];
  const out: string[] = [];
  if (check.held) out.push(...check.why.filter((w) => w.startsWith('held')), 'the self merge is held: the PM is asked (the steward skill §7)');
  else if (!check.open) out.push('the check never said the self merge is open');
  if (check.verdict !== 'CLEAN') out.push(`the merge check says ${check.verdict}, and only CLEAN merges here`);
  if (!head.startsWith(check.head)) out.push(`the check read ${check.head}, not ${head.slice(0, 7)}`);
  return out;
}
