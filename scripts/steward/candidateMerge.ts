// The candidate merge rule (CUL-2993, Workflow v2 PR-36): ruling A12 as a second verdict
// beside selfMerge.ts, for the replay only. selfMerge.ts is not changed here; PR-37
// (CUL-2994) builds the rule into the gate once the PM has read the replay.
//
// THE RULE (A12, PM, 2026-12-06, "go a, in place"): a green PR merges itself when its
// required checks pass, every review its row names ended PASS (a FAIL or BROKEN verdict,
// or a named review that did not run, holds it), and its diff stays inside the files its
// plan named. Product paths, clinical and privacy words and the held labels stop holding
// by themselves. Still held: the gate's own files (rule 1), migrations until `apply`
// (rule 2), the guarding rules, reviewers and skills (rule 5), and a deploy under the 1.2.0
// checkpoint (rule 9).
//
// Pure: no I/O. selfMerge-replay.ts --prs reads the evidence and calls it.
//
// HOW IT READS, ERRING LOUD (uncertain counts as held, never PASS):
//   - The named reviews are the ones the plan comment's **Reviews.** part names; with no
//     such part, every reviewer the plan names anywhere. The DoD's adversarial line is
//     read whether named or not: a pass that ran and broke is a break.
//   - A verdict is the last pass's: the sentence naming the highest pass number, then the
//     line's first verdict word. A last pass that FAILed, came back BROKEN or found a
//     QUIET case holds, even when the fix after it is mutation-proven: no review read it.
//   - A sentence with no verdict word reads `unread`, and unread holds.
//   - A file is inside the plan when the plan names its path or its basename, or it is the
//     co-located test of a named file. A named folder opens nothing. `docs/sessions/` rides free.
//
// STATED BLIND SPOTS (C-38):
//   - Checks are not replayed: every PR replayed merged green, so the rule's first clause
//     is taken as met.
//   - The reader reads words. A body that says a pass held in words it does not know reads
//     `unread` (held); one that says PASS over a finding it did not fix reads PASS.
//   - `apply` is never assumed: a migration holds here whatever the PM later typed.

import { fileHold, RELEASE, type Release, selfMerge } from './selfMerge.ts';

export type Review = 'adversarial-reviewer' | 'rls-privacy-reviewer' | 'code-reviewer' | 'pm-feature-review' | 'vet-report-cold-read';
export type Verdict = 'PASS' | 'FAIL' | 'BROKEN' | 'N/A' | 'unread' | 'no verdict';
export type ReviewRead = { review: Review; named: boolean; verdict: Verdict; quote: string };

export type CandidateInput = {
  files: string[];
  deploys: string[];
  deployUnread?: string;
  plan: string | null; // the plan comment(s) on the row's issue; null when none was found
  body: string | null; // the PR body; null when none was read
  release?: Release;
};
export type Candidate = { verdict: 'open' | 'held'; reasons: string[]; reviews: ReviewRead[]; outside: string[] };

// ---- the reviews a plan names --------------------------------------------------------
const REVIEW_NAMES: [Review, RegExp][] = [
  ['adversarial-reviewer', /adversarial(-reviewer|\s+(pass|review))/i],
  ['rls-privacy-reviewer', /rls-privacy-reviewer|\bprivacy (pass|review(er)?)\b/i],
  ['code-reviewer', /code-reviewer|\bcode review\b/i],
  ['pm-feature-review', /pm-feature-review|\bproduct review\b/i],
  ['vet-report-cold-read', /vet-report-cold-read|\bcold read\b/i],
];

/** The plan's **Reviews.** part, or null when it has none. */
export function reviewsPart(plan: string): string | null {
  const m = /(?:^|\n)\s*(?:[-*]\s*)?\*\*Review(?:s|ers)?\b[^*\n]*\*\*:?([^]*?)(?=\n\s*\n|\n\s*(?:[-*]\s*)?\*\*[A-Z][^*\n]*\*\*|$)/.exec(plan);
  return m ? m[1] : null;
}

export function namedReviews(plan: string | null): Review[] {
  if (!plan) return [];
  const text = reviewsPart(plan) ?? plan;
  return REVIEW_NAMES.filter(([, re]) => re.test(text)).map(([r]) => r);
}

// ---- reading a verdict ---------------------------------------------------------------
const sentences = (t: string) => t.split(/(?<=[.;])\s+(?=[A-Z*`(])|\n+/).map((s) => s.trim()).filter(Boolean);
const PASS_MARK = /\b(?:[Pp]ass (\d)\b|(first|second|third) pass\b)/g;
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3 };

// Upper-case verdict words are a reviewer's own; the lower-case ones are a session's words
// for the same thing. QUIET is the sort's word for a finding that can quiet a warning.
function verdictOf(s: string): Verdict | null {
  const word = /\b(PASS(?:ED)?|FAIL(?:ED)?|BROKEN|HOLDS|NOT READY|CLINIC-READY|SHIP-SHAPED|NEEDS-WORK)\b/.exec(s)?.[1];
  if (word) return /^(PASS|HOLDS|CLINIC-READY|SHIP-SHAPED)/.test(word) ? 'PASS' : word === 'BROKEN' ? 'BROKEN' : 'FAIL';
  if (/\bbroke\b|\bbreaks\b|\bbroken\b|\bQUIET\b|\bneeds?[- ]work\b|\bneeded work\b/.test(s)) return 'BROKEN';
  if (/\bship[- ]ready\b|\bship[- ]shaped\b|\bno blocking (bug|finding)s?\b/i.test(s)) return 'PASS';
  return null;
}

/** The verdict of the last pass a text describes: the highest numbered pass, then the text's first word. */
export function lastVerdict(text: string): Verdict {
  const t = text.replace(/^[^:]*?:\**\s*/, (h) => (/adversarial|reviewer|review|verdict|pass/i.test(h) ? '' : h));
  if (/^\W*N\/A\b/.test(t)) return 'N/A';
  let max = 0;
  // "No third pass was run" names a pass that never happened.
  for (const m of text.matchAll(PASS_MARK)) if (!/\bno\s+$/i.test(text.slice(Math.max(0, m.index! - 4), m.index))) max = Math.max(max, m[1] ? Number(m[1]) : ORDINAL[m[2]]);
  // "Two passes" with only the first described: the last pass's verdict is not on the page.
  const declared = /\b(two|2) passes\b/i.test(text) ? 2 : /\b(three|3) passes\b/i.test(text) ? 3 : 0;
  if (max > 0 && max < declared) return 'unread';
  if (max > 0) {
    const mark = new RegExp(`\\b(?:[Pp]ass ${max}\\b|${Object.keys(ORDINAL)[max - 1]} pass\\b)`);
    for (const s of sentences(text).filter((x) => mark.test(x))) {
      const v = verdictOf(s);
      if (v) return v;
    }
  }
  // No pass is numbered, or the last one's sentence holds no verdict word: the first
  // upper-case verdict on the line, which is how a reviewer's answer is written.
  const word = /\b(PASS(?:ED)?|FAIL(?:ED)?|BROKEN|HOLDS|NOT READY|CLINIC-READY|SHIP-SHAPED|NEEDS-WORK)\b/.exec(text);
  if (word) return verdictOf(word[0]) ?? 'unread';
  if (max > 0) return 'unread';
  return verdictOf(text) ?? 'unread';
}

// The DoD's adversarial line: a line whose head (before its first colon) says Adversarial,
// with the list lines under it when the head closes the line.
export function adversarialLine(body: string): string | null {
  // The last such line: the DoD sits at the foot, and a bullet higher up can open with
  // the word ("Adversarial pass 1 found …"); a head longer than 80 characters is prose.
  const lines = body.split('\n');
  let i = -1;
  lines.forEach((l, k) => {
    if (/^\s*(?:>\s*)*(?:[-*]\s*|\d+\.\s*)?\**\s*Adversarial\b[^:\n]{0,80}:/i.test(l)) i = k;
  });
  if (i < 0) return null;
  const out = [lines[i]];
  for (let j = i + 1; j < lines.length && /^\s*(?:>\s*)*\s+[-*]|^\s*(?:>\s*)+\s*[-*]/.test(lines[j]); j++) out.push(lines[j]);
  return out.join('\n');
}

const quote = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 160);

/** Every review the row names or the body reports, each with its verdict as read. */
export function readReviews(body: string | null, plan: string | null): ReviewRead[] {
  const named = new Set(namedReviews(plan));
  const out = new Map<Review, ReviewRead>();
  const put = (review: Review, verdict: Verdict, q: string) => {
    const prev = out.get(review);
    // Two reads of one review: the louder one stands.
    const rank: Verdict[] = ['PASS', 'N/A', 'unread', 'no verdict', 'FAIL', 'BROKEN'];
    if (!prev || rank.indexOf(verdict) > rank.indexOf(prev.verdict)) out.set(review, { review, named: named.has(review), verdict, quote: quote(q) });
  };
  const adv = body ? adversarialLine(body) : null;
  if (adv) {
    // The DoD's adversarial line can name the privacy reviewer as the one that ran. An N/A
    // line that goes on to another reviewer's pass is read for that one by its sentences.
    const who: Review = /rls-privacy-reviewer/.test(adv.slice(0, 120)) ? 'rls-privacy-reviewer' : 'adversarial-reviewer';
    put(who, lastVerdict(adv), adv);
  }
  for (const [review, re] of REVIEW_NAMES) {
    if (review === 'adversarial-reviewer' && adv) continue;
    if (!body) continue;
    const said = sentences(body).filter((s) => re.test(s) && s !== adv);
    const reads = said.map(verdictOf).filter((v): v is Verdict => v !== null);
    if (reads.length) {
      const v = reads.includes('BROKEN') ? 'BROKEN' : reads.includes('FAIL') ? 'FAIL' : 'PASS';
      put(review, v, said.find((s) => verdictOf(s) === v) ?? said[0]);
    } else if (named.has(review)) {
      put(review, said.length ? 'unread' : 'no verdict', said[0] ?? 'the body names no verdict for it');
    }
  }
  return [...out.values()].map((r) => ({ ...r, named: named.has(r.review) }));
}

// ---- the files a plan names ------------------------------------------------------------
const FILE_TOKEN = /[\w@.[\]()$+-]*(?:\/[\w@.[\]()$+-]+)*\.(?:tsx?|jsx?|mjs|json|md|sql|sh|ya?ml|html|txt|toml|patch)\b/g;
const base = (f: string) => f.slice(f.lastIndexOf('/') + 1);
const dir = (f: string) => f.slice(0, f.lastIndexOf('/') + 1);
const stem = (f: string) => base(f).split('.')[0];

// Files only: a folder in a plan is prose ("both in `lib/`"), never a licence for the folder.
export function planFiles(plan: string): string[] {
  const files = new Set<string>();
  for (const m of plan.matchAll(FILE_TOKEN)) files.add(m[0].replace(/^[./]+(?=\w)/, ''));
  return [...files].filter((f) => /\w/.test(stem(f) || base(f)));
}

/** The files a merge changed that its plan did not name. */
export function outsidePlan(changed: string[], plan: string): string[] {
  const files = planFiles(plan);
  const full = new Set(files.filter((f) => f.includes('/')));
  // A bare name in the plan (`BookingMenuSheet.tsx`) names that file wherever it sits.
  const bases = new Set(files.filter((f) => !f.includes('/')));
  const isTest = (f: string) => /\.test\.[jt]sx?$|\.test\.\w+\.[jt]sx?$/.test(f);
  return changed.filter((f) => {
    if (f.startsWith('docs/sessions/')) return false;
    if (full.has(f) || [...full].some((n) => f.endsWith(`/${n}`))) return false;
    if (bases.has(base(f))) return false;
    // A co-located test of a named file: the same folder and the same first word.
    if (isTest(f)) {
      const named = [...files].filter((n) => !isTest(n));
      if (named.some((n) => stem(n) === stem(f) && (!n.includes('/') || dir(f).endsWith(dir(n))))) return false;
    }
    return true;
  });
}

// ---- the rule ------------------------------------------------------------------------------
// fileHold's reasons that A12 keeps: rule 1 (gate), rule 2 (migrations) and rule 5 (what
// clinical and privacy work is held to). Every other fileHold reason is a product path,
// a kept path or a function, which A12 stops holding by itself.
const KEPT_RULES: [RegExp, string][] = [
  [/^the gate's own files$/, 'rule 1, the gate\'s own files'],
  [/^a migration /, 'rule 2, a migration holds until the PM types `apply`'],
  [/^a rule, reviewer or skill /, 'rule 5, a rule, reviewer or skill clinical or privacy work is held to'],
  [/^a guard /, 'rule 5, a guard'],
  [/^a clinical research brief$/, 'rule 5, a research brief'],
  [/^a spec or doc over a /, 'rule 5, a spec or doc named for a clinical or privacy surface'],
  [/^code or data under docs\//, 'code or data under docs/ (a test can import it; uncertain counts as held)'],
];

export function candidateMerge(input: CandidateInput): Candidate {
  const release = input.release ?? RELEASE;
  const files = input.files.map((f) => f.trim()).filter(Boolean);
  const reasons: string[] = [];
  if (!files.length) reasons.push('nothing to land was read (uncertain counts as held)');

  for (const f of files) {
    const why = fileHold(f);
    if (!why) continue;
    const kept = KEPT_RULES.find(([re]) => re.test(why));
    if (kept) reasons.push(`${f}: ${kept[1]}`);
  }

  if (input.deployUnread) reasons.push(`rule 9, what this merge deploys is unread: ${input.deployUnread}`);
  if ((input.deploys.length || input.deployUnread) && release.shipped && !release.reconfirmed) {
    reasons.push('rule 9, the 1.2.0 checkpoint: a change that deploys waits for the PM to reconfirm');
  }

  const reviews = readReviews(input.body, input.plan);
  if (input.body === null) reasons.push('the PR body was not read, so no review verdict is (unread holds)');
  if (input.plan === null) reasons.push('no plan comment was found on the issue, so neither the named reviews nor the named files are known');
  for (const r of reviews) {
    if (r.verdict === 'PASS') continue;
    if (r.verdict === 'N/A' && !r.named) continue;
    const why =
      r.verdict === 'no verdict'
        ? 'named in the plan, and the body gives no verdict for it (did not run, or not reported)'
        : r.verdict === 'N/A'
          ? 'named in the plan and reported N/A'
          : r.verdict === 'unread'
            ? 'its verdict could not be read (unread holds)'
            : `its last pass ended ${r.verdict}`;
    reasons.push(`review ${r.review}: ${why}`);
  }

  const outside = input.plan === null ? [] : outsidePlan(files, input.plan);
  if (outside.length) reasons.push(`outside the plan's files: ${outside.slice(0, 6).join(', ')}${outside.length > 6 ? `, and ${outside.length - 6} more` : ''}`);

  const unique = [...new Set(reasons)];
  return { verdict: unique.length ? 'held' : 'open', reasons: unique, reviews, outside };
}

// ---- one replayed PR: today's verdict beside the candidate's --------------------------------
export type ReplayInput = {
  files: string[];
  changedLines: { file: string; line: string }[];
  deploys: string[];
  deployUnread?: string;
  labels: string[] | null; // the named issues' labels; null when the replay was not given them
  body: string | null;
  plan: string | null;
  release?: Release;
};
export type ReplayRow = { today: { verdict: 'open' | 'held'; reasons: string[] }; candidate: Candidate };

export function replayRow(input: ReplayInput): ReplayRow {
  const today = selfMerge({ files: input.files, deploys: input.deploys, deployUnread: input.deployUnread, changedLines: input.changedLines, labels: input.labels, applied: null, release: input.release });
  const candidate = candidateMerge({ files: input.files, deploys: input.deploys, deployUnread: input.deployUnread, plan: input.plan, body: input.body, release: input.release });
  return { today: { verdict: today.verdict, reasons: today.reasons }, candidate };
}
