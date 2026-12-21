// The focus-move guard (CUL-3302).
//
// WHY THIS FILE EXISTS. On iOS, moving VoiceOver's focus reads the newly focused element,
// which stops whatever VoiceOver was saying: a "worth a call" line included. `lib/a11yFocus.ts`
// now owns every move: `focusAccessibility` (the app's own move) waits behind a floor line
// that may still be speaking (`lib/floorSpeech.ts`), and `focusAccessibilityOnTap` moves at
// once, for a caller that moves focus only on the owner's own tap (the tap already interrupted
// VoiceOver). A new direct `setAccessibilityFocus` would skip the wait, and a new tap-only
// call made where no tap happened would skip it too, and nothing would say so.
//
// WHAT IT CHECKS, over the app's source (`app/`, `components/`, `constants/`, `hooks/`, `lib/`,
// `modules/`, `store/`, `widgets/`; Metro's extensions; test files by Metro's own rule), parsed,
// so a comment never counts and a bracket access, an alias or an optional call does:
//   1. no reference to `setAccessibilityFocus` or `sendAccessibilityEvent` outside `lib/a11yFocus.ts`;
//   2. every reference to `focusAccessibilityOnTap` sits in a file this registry names, at its
//      exact count (its import included), in both directions: one more reds, so does a stale
//      entry. A file that moves focus on its own account uses `focusAccessibility`, which needs
//      no entry: it is the routed path.
//
// WHAT IT CANNOT SEE, stated so it does not read as coverage: whether a registered call really
// follows a tap SYNCHRONOUSLY (a registered call moved behind an `await`, or swapped for an
// arrival, keeps its count, so a change to a registered site is read for what it does; every
// reason below says what the move is synchronous with), a name built at run time, and a native
// call.
//
// A REGISTRY, never an inline marker (C-32): a tap-only claim is a decision about a site.

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const REPO_ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'constants', 'hooks', 'lib', 'modules', 'store', 'widgets'];
const SOURCE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec)\.[jt]sx?$/;

const DIRECT = 'setAccessibilityFocus';
// `sendAccessibilityEvent(node, 'focus')` moves VoiceOver's focus too (code review, pass 1): any
// reference counts, since the event's kind is a value the parse cannot always read.
const DIRECT_EVENT = 'sendAccessibilityEvent';
const ON_TAP = 'focusAccessibilityOnTap';
const HOME = 'lib/a11yFocus.ts';

/** Every file allowed `focusAccessibilityOnTap`, how many references (its import included), and why. */
export const TAP_FOCUS_REGISTRY: Record<string, { count: number; reason: string }> = {
  'app/vet-visits/[id].tsx': { count: 2, reason: 'synchronous with the owner’s close: the question sheet returns focus to its row (the link sheet’s close follows awaited writes, so it defers)' },
  'components/log/FAB.tsx': { count: 2, reason: 'synchronous with the owner’s press that opens the fan (its pet swap is the app’s own move and defers)' },
  'components/food/FoodLinkSection.tsx': { count: 2, reason: 'synchronous with the owner’s Remove or Replace: the Undo row draws from local draft state' },
  'components/historyV2/HistoryList.tsx': { count: 2, reason: 'synchronous with the owner’s tab re-press (a removal landing and a jump defer)' },
  'components/links/LinksSection.tsx': { count: 2, reason: 'synchronous with the owner’s removal: the Undo row draws from local state' },
  'components/vetvisits/TodayVisit.tsx': { count: 2, reason: 'synchronous with the owner’s close: the question sheet returns focus to its row' },
  'components/vetvisits/VisitSheet.tsx': { count: 2, reason: 'synchronous with the owner’s tap on a field: its sheet focuses its title' },
  'components/vetvisits/BookingMenuSheet.tsx': { count: 2, reason: 'synchronous with the owner’s tap that opens it: the sheet focuses its title' },
  'components/vetvisits/VetAddSheet.tsx': { count: 2, reason: 'synchronous with the owner’s tap that opens it: the sheet focuses its title' },
  'components/vetvisits/QuestionSheet.tsx': { count: 2, reason: 'synchronous with the owner’s tap that opens it: the sheet focuses its title' },
  'components/vetvisits/AddQuestionSheet.tsx': { count: 2, reason: 'synchronous with the owner’s tap that opens it: the sheet focuses its title' },
  'components/vetvisits/LinkSheetFrame.tsx': { count: 2, reason: 'synchronous with the owner’s tap that opens it or swaps its content: the sheet focuses its title' },
};

function walk(dir: string, root: string, out: string[]): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '__snapshots__') continue;
      walk(full, root, out);
    } else if (SOURCE.test(ent.name) && !TEST_FILE.test(ent.name)) {
      out.push(path.relative(root, full));
    }
  }
  return out;
}

function readSource(abs: string): string | null {
  try {
    return fs.readFileSync(abs, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw e;
  }
}

function scriptKind(rel: string): ts.ScriptKind {
  if (rel.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (rel.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(rel)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** References to the two names in one source: identifiers and exact string keys, never comments. */
export function countFocusReferences(rel: string, src: string): { direct: number; onTap: number } {
  const counts = { direct: 0, onTap: 0 };
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, false, scriptKind(rel));
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (node.text === DIRECT || node.text === DIRECT_EVENT) counts.direct += 1;
      if (node.text === ON_TAP) counts.onTap += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return counts;
}

/** Every breach: a direct move outside the home, and a tap-only count off its registry entry. */
export function findUnroutedFocus(root: string, registry: Record<string, { count: number }>): string[] {
  const onTap = new Map<string, number>();
  const out: string[] = [];
  for (const d of SCAN_DIRS) {
    const abs = path.join(root, d);
    if (!fs.existsSync(abs)) continue;
    for (const rel of walk(abs, root, [])) {
      const raw = readSource(path.join(root, rel));
      if (raw === null) continue;
      const c = countFocusReferences(rel, raw);
      if (rel === HOME) continue;
      if (c.direct > 0) out.push(`${rel}: ${c.direct} ${DIRECT} or ${DIRECT_EVENT}; only ${HOME} may move focus directly`);
      if (c.onTap > 0) onTap.set(rel, c.onTap);
    }
  }
  for (const rel of new Set([...onTap.keys(), ...Object.keys(registry)])) {
    const got = onTap.get(rel) ?? 0;
    const allowed = registry[rel]?.count ?? 0;
    if (got !== allowed) out.push(`${rel}: ${got} ${ON_TAP}; the registry allows ${allowed}`);
  }
  return out.sort();
}

describe('CUL-3302: no focus move the app makes on its own can cut a "worth a call" line on iOS', () => {
  it('every focus move goes through lib/a11yFocus.ts, and every tap-only one is registered at its exact count', () => {
    expect(findUnroutedFocus(REPO_ROOT, TAP_FOCUS_REGISTRY)).toEqual([]);
  });

  it('the routed path still exists and still asks the floor', () => {
    // Without a floor the guard passes vacuously the day the home moves.
    const home = fs.readFileSync(path.join(REPO_ROOT, HOME), 'utf8');
    expect(home).toMatch(/export function focusAccessibility\b/);
    expect(home).toMatch(/export function focusAccessibilityOnTap\b/);
    expect(home).toMatch(/floorMaySpeak\(\)/);
  });
});

describe('the focus detector itself', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('a11y-focus', SCAN_DIRS);
  });
  afterEach(() => {
    removeFixtureRoot(root);
  });

  it('FLAGS a direct move anywhere but the home, in any spelling', () => {
    writeFixture(root, 'components/A.tsx', 'AccessibilityInfo.setAccessibilityFocus(tag);\n');
    writeFixture(root, 'app/B.tsx', "AccessibilityInfo['setAccessibilityFocus'](tag);\n");
    writeFixture(root, 'hooks/useC.ts', 'const { setAccessibilityFocus: go } = AccessibilityInfo;\ngo(tag);\n');
    writeFixture(root, 'lib/a11yFocus.ts', 'AccessibilityInfo.setAccessibilityFocus(tag);\n');
    writeFixture(root, 'components/Z.tsx', "AccessibilityInfo.sendAccessibilityEvent(node, 'focus');\n");
    const msg = (rel: string) => `${rel}: 1 ${DIRECT} or ${DIRECT_EVENT}; only ${HOME} may move focus directly`;
    expect(findUnroutedFocus(root, {})).toEqual(['app/B.tsx', 'components/A.tsx', 'components/Z.tsx', 'hooks/useC.ts'].map(msg));
  });

  it('FLAGS an unregistered tap-only move, and a registered one off its count either way', () => {
    writeFixture(root, 'components/D.tsx', `import { ${ON_TAP} } from '../lib/a11yFocus';\n${ON_TAP}(node);\n`);
    expect(findUnroutedFocus(root, {})).toEqual([`components/D.tsx: 2 ${ON_TAP}; the registry allows 0`]);
    expect(findUnroutedFocus(root, { 'components/D.tsx': { count: 2 } })).toEqual([]);
    expect(findUnroutedFocus(root, { 'components/D.tsx': { count: 3 } })).toEqual([
      `components/D.tsx: 2 ${ON_TAP}; the registry allows 3`,
    ]);
    expect(findUnroutedFocus(root, { 'components/D.tsx': { count: 2 }, 'components/E.tsx': { count: 2 } })).toEqual([
      `components/E.tsx: 0 ${ON_TAP}; the registry allows 2`,
    ]);
  });

  it('SPARES the routed path and a mention in a comment', () => {
    writeFixture(root, 'components/F.tsx', "import { focusAccessibility } from '../lib/a11yFocus';\nfocusAccessibility(node);\n");
    writeFixture(root, 'components/G.ts', `// AccessibilityInfo.setAccessibilityFocus(tag); ${ON_TAP}(node)\n`);
    expect(findUnroutedFocus(root, {})).toEqual([]);
  });
});
