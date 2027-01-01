// What a change to a guard test did to what it had on main (CUL-3709): the half of the guard rule
// a script can see. selfMerge.ts holds the rule; its other half is a reader's `Guard:` line.
//
// THE READING. A guard opens when it is new, since a new file takes nothing away from main, or when
// its comments alone changed: both versions are parsed, and every token of code must be the same
// (never in a `.tsx` one, where a comment can change what every tag calls).
// So a guard deleted or renamed, a case removed, skipped or edited, a list longer or shorter, a
// changed number, and a case added too, all hold.
//
// WHY A NEW CASE IN AN OLD GUARD HOLDS. It can reach the cases beside it: run their `/g` pattern, teach
// `expect` a new equality, take a file off the disk. Two rounds of rules for what an addition may
// do were each walked round in review, and they bought nothing: of 76 past changes to the product
// guards, four kept main's code whole, and all four had touched comments alone. Record's three were new.
//
// Never one, a new one too, whose name or words say the gate, privacy, the database or money, nor a
// helper (`guards/*.ts`) others share.
//
// STATED BLIND SPOTS (C-38), which the `Guard:` line is for:
//   - a new guard over privacy, the database or money that uses none of the words below
//     (`examCopySweep.test.ts` uses none, so it is named). It still takes nothing from main;
//   - a new guard that changes files as it runs, which any new test could do to the suites beside it;
//   - a list, a helper or a constant a guard imports from outside guards/, edited there. That file
//     goes by its own rule, as it did before this one.

import { execFileSync, spawnSync } from 'node:child_process';

import ts from 'typescript';

import { guardLines } from './selfMerge.ts';

// ---- which guards ---------------------------------------------------------------------------
const NAMED: [RegExp, string][] = [
  [/^guards\/(blankComments|clockSkew|fixture\w*|mergeCheck)\b/, 'the gate or the guards themselves'],
  [/link|photo|consent|account|storage|share|export|delet|removal|auth|email|privacy|policy|owner|examCopySweep|reportCareState/i, 'privacy'],
];
// Read in the code alone: a comment names the script that proves a guard, or the rule it holds.
const GATE = /\.claude\b|\.github\b|\.githooks\b|\bscripts\/|CLAUDE\.md|package(-lock)?\.json|jest\.config|deploy-manifest|\beas\.json|\bapp\.(json|config)/;
// Read in the whole file: what a guard is over, its first comment says best.
const WORDS: [RegExp, string][] = [
  [/migration|\.sql\b|\bcreate\s+(table|policy|trigger)|\brls\b|row level|foreign key|postgrest|\b(insert|replace)\s+(or\s+\w+\s+)?into\b|\bdelete\s+from\b|service.?role/i, 'the database'],
  [/consent|\bstorage\b|signed_?url|public_?url|delete.?account|account.?delet|visit.?link|share.?(link|token)|reap.?report|orphan|analytics|sentry|auth\.(uid|users)|auth.?email|permission|media.?library|privacy/i, 'privacy'],
  [/entitle|paywall|premium|purchase|revenuecat/i, 'money'],
];

const parse = (f: string, text: string) => ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const broken = (sf: ts.SourceFile) => ((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length > 0;

/** A node as its tokens and its shape, comments and spacing aside. */
function said(n: ts.Node): string {
  const kids = n.getChildren().filter((c) => c.kind < ts.SyntaxKind.FirstJSDocNode || c.kind > ts.SyntaxKind.LastJSDocNode);
  return kids.length ? `${n.kind}(${kids.map(said).join(' ')})` : `${n.kind}:${n.getText()}`;
}

/** What a guard is over that keeps it the PM's, or null. */
function over(f: string, sf: ts.SourceFile): string | null {
  const named = NAMED.find(([re]) => re.test(f));
  if (named) return named[1];
  return GATE.test(said(sf)) ? 'the gate' : (WORDS.find(([re]) => re.test(sf.text))?.[1] ?? null);
}

/** Why a change to this guard is the PM's whatever a reader says, or null when it is new or its
 *  comments alone changed. `was` is the file on main and `now` the one that lands; null where it
 *  is not there. */
export function guardChange(f: string, was: string | null, now: string | null): string | null {
  if (now === null) return 'it is deleted, or moved';
  if (!/^guards\/[\w.-]+\.test\.tsx?$/.test(f)) return 'it is a helper or data that other guards read';
  const after = parse(f, now);
  const before = was === null ? null : parse(f, was);
  if (broken(after) || (before && broken(before))) return 'it could not be parsed';
  const kept = over(f, after) ?? (before && over(f, before));
  if (kept) return `it is over ${kept}`;
  if (before === null) return null;
  // Some comments change what runs: Jest reads one for the suite's environment, and Babel one for what
  // every tag calls. In a `.tsx` guard a space can change what is drawn, too, so none of those open.
  if (f.endsWith('x')) return 'it draws, and a comment or a space can change what it draws';
  if (/@jest-|@jsx/.test(now) || /@jest-|@jsx/.test(was as string)) return 'a comment in it sets what its suite runs in';
  const old = before.statements.map(said);
  const all = after.statements.map(said);
  let i = 0;
  while (i < old.length && old[i] === all[i]) i += 1;
  if (i === old.length && i === all.length) return null;
  const [sf, at] = i < old.length ? [before, 'on main is changed, gone or no longer next'] : [after, 'is new'];
  const s = sf.statements[i];
  return `line ${sf.getLineAndCharacterOfPosition(s.getStart()).line + 1} ${at}: ${s.getText().replace(/\s+/g, ' ').slice(0, 60)}`;
}

// ---- the git half ------------------------------------------------------------------------------------
export type GuardEvidence = { guards: Record<string, string | null>; guardsSince: Record<string, string[] | string> };

/** Each guard the landing changes, and, per main a `Guard:` line compared with, the guards main has
 *  changed since. */
export function guardEvidence(files: string[], base: string, landed: string, body: string | null, cwd?: string): GuardEvidence {
  const git = (a: string[]) => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  const at = (c: string, f: string) => {
    const entry = git(['ls-tree', c, '--', f]);
    if (!entry) return null;
    // A link's text is the path it points at, so it is never read as the guard.
    return /^100(644|755) blob /.test(entry) ? git(['show', `${c}:${f}`]) : undefined;
  };
  const guards: GuardEvidence['guards'] = {};
  for (const f of files.filter((x) => x.startsWith('guards/'))) {
    const [was, now] = [at(base, f), at(landed, f)];
    guards[f] = was === undefined || now === undefined ? 'it is no plain file' : guardChange(f, was, now);
  }
  const guardsSince: GuardEvidence['guardsSince'] = {};
  for (const { main } of body === null ? [] : guardLines(body).lines) {
    const ok = (a: string[]) => spawnSync('git', a, { cwd, stdio: 'ignore' }).status === 0;
    if (!ok(['rev-parse', '--verify', '--quiet', `${main}^{commit}`])) guardsSince[main] = 'is not a commit this clone holds, or is ambiguous';
    else if (!ok(['merge-base', '--is-ancestor', main, base])) guardsSince[main] = 'is not on main';
    else guardsSince[main] = git(['diff', '--name-only', '--no-renames', main, base, '--', 'guards/']).split('\n').filter(Boolean);
  }
  return { guards, guardsSince };
}
