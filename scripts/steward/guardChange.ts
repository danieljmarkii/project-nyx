// What a change to a guard test did to what it had on main (CUL-3709): the half of the guard rule
// a script can see. selfMerge.ts holds the rule; its other half is a reader's `Guard:` line.
//
// THE READING. Both versions are parsed, and everything main has must still be there, token for
// token and in order; comments and spacing do not count. So a guard deleted or renamed, a case
// removed, renamed, emptied, skipped or edited, a list made longer or shorter (nobody here can tell
// an exemption from a scan list), and a changed number all read the same way: main's own text is
// gone. Only additions open: a new guard, and in an old one a new case, helper, type or import.
// An addition is read too, since one can reach the cases beside it: a skip, a mock, a hook, a
// write into something it did not make, a name that stands in for one main uses, a file written.
//
// Which guards: never one over the gate, privacy, the database or money, told by its name and by
// the words in its code, both versions, comments aside; nor a helper (`guards/*.ts`) others share.
//
// STATED BLIND SPOTS (C-38), which the `Guard:` line is for:
//   - a new case that calls a helper main has, where that helper itself changes something;
//   - a new import whose module changes something as it loads;
//   - a list, a helper or a constant the guard imports from outside guards/, edited there. That
//     file goes by its own rule, as it did before this one;
//   - a guard over privacy, the database or money that uses none of the words below.

import { execFileSync, spawnSync } from 'node:child_process';

import ts from 'typescript';

import { guardLines } from './selfMerge.ts';

// ---- which guards ---------------------------------------------------------------------------
const NAMED: [RegExp, string][] = [
  [/^guards\/(blankComments|clockSkew|fixture\w*|mergeCheck)\b/, 'the gate or the guards themselves'],
  [/link|photo|consent|account|storage|share|export|delet|removal|auth|email|privacy|policy|owner/i, 'privacy'],
];
const WORDS: [RegExp, string][] = [
  [/\.claude\b|\.github\b|\.githooks\b|\bscripts\/|CLAUDE\.md|package(-lock)?\.json|jest\.config|deploy-manifest|\beas\.json|\bapp\.(json|config)/, 'the gate'],
  [/migrations|\.sql\b|\bcreate\s+(table|policy|trigger)|\brls\b|row level|\b(insert|replace)\s+(or\s+\w+\s+)?into\b|\bdelete\s+from\b|service.?role/i, 'the database'],
  [/consent|\bstorage\b|signed_?url|public_?url|delete.?account|account.?delet|visit.?link|share.?(link|token)|reap.?report|orphan|analytics|sentry|auth\.(uid|users)|auth.?email|permission|media.?library/i, 'privacy'],
  [/entitle|paywall|premium|purchase|revenuecat/i, 'money'],
];

const parse = (f: string, text: string) => ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const broken = (sf: ts.SourceFile) => ((sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length > 0;

function each(node: ts.Node, see: (n: ts.Node) => void): void {
  see(node);
  ts.forEachChild(node, (c) => each(c, see));
}

/** What a guard is over that keeps it the PM's, or null. */
function over(f: string, sf: ts.SourceFile): string | null {
  const named = NAMED.find(([re]) => re.test(f));
  if (named) return named[1];
  const words: string[] = [];
  each(sf, (n) => {
    if (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isRegularExpressionLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) words.push(n.text);
  });
  return WORDS.find(([re]) => words.some((w) => re.test(w)))?.[1] ?? null;
}

// ---- main's own text, still there --------------------------------------------------------------
/** A node as its tokens and its shape, comments and spacing aside. */
function said(n: ts.Node): string {
  const kids = n.getChildren().filter((c) => c.kind < ts.SyntaxKind.FirstJSDocNode || c.kind > ts.SyntaxKind.LastJSDocNode);
  return kids.length ? `${n.kind}(${kids.map(said).join(' ')})` : `${n.kind}:${n.getText()}`;
}

const rootName = (e: ts.Expression): string => {
  let x: ts.Expression = e;
  while (ts.isPropertyAccessExpression(x) || ts.isCallExpression(x) || ts.isTaggedTemplateExpression(x)) x = ts.isTaggedTemplateExpression(x) ? x.tag : x.expression;
  return ts.isIdentifier(x) ? x.text : '';
};

/** A `describe`, when this is one: what it says before its body, and the body's statements. */
function group(s: ts.Statement): { head: string; body: ts.NodeArray<ts.Statement> } | null {
  if (!ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression) || rootName(s.expression) !== 'describe') return null;
  const call = s.expression;
  const fn = call.arguments[call.arguments.length - 1];
  if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || !ts.isBlock(fn.body)) return null;
  return { head: [call.expression, ...call.arguments.slice(0, -1), ...fn.parameters].map(said).join(' ') + (fn.modifiers ?? []).map(said).join(' '), body: fn.body.statements };
}

/** The names an import takes, when it is one that only takes names. */
function taken(s: ts.Statement): { from: string; names: string[] } | null {
  if (!ts.isImportDeclaration(s) || !s.importClause?.namedBindings || !ts.isNamedImports(s.importClause.namedBindings)) return null;
  const c = s.importClause;
  return { from: `${said(s.moduleSpecifier)} ${c.name?.text ?? ''} ${c.phaseModifier ?? ''}`, names: (c.namedBindings as ts.NamedImports).elements.map(said) };
}

const line = (s: ts.Node) => s.getSourceFile().getLineAndCharacterOfPosition(s.getStart()).line + 1;
const brief = (s: ts.Node) => s.getText().replace(/\s+/g, ' ').slice(0, 60);

type Added = { statements: ts.Statement[]; names: string[] };

/** The first thing of main's that is gone, or null; what is new goes in `added`. */
function gone(was: readonly ts.Statement[], now: readonly ts.Statement[], added: Added): string | null {
  let i = 0;
  for (const s of now) {
    const m = was[i];
    if (m && said(m) === said(s)) {
      i += 1;
      continue;
    }
    const [a, b] = [m && group(m), group(s)];
    if (a && b && a.head === b.head) {
      const inside = gone(a.body, b.body, added);
      if (inside) return inside;
      i += 1;
      continue;
    }
    const [x, y] = [m && taken(m), taken(s)];
    if (x && y && x.from === y.from && x.names.every((n) => y.names.includes(n))) {
      added.names.push(...((s as ts.ImportDeclaration).importClause!.namedBindings as ts.NamedImports).elements.filter((e) => !x.names.includes(said(e))).map((e) => e.name.text));
      i += 1;
      continue;
    }
    added.statements.push(s);
  }
  return i < was.length ? `line ${line(was[i])} on main is gone or changed: ${brief(was[i])}` : null;
}

// ---- what an addition may do ----------------------------------------------------------------------
const NEVER = new Set(['jest', 'skip', 'only', 'todo', 'failing', 'xit', 'xtest', 'xdescribe', 'fit', 'fdescribe', 'pending', 'beforeAll', 'beforeEach', 'afterAll', 'afterEach', 'process', 'globalThis', 'global', 'eval', 'Function', 'Reflect', 'Proxy', 'prototype', '__proto__', 'require', 'module', 'extend', 'setState', 'assign', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'call', 'apply', 'bind']);
const MUTATES = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'add', 'set', 'delete', 'clear', 'compile']);
const FILE_READS = new Set(['readFileSync', 'readdirSync', 'existsSync', 'statSync', 'lstatSync', 'realpathSync']);
const FILE_WRITE = /^(write|append|unlink|rm|rename|cp|copyFile|truncate|ftruncate|mkdir|mkdtemp|chmod|symlink|link|open|utimes)\w*Sync$|^(execFile|execSync|spawn|fork)/;
const FILES = /^(node:)?(fs|fs\/promises|child_process)$/;

const bound = (n: ts.BindingName): string[] => (ts.isIdentifier(n) ? [n.text] : n.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bound(e.name))));
/** The names these statements put beside the cases, the inside of each `describe` included. */
const declared = (ss: readonly ts.Statement[]): string[] =>
  ss.flatMap((s) => {
    if (ts.isVariableStatement(s)) return s.declarationList.declarations.flatMap((d) => bound(d.name));
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) && s.name) return [s.name.text];
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause;
      const b = c?.namedBindings;
      return [...(c?.name ? [c.name.text] : []), ...(b ? (ts.isNamespaceImport(b) ? [b.name.text] : b.elements.map((e) => e.name.text)) : [])];
    }
    const g = group(s);
    return g ? declared(g.body) : [];
  });

/** A value made on the spot, so changing it changes nothing main has. */
const fresh = (e: ts.Expression | undefined): boolean => !!e && (ts.isArrayLiteralExpression(e) || ts.isObjectLiteralExpression(e) || ts.isNumericLiteral(e) || ts.isStringLiteralLike(e) || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword || (ts.isNewExpression(e) && ts.isIdentifier(e.expression) && /^(Set|Map|Array)$/.test(e.expression.text)) || (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && COPIES.has(e.expression.name.text)));
// Each hands back a new array, whatever it was called on.
const COPIES = new Set(['map', 'filter', 'slice', 'concat', 'flat', 'flatMap', 'split', 'readdirSync']);

/** Why what was added could reach what main has, or null. */
function reaches(added: Added, main: ts.SourceFile): string | null {
  const used = new Set<string>();
  each(main, (n) => ts.isIdentifier(n) && used.add(n.text));
  for (const g of ['expect', 'it', 'test', 'describe']) used.add(g);
  const shadow = [...added.names, ...declared(added.statements)].find((n) => used.has(n));
  if (shadow) return `it adds a second \`${shadow}\`, a name main already uses`;

  // Every name bound in the additions and nowhere beside main's cases, and whether all it is ever
  // given is fresh: `let a = []; a = EXEMPT; a.push(x)` makes a list and writes into another.
  const mains = new Set(declared(main.statements));
  const own = new Map<string, boolean>();
  const bind = (names: string[], ok: boolean) => names.forEach((n) => own.set(n, ok && !mains.has(n) && own.get(n) !== false));
  for (const s of added.statements) each(s, (n) => {
    if (ts.isVariableDeclaration(n)) bind(bound(n.name), ts.isIdentifier(n.name) && (fresh(n.initializer) || (!n.initializer && !ts.isForOfStatement(n.parent.parent) && !ts.isForInStatement(n.parent.parent))));
    else if (ts.isParameter(n)) bind(bound(n.name), false);
    else if (ts.isImportClause(n) || ts.isImportSpecifier(n) || ts.isNamespaceImport(n)) bind(n.name ? [n.name.text] : [], false);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && !fresh(n.right)) bind([n.left.text], false);
  });
  const local = new Set(added.statements.flatMap((s) => {
    const names: string[] = [];
    each(s, (n) => (ts.isVariableDeclaration(n) || ts.isParameter(n)) && names.push(...bound(n.name)));
    return names.filter((n) => !mains.has(n));
  }));
  const mine = (e: ts.Expression): boolean => {
    const x = ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e) ? e.expression : e;
    return ts.isIdentifier(x) && own.get(x.text) === true;
  };
  // `made[0] = 1` changes what it made; `made[0].x = 1` may change what was put in it.
  const target = (e: ts.Expression): boolean => (ts.isIdentifier(e) && local.has(e.text)) || ((ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) && mine(e.expression));

  let why: string | null = null;
  const no = (n: ts.Node, what: string) => (why ??= `line ${line(n)} adds ${what}: ${brief(n)}`);
  for (const s of added.statements) {
    const call = ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && /^(it|test|describe)$/.test(rootName(s.expression));
    const names = ts.isImportDeclaration(s) && s.importClause && !FILES.test((s.moduleSpecifier as ts.StringLiteral).text);
    const constant = ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
    if (!call && !names && !constant && !ts.isFunctionDeclaration(s) && !ts.isTypeAliasDeclaration(s) && !ts.isInterfaceDeclaration(s)) no(s, 'something other than a case, a helper, a type or a plain import');
    each(s, (n) => {
      if (ts.isIdentifier(n)) {
        if (NEVER.has(n.text) || FILE_WRITE.test(n.text)) no(n.parent, `\`${n.text}\`, which can reach the cases beside it`);
        const p = n.parent;
        if (n.text === 'fs' && !(ts.isPropertyAccessExpression(p) && p.expression === n && FILE_READS.has(p.name.text))) no(p, 'a use of files that is no plain read');
      }
      if (ts.isStringLiteralLike(n) && ts.isElementAccessExpression(n.parent) && (NEVER.has(n.text) || MUTATES.has(n.text) || FILE_WRITE.test(n.text))) no(n.parent, 'a call by a quoted name');
      if (ts.isCallExpression(n)) {
        const c = n.expression;
        if (c.kind === ts.SyntaxKind.ImportKeyword) no(n, 'an import as it runs');
        if (ts.isElementAccessExpression(c)) no(n, 'a call by a computed name');
        if (ts.isPropertyAccessExpression(c) && MUTATES.has(c.name.text) && !mine(c.expression) && !fresh(c.expression)) no(n, 'a change to something it did not make');
      } else if (ts.isPropertyAccessExpression(n) && MUTATES.has(n.name.text) && !(ts.isCallExpression(n.parent) && n.parent.expression === n)) no(n, 'a hold on a method that changes something');
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && !target(n.left)) no(n, 'a change to something it did not make');
      if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) && !target(n.operand)) no(n, 'a change to something it did not make');
      if (ts.isDeleteExpression(n) && !target(n.expression)) no(n, 'a change to something it did not make');
      if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) no(n, 'a change to something it did not make');
    });
  }
  return why;
}

const pragmas = (t: string) => (t.match(/@jest-[\w-]+[^\n]*/g) ?? []).map((l) => l.trim()).join('\n');

/** Why a change to this guard is the PM's whatever a reader says, or null when it only added to
 *  it. `was` is the file on main and `now` the one that lands; null where it is not there. */
export function guardChange(f: string, was: string | null, now: string | null): string | null {
  if (now === null) return 'it is deleted, or moved';
  if (!/^guards\/[\w.-]+\.test\.tsx?$/.test(f)) return 'it is a helper or data that other guards read';
  const after = parse(f, now);
  const before = was === null ? null : parse(f, was);
  if (broken(after) || (before && broken(before))) return 'it could not be parsed';
  const kept = over(f, after) ?? (before && over(f, before));
  if (kept) return `it is over ${kept}`;
  if (before === null) return null;
  if (pragmas(was as string) !== pragmas(now)) return 'its `@jest-` lines changed';
  const added: Added = { statements: [], names: [] };
  return gone(before.statements, after.statements, added) ?? reaches(added, before);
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
