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
// WHAT IT CHECKS. No source file under `app/`, `components/` or `hooks/` calls the plain
// `announceForAccessibility(` outside the shared hook, except the files registered below,
// each with its reason and the exact number of plain calls it holds. A second plain call
// added to a registered file reds too: the count is part of the exemption.
//
// A REGISTRY, never an inline marker (C-32): an exemption here is a decision about a
// site, so it is read where every other one is, and adding one is a diff to this file.
//
// The scanner takes its root as a REQUIRED parameter so the detector self-tests below run
// against a fixture outside the repository (CUL-712).

import * as fs from 'fs';
import * as path from 'path';
import { blankComments } from './blankComments';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const REPO_ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'hooks'];

/** The shared path itself: the one place in the scanned tree a plain call belongs. */
const SHARED_PATH = 'hooks/useLiveRegionAnnouncement.ts';

/** The plain call. `announceForAccessibilityWithOptions` is a different name and never matches. */
const PLAIN = /\bannounceForAccessibility\s*\(/g;

/** The plain calls that stay plain, and why. Each count is exact. */
export const PLAIN_ANNOUNCEMENT_EXEMPTIONS: Record<string, { count: number; reason: string }> = {
  'components/log/FAB.tsx': {
    count: 1,
    reason: 'tap-only: the fan-open line is spoken inside the owner’s own press, which VoiceOver already treats as an interruption',
  },
  'components/historyV2/WeekStrip.tsx': {
    count: 1,
    reason: 'tap-only: the week line is spoken inside the owner’s arrow press, which VoiceOver already treats as an interruption',
  },
  'components/dayRow/rowSpeech.ts': {
    count: 1,
    reason: 'already queue-aware: `announceQueued` always queues on iOS; its plain call is the Android and fallback branch, the same as `announceAfterFloor`’s',
  },
};

function walk(dir: string, root: string, out: string[]): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '__snapshots__') continue;
      walk(full, root, out);
    } else if (/\.tsx?$/.test(ent.name) && !ent.name.includes('.test.')) {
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

/** Plain calls per file, comments blanked, the shared hook left out. */
export function plainCallCounts(root: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of SCAN_DIRS) {
    const abs = path.join(root, d);
    if (!fs.existsSync(abs)) continue;
    for (const rel of walk(abs, root, [])) {
      if (rel === SHARED_PATH) continue;
      const raw = readSource(path.join(root, rel));
      if (raw === null) continue;
      const n = [...blankComments(raw).matchAll(PLAIN)].length;
      if (n > 0) out.set(rel, n);
    }
  }
  return out;
}

/** Every file whose plain calls are not exactly what the registry allows it. */
export function findUnrouted(
  root: string,
  exemptions: Record<string, { count: number }> = PLAIN_ANNOUNCEMENT_EXEMPTIONS,
): string[] {
  const out: string[] = [];
  for (const [rel, n] of plainCallCounts(root)) {
    const allowed = exemptions[rel]?.count ?? 0;
    if (n > allowed) out.push(`${rel}: ${n} plain call${n === 1 ? '' : 's'}, ${allowed} allowed`);
  }
  return out.sort();
}

describe('CUL-3300: no plain announcement can cut a "worth a call" line on iOS', () => {
  it('every plain call goes through the shared path, or is a registered exemption', () => {
    expect(findUnrouted(REPO_ROOT)).toEqual([]);
  });

  it('the registry holds no stale entry (a file it names still has exactly that many plain calls)', () => {
    // A stale entry is an exemption waiting for a new call to fill it.
    const counts = plainCallCounts(REPO_ROOT);
    for (const [rel, { count }] of Object.entries(PLAIN_ANNOUNCEMENT_EXEMPTIONS)) {
      expect({ rel, count: counts.get(rel) ?? 0 }).toEqual({ rel, count });
    }
  });

  it('the shared path still exists and still holds the plain call it falls back to', () => {
    // Without a floor the guard passes vacuously the day the hook moves.
    const hook = fs.readFileSync(path.join(REPO_ROOT, SHARED_PATH), 'utf8');
    expect(hook).toMatch(/export function useLiveRegionAnnouncement\b/);
    expect([...blankComments(hook).matchAll(PLAIN)].length).toBeGreaterThan(0);
    const lib = fs.readFileSync(path.join(REPO_ROOT, 'lib/floorSpeech.ts'), 'utf8');
    expect(lib).toMatch(/export function announceAfterFloor\b/);
  });
});

describe('the detector itself', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('plain-announcement', ['components', 'app', 'hooks']);
  });
  afterEach(() => {
    removeFixtureRoot(root);
  });

  it('FLAGS a plain call in app/, components/ and hooks/', () => {
    writeFixture(root, 'components/A.tsx', 'AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, 'app/B.tsx', 'AccessibilityInfo.announceForAccessibility (line);\n');
    writeFixture(root, 'hooks/useC.ts', 'AccessibilityInfo.announceForAccessibility(line);\n');
    expect(findUnrouted(root, {})).toEqual([
      'app/B.tsx: 1 plain call, 0 allowed',
      'components/A.tsx: 1 plain call, 0 allowed',
      'hooks/useC.ts: 1 plain call, 0 allowed',
    ]);
  });

  it('SPARES the shared paths, the queued call, and a mention in a comment', () => {
    writeFixture(root, 'components/D.tsx', 'announceAfterFloor(line);\nuseLiveRegionAnnouncement(line);\n');
    writeFixture(root, 'components/E.tsx', 'AccessibilityInfo.announceForAccessibilityWithOptions(line, { queue: true });\n');
    writeFixture(root, 'components/F.tsx', '// AccessibilityInfo.announceForAccessibility(line);\n');
    writeFixture(root, SHARED_PATH, 'AccessibilityInfo.announceForAccessibility(line);\n');
    expect(findUnrouted(root, {})).toEqual([]);
  });

  it('a registered file may hold its count and not one call more', () => {
    writeFixture(root, 'components/G.tsx', 'AccessibilityInfo.announceForAccessibility(a);\n');
    expect(findUnrouted(root, { 'components/G.tsx': { count: 1 } })).toEqual([]);
    writeFixture(
      root,
      'components/G.tsx',
      'AccessibilityInfo.announceForAccessibility(a);\nAccessibilityInfo.announceForAccessibility(b);\n',
    );
    expect(findUnrouted(root, { 'components/G.tsx': { count: 1 } })).toEqual(['components/G.tsx: 2 plain calls, 1 allowed']);
  });
});
