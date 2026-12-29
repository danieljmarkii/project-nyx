// One row, one way (History v2, HV-6 / CUL-1163; spec §7 AC 15, §5.5 "node in, row out").
//
// WHAT THE RULE IS. Home's spine and History v2's day cards draw a day's row through the
// SAME two modules and nothing else: the pipeline (`lib/dayNodes.ts`: `buildDay` /
// `buildDayNodes`) and the row (`components/dayRow/DayNodeRow.tsx`). A surface that
// imported the row's internals instead (the event row, the run row, the frame, the run
// rule, the node builder, the naming helpers) would be drawing a row "another way": its
// rows would drift from the other surface's the first time either changed, and a refusal
// Home keeps on its own line could fold on History (CUL-1121 was exactly one surface's
// rule differing from another's).
//
// HOW IT IS CHECKED. Every source file of both surfaces is parsed (the TypeScript AST, so
// a comment ABOUT a module is never an import of it, C-18), and every import from one of
// the row's modules must name only what that module lets a surface take (`ROW_MODULES`).
// A namespace import (`import * as`) or a `require()` of a row module names nothing it can
// be checked against, so it fails. The surface files are WALKED from the two directories,
// never listed, and the directories themselves are asserted to exist (C-38: a floor
// derived from the constant under test is green when an entry is removed from it).
//
// THE TWO SIDES (C-32). Each surface's side is a floor with a real call site: some file must
// import `DayNodeRow` and some must call the pipeline. Home's were there when the rule
// shipped; History's landed with HV-7 (CUL-1164), which turned the rule's registered empty set
// into this floor. History builds its nodes in its pure half, `lib/historyScreen.ts`
// (`historyNodesByDay`: every loaded day at once, so a card is handed the meals a timing line
// on another card measures from), so that file is scanned as History's, by name, and held to
// the same imports.
//
// BLIND SPOTS, stated so they do not read as coverage (C-38):
//   • A surface that imports a helper module OUTSIDE both surface directories which itself
//     re-exports or wraps a row internal is not followed (one hop is not walked). The row
//     modules' own exports are the realistic path, and they are checked.
//   • A dynamic `import()` is not parsed.
//   • A THIRD surface, a screen outside both directories that draws a day (a future
//     day-summary on the spine, say), is not scanned at all: the rule covers the two
//     surfaces AC 15 names. Such a screen adds its directory to `SURFACE_DIRS` the PR it lands.

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const ROOT = path.resolve(__dirname, '..');

/** The two surfaces, as the directories their drawing lives in. */
const SURFACE_DIRS = {
  home: 'components/surfaces/home',
  history: 'components/historyV2',
  // Record (CUL-3327) draws the same days, a size larger. Its nodes are History's own
  // (`historyNodesByDay`), so it draws and never builds.
  record: 'components/record',
} as const;

/** A surface's pure half outside its directory, scanned as the surface's own (never a way
 *  around the rule: it is held to the same imports). */
const SURFACE_FILES = {
  // Home's spine lives in History v2's directory (HV-10) and is Home's day: scanned with
  // both surfaces, held to the same imports either way.
  home: ['components/historyV2/HomeSpine.tsx'] as string[],
  history: ['lib/historyScreen.ts'],
} as const;

/**
 * The row's modules (repo-relative, no extension), and exactly what a surface may import
 * from each. An empty set means a surface imports nothing from it: that module is the
 * row's inside.
 */
const ROW_MODULES: Readonly<Record<string, ReadonlySet<string>>> = {
  'components/dayRow/DayNodeRow': new Set(['DayNodeRow', 'DayNodeRowProps']),
  'components/dayRow/SpineNodeRow': new Set(),
  'lib/dayNodes': new Set([
    'buildDay',
    'buildDayNodes',
    'DayNode',
    'DayEventNode',
    'DayRunNode',
    'DayEvent',
    'DayModel',
    'DayReads',
    'DayTimings',
    'DayNodeFacts',
    // A vomit's span, for the other days' vomits a per-day surface hands in (CUL-1737).
    'vomitSpanOf',
    'VomitSpan',
  ]),
  // The count line's words and the read gate are the day's, not a row's: TodayCard reads
  // the copy for exactly the rows the pipeline asks about (`mayCarryRead`, CUL-1197).
  'lib/spineNode': new Set(['countLine', 'mayCarryRead', 'SpineAnalysisRow']),
  'lib/spineCompaction': new Set(),
  'lib/rowChips': new Set(),
  // The time column's width, the rail's width and the time column's line-breaking: the grid a
  // surface's OWN lines align to (History's date-only items and looks sit on the day's thread).
  // `SPINE_THREAD` is where the thread itself runs, for the first paint's drawing line, which
  // stands on it while the rows land (HV-10, `components/motion/ThreadDraw.tsx`). Never the
  // frame (`SpineRowFrame`), which only the row may draw.
  'components/recap/DaySpine': new Set([
    'TIME_W', 'RAIL_W', 'timeColumnText', 'SPINE_THREAD',
    // Record's setting of the same grid, and the switch that asks for it.
    'OPEN_TIME_W', 'OPEN_THREAD', 'SpineSettingContext',
  ]),
};

/** The names a surface must reach for, to draw a day row at all. */
const DRAWS_ROWS = new Set(['DayNodeRow']);
const BUILDS_NODES = new Set(['buildDay', 'buildDayNodes']);

interface ImportUse {
  file: string;
  module: string;
  names: string[];
  /** A namespace import or a require(): nothing named, so nothing checkable. */
  opaque: boolean;
}

function walk(root: string, dir: string, out: string[] = []): string[] {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(root, rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(rel);
  }
  return out;
}

/** Resolve a relative specifier from a file to a repo-relative module path, no extension. */
function resolveModule(root: string, fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const abs = path.resolve(path.dirname(path.join(root, fromFile)), spec);
  return path.relative(root, abs).replace(/\.(ts|tsx)$/, '').split(path.sep).join('/');
}

/** Every import (and require) of a row module in one file, off the AST. */
export function rowImportsOf(root: string, file: string): ImportUse[] {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const uses: ImportUse[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const module = resolveModule(root, file, node.moduleSpecifier.text);
      if (module && module in ROW_MODULES) {
        const clause = node.importClause;
        const names: string[] = [];
        let opaque = false;
        if (clause?.name) names.push('default');
        const bindings = clause?.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) opaque = true;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) names.push((el.propertyName ?? el.name).text);
        }
        uses.push({ file, module, names, opaque });
      }
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      // A surface re-exporting a row internal is handing it to someone else: checked alike.
      const module = resolveModule(root, file, node.moduleSpecifier.text);
      if (module && module in ROW_MODULES) {
        const clause = node.exportClause;
        const names = clause && ts.isNamedExports(clause) ? clause.elements.map((el) => (el.propertyName ?? el.name).text) : [];
        uses.push({ file, module, names, opaque: !clause || !ts.isNamedExports(clause) });
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const module = resolveModule(root, file, node.arguments[0].text);
      if (module && module in ROW_MODULES) uses.push({ file, module, names: [], opaque: true });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return uses;
}

/** The violations in a set of surface files: every opaque use, and every name the module
 *  does not let a surface take. */
export function violationsIn(root: string, files: readonly string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    for (const use of rowImportsOf(root, file)) {
      if (use.opaque) {
        out.push(`${file}: imports ${use.module} without naming what it takes (a namespace import or a require)`);
        continue;
      }
      for (const name of use.names) {
        if (!ROW_MODULES[use.module].has(name)) out.push(`${file}: imports ${name} from ${use.module}, a row internal`);
      }
    }
  }
  return out;
}

/** Which of these files draw a day's row (import `DayNodeRow`) and which build its nodes. */
function callersIn(root: string, files: readonly string[]) {
  const uses = files.flatMap((f) => rowImportsOf(root, f));
  return {
    draws: [...new Set(uses.filter((u) => u.names.some((n) => DRAWS_ROWS.has(n))).map((u) => u.file))],
    builds: [...new Set(uses.filter((u) => u.names.some((n) => BUILDS_NODES.has(n))).map((u) => u.file))],
  };
}

// ── The live tree ─────────────────────────────────────────────────────────────

describe('one row, one way: Home and History draw a day only through the pipeline and DayNodeRow (AC 15)', () => {
  const homeFiles = [...walk(ROOT, SURFACE_DIRS.home), ...SURFACE_FILES.home];
  const historyFiles = [...walk(ROOT, SURFACE_DIRS.history), ...SURFACE_FILES.history];
  const recordFiles = walk(ROOT, SURFACE_DIRS.record);

  it('the floor: both surface directories exist in the repository and hold source to scan', () => {
    for (const dir of Object.values(SURFACE_DIRS)) expect(fs.existsSync(path.join(ROOT, dir))).toBe(true);
    for (const file of [...SURFACE_FILES.home, ...SURFACE_FILES.history]) expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
    expect(homeFiles.length).toBeGreaterThan(0);
    expect(historyFiles.length).toBeGreaterThan(0);
    // Every row module named here is a real file, so a rename cannot leave an entry that
    // matches nothing (and so checks nothing).
    for (const module of Object.keys(ROW_MODULES)) {
      expect(['.ts', '.tsx'].some((ext) => fs.existsSync(path.join(ROOT, module + ext)))).toBe(true);
    }
  });

  it('no Home, History or Record file takes a row internal', () => {
    expect(violationsIn(ROOT, [...homeFiles, ...historyFiles, ...recordFiles])).toEqual([]);
  });

  it('Record draws its day through DayNodeRow, and builds no node of its own', () => {
    expect(callersIn(ROOT, recordFiles)).toEqual({ draws: ['components/record/RecordDay.tsx'], builds: [] });
  });

  it('Home draws its day through DayNodeRow over the pipeline (a real call site on each side)', () => {
    const home = callersIn(ROOT, homeFiles);
    expect(home.draws).toEqual(['components/historyV2/HomeSpine.tsx']);
    expect(home.builds).toEqual(['components/surfaces/home/TodayCard.tsx']);
  });

  it('History draws its day through DayNodeRow over the pipeline (a real call site on each side)', () => {
    const history = callersIn(ROOT, historyFiles);
    // `HomeSpine` is Home's spine (HV-10, CUL-1167), drawn from History v2's directory. It
    // is Home's day, and it is scanned with History's directory too.
    expect(history.draws).toEqual(['components/historyV2/DayCard.tsx', 'components/historyV2/HomeSpine.tsx']);
    expect(history.builds).toEqual(['lib/historyScreen.ts']);
  });
});

// ── The detector, proven outside the tree (C-18: fixtureRoot) ──────────────────

describe('the detector catches each way a surface could build a row another way', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('day-row-one-way', [SURFACE_DIRS.home, 'components/dayRow', 'lib']);
  });
  afterEach(() => removeFixtureRoot(root));

  const surface = (src: string) => {
    writeFixture(root, `${SURFACE_DIRS.home}/Card.tsx`, src);
    return violationsIn(root, walk(root, SURFACE_DIRS.home));
  };

  it('a named import of the event row, the run rule or the node builder', () => {
    expect(surface(`import { SpineEventRow } from '../../dayRow/SpineNodeRow';`)).toHaveLength(1);
    expect(surface(`import { compactSpine } from '../../../lib/spineCompaction';`)).toHaveLength(1);
    expect(surface(`import { buildSpine } from '../../../lib/spineNode';`)).toHaveLength(1);
    expect(surface(`import { SpineRowFrame } from '../../recap/DaySpine';`)).toHaveLength(1);
  });

  it('an aliased import is judged by the name it takes, never the local name', () => {
    expect(surface(`import { SpineCompactRow as DayNodeRow } from '../../dayRow/SpineNodeRow';`)).toHaveLength(1);
  });

  it('a namespace import, a require and a re-export', () => {
    expect(surface(`import * as Row from '../../dayRow/SpineNodeRow';`)).toHaveLength(1);
    expect(surface(`const Row = require('../../dayRow/SpineNodeRow');`)).toHaveLength(1);
    expect(surface(`export { SpineEventRow } from '../../dayRow/SpineNodeRow';`)).toHaveLength(1);
  });

  it('the column grid is a surface\'s to align to; the frame never is', () => {
    expect(surface(`import { RAIL_W, TIME_W, timeColumnText } from '../../recap/DaySpine';`)).toEqual([]);
    expect(surface(`import { SpineRowFrame, TIME_W } from '../../recap/DaySpine';`)).toHaveLength(1);
  });

  it('the one way is clean, and a comment ABOUT an internal is not an import of it', () => {
    expect(
      surface(
        [
          `// Never import { SpineEventRow } from '../../dayRow/SpineNodeRow' here.`,
          `import { DayNodeRow } from '../../dayRow/DayNodeRow';`,
          `import { buildDay, type DayNode } from '../../../lib/dayNodes';`,
          `import { countLine, mayCarryRead } from '../../../lib/spineNode';`,
        ].join('\n'),
      ),
    ).toEqual([]);
  });
});
