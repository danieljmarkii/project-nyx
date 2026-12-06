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
//     such part, or an empty one, every reviewer the plan names anywhere. A plan that names
//     no review holds: whether A12 lets such a row merge with no review is the PM's ruling
//     (filed from CUL-2993), and while it waits the louder side stays on.
//   - The DoD's adversarial line is read whether named or not: a pass that ran and broke is
//     a break. It is the line inside `## Definition of Done` when the body has one.
//   - A verdict is the last pass's: every sentence naming the highest pass number, the
//     louder read winning, then the block's first upper-case verdict word. A last pass that
//     FAILed, came back BROKEN or found a QUIET case holds, even when the fix after it is
//     mutation-proven: no review read it. A PASS beside a QUIET finding, a break or a
//     not-run outside the earlier passes' own sentences reads `unread`.
//   - A sentence with no verdict word reads `unread`, and unread holds. A named review the
//     body calls skipped or not run reads `no verdict`, whatever else the sentence says.
//   - A file is inside the plan only when the plan names its full path, or its bare
//     basename (once, for one file), or it is the co-located `.test` of a named file. The
//     whole plan is read (14 of the pilot's 29 have no Files part, and a ruling inside a
//     plan can approve a file), but for its "What I read", "What I found" and "Not touched"
//     parts and any sentence saying a file is left alone. A named folder opens nothing.
//     `docs/sessions/` rides free.
//
// STATED BLIND SPOTS (C-38):
//   - Checks are not replayed: every PR replayed merged green, so the rule's first clause
//     is taken as met.
//   - The reader reads words. A body that says a pass held in words it does not know reads
//     `unread` (held); one that says PASS over a finding it names in no word above reads PASS.
//   - The commit a review read is not compared with the merged head: a change after the
//     last pass counts as reviewed (#1649's last change is after its PASS, and louder).
//   - `apply` is never assumed: a migration holds here whatever the PM later typed.
//   - A review named in words the reader does not know ("the Biostatistician pass") is
//     not required. Real plans name agents in backticks; a prose reader is a replay tool,
//     never a gate: PR-37 needs a fixed verdict line (CUL-3004).
//   - The 1.2.0 checkpoint is read as it stands now, not as it stood at each merge.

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

// ---- the parts of a plan -------------------------------------------------------------------
const REVIEW_NAMES: [Review, RegExp][] = [
  ['adversarial-reviewer', /adversarial(-reviewer|\s+(pass|review))/i],
  ['rls-privacy-reviewer', /rls-privacy-reviewer|\bprivacy (pass|review(er)?)\b/i],
  ['code-reviewer', /code-reviewer|\bcode review\b/i],
  ['pm-feature-review', /pm-feature-review|\bproduct review\b/i],
  ['vet-report-cold-read', /vet-report-cold-read|\bcold read\b/i],
];

// A part opens on a bold head at a line's start (`**Files.**`, `**Reviewers:**`) and runs
// to the next bold head that opens a line with no list marker, or to the comment's end.
function part(plan: string, head: RegExp): string | null {
  const lines = plan.split('\n');
  const out: string[] = [];
  let open = false;
  for (const l of lines) {
    const bold = /^\s*\*\*([^*\n]+)\*\*/.exec(l);
    if (bold) {
      if (open) break;
      if (head.test(bold[1])) {
        open = true;
        out.push(l.slice(bold.index + bold[0].length));
        continue;
      }
    }
    if (/^<!-- comment /.test(l) && open) break;
    if (open) out.push(l);
  }
  return open ? out.join('\n') : null;
}

/** The plan's **Reviews.** part, or null when it has none. */
export function reviewsPart(plan: string): string | null {
  return part(plan, /^Review(s|ers)?\b/i);
}

export function namedReviews(plan: string | null): Review[] {
  if (!plan) return [];
  const text = reviewsPart(plan)?.trim() || plan;
  return REVIEW_NAMES.filter(([, re]) => re.test(text)).map(([r]) => r);
}

// ---- reading a verdict ---------------------------------------------------------------
const sentences = (t: string) => t.split(/(?<=[.;])\s+(?=[A-Z*`(])|\n+/).map((s) => s.trim()).filter(Boolean);
const PASS_MARK = /\b(?:[Pp]ass (\d)\b|(first|second|third) pass\b)/g;
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3 };
const UPPER = /\b(PASS(?:ED|ES)?|FAIL(?:ED|S)?|BROKEN|HOLDS|NOT READY|CLINIC-READY|SHIP-SHAPED|NEEDS-WORK)\b/;
// The session's own words for a break, and for a pass that never ran.
// Session words in any case; a reviewer's verdict words in capitals only ("a failed read"
// is prose, "FAIL" is a verdict).
const BREAK_WORDS = /\bbroke\b|\bbreaks\b|\bbroken\b|\bquiet\b|\bneeds?[- ]work\b|\bneeded work\b|\b(did not|didn't|does not|not) pass\b|\bnot (ship[- ]ready|ship[- ]shaped|clinic[- ]ready)\b/i;
const BREAK_VERDICT = /\bINSUFFICIENT\b|\bNOT [A-Z-]*READY\b|\bFAIL(?:ED|S)?\b|\bBROKEN\b|\bNEEDS-WORK\b/;
const BREAK = { test: (x: string) => BREAK_WORDS.test(x) || BREAK_VERDICT.test(x) };
const NOT_RUN = /\b(not run|was not run|wasn't run|did not run|didn't run|skipped|not reviewed|not re-?run|not re-?reviewed|not been reviewed|deferred|not needed|waived|no (adversarial )?pass has read|which no [\w -]*pass has read)\b/i;

// Upper-case verdict words are a reviewer's own; the lower-case ones are a session's words
// for the same thing. A break word beside a PASS word wins: the louder read stands.
function verdictOf(s: string): Verdict | null {
  const word = UPPER.exec(s)?.[1];
  const broke = BREAK.test(s);
  // The loudest word in the sentence stands: "PASS on sync, FAIL on session" is a FAIL.
  if (/\bFAIL(?:ED|S)?\b|\bNOT [A-Z-]*READY\b/.test(s)) return 'FAIL';
  if (/\bBROKEN\b|\bNEEDS-WORK\b|\bINSUFFICIENT\b/.test(s)) return 'BROKEN';
  if (word) {
    if (/^(PASS|HOLDS|CLINIC-READY|SHIP-SHAPED)/.test(word) && !/^PASSES$/.test(word)) return broke ? 'BROKEN' : 'PASS';
    return word === 'BROKEN' ? 'BROKEN' : word === 'PASSES' ? null : 'FAIL';
  }
  if (broke) return 'BROKEN';
  if (/\bship[- ]ready\b|\bship[- ]shaped\b|\bno blocking (bug|finding)s?\b/i.test(s)) return 'PASS';
  return null;
}

const LOUDNESS: Verdict[] = ['PASS', 'N/A', 'unread', 'no verdict', 'FAIL', 'BROKEN'];
const louder = (a: Verdict, b: Verdict) => (LOUDNESS.indexOf(b) > LOUDNESS.indexOf(a) ? b : a);

/** The verdict of the last pass a text describes; see the header for the order it reads in. */
export function lastVerdict(text: string): Verdict {
  const t = text.replace(/^[^:]*?:\**\s*/, (h) => (/adversarial|reviewer|review|verdict|pass/i.test(h) ? '' : h));
  let max = 0;
  // "No third pass was run" and "a third pass was not run" name a pass that never happened.
  for (const m of text.matchAll(PASS_MARK)) {
    const before = text.slice(Math.max(0, m.index! - 4), m.index);
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 20);
    if (/\bno\s+$/i.test(before) || NOT_RUN.test(after)) continue;
    max = Math.max(max, m[1] ? Number(m[1]) : ORDINAL[m[2]]);
  }
  // An N/A with no pass after it is an N/A; one that goes on to a pass is read for the pass.
  // A PASS in a sentence naming another reviewer ("The privacy pass read …: PASS") is that
  // reviewer's, not this one's.
  const own = sentences(t).filter((x) => !/privacy|code-reviewer|code review|pm-feature|product review|cold read/i.test(x));
  if (/^\W*N\/A\b/.test(t) && max === 0 && !own.some((x) => BREAK.test(x) || /\b(PASS|HOLDS)\b/.test(x.replace(/^\W*N\/A/, '')))) return 'N/A';
  // "Two passes" with only the first described: the last pass's verdict is not on the page.
  const declared = /\b(two|2) passes\b/i.test(text) ? 2 : /\b(three|3) passes\b/i.test(text) ? 3 : 0;
  if (max > 0 && max < declared) return 'unread';
  const all = sentences(text);
  const markOf = (n: number) => new RegExp(`\\b(?:[Pp]ass ${n}\\b|${Object.keys(ORDINAL)[n - 1]} pass\\b)`);
  let v: Verdict | null = null;
  if (max > 0) {
    for (const s of all.filter((x) => markOf(max).test(x))) {
      const r = verdictOf(s);
      if (r) v = v ? louder(v, r) : r;
    }
  }
  // No verdict in the last pass: only a word outside every earlier pass's sentence may
  // stand ("Pass 1: PASS. Pass 2 at b: copy fixed." is unread, never pass 1's PASS).
  const earlierOnly = (x: string) => Array.from({ length: Math.max(0, max - 1) }, (_, i) => i + 1).some((n) => markOf(n).test(x)) && !markOf(max).test(x);
  if (!v) {
    const rest = all.filter((x) => !earlierOnly(x));
    for (const x of rest) {
      const r = UPPER.test(x) ? verdictOf(x) : null;
      if (r) v = v ? louder(v, r) : r;
    }
    if (!v && max === 0) v = verdictOf(text);
  }
  if (!v) return 'unread';
  // A PASS stands only when nothing outside the earlier passes' own sentences says a break,
  // a QUIET finding or a pass not run ("One QUIET residual stands", "re-run at b: BROKEN").
  if (v === 'PASS') {
    if (all.some((x) => !earlierOnly(x) && (BREAK.test(x) || NOT_RUN.test(x)))) return 'unread';
  }
  return v;
}

// The DoD's adversarial line: a line whose head (before its first colon) says Adversarial,
// with the lines under it until a blank line or the next item of the DoD's own list.
export function adversarialLine(body: string): string | null {
  const lines = body.split('\n');
  const HEAD = /^\s*(?:>\s*)*(?:[-*]\s*|\d+\.\s*)?\**\s*Adversarial\b[^:\n]{0,80}:/i;
  // Inside `## Definition of Done` when the body has one; else the last such line, since a
  // bullet higher up can open with the word ("Adversarial pass 1 found …").
  const dod = lines.findIndex((l) => /^#{1,6}\s*Definition of Done/i.test(l));
  let i = -1;
  if (dod >= 0) {
    for (let k = dod + 1; k < lines.length && !/^#{1,6}\s/.test(lines[k]); k++) if (HEAD.test(lines[k]) && i < 0) i = k;
  }
  if (i < 0) lines.forEach((l, k) => (HEAD.test(l) ? (i = k) : undefined));
  if (i < 0) return null;
  const out = [lines[i]];
  const lead = (l: string) => /^[\s>]*/.exec(l)![0].length;
  const isItem = (l: string) => /^[\s>]*(?:[-*]|\d+\.)\s/.test(l);
  for (let j = i + 1; j < lines.length && lines[j].trim(); j++) {
    // The DoD's next item (`4. **QA script:**`, `QA script: below`) ends it; a following
    // `Pass 2 …` line does not.
    if (isItem(lines[i]) && isItem(lines[j]) && lead(lines[j]) <= lead(lines[i])) break;
    if (!isItem(lines[i]) && lead(lines[j]) === 0 && /^[A-Z][\w /]{0,30}:/.test(lines[j]) && !/^Pass\b/i.test(lines[j])) break;
    out.push(lines[j]);
  }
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
    if (!prev || louder(prev.verdict, verdict) !== prev.verdict) out.set(review, { review, named: named.has(review), verdict, quote: quote(q) });
  };
  const adv = body ? adversarialLine(body) : null;
  let advTaken = false;
  if (adv) {
    // The DoD's adversarial line can name the privacy reviewer as the one that ran; then
    // the adversarial reviewer is still read by its own sentences.
    const who: Review = /rls-privacy-reviewer/.test(adv.slice(0, 120)) ? 'rls-privacy-reviewer' : 'adversarial-reviewer';
    put(who, lastVerdict(adv), adv);
    advTaken = who === 'adversarial-reviewer';
    // The rest of the body can only make it louder: a second pass on its own line, a
    // residual the reviewer left standing ("the adversarial reviewer's QUIET finding stands").
    const rest = body!.split(adv).join('\n');
    for (const x of sentences(rest).filter((y) => /adversarial|\b[Pp]ass \d\b|\b(second|third|final|last) pass\b|\bre-?run\b/i.test(y))) {
      const r = verdictOf(x);
      if (r === 'BROKEN' || r === 'FAIL') put(who, r, x);
      else if (NOT_RUN.test(x) && /re-?review|re-?run|no [\w ]*pass/i.test(x)) put(who, 'unread', x);
    }
  }
  for (const [review, re] of REVIEW_NAMES) {
    if (review === 'adversarial-reviewer' && advTaken) continue;
    if (!body) continue;
    const said = sentences(body).filter((s) => re.test(s));
    const notRun = said.find((s) => NOT_RUN.test(s));
    if (named.has(review) && notRun) {
      put(review, 'no verdict', notRun);
      continue;
    }
    const reads = said.map(verdictOf).filter((v): v is Verdict => v !== null);
    if (reads.length) {
      const v = reads.reduce(louder);
      put(review, v, said.find((s) => verdictOf(s) === v) ?? said[0]);
      // A later sentence naming the review with no verdict word ("a second run found a
      // race; fixed") leaves its last read unknown.
      const lastRead = said.map((x) => verdictOf(x) !== null).lastIndexOf(true);
      if (said.slice(lastRead + 1).length) put(review, 'unread', said[lastRead + 1]);
    } else if (named.has(review)) {
      put(review, said.length ? 'unread' : 'no verdict', said[0] ?? 'the body names no verdict for it');
    }
  }
  return [...out.values()].map((r) => ({ ...r, named: named.has(r.review) }));
}

// ---- the files a plan names ------------------------------------------------------------
const FILE_TOKEN = /[\w@.[\]()$+-]*(?:\/[\w@.[\]()$+-]+)*\.(?:tsx?|jsx?|mjs|json|md|sql|sh|ya?ml|html|txt|toml|patch)\b/g;
const ROOTS = /^(app|components|constants|hooks|lib|store|supabase|widgets|scripts|guards|docs|\.claude|\.github|patches|e2e)\//;
const UNTOUCHED = /\b(nothing in|untouched|not touched|not edited|no change to|no edit to|neither file|is not edited|stays? as (it is|is)|not changed|out of scope|stays? out|do not touch|don't touch|left alone|will not edit|won't edit|needs no change|outside my lane|not in this row|not this row's)\b|\bOptions?:/i;
const base = (f: string) => f.slice(f.lastIndexOf('/') + 1);
const dir = (f: string) => f.slice(0, f.lastIndexOf('/') + 1);
const stem = (f: string) => base(f).split('.')[0];
const isTest = (f: string) => /\.test\.[jt]sx?$/.test(f);

// Parts that name files the row reads or leaves alone, never ones it writes.
const NOT_WRITTEN = /^(What I (read|found)|Not touched|Untouched|Not in this row|Out of scope|Residual|Scope note|Open PRs|Production today|Other instances|Where the)/i;
function withoutParts(plan: string): string {
  const out: string[] = [];
  let skip = false;
  for (const l of plan.split('\n')) {
    const bold = /^\s*(?:\*\*([^*\n]+)\*\*|__([^_\n]+)__|#{1,6}\s+(.+))/.exec(l);
    if (bold) skip = NOT_WRITTEN.test((bold[1] ?? bold[2] ?? bold[3]).trim());
    if (!skip) out.push(l);
  }
  return out.join('\n');
}

/** The files the plan names as written: the whole plan, a ruling inside it included, but for
 *  the parts and sentences that name what it read or left alone. Folders are prose. */
export function planFiles(plan: string): string[] {
  const text = withoutParts(plan);
  const files = new Set<string>();
  for (const s of sentences(text).filter((x) => !UNTOUCHED.test(x))) for (const m of s.matchAll(FILE_TOKEN)) files.add(m[0].replace(/^[./]+(?=\w)/, ''));
  return [...files].filter((f) => /\w/.test(stem(f) || base(f)));
}

/** The files a merge changed that its plan did not name. */
export function outsidePlan(changed: string[], plan: string): string[] {
  const files = planFiles(plan);
  const full = files.filter((f) => f.includes('/'));
  // A bare name (`BookingMenuSheet.tsx`) names the one changed file that carries it; a name
  // two changed files share names neither. A partial path (`vetvisits/X.tsx`) is a suffix;
  // a path from the root is the path itself.
  const bare = new Set(files.filter((f) => !f.includes('/')));
  const byBase = new Map<string, number>();
  for (const f of changed) byBase.set(base(f), (byBase.get(base(f)) ?? 0) + 1);
  const named = (f: string) => full.some((n) => n === f || (!ROOTS.test(n) && f.endsWith(`/${n}`))) || (bare.has(base(f)) && byBase.get(base(f)) === 1);
  return changed.filter((f) => {
    if (f.startsWith('docs/sessions/')) return false;
    if (named(f)) return false;
    // A co-located test of a named file: the same folder and the same first word.
    if (isTest(f)) {
      const src = files.filter((n) => !isTest(n) && stem(n) === stem(f));
      if (src.some((n) => (n.includes('/') ? (ROOTS.test(n) ? dir(n) === dir(f) : dir(f).endsWith(dir(n))) : changed.filter((c) => !isTest(c) && base(c) === n && dir(c) === dir(f)).length === 1 || !changed.some((c) => base(c) === n)))) return false;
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
  // A row whose plan names no review: A12 read literally lets it merge with none. That is
  // the PM's ruling to make; until it is made the louder side holds (CUL-2993's brief).
  if (input.plan !== null && namedReviews(input.plan).length === 0) reasons.push('the plan names no review (whether a row may merge with none waits on the PM)');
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
