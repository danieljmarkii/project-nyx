// The grooming pass's write predicates, in code (CUL-926, docs/workflow-retro-2026-09.md §4 Q2).
//
// WHY CODE. These rules lived as paragraphs in `.claude/skills/backlog-groomer/SKILL.md`, and
// prose cannot be mutation-tested: CUL-921 found two of its detectors had never fired since
// they were written. Every clause here is proven by a mutant in `guards/groomPredicates.test.ts`
// that breaks this file's text and must turn a case red. Where this file and the skill's prose
// disagree, this file wins and the prose is the bug.
//
// EXPECTED YIELD: approximately nothing. Two consecutive passes found zero status drift, and
// the GitHub↔Linear integration already closes anything an attached PR merges. The one case
// that genuinely fires is an issue whose `/wrap` backstop attached a PR but never set `state`.
// A future session that widens a clause to make a pass look productive is the failure this
// paragraph exists to name in advance.
//
// LIVENESS (the 779-branch lesson, CUL-921): no detector here rests on the mere existence of a
// ref, a file or a label. A claim is abandoned by its branch tip's DATE, never by whether the
// branch exists (790 of 800 remote heads are claim branches nobody prunes). The one label read,
// `Waiting on PM`, only ever REFUSES a write; it never causes one.
//
// Pure functions over facts a caller gathers, except `isAncestorOfMain`, the one git call.
// No Linear or GitHub I/O lives here; the pass that gathers facts is PR-21 (CUL-928).

import { spawnSync } from 'node:child_process';

/** Why `closeEligible` refused. A verdict always says why: a bare `false` can be false for the
 *  wrong reason and stay green when a clause dies (CUL-921's exit-code test did exactly that). */
export type CloseReason =
  | 'no-merged-attachment' // clause 1: no merged PR carries an attachment on this issue
  | 'no-second-signal' // clause 1: attached, but nothing ties the issue to that PR's intent
  | 'merge-not-on-main' // clause 2: git says the merge commit is not on origin/main
  | 'merge-unverified' // clause 2: git could not answer (shallow clone, unknown commit)
  | 'open-sub-issues' // clause 3: an umbrella with open children
  | 'names-other-issues' // clause 3: an umbrella by its description
  | 'unchecked-box' // clause 4
  | 'waiting-on-pm' // clause 5
  | 'function-held'; // clause 6

/** What `git merge-base --is-ancestor <sha> origin/main` said. */
export type Ancestry = 'yes' | 'no' | 'unknown';

export interface LinkedPr {
  number: number;
  merged: boolean;
  /** The squash commit on the base. Never the PR's head: a squash merge's head is not on main. */
  mergeCommitSha: string | null;
  title: string;
  body: string;
  headRef: string;
  /** A Linear attachment for this PR exists on the issue. A bare `CUL-NNN` mention is not one. */
  attached: boolean;
  /** `isAncestorOfMain(mergeCommitSha)`; the gatherer (PR-21, CUL-928) wires it. */
  onMain: Ancestry;
}

export interface CloseFacts {
  id: string; // `CUL-NNN`
  description: string;
  labels: string[];
  /** null when the children could not be counted: refused as `open-sub-issues`. */
  openSubIssues: number | null;
  /** Branches named by the issue's claim comments (`**Claimed** — branch \`…\``). */
  claimBranches: string[];
  prs: LinkedPr[];
  /** `holds` from `origin/main`'s `supabase/functions/deploy-manifest.json`, keyed by function. */
  /** null when the manifest could not be read: refused as `function-held`, never read as `{}`. */
  holds: Record<string, unknown> | null;
}

export interface CloseVerdict {
  eligible: boolean;
  reasons: CloseReason[];
  /** The PR that carries the close, and which second signal it carried. */
  pr: number | null;
  signal: 'keyword' | 'claim-branch' | null;
}

const CLOSING_WORDS = 'close[sd]?|closing|fix(?:e[sd])?|fixing|resolve[sd]?|resolving|complete[sd]?|completing';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A closing keyword naming exactly this id, in the PR's title or body (`Fixes CUL-12`, `closes: CUL-12`).
 *  Never a negated one (`does not fix CUL-12`, `doesn’t`, `without closing`, `cannot fix`) or a compound (`hot-fix CUL-12`). */
export function hasClosingKeyword(pr: Pick<LinkedPr, 'title' | 'body'>, id: string): boolean {
  const re = new RegExp(`(?<!(?:\\bnot|\\bnever|\\bwithout|\\bcannot|n['’]t)\\s{1,3})(?<![\\w-])(?:${CLOSING_WORDS})\\b:?\\s+${escape(id)}(?!\\d)`, 'i');
  return re.test(pr.title) || re.test(pr.body);
}

/** Every other `CUL-NNN` the description names, once each. */
export function otherIssueIds(description: string, id: string): string[] {
  const ids = new Set(description.match(/\bCUL-\d+\b/g) ?? []);
  ids.delete(id);
  return [...ids];
}

const labelKey = (l: string) => l.trim().toLowerCase();

export function closeEligible(f: CloseFacts): CloseVerdict {
  const reasons: CloseReason[] = [];
  let pr: number | null = null;
  let signal: CloseVerdict['signal'] = null;

  // Clause 1: a merged PR carrying an attachment, plus a second signal tying the issue to THAT
  // PR. An attachment alone is not intent: #829's title range `CUL-919 … CUL-928` attached both
  // endpoints, and neither was started (retro §2 F6).
  const attached = f.prs.filter((p) => p.merged && p.attached);
  const signalled = attached
    .map((p) => ({
      p,
      s: hasClosingKeyword(p, f.id) ? ('keyword' as const) : f.claimBranches.includes(p.headRef) ? ('claim-branch' as const) : null,
    }))
    .filter((x) => x.s !== null);
  if (attached.length === 0) reasons.push('no-merged-attachment');
  else if (signalled.length === 0) reasons.push('no-second-signal');
  else {
    // Clause 2: git, not the API, says the merge commit is on origin/main.
    const onMain = signalled.find((x) => x.p.mergeCommitSha !== null && x.p.onMain === 'yes');
    if (onMain) {
      pr = onMain.p.number;
      signal = onMain.s;
    } else if (signalled.some((x) => x.p.mergeCommitSha !== null && x.p.onMain === 'no')) reasons.push('merge-not-on-main');
    else reasons.push('merge-unverified');
  }

  // Clause 3: the umbrella test.
  if (f.openSubIssues === null || f.openSubIssues > 0) reasons.push('open-sub-issues');
  if (otherIssueIds(f.description, f.id).length >= 2) reasons.push('names-other-issues');

  // Clause 4: no unchecked box in the description (bulleted, numbered or quoted).
  if (/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \]/m.test(f.description)) reasons.push('unchecked-box');

  // Clause 5: its remainder is the PM's, so by definition not in a diff.
  if (f.labels.some((l) => labelKey(l) === 'waiting on pm')) reasons.push('waiting-on-pm');

  // Clause 6: merged into a held function is not live, so not done (CUL-1147: merged is live
  // unless held; the old per-function pending ledger is gone).
  const named = (fn: string) => new RegExp(`(?<![\\w-])${escape(fn)}(?![\\w-])`).test(f.description);
  if (f.holds === null || Object.keys(f.holds).some(named)) reasons.push('function-held');

  const eligible = reasons.length === 0;
  return { eligible, reasons, pr: eligible ? pr : null, signal: eligible ? signal : null };
}

// ── The flip-back ───────────────────────────────────────────────────────────────────────────

export type Field = 'state' | 'priority' | 'labels' | 'duplicateOf' | 'parentId' | 'description';

export interface FieldChange {
  field: Field;
  at: string; // ISO-8601 UTC
  /** `pass` when the change matches a pass's own signed audit comment; anyone else is `other`. */
  by: 'pass' | 'other';
}

/** A field a person moved after a pass set it is never re-written: their move is the answer. */
export function passMayWrite(history: FieldChange[], field: Field): { may: boolean; reason: 'flipped-back' | null } {
  // An unparseable time cannot be ordered, so a person's move could sort before the pass's.
  if (history.some((h) => h.field === field && !Number.isFinite(Date.parse(h.at)))) return { may: false, reason: 'flipped-back' };
  const changes = history.filter((h) => h.field === field).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const firstPass = changes.findIndex((h) => h.by === 'pass');
  const flipped = firstPass >= 0 && changes.slice(firstPass + 1).some((h) => h.by === 'other');
  return flipped ? { may: false, reason: 'flipped-back' } : { may: true, reason: null };
}

// ── Step 4: what `In Progress` means ────────────────────────────────────────────────────────

export const STALE_DAYS = 14;

export type ClaimShape =
  | 'in-review' // an open PR references it (step 2's write)
  | 'merged' // a merged PR references it (step 1 decides)
  | 'in-flight' // the newest claim's branch tip is recent
  | 'blocked-on-pm' // the label, or a comment after the claim says the wait is the PM's
  | 'abandoned' // the one write: → Todo
  | 'claim-unreadable' // a claim whose branch tip could not be read: absence is not evidence
  | 'never-claimed'; // no live claim: report, never a write (L7)

export interface ClaimFacts {
  labels: string[];
  comments: { body: string; createdAt: string }[];
  openPrs: number[];
  mergedPrs: number[];
  /** Tip commit date per branch, ISO-8601; null when the tip could not be read. */
  branchTips: Record<string, string | null>;
}

export interface ClaimVerdict {
  shape: ClaimShape;
  branch: string | null;
  tip: string | null;
}

const CLAIM = /^\*\*Claimed\*\*\s*[—–-]+\s*branch\s+`([^`]+)`/m;
const RELEASED = /\bclaim (?:is )?released\b|\breleases? (?:the|this|its) claim\b/i;
const PM_WAIT = /\bwaiting on (?:the )?pm\b|\bblocked on the pm\b/i;

/** First match wins, in this order; the order is part of the predicate (CUL-425 is both
 *  never-claimed and blocked on the PM, and blocked must win). */
export function staleClaim(f: ClaimFacts, now: Date): ClaimVerdict {
  const none = { branch: null, tip: null };
  if (f.openPrs.length > 0) return { shape: 'in-review', ...none };
  if (f.mergedPrs.length > 0) return { shape: 'merged', ...none };

  // The NEWEST claim-bearing comment, not the first (CUL-847 re-claimed and released).
  const byTime = [...f.comments].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  let claimAt = -1;
  byTime.forEach((c, i) => {
    if (CLAIM.test(c.body)) claimAt = i;
  });
  const after = claimAt >= 0 ? byTime.slice(claimAt + 1) : byTime;
  const branch = claimAt >= 0 ? (byTime[claimAt].body.match(CLAIM)?.[1] ?? null) : null;
  const tip = branch ? (f.branchTips[branch] ?? null) : null;
  // Live as of the later of the tip and the claim itself: a fresh claim on an old branch is in
  // flight. An unparseable tip is unreadable, never old (NaN would fall through to abandoned).
  const tipMs = tip === null ? NaN : Date.parse(tip);
  const ageDays = Number.isFinite(tipMs) ? (now.getTime() - Math.max(tipMs, Date.parse(byTime[claimAt].createdAt) || 0)) / 86_400_000 : null;

  if (branch && ageDays !== null && ageDays <= STALE_DAYS) return { shape: 'in-flight', branch, tip };
  if (f.labels.some((l) => labelKey(l) === 'waiting on pm') || after.some((c) => PM_WAIT.test(c.body))) {
    return { shape: 'blocked-on-pm', branch, tip };
  }
  if (!branch || after.some((c) => RELEASED.test(c.body))) return { shape: 'never-claimed', branch, tip };
  if (ageDays === null) return { shape: 'claim-unreadable', branch, tip };
  return { shape: 'abandoned', branch, tip };
}

// ── Clause 2's evidence ─────────────────────────────────────────────────────────────────────

export type GitRunner = (args: string[], cwd: string) => { status: number | null };

const realGit: GitRunner = (args, cwd) => spawnSync('git', args, { cwd, stdio: 'ignore' });

/** `git merge-base --is-ancestor`: exit 0 yes, 1 no, anything else (an unknown commit in a
 *  shallow clone, a missing ref) unknown, which refuses rather than guesses. */
export function isAncestorOfMain(sha: string, cwd: string, git: GitRunner = realGit, main = 'origin/main'): Ancestry {
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) return 'unknown';
  const { status } = git(['merge-base', '--is-ancestor', sha, main], cwd);
  return status === 0 ? 'yes' : status === 1 ? 'no' : 'unknown';
}
