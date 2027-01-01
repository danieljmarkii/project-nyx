// One ask for a merge, and the record of who said the word (CUL-3230, R4). Pure; the shell
// around it is mergeAsk-cli.ts, and the rule it serves is the steward skill §7.
//
// WHY. A held change was asked about more than once: when its checks were still running, again
// when they were green, and once more because a word typed before the end "did not count". And
// GitHub shows the PM's account on every merge, a session's own included, so in December nobody
// could say whether 41 or 78 of 169 changes had merged themselves.
//
// THE ASK. Everything the PM's word rests on is known before CI ends: the commit, and why the
// merge check holds it. So the ask goes out then, once, with the reasons on screen, and the word
// stands until one of the two moves. Each change's `ask` code is made from exactly those two. The
// same code printed again just before the merge says the word still covers it; any other code
// needs the word again. Nothing is kept in a file: a session on a new machine prints it again.
//
// This opens nothing. The merge check decides what is held, on a fresh read before the merge.
//
// STATED BLIND SPOTS (C-38): that a person typed the words passed in, in that session and under
// that ask, is the session's to see and to say, as every `Review:` line is. A record on a merge
// says who said the word by the account of the session that merged.

import { createHash } from 'node:crypto';

// ---- what the merge check printed -------------------------------------------------------------

export type Checked = {
  head: string; // the commit it read, as short as it printed it
  held: boolean;
  open: boolean; // it said, in its own words, that the gate alone merges it: silence is not that
  why: string[]; // why it is held, and what landing it deploys or edits
  verdict: 'CLEAN' | 'CONFLICT' | 'REVIEW';
};

/** What one run of merge-check.sh said, or why that cannot be read. */
export function readCheck(out: string): Checked | string {
  const lines = out.split('\n').map((l) => l.trimEnd());
  const head = lines.map((l) => /^merge-check: .+ @ ([0-9a-f]{7,40}) on /.exec(l)?.[1]).find(Boolean);
  const verdict = lines.map((l) => /^MERGE CHECK: (CLEAN|CONFLICT|REVIEW)$/.exec(l)?.[1]).filter(Boolean).at(-1);
  if (!head || !verdict) return 'it is no finished run of merge-check.sh';
  if (lines.some((l) => /^ {2}\(\+\d+ more; --all lists them\)$/.test(l))) return 'its list was cut short: run it again with --all';
  // A rollback that edits the gate has no self merge line, and waits for the word all the same.
  const held = lines.includes('self-merge: held') || lines.some((l) => /^production: .*waits for the PM's typed merge$/.test(l));
  const why = lines.flatMap((l) => /^ {2}(?:held|deploys|edits) {2,}(.+)$/.exec(l)?.[0].trim().replace(/ {2,}/, ': ') ?? []);
  if (held && !why.length) return 'it is held and gives no reason';
  const open = !held && lines.some((l) => l === 'self-merge: open' || l.startsWith('production: a rollback of '));
  return { head, held, open, why, verdict: verdict as Checked['verdict'] };
}

// What a session puts right before anybody is asked. Each is a thing it can do without the PM;
// a reason this does not know is the PM's, as today.
const NO_PLAN = /^held: rule 10: no plan was passed/;
// A look at a fix that failed with a round left: not the last one, `look 3 of 3` (CUL-3707).
const ROUND = /^held: rule 10: the second look at \S+'s fix (?:ended|left) .*\(look (\d+) of (?!\1\))\d+\)$/;
// A new guard waits for its reader, not the PM (CUL-3709), unless the PM is asked
// anyway: then that read would clear nothing.
const GUARD_READ = /^held: \S+: a guard test: (?:it is new, or its comments alone changed, and the body has no|its `Guard:` line (?:read|compared with main at) )/;
const FIRST: [RegExp, string][] = [
  [GUARD_READ, 'have a fresh adversarial-reviewer read that guard here, and write its line'],
  [/^held: \S+: a guard test: a `Guard:` line (?:the gate cannot read|names )/, 'write it in the form the steward skill §7 reads'],
  [/; no typed merge clears it$/, 'do what it says'],
  [/^held: rule 10: review \S+ is named in the plan and the body has no `Review:` line/, 'run that review'],
  // One that failed gets its second pass before anybody is asked (§7). A third adversarial is the PM's.
  [/^held: rule 10: review (?!adversarial-reviewer ended \w+ \(pass (?!1 of))\S+ ended (?:FAIL|BROKEN) \(pass (?:1 of \d+|(\d+) of (?!\1\))\d+)\)/, 'fix what it found and run the pass it has left'],
  // Read before the last change, a review of this commit is missing too. An adversarial one may have
  // no pass left, and one that only a session record came after is not worth another.
  [/^held: rule 10: review (?!adversarial-reviewer )\S+ read \S+, and (?!docs\/sessions\/[^\s,]+ changed after it$).* changed after it$/, 'have it read this commit'],
  [/^held: rule 10: review \S+'s commit \S+ is not a commit this clone holds/, 'fetch the branch, or name the commit it read'],
  [/^held: rule 10: a `Review:` line the gate cannot read/, 'write it in the form the steward skill §7 reads'],
  [ROUND, 'fix what it found and have a fresh one read that fix, or say with --no-round that what is left takes a ruling'],
  [NO_PLAN, 'pass the plan comment with --plan, or say with --no-plan that its issue has none'],
  [/^held: rule 10: the PR body was not read/, 'pass the PR with --pr, its head pushed'],
];

/**
 * What the session does before it asks, one line each; none when the ask can go out. `noPlan`: no
 * plan was ever posted on its issue, so there is none to pass, and that hold is the PM's.
 * `noRound`: what a failed look left takes the PM's ruling, not a fix, so no round can clear it.
 */
export function beforeAsking(c: Checked, noPlan = false, noRound = false): string[] {
  const out = c.verdict === 'CONFLICT' ? ['it conflicts with its base: bring that in (the steward skill §3)'] : [];
  const passed = (rule: RegExp) => (noPlan && rule === NO_PLAN) || (noRound && rule === ROUND);
  const theirs = c.why.some((w) => w.startsWith('held: ') && !FIRST.some(([is]) => is.test(w) && !passed(is)));
  for (const w of c.why) {
    const first = FIRST.find(([is]) => is.test(w));
    if (first && !(theirs && first[0] === GUARD_READ) && !passed(first[0])) out.push(`${first[1]}: ${w.replace(/^held: /, '')}`);
  }
  return out;
}

// ---- the ask -----------------------------------------------------------------------------------

/** `checks`: where they stand, `green` when nothing is left to wait for. */
export type Change = { pr: number; title: string; sha: string; checks: string; check: Checked; noRound?: boolean };

/**
 * A native change GitHub had no Mac for, three tries over, is the PM's word too, and a word typed
 * before that was known does not cover it: so it is one of the reasons, and moves the code.
 */
export const withNoMac = (c: Checked, line: string): Checked => ({ ...c, held: true, open: false, why: [...c.why, `held: ${line}`] });

/** Whether a failed look still had a round, which `--no-round` passed by. */
export const roundLeft = (c: Checked): boolean => c.why.some((w) => ROUND.test(w));

/** What the PM's word rests on: this commit of this PR, held for these reasons. */
export function askCode(c: Pick<Change, 'pr' | 'sha'> & { check: Pick<Checked, 'why'> }): string {
  return createHash('sha256').update(JSON.stringify([c.pr, c.sha, [...c.check.why].sort()])).digest('hex').slice(0, 8);
}

const linked = (s: string) => s.replace(/(?<![\w[/-])CUL-\d+(?![\w\]])/g, (id) => `[${id}](https://linear.app/projectnyx/issue/${id})`);
const named = (ns: number[]) => ns.map((n) => `#${n}`).join(ns.length > 2 ? ', ' : ' and ').replace(/, (#\d+)$/, ' and $1');

/**
 * The reasons as the PM reads them: files held for one reason are one line, since #1852 alone was
 * held over 79. The code is made from every one of them all the same.
 */
export function shortReasons(why: string[]): string[] {
  const files = new Map<string, string[]>();
  const out: (string | { reason: string })[] = [];
  for (const w of why) {
    const m = /^held: ([^\s:]+\.\w+): (.+)$/.exec(w);
    if (!m) out.push(w);
    else if (files.has(m[2])) files.get(m[2])!.push(m[1]);
    else {
      files.set(m[2], [m[1]]);
      out.push({ reason: m[2] });
    }
  }
  return out.map((x) => {
    if (typeof x === 'string') return x;
    const of = files.get(x.reason)!;
    return `held: ${x.reason}: ${of.slice(0, 3).join(', ')}${of.length > 3 ? `, and ${of.length - 3} more` : ''}`;
  });
}

/** The one message: why each is held, and one question, last, that names them all. */
export function renderAsk(changes: Change[]): string {
  const ns = changes.map((c) => c.pr);
  const many = ns.length > 1;
  const wait = changes.some((c) => c.checks !== 'green');
  return [
    ...changes.flatMap((c) => [
      `**#${c.pr} · ${linked(c.title)}**`,
      ...shortReasons(c.check.why).map((w) => `- ${linked(w.replace(/^./, (x) => x.toUpperCase()))}`),
      ...(c.noRound ? ['- The session says what is left takes your ruling, not a fix, so it stopped before its last look'] : []),
      `- Checks: ${c.checks}`,
      `- Asked at ${c.sha.slice(0, 7)}, ask ${askCode(c)}`,
      '',
    ]),
    `${wait ? 'Your word counts from now, with checks still running. ' : ''}A new push or a new reason needs your word again.`,
    '',
    `**Merge ${named(ns)}${wait ? ` once ${many ? 'their' : 'its'} checks are green` : ''}? Type \`merge ${ns.join(' ')}\`${many ? ', or only the ones you want' : ''}.**`,
  ].join('\n');
}

// ---- the PM's words ---------------------------------------------------------------------------

const GREEN = /\s+(?:when|once|as soon as|after|if)\s+(?:it|its|it's|they|they're|their|the|all|both|ci|checks?)?(?:\s*(?:is|are|ci|checks?|goes|go|turns?|all|both|have|has))*\s*(?:green|pass(?:es|ed)?)$/;
// What may stand beside a merge: a row started by its number, or thanks. Never `skip`: "skip the last
// one" and "skip PR-02" can each leave out a change this asked about.
const OTHER = /^(?:(?:go|start|launch)(?:\s+(?:and\s+)?(?:pr-\d+[a-z]?|cul-\d+|\d\d[a-z]?))+|please|thanks|thank you|yes|ok|okay)$/;
// An answer to an ask (`answer 7358 a`), typed beside the merge it does not touch (CUL-3703, #1974): one
// option's letter or `go`, and no word more, since any other could hold the merge back.
const ANSWER = /^answer\s+#?\d{4}\s+(?:[a-h]|go)$/;
const LIST = /^#?\d+(?:(?:\s*(?:and|&|\+)\s*|\s+)#?\d+)*$/;

/**
 * The PRs of one ask these words merge, or why they are not read. A bare `merge` is all of them.
 * "When it's green" is no condition of the PM's own, since no merge happens before that; any other
 * condition is, and nobody here can tell when it is met.
 */
export function readWord(text: string, asked: number[]): number[] | string {
  const said = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[`*"“”]/g, '').trim();
  const got = new Set<number>();
  // `merge 18, 19 and 20`: a comma between two numbers is no new clause.
  for (const raw of said.replace(/(\d)\s*,\s*(?:and\s+)?(?=#?\d)/g, '$1 ').split(/[,.;!\n]+|\s+(?:and|then)\s+(?=(?:go|start|launch|answer|merge)\b)/)) {
    const clause = raw.trim();
    if (!clause || OTHER.test(clause) || ANSWER.test(clause)) continue;
    const m = /^(?:please\s+|yes\s+|ok(?:ay)?\s+)?merge(?=\s|$)\s*(.*)$/.exec(clause);
    if (!m) return `"${clause}" is not a merge, and may change what one covers`;
    const what = ` ${m[1]}`.replace(GREEN, '').trim().replace(/^(?:prs?|pull requests?)\s+(?=#?\d)/, '').replace(/\s+(?:please|now)$/, '');
    if (LIST.test(what)) for (const n of what.match(/\d+/g)!) got.add(Number(n));
    else if (/^(?:it|this|now|(?:the |this )?pr)?$/.test(what) && asked.length === 1) got.add(asked[0]);
    else if (/^(?:all|both|them|them all|all of them|both of them|both prs|all prs)?$/.test(what)) asked.forEach((n) => got.add(n));
    else return `"${clause}" does not say which, or adds a condition of its own`;
  }
  if (!got.size) return 'it says no merge';
  const extra = [...got].find((n) => !asked.includes(n));
  return extra === undefined ? asked.filter((n) => got.has(n)) : `#${extra} is not one this asked about`;
}

// ---- the record --------------------------------------------------------------------------------

export type By = { by: 'self' } | { by: 'pm'; session: string };
const RECORD = /^Merged by: (?:(session gate \(self-merge: open\))|PM word, typed in ([\w-]+)) · at ([0-9a-f]{40})$/;

export const recordLine = (who: By, sha: string): string =>
  `Merged by: ${who.by === 'self' ? 'session gate (self-merge: open)' : `PM word, typed in ${who.session}`} · at ${sha}`;

/** Said above a record written once its change had merged: nobody could have been stopped by it. */
export const LATE = 'Written after the merge, which went through with no record:';

/** The body with this record in it, in place of any before it. */
export function withRecord(body: string, line: string): string {
  const kept = body.split('\n').filter((l) => !RECORD.test(l.trimEnd()));
  // Above the line that signs a session's body, which stays the last thing in it.
  const sign = kept.findIndex((l) => /^🤖 Generated with /u.test(l));
  if (sign < 0) return `${kept.join('\n').trimEnd()}\n\n${line}\n`;
  return [...kept.slice(0, sign).join('\n').trimEnd().split('\n'), '', line, '', ...kept.slice(sign)].join('\n');
}

/** Who said merge, by the one record that names the commit that merged; nothing when none does. */
export function whoMerged(body: string | null | undefined, head: string | undefined): 'self' | 'pm' | undefined {
  const lines = (body ?? '').split('\n').map((l) => l.trimEnd()).filter((l) => RECORD.test(l));
  const m = lines.length === 1 ? RECORD.exec(lines[0]) : null;
  if (!m || !head || m[3] !== head) return undefined;
  return m[1] ? 'self' : 'pm';
}
