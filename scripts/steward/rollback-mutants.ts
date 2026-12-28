// Proves the rollback rules (CUL-2885) by breaking the source they guard (C-18: a guard is
// proven by mutation, not by reading the test). Each mutant replaces ONE exact string, runs
// the rollback and deploy suites, expects them RED, and restores the file whatever happens.
//
//   node --experimental-strip-types scripts/steward/rollback-mutants.ts [<part of a check's name>]
//
// Exit 0 when every mutant is killed; 1 when one survives or an anchor no longer matches
// exactly once (fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
type Mutant = { check: string; file: string; from: string; to: string };

const R = 'scripts/steward/rollback.ts';
const CLI = 'scripts/steward/rollback-cli.ts';
const MC = 'scripts/steward/merge-check.sh';
const PLAN = 'scripts/edge-deploy/plan.ts';
const REC = 'scripts/edge-deploy/records.ts';

const MUTANTS: Mutant[] = [
  // Refusals: what goes to the PM.
  { check: 'a migration is refused', file: R, from: 'if (migrations.length) return', to: 'if (migrations.length < 0) return' },
  { check: 'a later merge on the same lines is refused', file: R, from: 'if (c.revertTree === null) return', to: 'if (c.revertTree === "never") return' },
  { check: 'a merge commit is refused', file: R, from: 'if (c.parents !== 1) return', to: 'if (c.parents > 2) return' },
  { check: 'the landing check refuses what check refuses', file: CLI, from: "  if (why) throw new Refused(why);\n  // The ledger line", to: '  // The ledger line' },
  { check: 'any SQL file is a migration', file: R, from: '|\\.sql$/;', to: '/;' },
  { check: 'a later migration is refused', file: R, from: 'if (c.laterMigrations.length) return', to: 'if (c.laterMigrations.length < 0) return' },
  { check: 'undoing a rollback is refused', file: R, from: "if (/^(Rollback #|Revert \")/.test(c.subject) ||", to: 'if (' },
  { check: 'the landing names only the PR\'s own squash merge', file: CLI, from: "  if (findMerge(Number(pr), base) !== sha) throw new Refused(`${sha.slice(0, 7)} is not #${pr}'s squash merge on ${base}`);\n", to: '' },
  { check: 'the landing ledger is one new line for it', file: CLI, from: '  if (ledger) throw new Refused(ledger);\n', to: '' },
  { check: 'a landing with more than the revert is no rollback', file: CLI, from: 'if (extra.length) throw', to: 'if (extra.length < 0) throw' },
  { check: 'apply writes the ledger line', file: CLI, from: '(raw as { rollbacks: LedgerEntry[] }).rollbacks.push(entry);', to: '' },
  // A protected rollback reopens its issues (CUL-2910).
  { check: 'every rollback owes writes (CUL-2918)', file: R, from: '  const reasons = r.reasons.length ? r.reasons : [EVERY_ROLLBACK];\n', to: '  if (!r.reasons.length) return [];\n  const reasons = r.reasons;\n' },
  { check: 'protection is the deny list verdict', file: R, from: 'return [...r.reasons.filter((x) => !/^rule 1[01]: /.test(x)), ...r.lifted];', to: 'return [];' },
  { check: 'protection reads the labels', file: R, from: 'deploys: [], changedLines, labels })', to: 'deploys: [], changedLines, labels: [] })' },
  { check: 'every named issue is reopened', file: R, from: "const issues = r.issues.length ? r.issues : [null];", to: "const issues = r.issues.slice(0, 1);" },
  { check: 'no named issue files a new one', file: R, from: 'r.issues.length ? r.issues : [null]', to: 'r.issues' },
  { check: 'the reopen adds Waiting on PM', file: R, from: "['Live harm', 'Waiting on PM']", to: "['Live harm']" },
  { check: 'the body names its issues too', file: R, from: '`${subject}\\n${body}\\n${extra.join(\' \')}`.match(ISSUE)', to: '`${subject}\\n${extra.join(\' \')}`.match(ISSUE)' },
  { check: "the PR body's issues are reopened too", file: R, from: '`${subject}\\n${body}\\n${extra.join(\' \')}`.match(ISSUE)', to: '`${subject}\\n${body}`.match(ISSUE)' },
  { check: 'a token before an underscore is still an issue', file: R, from: 'CUL-\\d+(?!\\d)/gi', to: 'CUL-\\d+\\b/gi' },
  { check: 'a branch that names an issue is refused', file: CLI, from: "if (namedIssues(branch, '').length || /cul-\\d/i.test(branch)) throw", to: 'if (false) throw' },
  { check: 'the PR body unread counts as protected', file: CLI, from: "  if (prIssues === null) reasons.push(", to: '  if (false) reasons.push(' },
  { check: 'the PR body unread is read first', file: R, from: '...(prUnread ? [', to: '...(false ? [' },
  { check: 'check prints a subject that names no issue', file: CLI, from: 'console.log(`ROLLBACK ${c.sha} #${pr} ${withoutIssues(c.subject)}`);', to: 'console.log(`ROLLBACK ${c.sha} #${pr} ${c.subject}`);' },
  { check: 'an --issues entry that is no issue id is unread', file: CLI, from: "ids.every((x) => /^CUL-\\d+$/i.test(x))", to: 'true' },
  { check: 'labels split on a semicolon too', file: CLI, from: "v.split(/[,;]/)", to: "v.split(',')" },
  { check: 'the rollback commit names no issue', file: CLI, from: "`Rollback #${pr}: ${subject}\\n", to: "`Rollback #${pr}: ${c.subject}\\n" },
  { check: 'the rollback digest names no issue', file: CLI, from: 'const entry: LedgerEntry = { pr, sha: c.sha, subject, files', to: 'const entry: LedgerEntry = { pr, sha: c.sha, subject: c.subject, files' },
  { check: 'apply prints the writes', file: CLI, from: '  for (const line of writeLines(writes, pr, prIssues === null)) console.log(line);\n', to: '' },
  { check: 'labels not passed count as protected', file: CLI, from: "raw === '' ? null : list(raw)", to: "raw === '' ? [] : list(raw)" },
  // A protected rollback lands only once its reopens are recorded (CUL-2914).
  { check: 'the ledger line records its reopens', file: R, from: '!Number.isInteger(e.reopens) ||', to: '' },
  { check: 'apply records the reopens it owes', file: CLI, from: 'reopens: writes.length };', to: 'reopens: 0 };' },
  { check: 'a ledger line below the floor is refused', file: R, from: 'if (reopens < floor) return', to: 'if (reopens < 0) return' },
  { check: 'every rollback has a floor of one (CUL-2918)', file: R, from: '=> Math.max(1, issues.length);', to: '=> issues.length;' },
  { check: "the floor counts the squash commit's issues", file: R, from: 'Math.max(1, issues.length)', to: '1' },
  { check: 'a body not passed holds', file: R, from: 'if (body === null) return', to: 'if (false) return' },
  { check: 'a body without the line holds', file: R, from: 'if (!said.length) return', to: 'if (false) return' },
  { check: 'a body with another count holds', file: R, from: 'if (said.some((n) => n !== reopens)) return', to: 'if (false) return' },
  { check: 'the line is a whole phrase', file: R, from: '/(?<![A-Za-z0-9])reopens (', to: '/reopens (' },
  { check: 'the landing refuses an unrecorded rollback', file: CLI, from: 'if (problem) throw unrecorded(problem);', to: 'if (false) throw unrecorded(problem);' },
  { check: 'the landing recomputes the floor', file: CLI, from: "const floor = reopensFloor(namedIssues(c.subject, c.body, [reverted.title, reverted.body ?? '', reverted.head.ref]));", to: 'const floor = 0;' },
  // Both PRs are read from GitHub, never a saved file (CUL-2925).
  { check: "the landing reads the rollback PR's own body", file: CLI, from: "    else body = own.body ?? '';", to: "    else body = 'reopens 1 issue';" },
  { check: "another PR's body is not this one's", file: CLI, from: '    else if (own.head.sha !== at) unread', to: '    else if (false) unread' },
  { check: 'a failed read of the rollback PR holds', file: CLI, from: "if (typeof own === 'string') unread =", to: "if (false) unread =" },
  { check: 'a failed read of the reverted PR holds', file: CLI, from: "if (typeof reverted === 'string') throw unrecorded(", to: 'if (false) throw unrecorded(' },
  { check: 'the reverted PR is the squash merge GitHub made', file: CLI, from: 'if (reverted.merge_commit_sha !== sha) throw', to: 'if (false) throw' },
  { check: "the floor counts the reverted PR's body", file: CLI, from: "[reverted.title, reverted.body ?? '', reverted.head.ref]", to: '[reverted.title, reverted.head.ref]' },
  { check: "the floor counts the reverted PR's title", file: CLI, from: "[reverted.title, reverted.body ?? '', reverted.head.ref]", to: "[reverted.body ?? '', reverted.head.ref]" },
  { check: "the floor counts the reverted PR's branch", file: CLI, from: "[reverted.title, reverted.body ?? '', reverted.head.ref]", to: "[reverted.title, reverted.body ?? '']" },
  { check: 'pass 2: the rollback PR is open', file: CLI, from: "else if (own.state !== 'open') unread", to: 'else if (false) unread' },
  { check: 'pass 2: the rollback PR merges into the base checked', file: CLI, from: "else if (!baseBranch || own.base?.ref !== baseBranch) unread", to: 'else if (false) unread' },
  { check: "pass 2: the rollback PR's head is in this repo", file: CLI, from: 'else if (own.head.repo?.full_name?.toLowerCase() !== repo.toLowerCase()) unread', to: 'else if (false) unread' },
  { check: 'pass 2: merge-check passes the base branch', file: MC, from: '"$landed_tree" --repo "$(repo_slug)" --base-branch "$(branch_on_origin "$base_ref")")', to: '"$landed_tree" --repo "$(repo_slug)")' },
  { check: 'pass 2: an HTML block or reference definition is dropped', file: R, from: 'if (/^>|^<|^\\[[^\\]]*\\]:/.test(lead)) skip = true;', to: 'if (/^>/.test(lead)) skip = true;' },
  { check: 'a quote is not prose', file: R, from: 'if (/^>|^<|', to: 'if (/^<|' },
  { check: 'pass 2: a quote in a list item is a quote', file: R, from: "const lead = line.replace(/^[ \\t]*(?:(?:[-*+]|\\d+[.)])[ \\t]+)*/, '');", to: "const lead = line.replace(/^[ \\t]*/, '');" },
  { check: 'pass 2: a processing instruction is dropped', file: R, from: ".replace(/<\\?[\\s\\S]*?(?:\\?>|$)/g, ' ')", to: '' },
  // proseOf after adversarial pass 2 (CUL-2925): each strip, broken alone.
  { check: 'a fence is code', file: R, from: '    if (open) fence = open[1];\n', to: '' },
  { check: 'a fence closes only on a bare fence', file: R, from: "const close = /^[ \\t>]*(`{3,}|~{3,})[ \\t]*$/.exec(line);", to: "const close = /^[ \\t>]*(`{3,}|~{3,})/.exec(line);" },
  { check: 'a fence closes', file: R, from: "close[1].length >= fence.length) fence = '';", to: 'close[1].length >= fence.length) fence = fence;' },
  { check: 'a tag drops what follows it', file: R, from: '.replace(/<([A-Za-z][\\w-]*)(?![\\w-])', to: '.replace(/<(nevermatch)(?![\\w-])' },
  { check: 'a nested tag is dropped to its last close', file: R, from: '(?:[\\s\\S]*<\\/\\1\\s*>|[\\s\\S]*$)/g', to: '(?:[\\s\\S]*?<\\/\\1\\s*>|[\\s\\S]*$)/g' },
  { check: 'inline code is not prose', file: R, from: ".map((p) => p.replace(/(`+)[\\s\\S]*?\\1/g, ' ')", to: '.map((p) => p' },
  { check: 'a code span crosses lines in its paragraph', file: R, from: '    .split(/\\n[ \\t]*\\n/)\n', to: "    .split('\\n')\n" },
  { check: 'strikethrough is not prose', file: R, from: ".replace(/~~[\\s\\S]*?~~/g, ' ')", to: '' },
  { check: 'indented code is not prose', file: R, from: 'if (skip || indentOf(line) >= 4 || ', to: 'if (skip || ' },
  { check: 'indent counts a tab to its stop', file: R, from: "(ch === '\\t' ? col + 4 - (col % 4) : col + 1)", to: "(ch === '\\t' ? col + 1 : col + 1)" },
  { check: 'a line holding a tag or an image is dropped', file: R, from: '/<|!\\[|\\]\\(|\\]\\[/.test(line)', to: '/\\]\\(|\\]\\[/.test(line)' },
  { check: 'a line holding a link is dropped', file: R, from: '/<|!\\[|\\]\\(|\\]\\[/.test(line)', to: '/<|!\\[/.test(line)' },
  { check: 'merge-check passes the PR', file: MC, from: '[ -n "$pr_number" ] && rb_args+=(--pr "$pr_number")', to: 'true' },
  { check: 'merge-check refuses --body', file: MC, from: '    --body)\n      die "--body is gone', to: '    --body-off)\n      die "--body is gone' },
  { check: 'the line counts only in prose', file: R, from: '[...proseOf(body).matchAll(REOPENS)]', to: '[...body.matchAll(REOPENS)]' },
  { check: "a quote's lazy line is not prose", file: R, from: "      skip = false;\n", to: '' },
  { check: 'a comment is not prose', file: R, from: ".replace(/<!--[\\s\\S]*?(?:-->|$)/g, ' ')", to: '' },
  { check: 'merge-check holds an unrecorded rollback', file: MC, from: 'elif [ "$rb_rc" -eq 4 ]; then', to: 'elif false; then' },
  { check: 'the hold applies when nothing deploys too', file: MC, from: '  if [ -n "$rollback_unrecorded" ]; then\n    tab=', to: '  if [ -n "$rollback_unrecorded" ] && [ -n "$deploy_fns" ]; then\n    tab=' },
  // A hand made revert is held as a rollback (CUL-2918), and adversarial pass 1's breaks.
  { check: 'a hand made revert is found', file: R, from: '[...message.matchAll(REVERTS)]', to: '[]' },
  { check: 'a short sha is a revert too', file: R, from: '([0-9a-f]{7,40})\\b/gim', to: '([0-9a-f]{40})\\b/gim' },
  { check: 'the revert line starts the line', file: R, from: '/^[ \\t]*This reverts commit', to: '/This reverts commit' },
  { check: 'an indented revert line counts (squash merge)', file: R, from: '/^[ \\t]*This reverts commit', to: '/^This reverts commit' },
  { check: 'a revert of main makes the branch a rollback case', file: CLI, from: 'if (!onMain.length && !named.size) throw new NotRollback(', to: 'if (!named.size) throw new NotRollback(' },
  { check: 'a refusal after a revert or trailer holds, never exit 1', file: CLI, from: '    if (e instanceof Unrecorded || e instanceof Hand) throw e;\n', to: '    throw e;\n' },
  { check: 'only a commit on main counts', file: CLI, from: "if (ok(['merge-base', '--is-ancestor', full, base])) onMain.push(full);", to: 'onMain.push(full);' },
  { check: 'an unresolvable sha holds', file: CLI, from: 'if (!full) throw new Hand(', to: 'if (!full) continue;\n    if (full) throw new Hand(' },
  { check: 'a revert of a commit off main and off the branch holds', file: CLI, from: "    else if (!ok(['merge-base', '--is-ancestor', full, head])) throw new Hand(", to: '    else if (false) throw new Hand(' },
  { check: '"not a rollback" has its own exit code', file: CLI, from: 'process.exitCode = 6;', to: 'process.exitCode = 1;' },
  { check: 'merge-check reads only exit 6 as not a rollback', file: MC, from: 'elif [ "$rb_rc" -ne 0 ] && [ "$rb_rc" -ne 6 ]; then', to: 'elif [ "$rb_rc" -ne 0 ] && [ "$rb_rc" -ne 1 ]; then' },
  { check: 'merge-check holds a hand made revert', file: MC, from: 'elif [ "$rb_rc" -eq 5 ]; then', to: 'elif false; then' },
  { check: 'the hand hold applies when nothing deploys too', file: MC, from: '  if [ -n "$rollback_hand" ]; then\n    tab=', to: '  if [ -n "$rollback_hand" ] && [ -n "$deploy_fns" ]; then\n    tab=' },
  // Detection: what counts as the deploy check failing.
  { check: 'a failed run is a failure', file: R, from: "done.conclusion === 'success'", to: "done.conclusion !== 'cancelled'" },
  { check: 'no run in the window is a failure', file: R, from: "verdict: 'FAIL', why: `no deploy run", to: "verdict: 'PASS', why: `no deploy run" },
  { check: 'a cancelled run is not a pass or a failure', file: R, from: "r.conclusion !== 'cancelled' && ", to: '' },
  { check: 'only push runs count', file: R, from: "r.event === 'push' && ", to: '' },
  // merge-check: who needs the typed word.
  { check: 'a pure rollback needs no typed word', file: MC, from: 'if [ -n "$rollback_of" ]; then\n    tab=', to: 'if false; then\n    tab=' },
  { check: 'a rollback that edits a gate file still waits', file: MC, from: 'deploy_fns="" deploy_unknown="" deploy_state=""', to: 'deploy_fns="" deploy_unknown="" deploy_state="" gate_files=""' },
  // The redeploy: a failed attempt since the last success makes main owed.
  { check: 'a failure since the last success redeploys', file: PLAN, from: 'if (input.failedSince?.[fn]) return', to: 'if (input.failedSince?.[fn] && false) return' },
  { check: 'the history flags a failure', file: REC, from: '    if (failureFrom(fn, d, statuses as GhStatus[], key)) failedSince = true;\n', to: '' },
  { check: 'an unsigned failure flags nothing', file: REC, from: 'if (!payload || !signatureValid(payload, (d.payload as { mac?: unknown }).mac, key)) return false;', to: 'if (!payload) return false;' },
];

const SUITES = ['scripts/steward/rollback.test.ts', 'scripts/edge-deploy/plan.test.ts', 'scripts/edge-deploy/records.test.ts', 'guards/mergeCheck.test.ts'];

// An optional argument runs only the mutants whose check contains it.
const only = process.argv[2];
const RUN = only ? MUTANTS.filter((m) => m.check.includes(only)) : MUTANTS;

let survived = 0;
for (const m of RUN) {
  const abs = path.join(ROOT, m.file);
  const original = fs.readFileSync(abs, 'utf8');
  if (original.split(m.from).length !== 2) {
    console.log(`✗ ANCHOR  ${m.check}: does not match exactly once in ${m.file}`);
    survived += 1;
    continue;
  }
  fs.writeFileSync(abs, original.replace(m.from, m.to));
  try {
    const r = spawnSync('npx', ['jest', '--silent', ...SUITES, '-t', 'rollback|recordHistory|after a failed deploy|refusal|deployVerdict|the ledger|CUL-2910'], { cwd: ROOT, encoding: 'utf8' });
    if (r.status === 0) {
      console.log(`✗ SURVIVED ${m.check}`);
      survived += 1;
    } else console.log(`✓ killed   ${m.check}`);
  } finally {
    fs.writeFileSync(abs, original);
  }
}
console.log(survived ? `${survived} of ${RUN.length} survived` : `all ${RUN.length} killed`);
process.exit(survived ? 1 : 0);
