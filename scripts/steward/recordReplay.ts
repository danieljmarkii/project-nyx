// Record's 118 merges, as the self merge check would have read each one (CUL-3706). A change
// to the check is tried on them before it goes live: PR-08 to PR-11 of Workflow v3 all use it.
// Pure: selfMerge-replay.ts captures the rows from git and prints the table; the suite
// (selfMerge-record.test.ts) fails if a merge that left something quieter than main opens.
//
// Where each row comes from: the PR (its body, head and squash commit) from GitHub; its plan
// comments and labels from Linear; its files, deploys and review commits from git, with the
// check's own code. `left` and `why` are the readout's (docs/dispatch-retro-2026-12.md § 11.10):
// three readers placed what each of the 71 held merges left against main, from its description
// alone. No code was opened, so `left` is evidence about the rule, not proof about a merge.

import { alongTheWay, lookKey, lookLines, reviewLines, selfMerge, type LookLine, type SelfMerge, type SelfMergeInput } from './selfMerge.ts';

export const LEFT = ['quieter in ordinary use', 'quieter in a rare case', 'not said', 'louder', 'same'] as const;
export type Left = (typeof LEFT)[number];
export type RecordRow = {
  pr: number;
  title: string;
  sha: string; // the squash commit on main
  word: 'pm' | 'session' | 'unrecorded'; // who said merge, from the body's own line
  before: { verdict: 'open' | 'held'; reasons: string[] }; // the rule of 2026-12-28 to 31
  left?: Left;
  why?: string; // the words it was placed on
  // The 38 `louder` and `same` ones, placed again by the list in the steward skill § 7 (the
  // readout asked a looser question: a new wrong fact beside a warning was `louder` there).
  placed?: { as: 'quieter' | 'louder' | 'same'; why: string };
  // Minutes from the commit its failed pass read to the last commit its look read: that pass's
  // read and the fix, which is what one more round costs (CUL-3707). The longest, had it two.
  roundMin?: number;
  mainAt: string; // main when the last commit was made: the oldest the look can have compared with
  plans: string[]; // its plan comments, oldest first
  input: Omit<SelfMergeInput, 'plan'>; // body and changed lines cut to what the check reads
};

/** The lines of a body the check reads, so 118 of them fit in one file. The capture proves
 *  that the check says the same of the cut body as of the whole one. */
export function cutBody(body: string): string {
  const along = alongTheWay(body);
  return [...body.split('\n').filter((l) => /review|look|second|2nd/i.test(l)), ...(along.trim() ? ['## Along the way', along] : [])].join('\n');
}

const OLD_LOOK = /^(Second look: [\w-]+ · )(PASS|FAIL)( · fix [0-9a-f]+\.\.[0-9a-f]+ · )harm left: (none|\d+)\s*$/;

/** The body with each old look line written the new way. `asked` is what the look's verdict
 *  is taken to be: what it said on the day (which failed a change for harm main had too), or
 *  what the new question makes it, PASS exactly when nothing is quieter. A leftover nobody
 *  placed is quieter, as the rule says. */
export function placeLook(row: Pick<RecordRow, 'left' | 'placed' | 'mainAt' | 'input'>, asked: 'on the day' | 'today'): string {
  return (row.input.body ?? '').split('\n').map((l) => {
    const m = OLD_LOOK.exec(l);
    if (!m) return l;
    const n = m[4] === 'none' ? 0 : Number(m[4]);
    const left = row.placed?.as ?? row.left;
    const kind = left === 'louder' || left === 'same' ? left : left || n || m[2] !== 'PASS' ? 'quieter' : null;
    const say = (k: string) => `${k}: ${kind === k ? n || 1 : 'none'}`;
    const verdict = asked === 'on the day' ? m[2] : kind === 'quieter' ? 'FAIL' : 'PASS';
    return `${m[1]}${verdict}${m[3]}main ${row.mainAt} · ${say('quieter')} · ${say('louder')} · ${say('same')}`;
  }).join('\n');
}

/** A row judged by today's check. Its plan comments are read together and the last one alone,
 *  and it opens when either opens it, and main is taken not to have moved since the look
 *  unless `moved`: the reading that lets the most through. */
export function judge(row: RecordRow, asked: 'on the day' | 'today', over: Partial<SelfMergeInput> = {}, moved = false): SelfMerge {
  const body = placeLook(row, asked);
  const by = [row.plans.join('\n\n'), row.plans[row.plans.length - 1]].map((plan) => selfMerge({ ...row.input, body, plan: plan ?? null, ...(moved ? {} : { mainSince: { [row.mainAt]: [] } }), ...over }));
  return by.find((r) => r.verdict === 'open') ?? by[0];
}

/** Would this row open had its reader called what it left the same as main? Then the reader's
 *  placement is all that holds it, which is what the replay cannot prove right. */
export const labelAlone = (row: RecordRow): boolean => judge({ ...row, left: 'same', placed: undefined }, 'today').verdict === 'open';

/** The same row, had its look read the commit that merged: what one more read could open. */
export function readAtHead(row: RecordRow): SelfMerge {
  const head = row.input.head ?? '';
  const body = placeLook(row, 'today').replace(/^(Second look: .* · fix [0-9a-f]+\.\.)[0-9a-f]+/gm, `$1${head.slice(0, 9)}`);
  const looks: LookLine[] = lookLines(body).lines;
  const was = lookLines(placeLook(row, 'today')).lines;
  const fixes = Object.fromEntries(looks.map((l, i) => [lookKey(l), row.input.fixes?.[lookKey(was[i])] ?? 'was not read']));
  return judge({ ...row, input: { ...row.input, body } }, 'today', { body, fixes, afterReview: { ...row.input.afterReview, [head.slice(0, 9)]: [] } });
}

/** Whether this row's look, answering today's question, sends it round again (CUL-3707). */
export const goesRound = (row: RecordRow): boolean => lookLines(placeLook(row, 'today')).lines.some((l) => l.verdict !== 'PASS' || l.quieter > 0);

/** The same row, its failed look followed by these rounds, each a real fix, the last at the
 *  commit that merged. A round that passes left nothing: the most a round could open. */
export function afterRounds(row: RecordRow, rounds: ('PASS' | 'FAIL')[]): SelfMerge {
  const head = (row.input.head ?? '').slice(0, 9);
  const body = placeLook(row, 'today');
  const { lines: looks } = lookLines(body);
  const first = looks[looks.length - 1];
  const fixes = { ...row.input.fixes };
  let from = first.to;
  const added = rounds.map((v, i) => {
    const to = i === rounds.length - 1 ? head : `${i + 1}`.repeat(9);
    fixes[lookKey({ from, to })] = ['lib/fix.ts'];
    const line = `Second look: ${first.review} · ${v} · fix ${from}..${to} · main ${row.mainAt} · quieter: ${v === 'PASS' ? 'none' : 1} · louder: none · same: none`;
    from = to;
    return line;
  });
  // No fix backed out, and none of main's changes since: the most a round could open.
  const back = Object.fromEntries([...reviewLines(body).lines.map((l) => l.sha), ...lookLines([body, ...added].join('\n')).lines.map((l) => l.to)].map((sha) => [sha, []]));
  const whole = [body, ...added].join('\n');
  return judge({ ...row, input: { ...row.input, body: whole } }, 'today', { fixes, back, afterReview: { ...row.input.afterReview, [head]: [] } });
}

/** The same row, had a reader passed each guard it changed at the commit that merged, with main's
 *  guards as they were (CUL-3709). Nothing else about it changes: the most the guard rule opens. */
export function guardsRead(row: RecordRow): SelfMerge {
  const head = (row.input.head ?? '').slice(0, 9);
  const lines = Object.keys(row.input.guards ?? {}).map((f) => `Guard: ${f} · adversarial-reviewer · PASS · at ${head} · main ${row.mainAt} · passes now: none · planted: 4, caught: 4: each kind the issue names`);
  return judge({ ...row, input: { ...row.input, body: [row.input.body ?? '', ...lines].join('\n') } }, 'today', { guardsSince: { [row.mainAt]: [] } });
}

/** The middle and the upper quarter of some minutes. */
export function spread(minutes: number[]): { half: number; quarter: number } {
  const s = [...minutes].sort((a, b) => a - b);
  return { half: s[Math.floor(s.length / 2)] ?? 0, quarter: s[Math.floor((s.length * 3) / 4)] ?? 0 };
}
