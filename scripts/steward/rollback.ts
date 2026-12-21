// Rollback in one step (CUL-2885): the pure rules. `rollback-cli.ts` beside it reads git
// and the deploy runs and calls these.
//
// WHY A REVERT NEEDS NO TYPED WORD. Wide self merge (CUL-2874) moves the protection from
// before a deploying merge to after it. A revert of one squash commit restores code `main`
// already held and that already deployed, so landing it is not a new production write.
// Two things break that, and both are refused here and go to the PM: a migration (the
// database does not revert with the code), and a later merge that touched the same lines
// (the revert would no longer restore a state main held).
//
// WHY THE CHECK IS THE DEPLOY RUN. The deploy workflow already calls every function it
// deploys: version bumped, ACTIVE, verify_jwt on, a 401 with no JWT, and the function's own
// 4xx with the anon key (scripts/edge-deploy/deploy.ts). That is the smallest check that a
// function still answers. A session cannot reach production itself, and a check that
// cannot run counts as a failure, so a session side call would roll back every deploy.
//
// Stated blind spots:
//  - A run that failed on ANOTHER merge's function reads as this merge failing, and rolls
//    this one back too. Loud, never quiet.
//  - A revert of an older commit, past later merges on OTHER lines, lands a tree main never
//    held. The rollback PR's own CI and the steward skill's `--verify` type check it, as
//    every merge; a later migration is refused outright.
//  - A deploy record left without a terminal status (a run killed mid upload) is not read
//    as a failure, so a revert would not redeploy over it (rare: timing).
//  - A function that answers but answers wrongly passes. The deploy checks see status
//    codes, not content (CUL-2874's 1.2.0 checkpoint exists for this).
//  - The issue writes after a protected rollback (CUL-2910) are printed, not made: a script
//    cannot reach Linear, so the session makes them before the rollback merges. The labels
//    are the session's reading of the named issues; none passed counts as protected.
//    What is checked (CUL-2914) is that the session SAYS it made them: `apply` records the
//    count owed in the ledger line, and the merge check holds the rollback until its PR body
//    carries `reopens N issues` with that N. Every rollback counts as protected (CUL-2918).
//    Since CUL-2925 the check reads both PRs from GitHub itself: the rollback PR's body
//    (the line counts only in prose, never in code or a quote), and the reverted PR's
//    title, body and head branch, whose issues join the squash commit's in the floor. So a
//    hand built ledger line cannot under count any issue GitHub shows the PR naming. What
//    stays the session's word is that the Linear writes were MADE: the line is a claim
//    the session posts, and the check cannot read Linear.
//  - A hand made revert (CUL-2918) is found by git's own message, `This reverts commit
//    <sha>`, indented or not. A session that rewrites that line away and adds no trailer
//    lands an unmarked revert, judged as any PR. The branch's commits are read, not the
//    squash message.
//
// WHY A HAND MADE REVERT IS HELD (CUL-2918). A revert that skips `apply` has no ledger
// line and no recorded reopens, and the merge check cannot read the labels that would say
// whether it took a protected fix off main. So it is held for the PM, protected or not, and
// so is any branch with a revert line or a trailer that is not one clean `apply` landing.
//
// WHY A PROTECTED ROLLBACK REOPENS ITS ISSUE (CUL-2910, ruled (c) by the PM, 2026-11-28).
// The rollback stays automatic, since its trigger is an outage. But a revert of a PR the
// self merge deny list would hold (clinical, privacy, Live harm) takes a fix off main, and a
// fix that worked on content can trip the status check through another function's failure.
// So each issue the reverted PR named is reopened with Live harm and Waiting on PM and a
// comment naming the rollback: what must not happen is a reverted fix going unseen. And
// the rollback names none of those issues itself: a CUL token in its PR closes the issue on
// merge (CLAUDE.md, CUL-1397), which would undo the reopen.
//
// WHY EVERY ROLLBACK COUNTS AS PROTECTED (CUL-2918, ruled (a) by the PM, 2026-11-29).
// Protection by labels alone lives in Linear, which neither `apply` (it takes the session's
// reading) nor the merge check (it reads nothing) can prove. So no rollback is read as
// unprotected: each reopens what its PR named, and its landing holds until that is recorded.
// The cost is one reopen per rollback of a fix that never needed one; the PM closes it.

import { selfMerge } from './selfMerge.ts';

// Any SQL is database facing (scripts/**/*.sql included), and the database does not revert.
export const MIGRATIONS = /^supabase\/migrations\/|\.sql$/;
export const LEDGER = 'scripts/steward/rollbacks.json';
// No deploy run for the merge this long after it counts as a failure: the push trigger
// starts one within seconds, and the job's own timeout is 60 minutes once it starts.
export const NO_RUN_MINUTES = 30;
export const TRAILER = 'Rollback-Of';

export type Commit = {
  sha: string;
  subject: string;
  body: string;
  parents: number;
  files: string[];
  // The revert, applied to today's main: null when it conflicts.
  revertTree: string | null;
  mainTree: string;
  // Database facing files any later commit on main's first parent line touched.
  laterMigrations: string[];
};

/** Why a commit may not be rolled back without the PM, or null when it may. */
export function refusal(c: Commit): string | null {
  if (c.parents !== 1) return `${c.sha.slice(0, 7)} is not a squash commit (${c.parents} parents); a rollback reverts one squash merge`;
  const migrations = c.files.filter((f) => MIGRATIONS.test(f));
  if (migrations.length) return `it carried a migration (${migrations.join(', ')}); the database does not roll back with the code, so this goes to the PM`;
  if (/^(Rollback #|Revert ")/.test(c.subject) || new RegExp(`^${TRAILER}:`, 'm').test(c.body)) {
    return 'it is itself a rollback or a revert; undoing it re-lands code that was taken out, so this goes to the PM';
  }
  if (c.laterMigrations.length) return `a later merge carried a migration (${c.laterMigrations.join(', ')}); old code over a newer schema goes to the PM`;
  if (c.revertTree === null) return 'a later merge touched the same lines, so the revert no longer restores a state main held; this goes to the PM';
  if (c.revertTree === c.mainTree) return 'main no longer holds any of its change (already rolled back?)';
  return null;
}

export type Run = {
  head_sha?: unknown;
  event?: unknown;
  status?: unknown;
  conclusion?: unknown;
  created_at?: unknown;
  html_url?: unknown;
};
export type Verdict = { verdict: 'PASS' | 'WAIT' | 'FAIL'; why: string };

/**
 * Did the deploy run for a merge pass? `contains(sha)` says whether a commit holds the
 * merge (a later run deploys everything owed at its commit, so it covers a queued run it
 * replaced). Anything that is neither a pass nor still running is a failure.
 */
export function deployVerdict(
  runs: Run[],
  mergeSha: string,
  contains: (sha: string) => boolean,
  mergedAt: Date,
  now: Date,
): Verdict {
  const pushes = runs.filter((r) => r.event === 'push' && typeof r.head_sha === 'string');
  const own = pushes.filter((r) => r.head_sha === mergeSha);
  const later = pushes.filter((r) => r.head_sha !== mergeSha && contains(r.head_sha as string));
  const url = (r: Run) => (typeof r.html_url === 'string' ? r.html_url : 'the run');
  const settled = (r: Run) => r.status === 'completed' && r.conclusion !== 'cancelled' && r.conclusion !== 'skipped';
  const byAge = (a: Run, b: Run) => String(a.created_at).localeCompare(String(b.created_at));

  for (const group of [own, later]) {
    const done = group.filter(settled).sort(byAge)[0];
    if (done) {
      return done.conclusion === 'success'
        ? { verdict: 'PASS', why: `the deploy run passed its checks (${url(done)})` }
        : { verdict: 'FAIL', why: `the deploy run ended ${String(done.conclusion)} (${url(done)})` };
    }
    if (group.some((r) => r.status !== 'completed')) return { verdict: 'WAIT', why: 'the deploy run is still going' };
  }
  const minutes = (now.getTime() - mergedAt.getTime()) / 60_000;
  if (minutes >= NO_RUN_MINUTES) {
    return { verdict: 'FAIL', why: `no deploy run settled for ${mergeSha.slice(0, 7)} within ${NO_RUN_MINUTES} minutes; a check that cannot run counts as a failure` };
  }
  return { verdict: 'WAIT', why: 'no settled deploy run yet' };
}

// `reopens`: the Linear writes `apply` printed as owed (CUL-2914); at least 1 since CUL-2918.
export type LedgerEntry = { pr: number; sha: string; subject: string; files: string[]; why: string; date: string; reopens: number };

/** The one line for the weekly digest. */
export const digestLine = (e: LedgerEntry) => `rollback · #${e.pr} ${e.subject} · ${e.why} · ${e.date}`;

/** Ledger problems; the ledger is the fixture list the self merge gate's tests read (CUL-2874). */
export function ledgerProblems(raw: unknown): string[] {
  const list = (raw as { rollbacks?: unknown })?.rollbacks;
  if (!Array.isArray(list)) return ['rollbacks.json has no `rollbacks` array'];
  return list.flatMap((e: Partial<LedgerEntry>, i) => {
    const bad =
      !Number.isInteger(e.pr) ||
      typeof e.sha !== 'string' ||
      !/^[0-9a-f]{40}$/.test(e.sha) ||
      typeof e.subject !== 'string' ||
      !Array.isArray(e.files) ||
      typeof e.why !== 'string' ||
      !e.why.trim() ||
      typeof e.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(e.date) ||
      !Number.isInteger(e.reopens) ||
      (e.reopens as number) < 0;
    return bad ? [`rollbacks[${i}] is malformed: ${JSON.stringify(e)}`] : [];
  });
}

/** A landing's ledger must be main's plus exactly one well formed entry for this rollback. */
export function ledgerAddsOne(base: unknown, landed: unknown, sha: string): string | null {
  const problems = ledgerProblems(landed);
  if (problems.length) return problems.join('; ');
  const before = ((base as { rollbacks?: unknown[] })?.rollbacks ?? []) as unknown[];
  const after = (landed as { rollbacks: LedgerEntry[] }).rollbacks;
  if (after.length !== before.length + 1) return `the ledger gains ${after.length - before.length} entries, not one`;
  if (JSON.stringify(after.slice(0, before.length)) !== JSON.stringify(before)) return "the ledger rewrites main's entries";
  if (after[after.length - 1].sha !== sha) return `the ledger's new entry names ${after[after.length - 1].sha.slice(0, 7)}, not ${sha.slice(0, 7)}`;
  return null;
}

// ---- a protected rollback reopens its issues (CUL-2910) ------------------------------
// Not `\b`: `cul-77_fix` in a branch name has no word boundary after the number.
const ISSUE = /(?<![A-Za-z0-9])CUL-\d+(?!\d)/gi;

/**
 * Every issue the reverted PR named. The squash commit's body is its commit list, not the
 * PR body (pass 1 found #1606's issue only in its PR body), so the session also passes what
 * the PR's title and body name, read from GitHub: `extra`, unioned here.
 */
export function namedIssues(subject: string, body: string, extra: string[] = []): string[] {
  const ids = new Set(`${subject}\n${body}\n${extra.join(' ')}`.match(ISSUE)?.map((t) => t.toUpperCase()) ?? []);
  return [...ids].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
}

/** Text with no issue token left in it, for the rollback's own commit, ledger and PR. */
export function withoutIssues(text: string): string {
  return text
    .replace(/\s*\((?:[\s,;&]|and|CUL-\d+)*\)/gi, (m) => (/CUL-\d/i.test(m) ? '' : m))
    .replace(ISSUE, 'its issue');
}

/** Why the reverted PR was protected, or [] when it was not: a kept hold, or a path, word or
 *  label A12 lifted to its reviews (CUL-2994). Rules 10 and 11 are the merge's process, not
 *  what the PR touched, so they protect nothing here. */
export function protection(c: Commit, labels: string[] | null, changedLines: { file: string; line: string }[] = []): string[] {
  const r = selfMerge({ files: c.files, deploys: [], changedLines, labels });
  return [...r.reasons.filter((x) => !/^rule 1[01]: /.test(x)), ...r.lifted];
}

export const REOPEN_STATE = 'Todo';
export const REOPEN_LABELS = ['Live harm', 'Waiting on PM'];
export type IssueWrite = { issue: string | null; state: string; addLabels: string[]; comment: string };

export const EVERY_ROLLBACK = "every rollback counts as protected, since its issues' labels live in Linear (CUL-2918)";

/** The Linear writes every rollback owes (CUL-2918), one per named issue (a new issue if none). */
export function issueWrites(r: { pr: number; sha: string; subject: string; why: string; date: string; issues: string[]; reasons: string[] }): IssueWrite[] {
  const reasons = r.reasons.length ? r.reasons : [EVERY_ROLLBACK];
  const shown = reasons.slice(0, 3).join('; ') + (reasons.length > 3 ? `; and ${reasons.length - 3} more` : '');
  const comment =
    `**Reopened by a rollback** of #${r.pr} (\`${r.sha.slice(0, 7)}\`, ${withoutIssues(r.subject)}) on ${r.date}: ${withoutIssues(r.why)}. ` +
    `The fix this issue names is off main until a new PR lands it again. Protected because: ${shown}. (CUL-2910)`;
  const issues = r.issues.length ? r.issues : [null];
  return issues.map((issue) => ({ issue, state: REOPEN_STATE, addLabels: [...REOPEN_LABELS], comment }));
}

/** The lines `apply` prints: the required step. */
export function writeLines(writes: IssueWrite[], pr: number, prUnread = false): string[] {
  return [
    'REQUIRED before the rollback merges: make these Linear writes with your Linear tools (CUL-2910)',
    ...(prUnread ? [`  first read #${pr}'s PR title, body and head branch on GitHub, and make the same two writes for every issue they name that is not below`] : []),
    ...writes.flatMap((w) =>
      w.issue
        ? [`  linear.sh issue update ${w.issue}: state ${w.state}, add-label ${JSON.stringify(w.addLabels)}`, `  linear.sh comment ${w.issue}: ${w.comment}`]
        : [`  linear.sh issue create (team Culprit, #${pr} named no issue): title "A rollback took a protected fix off main (#${pr})", state ${w.state}, labels ${JSON.stringify(w.addLabels)}, description: ${w.comment}`],
    ),
    "  the rollback's branch, PR title and body name none of these issues: a CUL token there closes them on merge",
    `  then, only once they are made, put "${reopensLine(writes.length)}" beside the digest line in the rollback's PR body, as prose (never in code or a quote); merge-check.sh --pr <its number> reads that body from GitHub and holds the rollback until it matches (CUL-2914, CUL-2925)`,
  ];
}

// ---- a hand made revert is held as a rollback (CUL-2918) -----------------------------
// git writes the line itself (`git revert`, GitHub's Revert button); a full or short sha,
// indented by `git merge --squash` (adversarial pass 1).
const REVERTS = /^[ \t]*This reverts commit ([0-9a-f]{7,40})\b/gim;

/**
 * Every sha a branch's commits say they revert, from git's own line. Which of them `apply`
 * made is the caller's to prove (rollback-cli.ts landing): a trailer alone excuses nothing.
 */
export function revertedShas(commits: { message: string }[]): string[] {
  return [...new Set(commits.flatMap(({ message }) => [...message.matchAll(REVERTS)].map((m) => m[1].toLowerCase())))];
}

// ---- the reopens are recorded before a protected rollback lands (CUL-2914) -----------
export const reopensLine = (n: number) => `reopens ${n} issue${n === 1 ? '' : 's'}`;
const REOPENS = /(?<![A-Za-z0-9])reopens (\d+) issues?(?![A-Za-z0-9])/gi;

/** What a landing can prove a rollback owes without Linear: one per issue the squash commit or GitHub's PR names, and never 0 (CUL-2918, CUL-2925). */
export const reopensFloor = (issues: string[]) => Math.max(1, issues.length);

/** Columns of leading space, a tab running to the next multiple of 4 (CommonMark). */
const indentOf = (line: string) => [.../^[ \t]*/.exec(line)![0]].reduce((col, ch) => (ch === '\t' ? col + 4 - (col % 4) : col + 1), 0);

/**
 * The text of a PR body a reader sees as plain prose (CUL-2925): an allowlist, so a doubt
 * drops text. Real prose dropped only holds the rollback; text kept that GitHub hides or
 * shows as code would pass it. Dropped, in this order:
 *  1. fenced code (opened after any indent, list or quote marker, closed only by a bare
 *     fence of its kind; unclosed, it runs to the end);
 *  2. HTML: a comment, a processing instruction, CDATA, a declaration, and any tag with
 *     everything after it to the last close of its name, or to the end (a tag can hide what
 *     it wraps, and an attribute can span lines);
 *  3. per paragraph, code spans (which may cross lines) and strikethrough;
 *  4. per line, after any list markers: a quote, a line starting an HTML block, a reference
 *     or footnote definition, each to its blank line; a line indented 4 columns or more
 *     (code); and any line still holding `<`, an image or a link (a title shows on hover).
 * Adversarial passes 1 and 2 (CUL-2925) found each kind kept in an earlier version.
 */
export function proseOf(body: string): string {
  const unfenced: string[] = [];
  let fence = '';
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    if (fence) {
      const close = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = '';
      continue;
    }
    const open = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})/.exec(line);
    if (open) fence = open[1];
    else unfenced.push(line);
  }
  const text = unfenced
    .join('\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<\?[\s\S]*?(?:\?>|$)/g, ' ')
    .replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/gi, ' ')
    .replace(/<![A-Za-z][\s\S]*?(?:>|$)/g, ' ')
    // Greedy to the LAST close of its name, so a nested one cannot end it early.
    .replace(/<([A-Za-z][\w-]*)(?![\w-])(?:[\s\S]*<\/\1\s*>|[\s\S]*$)/g, ' ')
    // A code span lives within one paragraph but may cross its lines; so may a strikethrough.
    .split(/\n[ \t]*\n/)
    .map((p) => p.replace(/(`+)[\s\S]*?\1/g, ' ').replace(/~~[\s\S]*?~~/g, ' '))
    .join('\n\n');
  const kept: string[] = [];
  let skip = false; // a quote, an HTML block or a definition, to its blank line
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      skip = false;
      kept.push('');
      continue;
    }
    const lead = line.replace(/^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*/, '');
    if (/^>|^<|^\[[^\]]*\]:/.test(lead)) skip = true;
    if (skip || indentOf(line) >= 4 || /<|!\[|\]\(|\]\[/.test(line)) continue;
    kept.push(line);
  }
  return kept.join('\n');
}

/**
 * Why a rollback's reopens are not recorded, or null when they are. `floor` is what the
 * merge check can prove owed without Linear: max(1, the issues the squash commit and
 * GitHub's PR name), for every rollback (CUL-2918, CUL-2925). `body` is the rollback PR's
 * body as GitHub holds it, null when it was not read; `unread` says why.
 */
export function reopensProblem(reopens: number, floor: number, body: string | null, unread = 'its PR was not named (merge-check.sh --pr <n>)'): string | null {
  if (reopens < floor) return `the ledger line records ${reopens} reopens, but the reverted PR is protected and owes at least ${floor}; run rollback-cli.ts apply, never a hand built ledger line`;
  if (reopens === 0) return null;
  if (body === null) return `it owes ${reopens} reopen${reopens === 1 ? '' : 's'}, and its PR body was not read from GitHub: ${unread}`;
  const said = [...proseOf(body).matchAll(REOPENS)].map((m) => Number(m[1]));
  if (!said.length) return `its PR body has no "${reopensLine(reopens)}" line in its prose (code and quotes do not count): make the writes apply printed, then add it`;
  if (said.some((n) => n !== reopens)) return `its PR body says ${said.map(reopensLine).join(', ')}, but apply recorded ${reopensLine(reopens)}`;
  return null;
}
