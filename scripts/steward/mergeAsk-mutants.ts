// Proves the one ask and its record (CUL-3230) by breaking the source they guard (C-18: a guard is
// proven by mutation, not by reading the test). Each mutant replaces ONE exact string, runs the
// suites, expects them RED, and restores the file whatever happens.
//
//   node --experimental-strip-types scripts/steward/mergeAsk-mutants.ts [<part>/<parts>]
//
// A part runs every nth mutant, so parts can share the work, each in a worktree of its own.
// Exit 0 when every mutant is killed; 1 when one survives or an anchor no longer matches exactly
// once (fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const S = 'scripts/steward/mergeAsk.ts';
const CLI = 'scripts/steward/mergeAsk-cli.ts';
const N = 'scripts/dispatch/numbers.ts';
type Mutant = { check: string; file: string; from: string; to: string };

const MUTANTS: Mutant[] = [
  // Reading the check.
  { check: 'a list cut short is not read', file: S, from: "return 'its list was cut short: run it again with --all';", to: '{}' },
  { check: 'a run that never ended is not read', file: S, from: 'if (!head || !verdict)', to: 'if (!head)' },
  { check: 'a hold with no reason is not read', file: S, from: 'if (held && !why.length)', to: 'if (false)' },
  { check: 'a rollback that edits the gate is held', file: S, from: " || lines.some((l) => /^production: .*waits for the PM's typed merge$/.test(l))", to: '' },
  { check: 'what it deploys is a reason', file: S, from: '(?:held|deploys|edits)', to: '(?:held|edits)' },
  // What comes before the ask.
  { check: 'a conflict comes first', file: S, from: "c.verdict === 'CONFLICT' ?", to: 'false ?' },
  { check: 'a review nobody ran is run', file: S, from: "named in the plan and the body has no `Review:` line/, 'run that review'", to: "never said/, 'run that review'" },
  { check: 'a hold no typed merge clears is not asked about', file: S, from: '/; no typed merge clears it$/', to: '/never said/' },
  { check: 'a session with no plan is not sent for one', file: S, from: '!(noPlan && first[0] === NO_PLAN)', to: 'true' },
  { check: 'having no plan excuses nothing else', file: S, from: 'noPlan && first[0] === NO_PLAN', to: 'noPlan' },
  { check: 'a failed look with a round left takes it (CUL-3707)', file: S, from: '(?:ended|left) .*\\(look', to: '(?:never) .*\\(look' },
  { check: 'the last one is the PM\'s', file: S, from: 'of (?!\\1\\))\\d+\\)$/;', to: 'of \\d+\\)$/;' },
  { check: 'one that takes a ruling is asked about', file: S, from: ' && !(noRound && first[0] === ROUND)', to: '' },
  { check: 'that excuses nothing else', file: S, from: '!(noRound && first[0] === ROUND)', to: '!noRound' },
  { check: 'the record command carries it', file: CLI, from: "${c.noRound ? ` --no-round ${c.pr}` : ''}", to: '' },
  { check: 'and nothing is said where no round was left', file: CLI, from: ' && roundLeft(c.check)', to: '' },
  // The code.
  { check: 'a new commit is a new ask', file: S, from: 'JSON.stringify([c.pr, c.sha, ', to: 'JSON.stringify([c.pr, ' },
  { check: 'a new reason is a new ask', file: S, from: '[...c.check.why].sort()', to: '[]' },
  { check: 'the order of the reasons is not one', file: S, from: '[...c.check.why].sort()', to: 'c.check.why' },
  { check: 'no Mac is a reason', file: S, from: 'open: false, why: [...c.why, `held: ${line}`]', to: 'open: false, why: c.why' },
  { check: 'and holds an open one', file: S, from: '({ ...c, held: true, open: false, why', to: '({ ...c, why' },
  { check: 'a file the message leaves out still counts', file: S, from: '[...c.check.why].sort()', to: '[...shortReasons(c.check.why)].sort()' },
  { check: 'files held for one reason are one line', file: S, from: 'else if (files.has(m[2]))', to: 'else if (false)' },
  { check: 'and the rest are counted', file: S, from: "${of.length > 3 ? `, and ${of.length - 3} more` : ''}", to: '' },
  // The words.
  { check: 'a condition of their own is asked about', file: S, from: 'else return `"${clause}" does not say which', to: 'else if (!asked.length) return `"${clause}" does not say which' },
  { check: 'any other clause is asked about', file: S, from: 'if (!m) return `', to: 'if (!m) continue; if (!m) return `' },
  { check: '"when it\'s green" is no condition', file: S, from: ".replace(GREEN, '')", to: '' },
  { check: '`skip` is never let by', file: S, from: '(?:go|start|launch)(?:\\s+(?:and', to: '(?:go|start|launch|skip)(?:\\s+(?:and' },
  { check: 'nor is a go that names no row', file: S, from: '|\\d\\d[a-z]?))+|please', to: '|\\d\\d[a-z]?|[\\w\\s]+))+|please' },
  { check: 'a failed review with a pass left takes it', file: S, from: '(?:1 of \\d+|(\\d+) of (?!\\1\\))\\d+)', to: '(?:never)' },
  { check: 'a third adversarial pass is the PM\'s', file: S, from: '(?!adversarial-reviewer ended \\w+ \\(pass (?!1 of))', to: '' },
  { check: 'one with none left is the PM\'s', file: S, from: '(\\d+) of (?!\\1\\))\\d+)\\)/', to: '(\\d+) of \\d+)\\)/' },
  { check: 'a review of an earlier commit is run again', file: S, from: "changed after it$/, 'have it", to: "never said$/, 'have it" },
  { check: 'an adversarial one may have no pass left', file: S, from: '(?!adversarial-reviewer )', to: '' },
  { check: 'a session record alone is not worth another', file: S, from: '(?!docs\\/sessions\\/[^\\s,]+ changed after it$)', to: '' },
  { check: 'a rollback is open', file: S, from: " || l.startsWith('production: a rollback of ')", to: '' },
  { check: 'a number nobody asked about is refused', file: S, from: 'const extra = [...got].find((n) => !asked.includes(n));', to: 'const extra = undefined;' },
  { check: '"it" is one', file: S, from: '.test(what) && asked.length === 1)', to: '.test(what))' },
  // The record.
  { check: 'it stands for the commit that merged', file: S, from: '|| m[3] !== head)', to: ')' },
  { check: 'two records are none', file: S, from: 'lines.length === 1 ?', to: 'lines.length ?' },
  { check: 'a new one takes the old one\'s place', file: S, from: '.filter((l) => !RECORD.test(l.trimEnd()));', to: ';' },
  { check: 'the signature stays last', file: S, from: 'if (sign < 0)', to: 'if (true)' },
  // The command.
  { check: 'the check read the commit GitHub holds', file: CLI, from: 'if (!pull.head.sha.startsWith(check.head))', to: 'if (false)' },
  { check: 'a closed one is not asked about', file: CLI, from: "if (pull.state !== 'open' && ", to: 'if (false && ' },
  { check: 'one that merged is recorded (CUL-3703)', file: CLI, from: " && !(verb === 'record' && pull.merged === true)", to: '' },
  { check: 'and never asked about', file: CLI, from: "verb === 'record' && pull.merged", to: 'pull.merged' },
  { check: 'nor is one closed unmerged', file: CLI, from: "!(verb === 'record' && pull.merged === true)", to: "verb !== 'record'" },
  { check: 'its record says it came after', file: CLI, from: 'late ? `${LATE}\\n\\n${line}` : line', to: 'line' },
  { check: 'one it has is kept', file: CLI, from: 'if (late && whoMerged(pull.body, sha))', to: 'if (false)' },
  { check: 'an answer beside a merge is let by', file: S, from: ' || ANSWER.test(clause)', to: '' },
  { check: 'and one that says more is not', file: S, from: '(?:[a-h]|go)$/;', to: '/;' },
  { check: 'a red one is not asked about', file: CLI, from: 'else if (c.bad)', to: 'else if (false)' },
  { check: 'an open one needs no word', file: CLI, from: 'else if (!c.check.held)', to: 'else if (false)' },
  { check: 'one left out is said by the exit code', file: CLI, from: 'process.exit(ask.length === all.length ? 0 : 1);', to: 'process.exit(0);' },
  { check: 'nothing is recorded before it is green', file: CLI, from: "if (change.checks !== 'green')", to: 'if (false)' },
  { check: 'the gate alone never records a held one', file: CLI, from: 'if (check.held) refuse(', to: 'if (false) refuse(' },
  { check: 'a conflict records nothing', file: CLI, from: "if (check.verdict === 'CONFLICT')", to: 'if (false)' },
  { check: 'silence is not open', file: CLI, from: 'if (!check.open)', to: 'if (false)' },
  { check: 'the session is told what to run', file: CLI, from: ' --asked ${ns}', to: '' },
  { check: 'the word is for the ask on screen', file: CLI, from: 'if (then !== now)', to: 'if (false)' },
  { check: 'a held one needs an ask', file: CLI, from: 'if (!then) fail(', to: 'if (false) fail(' },
  { check: '`apply` merges no held one', file: CLI, from: 'const applied = check.open && ', to: 'const applied = ' },
  { check: 'the words are read', file: CLI, from: "if (typeof got === 'string') refuse(", to: "if (typeof got === 'string' && false) refuse(" },
  { check: 'and name this one', file: CLI, from: 'if (!got.includes(pr))', to: 'if (false)' },
  { check: 'a session is named', file: CLI, from: 'if (!/^session_\\w+$/.test(session))', to: 'if (false)' },
  { check: 'one or the other said it', file: CLI, from: "if (rest.includes('--gate') === (typed !== undefined))", to: 'if (false)' },
  { check: 'the record is read back', file: CLI, from: 'if (whoMerged(after.body, after.head.sha) !== who.by)', to: 'if (false)' },
  // The numbers.
  { check: 'the numbers read the record', file: N, from: 'whoMerged(p.body, p.head) ?? p.mergedBy', to: 'p.mergedBy' },
  { check: 'over what was traced', file: N, from: 'whoMerged(p.body, p.head) ?? p.mergedBy', to: 'p.mergedBy ?? whoMerged(p.body, p.head)' },
];

const [part, parts] = (process.argv[2] ?? '1/1').split('/').map(Number);
const mine = MUTANTS.filter((_, i) => i % parts === part - 1);
if (!mine.length) throw new Error('usage: mergeAsk-mutants.ts [<part>/<parts>]');

let survived = 0;
for (const m of mine) {
  const abs = path.join(ROOT, m.file);
  const original = fs.readFileSync(abs, 'utf8');
  if (original.split(m.from).length !== 2) {
    console.log(`✗ ANCHOR  ${m.check}: does not match exactly once in ${m.file}`);
    survived += 1;
    continue;
  }
  fs.writeFileSync(abs, original.replace(m.from, () => m.to));
  try {
    const suite = m.file === N ? 'scripts/dispatch/numbers.test.ts' : 'scripts/steward/mergeAsk.test.ts';
    const red = spawnSync('npx', ['jest', '--silent', '--bail', suite], { cwd: ROOT, encoding: 'utf8' }).status !== 0;
    console.log(`${red ? '✓ killed  ' : '✗ SURVIVED'} ${m.check}`);
    if (!red) survived += 1;
  } finally {
    fs.writeFileSync(abs, original);
  }
}
console.log(survived ? `${survived} of ${mine.length} survived` : `all ${mine.length} killed`);
process.exit(survived ? 1 : 0);
