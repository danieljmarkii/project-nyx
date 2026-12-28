// CUL-3372: a file call that answers later is waited for.
//
// expo-file-system made `copy()` and `move()` return a promise in 56.0.0 and `write()` in
// 58.0.0. The app went on calling them as if they finished on the spot, so the next line looked
// for a file that was not there yet: every phone clip save failed, and a vet paper opened on a
// second phone recorded a path to a file that never landed. TypeScript is silent about a promise
// nobody waits for, and the suites' stand-ins copied at once.
//
// WHAT IT CHECKS. In every app file that imports expo-file-system, a call to one of the
// library's promise-returning methods must be awaited or returned, by itself or through
// `Promise.all` and its siblings. The method names come from the library's OWN type files, so
// the next method it turns into a promise is covered on the day of the bump, with no edit here.
// The fix is `await` where the function is async, else the `*Sync` twin.
//
// EXEMPTION: `// file-wait-ok: <reason>` on the call's line or within three lines above it.
//
// BLIND SPOTS, stated: it matches by method NAME, so a file handed a `File` by another module
// without importing the library is not scanned; and an arrow's returned promise counts as
// waited for, so a `forEach` that drops it is not seen. Neither is a call by a computed name
// (`f['copy'](b)`), nor a `return f.move(b)` inside a `try`, whose failure skips the `catch`.

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '..');
const APP_DIRS = ['app', 'components', 'constants', 'hooks', 'lib', 'modules', 'store', 'targets', 'widgets'];
const TYPES_DIR = path.join(ROOT, 'node_modules', 'expo-file-system', 'build');
// Every type file the library builds, bar its `legacy` entry, which is another import.
const TYPE_FILES = ['', 'internal'].flatMap((dir) => fs.readdirSync(path.join(TYPES_DIR, dir))
  .filter((f) => f.endsWith('.d.ts')).map((f) => path.join(dir, f)));
const EXEMPT = /file-wait-ok:[^\S\n]*\S/;

/** Every method or static the library types as returning a promise. */
function promiseMethods(): Set<string> {
  const names = new Set<string>();
  for (const f of TYPE_FILES) {
    const src = fs.readFileSync(path.join(TYPES_DIR, f), 'utf8');
    const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node): void => {
      if (ts.isMethodDeclaration(n) || ts.isMethodSignature(n) || ts.isPropertyDeclaration(n) || ts.isPropertySignature(n)) {
        const type = n.type && ts.isFunctionTypeNode(n.type) ? n.type.type : n.type;
        const callable = ts.isMethodDeclaration(n) || ts.isMethodSignature(n) || (n.type && ts.isFunctionTypeNode(n.type));
        if (callable && type?.getText(sf).startsWith('Promise<') && ts.isIdentifier(n.name)) names.add(n.name.text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return names;
}

/** `line: method` for each call to one of `methods` whose promise nobody waits for. */
function unwaited(src: string, methods: Set<string>, tsx = false): string[] {
  const sf = ts.createSourceFile('scan', src, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = src.split('\n');
  const out: string[] = [];
  const waitedFor = (call: ts.Node): boolean => {
    let n = call;
    for (;;) {
      const p = n.parent;
      if (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p)) { n = p; continue; }
      // `.then(…)` / `.catch(…)` / `.finally(…)` make a new promise: judge that one.
      if (ts.isPropertyAccessExpression(p) && /^(then|catch|finally)$/.test(p.name.text) && ts.isCallExpression(p.parent)) {
        n = p.parent;
        continue;
      }
      if (ts.isAwaitExpression(p) || ts.isReturnStatement(p)) return true;
      if (ts.isArrowFunction(p) && p.body === n) return true;
      const holder = ts.isArrayLiteralExpression(p) ? p.parent : p;
      // Handed to `Promise.all(…)` and the like: judge the promise that makes.
      if (!ts.isCallExpression(holder) || !/^Promise\.(all|allSettled|race|any)$/.test(holder.expression.getText(sf))) return false;
      n = holder;
    }
  };
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && methods.has(n.expression.name.text)) {
      const line = sf.getLineAndCharacterOfPosition(n.expression.name.getStart(sf)).line;
      const near = lines.slice(Math.max(0, line - 3), line + 1).join('\n');
      if (!waitedFor(n) && !EXEMPT.test(near)) out.push(`${line + 1}: ${n.expression.name.text}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function appFiles(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : appFiles(rel);
    return /\.tsx?$/.test(e.name) && !/\.(test|testutil|d)\.tsx?$/.test(e.name) ? [rel] : [];
  });
}

const METHODS = promiseMethods();

describe('a file call that answers later is waited for (CUL-3372)', () => {
  it('reads the promise-returning methods off the installed library', () => {
    expect([...METHODS]).toEqual(expect.arrayContaining(['copy', 'move', 'write', 'writeBytes', 'downloadFileAsync']));
    for (const sync of ['copySync', 'moveSync', 'writeSync', 'delete', 'create']) expect(METHODS.has(sync)).toBe(false);
  });

  it.each([
    ['a bare call', 'new File(a).copy(b);'],
    ['a voided call', 'void f.move(b);'],
    ['a call kept in a name', 'const done = f.write(t);'],
    ['a caught call nobody waits for', 'f.copy(b).catch(() => {});'],
    ['an optional call', 'f?.move(b);'],
    ['a Promise.all nobody waits for', 'void Promise.all([f.copy(b)]);'],
    ['a call behind an if', 'if (has) oldVideo.move(video);'],
  ])('reds on %s', (_n, src) => {
    expect(unwaited(src, METHODS)).toHaveLength(1);
  });

  it.each([
    ['await', 'async function x() { await new File(a).copy(b); }'],
    ['await with a catch', 'async function x() { await f.copy(b).catch(() => {}); }'],
    ['return', 'function x() { return f.move(b); }'],
    ['an arrow', 'const x = () => f.write(t);'],
    ['Promise.all', 'async function x() { await Promise.all([f.copy(b), g.copy(c)]); }'],
    ['the sync twin', 'f.copySync(b); f.moveSync(c); f.writeSync(t);'],
    ['an exemption with a reason', '// file-wait-ok: the next launch re-reads it\nf.write(t);'],
  ])('passes %s', (_n, src) => {
    expect(unwaited(src, METHODS)).toEqual([]);
  });

  it('an exemption without a reason is none', () => {
    expect(unwaited('// file-wait-ok:\nf.write(t);', METHODS)).toHaveLength(1);
  });

  it('every app file that imports expo-file-system waits for its file calls', () => {
    const importers = APP_DIRS.flatMap(appFiles)
      .map((rel) => ({ rel, src: fs.readFileSync(path.join(ROOT, rel), 'utf8') }))
      .filter(({ src }) => /['"]expo-file-system['"]/.test(src));
    // Non-vacuous: the files this was written for are among the ones read.
    expect(importers.map((f) => f.rel)).toEqual(expect.arrayContaining(['lib/phoneClips.ts', 'lib/storage.ts', 'lib/widgetSnapshot.ts']));
    const found = importers.flatMap(({ rel, src }) => unwaited(src, METHODS, rel.endsWith('x')).map((hit) => `${rel}:${hit}`));
    expect(found).toEqual([]);
  });
});
