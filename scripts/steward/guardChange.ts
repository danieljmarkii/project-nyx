// What a change to a guard test did to what it had on main (CUL-3709): the half of the guard rule
// a script can see. selfMerge.ts holds the rule; its other half is a reader's `Guard:` line.
//
// THE READING. Both versions are parsed, and everything main has must still be there, token for
// token and in order; comments and spacing do not count. So a guard deleted or renamed, a case
// removed, renamed, emptied, skipped or edited, a list made longer or shorter (nobody here can tell
// an exemption from a scan list), and a changed number all read the same way: main's own text is
// gone. Only additions open: a new guard, and in an old one a new case, helper, type or import.
// An addition is read too, since one can reach the cases beside it, and may do only what is listed
// as harmless below: a skip, a mock, a hook, a write into something it did not make, a run of main's
// own `/g` pattern, a name that stands in for one main uses or a call nobody listed all hold.
//
// Which guards: one main has opens only when PRODUCT_GUARDS names it, each placed by hand, since no
// word in `examCopySweep.test.ts` says that it wipes band photos off the phone (review found it
// open). And never one, a new one too, whose name or code says the gate, privacy, the database or
// money; nor a helper (`guards/*.ts`) others share. A new guard takes nothing from main, so words
// are enough for it, and its next change holds until it is placed here, which the PM merges.
//
// STATED BLIND SPOTS (C-38), which the `Guard:` line is for:
//   - a new case that calls a helper main has, where that helper itself changes something;
//   - a new import whose module changes something as it loads;
//   - a list, a helper or a constant the guard imports from outside guards/, edited there. That
//     file goes by its own rule, as it did before this one;
//   - a guard named here that grows a case about privacy, the database or money, in none of the
//     words below.

import { execFileSync, spawnSync } from 'node:child_process';

import ts from 'typescript';

import { guardLines } from './selfMerge.ts';

// ---- which guards ---------------------------------------------------------------------------
/** The product guards: copy, layout, motion, and what a warning says or where it stands. */
export const PRODUCT_GUARDS = new Set(
  `a11yFocus accentOnLight completionCard completionCardDaylight datePickerTheme dayRowOneWay geistRollout
    haptics historyDoorways historyV2Copy homeCardSurface incidentAskWords incidentTierWords liveRegion
    loggedDayParity medAdminEmbedHint occurredAtSource plainAnnouncement programmaticScroll railWidthToken readState
    recheckPhantomParity recordCopy recordPetName reportNoTnum reportUpdateCopy reversePath savedCopyBowlWarning
    sheetCap sheetSlide signalLastWord surfacesOneLoop visitDoors widgetPalette windowWidth
    worthRaising`.split(/\s+/).map((n) => `guards/${n}.test.ts`),
);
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

/** `names`: what was added to an import main has. */
type Added = { statements: ts.Statement[]; names: ts.ImportSpecifier[] };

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
      added.names.push(...((s as ts.ImportDeclaration).importClause!.namedBindings as ts.NamedImports).elements.filter((e) => !x.names.includes(said(e))));
      i += 1;
      continue;
    }
    added.statements.push(s);
  }
  return i < was.length ? `line ${line(was[i])} on main is gone or changed: ${brief(was[i])}` : null;
}

// ---- what an addition may do ----------------------------------------------------------------------
// A list of what is safe, never of what is not: the first version listed the harmful, and review
// walked round it in an hour (a case that ran main's own `/g` pattern moved where main's scan
// starts; `expect.addEqualityTesters` made every later comparison pass). What is not here holds.
const words = (t: string) => new Set(t.trim().split(/\s+/));
/** Methods that change nothing they are called on or handed. */
const SAFE = words(`at charAt charCodeAt codePointAt concat endsWith every filter find findIndex findLast flat flatMap forEach has get
  includes indexOf join lastIndexOf localeCompare map match matchAll normalize padEnd padStart reduce repeat replace replaceAll search
  slice some split startsWith substring toLowerCase toUpperCase toString toFixed trim trimEnd trimStart keys values entries fromEntries
  from of parse stringify min max abs floor ceil round now getTime toISOString resolve relative basename dirname extname
  readFileSync readdirSync existsSync statSync lstatSync isDirectory isFile forEachChild createSourceFile`);
const SAFE_SHAPE = /^(is|get|to)[A-Z]\w*$/;
/** Methods that change what they are called on: fine on a thing the addition made itself. */
const MUTATES = words('push pop shift unshift splice sort reverse fill copyWithin add set delete clear');
/** Each hands back a new array or string, whatever it was called on. */
const COPIES = words('map filter slice concat flat flatMap split readdirSync keys values entries');
const MATCHERS = words('any anything arrayContaining objectContaining stringContaining stringMatching closeTo not');
const FILE_READS = words('readFileSync readdirSync existsSync statSync lstatSync');
const FILES = /^(node:)?(fs|fs\/promises|child_process)$/;
/** Words that reach the cases beside them, whatever they hang from. */
const NEVER = words(`jest skip only todo failing concurrent xit xtest xdescribe fit fdescribe pending beforeAll beforeEach afterAll afterEach
  process globalThis global eval Function Reflect Proxy prototype __proto__ constructor require module promises setTimeout setInterval`);
const CASES = words('it test describe');
const CALLED = words('String Number Boolean parseInt parseFloat');
const MADE = words('Set Map Array Date RegExp Error URL');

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

const bare = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) ? bare(e.expression) : e);
/** A value made on the spot, so changing it changes nothing main has. */
function fresh(x: ts.Expression | undefined): boolean {
  if (!x) return false;
  const e = bare(x);
  if (ts.isArrayLiteralExpression(e) || ts.isObjectLiteralExpression(e) || ts.isNumericLiteral(e) || ts.isStringLiteralLike(e) || ts.isRegularExpressionLiteral(e)) return true;
  if (ts.isNewExpression(e)) return ts.isIdentifier(e.expression) && MADE.has(e.expression.text);
  return ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && COPIES.has(e.expression.name.text);
}

/** Main's patterns that keep no place of their own, so running one leaves it as it was. */
function still(ss: readonly ts.Statement[]): string[] {
  return ss.flatMap((s) => {
    if (ts.isVariableStatement(s) && s.declarationList.flags & ts.NodeFlags.Const) return s.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) && d.initializer && ts.isRegularExpressionLiteral(d.initializer) && !/[gy][a-z]*$/.test(d.initializer.text.slice(d.initializer.text.lastIndexOf('/'))) ? [d.name.text] : []));
    const g = group(s);
    return g ? still(g.body) : [];
  });
}

/** Why what was added could reach what main has, or null. */
function reaches(added: Added, main: ts.SourceFile): string | null {
  const used = new Set<string>();
  each(main, (n) => ts.isIdentifier(n) && used.add(n.text));
  for (const g of [...CASES, ...CALLED, ...MADE, 'expect', 'Object', 'JSON', 'Math']) used.add(g);
  const names = [...added.names.map((e) => e.name.text), ...declared(added.statements)];
  const shadow = names.find((n) => used.has(n));
  if (shadow) return `it adds a second \`${shadow}\`, a name main already uses`;
  for (const e of added.names) {
    const name = (e.propertyName ?? e.name).text;
    if (NEVER.has(name) || (FILES.test((e.parent.parent.parent as ts.ImportDeclaration).moduleSpecifier.getText().slice(1, -1)) && !FILE_READS.has(name))) return `line ${line(e)} adds an import of \`${name}\`, which is no plain read`;
  }

  // Every name bound in the additions and nowhere beside main's cases, and whether all it is ever
  // given is fresh: `let a = []; a = EXEMPT; a.push(x)` makes a list and writes into another.
  const mains = new Set(declared(main.statements));
  const calm = new Set(still(main.statements));
  const own = new Map<string, boolean>();
  const local = new Set<string>();
  const bind = (ns: string[], ok: boolean) => ns.forEach((n) => {
    if (!mains.has(n)) local.add(n);
    own.set(n, ok && !mains.has(n) && own.get(n) !== false);
  });
  for (const s of added.statements) each(s, (n) => {
    // A name with nothing given to it yet is its own; what a loop or a `catch` hands it is not.
    if (ts.isVariableDeclaration(n)) bind(bound(n.name), ts.isIdentifier(n.name) && (fresh(n.initializer) || (!n.initializer && ts.isVariableStatement(n.parent.parent))));
    else if (ts.isParameter(n)) bind(bound(n.name), false);
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && ts.isIdentifier(n.left) && !fresh(n.right)) own.set(n.left.text, false);
  });
  const brought = new Set([...added.names.map((e) => e.name.text), ...declared(added.statements.filter(ts.isImportDeclaration))]);
  const mine = (e: ts.Expression): boolean => {
    const x = bare(e);
    return ts.isIdentifier(x) && own.get(x.text) === true;
  };
  // `made[0] = 1` changes what it made; `made[0].x = 1` may change what was put in it.
  const target = (e: ts.Expression): boolean => (ts.isIdentifier(e) && local.has(e.text)) || ((ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) && mine(e.expression));

  let why: string | null = null;
  const no = (n: ts.Node, what: string) => (why ??= `line ${line(n)} adds ${what}: ${brief(n)}`);
  const notMade = 'a change to something it did not make';

  function called(n: ts.CallExpression): void {
    const c = n.expression;
    if (ts.isIdentifier(c)) {
      if (!CASES.has(c.text) && c.text !== 'expect' && !CALLED.has(c.text) && !mains.has(c.text) && !local.has(c.text) && !names.includes(c.text)) no(n, 'a call this does not know');
      // What a module it brought does with a thing of main's is not in this file to read.
      if (brought.has(c.text)) for (const a of n.arguments) each(a, (x) => {
        if (ts.isIdentifier(x) && (mains.has(x.text) || own.get(x.text) === false)) no(n, 'a call that hands something on to a module it brought');
      });
      return;
    }
    if (ts.isPropertyAccessExpression(c)) {
      const name = c.name.text;
      if (MUTATES.has(name)) {
        if (!mine(c.expression) && !fresh(c.expression)) no(n, notMade);
      } else if (name === 'test' || name === 'exec') {
        // A `g` or `y` pattern keeps its place from one run to the next, so main's would start late.
        const x = bare(c.expression);
        if (!mine(x) && !fresh(x) && !(ts.isIdentifier(x) && calm.has(x.text))) no(n, 'a run of a pattern it did not make, which can move where that pattern starts');
      } else if (!SAFE.has(name) && !SAFE_SHAPE.test(name) && !(name === 'each' && CASES.has(c.expression.getText())) && !(MATCHERS.has(name) && /^expect(\.not)?$/.test(c.expression.getText()))) no(n, 'a call this does not know');
      return;
    }
    // `it.each(rows)('…', …)` is the one call of what a call gave back.
    if (!(ts.isCallExpression(c) && ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === 'each' && CASES.has(c.expression.expression.getText()))) no(n, 'a call this does not know');
  }

  for (const s of added.statements) {
    const call = ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && CASES.has(rootName(s.expression));
    const names2 = ts.isImportDeclaration(s) && s.importClause && !FILES.test((s.moduleSpecifier as ts.StringLiteral).text);
    const constant = ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
    if (!call && !names2 && !constant && !ts.isFunctionDeclaration(s) && !ts.isTypeAliasDeclaration(s) && !ts.isInterfaceDeclaration(s)) no(s, 'something other than a case, a helper, a type or a plain import');
    each(s, (n) => {
      const p = n.parent;
      if (ts.isIdentifier(n)) {
        if (NEVER.has(n.text)) no(p, `\`${n.text}\`, which can reach the cases beside it`);
        const isName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n);
        // A case or a check is only ever called: held by another name, nobody could follow it.
        if (!isName && (CASES.has(n.text) || n.text === 'expect') && !(ts.isCallExpression(p) && p.expression === n) && !(ts.isPropertyAccessExpression(p) && p.expression === n && (n.text === 'expect' ? MATCHERS.has(p.name.text) : p.name.text === 'each'))) no(p, `\`${n.text}\` held by another name`);
        if (brought.has(n.text) && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || (ts.isCallExpression(p) && p.expression !== n && p.expression.getText() !== 'expect' && !/^(it|describe)\.each$/.test(p.expression.getText())))) no(p, 'a module it brought, held by another name');
      }
      if (ts.isPropertyAccessExpression(n) && !(ts.isCallExpression(p) && p.expression === n) && (MUTATES.has(n.name.text) || n.name.text === 'lastIndex')) no(n, 'a hold on something that changes what it is on');
      if ((ts.isPropertyAssignment(n) || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isShorthandPropertyAssignment(n)) && (COPIES.has(n.name.getText().replace(/['"]/g, '')) || ts.isComputedPropertyName(n.name))) no(n, 'a method of its own by a name this trusts');
      if (ts.isBindingElement(n) && n.propertyName && !ts.isIdentifier(n.propertyName)) no(n, 'a name taken by a quoted or computed key');
      if (ts.isBindingElement(n) && ts.isObjectBindingPattern(p) && MUTATES.has((n.propertyName ?? n.name).getText())) no(n, 'a hold on something that changes what it is on');
      if (ts.isStringLiteralLike(n) && ts.isElementAccessExpression(p) && (NEVER.has(n.text) || MUTATES.has(n.text))) no(p, 'a call by a quoted name');
      if (ts.isCallExpression(n)) called(n);
      if (ts.isNewExpression(n) && !(ts.isIdentifier(n.expression) && MADE.has(n.expression.text))) no(n, 'something made this does not know');
      if (ts.isTaggedTemplateExpression(n) && n.tag.getText() !== 'String.raw') no(n, 'a call this does not know');
      if (ts.isClassExpression(n)) no(n, 'a class');
      if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment && !target(n.left)) no(n, notMade);
      if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) && !target(n.operand)) no(n, notMade);
      if (ts.isDeleteExpression(n) && !target(n.expression)) no(n, notMade);
      if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) no(n, notMade);
    });
  }
  return why;
}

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
  if (!PRODUCT_GUARDS.has(f)) return 'it is not one placed as a product guard (PRODUCT_GUARDS)';
  // Jest reads the first comment of a file, so where one stands counts too. No guard has one.
  if (/@jest-/.test(now) || /@jest-/.test(was as string)) return 'it sets the environment its suite runs in';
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
