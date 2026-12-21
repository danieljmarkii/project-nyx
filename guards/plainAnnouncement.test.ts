// The plain-announcement guard (CUL-3300).
//
// WHY THIS FILE EXISTS. On iOS a plain `AccessibilityInfo.announceForAccessibility`
// interrupts whatever VoiceOver is saying. CUL-3292 gave a "worth a call" floor line a
// speaking window (`lib/floorSpeech.ts`) and two shared, queue-aware ways to speak inside
// it: `announceAfterFloor` (a surface with no live region, both platforms) and
// `useLiveRegionAnnouncement` (the iOS half of one). CUL-3300 moved every other site that
// can follow a floor line onto them. Eleven sites had grown one at a time; a twelfth
// written the old way would cut the safety line again, and nothing would say so.
//
// WHAT IT CHECKS. Every REFERENCE to `announceForAccessibility` or
// `announceForAccessibilityWithOptions` in the app's source (`app/`, `components/`,
// `constants/`, `hooks/`, `lib/`, `modules/`, `store/`, `widgets/`; every extension Metro
// bundles, `.mjs` and `.cjs` included; test files by Metro's own rule) must sit in a file
// this registry names, and each file may hold exactly the count it is given, per name. A
// reference, not a call: the file is parsed, so a bracket access
// (`AccessibilityInfo['announceForAccessibility']`), an optional call, a destructured alias
// and a `.call` are all counted, and a comment never is (adversarial pass 1). The queued
// call is counted too: `announceForAccessibilityWithOptions` without `{ queue: true }`
// interrupts exactly like the plain one, so a new one is a decision made here.
//
// WHAT IT CANNOT SEE, stated so it does not read as coverage: a name BUILT at run time (a
// concatenated or substituted key), a native call (`UIAccessibility.post`), and a file outside
// the scanned directories. Each needs deliberate obfuscation; code review holds them. Counts
// are not semantics either: a registered tap-only call swapped for one that is not keeps its
// count, so a change to a registered site is read for what it does (adversarial pass 2).
//
// A REGISTRY, never an inline marker (C-32): an exemption here is a decision about a
// site, so it is read where every other one is, and adding one is a diff to this file.
// The counts are exact in both directions: one call more reds, and so does a stale entry.
//
// The scanner takes its root as a REQUIRED parameter so the detector self-tests below run
// against a fixture outside the repository (CUL-712).

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const REPO_ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'constants', 'hooks', 'lib', 'modules', 'store', 'widgets'];
/** Metro bundles these, so the guard reads them; it skips only what Metro's test rule skips. */
const SOURCE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec)\.[jt]sx?$/;

const PLAIN = 'announceForAccessibility';
const WITH_OPTIONS = 'announceForAccessibilityWithOptions';

export interface AnnouncementCounts {
  plain: number;
  withOptions: number;
}

interface Exemption extends AnnouncementCounts {
  reason: string;
}

/** Every file allowed to touch the two calls, how often, and why. */
export const ANNOUNCEMENT_REGISTRY: Record<string, Exemption> = {
  'lib/floorSpeech.ts': {
    plain: 3,
    withOptions: 4,
    reason:
      'the shared path: `announceAfterFloor` queues inside a floor line’s window and is the plain call outside it; ' +
      '`announceCallVerdict` (CUL-3301) is a call-level line’s own call, which opens the window',
  },
  'hooks/useLiveRegionAnnouncement.ts': {
    plain: 2,
    withOptions: 2,
    reason: 'the shared path: the iOS half of a live region, queued inside a floor line’s window, and the floor line’s own call',
  },
  'components/dayRow/rowSpeech.ts': {
    plain: 1,
    withOptions: 2,
    reason: 'already queue-aware: `announceQueued` always queues on iOS; its plain call is the Android and fallback branch, the same as `announceAfterFloor`’s',
  },
  'components/log/FAB.tsx': {
    plain: 1,
    withOptions: 0,
    reason: 'tap-only: the fan-open line follows the owner’s own press, which VoiceOver already treats as an interruption',
  },
  'components/historyV2/WeekStrip.tsx': {
    plain: 1,
    withOptions: 0,
    reason: 'tap-only: the week line is spoken inside the owner’s arrow press, which VoiceOver already treats as an interruption',
  },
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

/** ENOENT → null: a sibling guard's fixture can vanish between the walk and the read. */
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
export function countReferences(rel: string, src: string): AnnouncementCounts {
  const counts: AnnouncementCounts = { plain: 0, withOptions: 0 };
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, false, scriptKind(rel));
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (node.text === PLAIN) counts.plain += 1;
      if (node.text === WITH_OPTIONS) counts.withOptions += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return counts;
}

/** Every file in the scanned tree that references either name, with its counts. */
export function announcementCounts(root: string): Map<string, AnnouncementCounts> {
  const out = new Map<string, AnnouncementCounts>();
  for (const d of SCAN_DIRS) {
    const abs = path.join(root, d);
    if (!fs.existsSync(abs)) continue;
    for (const rel of walk(abs, root, [])) {
      const raw = readSource(path.join(root, rel));
      if (raw === null) continue;
      const c = countReferences(rel, raw);
      if (c.plain > 0 || c.withOptions > 0) out.set(rel, c);
    }
  }
  return out;
}

/** Every file whose references are not exactly what the registry gives it. */
export function findUnrouted(root: string, registry: Record<string, AnnouncementCounts>): string[] {
  const found = announcementCounts(root);
  const out: string[] = [];
  for (const rel of new Set([...found.keys(), ...Object.keys(registry)])) {
    const got = found.get(rel) ?? { plain: 0, withOptions: 0 };
    const allowed = registry[rel] ?? { plain: 0, withOptions: 0 };
    if (got.plain !== allowed.plain || got.withOptions !== allowed.withOptions) {
      out.push(
        `${rel}: ${got.plain} ${PLAIN}, ${got.withOptions} ${WITH_OPTIONS}; ` +
          `the registry allows ${allowed.plain} and ${allowed.withOptions}`,
      );
    }
  }
  return out.sort();
}

describe('CUL-3300: no plain announcement can cut a "worth a call" line on iOS', () => {
  it('every announcement goes through the shared path, or is a registered exemption, at its exact count', () => {
    expect(findUnrouted(REPO_ROOT, ANNOUNCEMENT_REGISTRY)).toEqual([]);
  });

  it('the shared path still exists', () => {
    // Without a floor the guard passes vacuously the day the shared path moves.
    const hook = fs.readFileSync(path.join(REPO_ROOT, 'hooks/useLiveRegionAnnouncement.ts'), 'utf8');
    expect(hook).toMatch(/export function useLiveRegionAnnouncement\b/);
    const lib = fs.readFileSync(path.join(REPO_ROOT, 'lib/floorSpeech.ts'), 'utf8');
    expect(lib).toMatch(/export function announceAfterFloor\b/);
  });
});

describe('the detector itself', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('plain-announcement', SCAN_DIRS);
  });
  afterEach(() => {
    removeFixtureRoot(root);
  });

  const one = (n: string) => `${n}: 1 ${PLAIN}, 0 ${WITH_OPTIONS}; the registry allows 0 and 0`;

  it('FLAGS a plain call in every scanned directory and file kind', () => {
    writeFixture(root, 'components/A.tsx', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'app/B.tsx', 'AccessibilityInfo.announceForAccessibility (line);\n');
    writeFixture(root, 'hooks/useC.ts', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'lib/d.ts', 'export const say = (m: string) => AccessibilityInfo.announceForAccessibility(m);\n');
    writeFixture(root, 'store/e.ts', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'components/F.js', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'widgets/w.ts', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'modules/x/index.mjs', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'components/G.jsx', 'const g = <View onLayout={() => AccessibilityInfo.announceForAccessibility(line)} />;\n');
    expect(findUnrouted(root, {})).toEqual(
      [
        'app/B.tsx', 'components/A.tsx', 'components/F.js', 'components/G.jsx', 'hooks/useC.ts', 'lib/d.ts',
        'modules/x/index.mjs', 'store/e.ts', 'widgets/w.ts',
      ].map(one),
    );
  });

  it('FLAGS the spellings a call-shaped match cannot see', () => {
    writeFixture(root, 'components/H.ts', "AccessibilityInfo['announceForAccessibility'](line);\n");
    writeFixture(root, 'components/I.ts', 'AccessibilityInfo.announceForAccessibility?.(line);\n');
    writeFixture(root, 'components/J.ts', 'const { announceForAccessibility: say } = AccessibilityInfo;\nsay(line);\n');
    writeFixture(root, 'components/K.ts', 'AccessibilityInfo.announceForAccessibility.call(AccessibilityInfo, line);\n');
    writeFixture(root, 'components/Q.ts', 'AccessibilityInfo[`announceForAccessibility`](line);\n');
    writeFixture(root, 'components/R.ts', "AccessibilityInfo['announceFor\\u0041ccessibility'](line);\n");
    writeFixture(root, 'components/S.test.helper.ts', 'AccessibilityInfo.announceForAccessibility(line);\n');
    expect(findUnrouted(root, {})).toEqual(
      ['components/H.ts', 'components/I.ts', 'components/J.ts', 'components/K.ts', 'components/Q.ts', 'components/R.ts', 'components/S.test.helper.ts'].map(one),
    );
  });

  it('FLAGS a new queued-options call too: without `queue: true` it interrupts like the plain one', () => {
    writeFixture(root, 'components/L.ts', 'AccessibilityInfo.announceForAccessibilityWithOptions(line, { queue: false });\n');
    expect(findUnrouted(root, {})).toEqual([
      `components/L.ts: 0 ${PLAIN}, 1 ${WITH_OPTIONS}; the registry allows 0 and 0`,
    ]);
  });

  it('SPARES the shared helpers and a mention in a comment', () => {
    writeFixture(root, 'components/M.tsx', 'announceAfterFloor(line);\nuseLiveRegionAnnouncement(line);\n');
    writeFixture(root, 'components/N.ts', '// AccessibilityInfo.announceForAccessibility(line);\n/* announceForAccessibilityWithOptions */\n');
    expect(findUnrouted(root, {})).toEqual([]);
  });

  it('a registered file holds its exact count: one more reds, and so does one fewer (a stale entry)', () => {
    writeFixture(root, 'components/O.tsx', 'AccessibilityInfo.announceForAccessibility(a);\n');
    expect(findUnrouted(root, { 'components/O.tsx': { plain: 1, withOptions: 0 } })).toEqual([]);
    writeFixture(
      root,
      'components/O.tsx',
      'AccessibilityInfo.announceForAccessibility(a);\nAccessibilityInfo.announceForAccessibility(b);\n',
    );
    expect(findUnrouted(root, { 'components/O.tsx': { plain: 1, withOptions: 0 } })).toEqual([
      `components/O.tsx: 2 ${PLAIN}, 0 ${WITH_OPTIONS}; the registry allows 1 and 0`,
    ]);
    expect(findUnrouted(root, { 'components/P.tsx': { plain: 1, withOptions: 0 }, 'components/O.tsx': { plain: 2, withOptions: 0 } })).toEqual([
      `components/P.tsx: 0 ${PLAIN}, 0 ${WITH_OPTIONS}; the registry allows 1 and 0`,
    ]);
  });
});
