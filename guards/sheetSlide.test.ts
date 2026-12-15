// No sheet slides regardless of Reduce Motion (CUL-1178).
//
// WHY THIS FILE EXISTS. A React Native `<Modal animationType="slide">` slides the sheet
// up whatever the owner's Reduce Motion says: RN sets the transition itself, so iOS never
// swaps in its cross-dissolve. Thirty-three sheets shipped that way, found by a motion
// survey rather than by anything in the build, and every new sheet starts life by copying
// an old one. So the rule is a scan. The house forms are `useSheetAnimationType()`
// (`components/motion/sheetMotion.ts`: the slide with the setting off, the platform's
// crossfade with it on) and `useSheetMotion` (the app's own rise, which crossfades under
// Reduce Motion and presents its Modal with `"none"`). `"fade"` and `"none"` are already
// still, and pass.
//
// WHAT IT CHECKS. In app code, no `animationType` is given the literal `slide`: the JSX
// attribute (`="slide"`, `={'slide'}`, a template literal) or an object key
// (`animationType: 'slide'`, a props object spread onto a Modal).
//
// BLIND SPOTS, stated so they do not read as coverage (C-38): it reads text, not types,
// so `animationType={kind}` passes whatever `kind` holds, a constant holding `'slide'`
// declared elsewhere is not followed, and a `slide` literal after a nested `}` inside the
// attribute's expression is not read. A sheet built without a Modal (an absolutely
// positioned view the app animates itself) is not a Modal transition and is not scanned;
// its motion answers to C-30.
//
// ESCAPE HATCH: an inline `// sheet-slide-ok: <reason>` within the five lines above the
// literal. The reason is mandatory, one marker per site.
//
// EVERY BOTTOM SHEET RISES (CUL-3176). Since then the platform's transition is kept only by
// the Modals whose backdrop never travels: page sheets (a native card over the dimmed page)
// and full-screen Modals (no scrim at all). A `transparent` Modal is a sheet, card or menu
// over a scrim, and the platform's slide drags that scrim up the screen with it, so a file
// that renders one and reads `useSheetAnimationType()` reds: it presents through
// `RisingSheet` (`components/motion/RisingSheet.tsx`) instead. A transparent Modal on a
// literal `"fade"` or `"none"` (a centred card, a dialog) is still, and is not this rule's.

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

import { blankComments } from './blankComments';
import { createFixtureRoot, removeFixtureRoot, writeFixture } from './fixtureRoot';

const REPO_ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['app', 'components', 'hooks', 'lib', 'store', 'widgets'];

/**
 * `animationType` given the literal `slide`: as a JSX attribute or an object key, or
 * anywhere inside the attribute's `{…}` expression (`{reduced ? 'fade' : 'slide'}` still
 * slides when the condition is wrong). The expression is read to its first `}` or
 * newline-free `>`; a nested brace inside it ends the read early (a blind spot below).
 */
const SLIDE_LITERAL =
  /\banimationType\s*(?:=\s*\{[^}>]*?|=\s*|:\s*)(["'`])slide\1/g;

const EXEMPTION = /\/\/[ \t]*sheet-slide-ok:[ \t]*\S/;
const EXEMPTION_WINDOW_LINES = 5;

/** The helper every platform sheet reads, and the floor of callers it must keep. A
 *  caller ASSIGNS it, so the helper's own declaration is not counted as one. Since
 *  CUL-3176 they are the page sheets and the full-screen Modals alone. */
const HELPER_CALL = /=\s*useSheetAnimationType\s*\(\s*\)/;
const HELPER_CALLERS_FLOOR = 10;

/** The sheets on the app's rise: `useSheetMotion` by hand (4), or `RisingSheet` (18),
 *  callers only. Counted exactly, so the two floors together still cover the 32 sheets the
 *  survey found (C-38). */
const RISEN = /\buseSheetMotion\s*\(|<RisingSheet\b/;
const RISEN_FLOOR = 22;

/** The files that hold an `animationType` at all: the scan's own floor (test one). */
const MODAL_FILES_FLOOR = 15;

/** Each `transparent` Modal in a file, parsed (a `=>` inside a prop defeats a regex). */
function transparentModalLines(src: string, fileName: string): number[] {
  const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(sf) === 'Modal') {
      const transparent = node.attributes.properties.some(
        (a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'transparent' && (!a.initializer || a.initializer.getText(sf) !== '{false}'),
      );
      if (transparent) lines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

/** A transparent Modal in a file that reads the platform's slide: a bottom sheet left behind. */
function findPlatformBottomSheets(root: string, dirs?: string[]): Finding[] {
  const out: Finding[] = [];
  for (const rel of sourceFiles(root, dirs)) {
    if (!rel.endsWith('.tsx')) continue;
    const raw = readSource(path.join(root, rel));
    if (raw === null || !HELPER_CALL.test(blankComments(raw))) continue;
    for (const line of transparentModalLines(raw, rel)) out.push({ file: rel, line });
  }
  return out;
}

function walk(dir: string, root: string, out: string[]): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '__snapshots__' || ent.name.startsWith('.')) continue;
      walk(full, root, out);
    } else if (/\.tsx?$/.test(ent.name) && !ent.name.includes('.test.')) {
      out.push(path.relative(root, full));
    }
  }
  return out;
}

function sourceFiles(root: string, dirs: string[] = SCAN_DIRS): string[] {
  return dirs
    .flatMap((d) => {
      const abs = path.join(root, d);
      return fs.existsSync(abs) ? walk(abs, root, []) : [];
    })
    .sort();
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

interface Finding {
  file: string;
  line: number;
}

function findSlidingSheets(root: string, dirs?: string[]): Finding[] {
  const out: Finding[] = [];
  for (const rel of sourceFiles(root, dirs)) {
    const raw = readSource(path.join(root, rel));
    if (raw === null) continue;
    // Comments blanked line-preservingly, strings kept: the literal IS a string.
    const code = blankComments(raw);
    const rawLines = raw.split('\n');
    for (const m of code.matchAll(SLIDE_LITERAL)) {
      const line = code.slice(0, m.index).split('\n').length;
      const window = rawLines.slice(Math.max(0, line - 1 - EXEMPTION_WINDOW_LINES), line).join('\n');
      if (EXEMPTION.test(window)) continue;
      out.push({ file: rel, line });
    }
  }
  return out;
}

describe('CUL-1178 — no sheet slides regardless of Reduce Motion', () => {
  it('scans every directory that holds a Modal', () => {
    // The floor is derived from the REPOSITORY, never from SCAN_DIRS (C-38): a floor that
    // iterates the scanned list stays green when a directory is dropped from it.
    const everyDir = fs
      .readdirSync(REPO_ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .filter((d) => !['node_modules', 'docs', 'supabase', 'guards', 'scripts', 'testUtils', '__mocks__'].includes(d));
    const holding = sourceFiles(REPO_ROOT, everyDir).filter((rel) => {
      const src = readSource(path.join(REPO_ROOT, rel));
      return src !== null && /\banimationType\b/.test(blankComments(src));
    });
    const scanned = new Set(sourceFiles(REPO_ROOT));
    expect(holding.length).toBeGreaterThanOrEqual(MODAL_FILES_FLOOR);
    expect(holding.filter((rel) => !scanned.has(rel))).toEqual([]);
  });

  it('still reads the platform sheets through the one helper', () => {
    // Without this the guard passes vacuously the day the sheets move to a variable the
    // scan cannot see: the callers of the helper are counted, not assumed.
    const callers = sourceFiles(REPO_ROOT).filter((rel) => {
      const src = readSource(path.join(REPO_ROOT, rel));
      return src !== null && HELPER_CALL.test(blankComments(src));
    });
    expect(callers.length).toBeGreaterThanOrEqual(HELPER_CALLERS_FLOOR);
  });

  it('moved the bottom sheets onto the rise, and keeps them there (CUL-3176)', () => {
    // The definitions (components/motion/) are not callers, so they are not counted.
    const risen = sourceFiles(REPO_ROOT).filter((rel) => {
      if (rel.startsWith('components/motion/')) return false;
      const src = readSource(path.join(REPO_ROOT, rel));
      return src !== null && RISEN.test(blankComments(src));
    });
    expect(risen.length).toBeGreaterThanOrEqual(RISEN_FLOOR);
  });

  it('no transparent Modal reads the platform slide (CUL-3176)', () => {
    expect(
      findPlatformBottomSheets(REPO_ROOT).map(
        (f) =>
          `${f.file}:${f.line} presents a transparent Modal on useSheetAnimationType(), whose slide drags the ` +
          'scrim up the screen. Present it through `RisingSheet` (components/motion/RisingSheet.tsx).',
      ),
    ).toEqual([]);
  });

  it('no Modal slides with a literal', () => {
    expect(
      findSlidingSheets(REPO_ROOT).map(
        (f) =>
          `${f.file}:${f.line} passes a literal animationType "slide", which slides under Reduce Motion. ` +
          'Use `animationType={useSheetAnimationType()}` (components/motion/sheetMotion.ts) or ' +
          '`useSheetMotion`, or add an inline "// sheet-slide-ok: <reason>" within five lines above.',
      ),
    ).toEqual([]);
  });
});

describe('the detector itself', () => {
  let root = '';
  beforeEach(() => {
    root = createFixtureRoot('sheet-slide', ['app', 'components']);
  });
  afterEach(() => {
    removeFixtureRoot(root);
  });

  it('FLAGS the attribute in every quoting, and the object key', () => {
    writeFixture(root, 'app/A.tsx', '<Modal visible animationType="slide" transparent>\n');
    writeFixture(
      root,
      'components/B.tsx',
      "<Modal animationType={'slide'} />\n" +
        '<Modal\n  visible\n  animationType = { `slide` }\n/>\n' +
        "const props = { visible: true, animationType: 'slide' };\n",
    );
    expect(findSlidingSheets(root)).toEqual([
      { file: 'app/A.tsx', line: 1 },
      { file: 'components/B.tsx', line: 1 },
      { file: 'components/B.tsx', line: 4 },
      { file: 'components/B.tsx', line: 6 },
    ]);
  });

  it('FLAGS a slide literal inside the attribute\'s expression (the PR-07 review)', () => {
    writeFixture(
      root,
      'app/I.tsx',
      "<Modal animationType={reduced ? 'fade' : 'slide'} />\n<Modal animationType={x ? \"slide\" : \"none\"} />\n",
    );
    expect(findSlidingSheets(root)).toEqual([
      { file: 'app/I.tsx', line: 1 },
      { file: 'app/I.tsx', line: 2 },
    ]);
  });

  it('SPARES the helper, the still forms, and a value it cannot see', () => {
    writeFixture(
      root,
      'app/C.tsx',
      '<Modal animationType={sheetAnimation} />\n' +
        '<Modal animationType="fade" />\n' +
        '<Modal animationType="none" onShow={motion.onShow} />\n' +
        "<Modal animationType={reduced ? 'fade' : kind} />\n",
    );
    expect(findSlidingSheets(root)).toEqual([]);
  });

  it('SPARES a reasoned exemption within the window, and not one outside it', () => {
    writeFixture(
      root,
      'app/D.tsx',
      '// sheet-slide-ok: a test double that never presents\n<Modal animationType="slide" />\n',
    );
    writeFixture(
      root,
      'app/E.tsx',
      '// sheet-slide-ok: some other site, far above\n' +
        '\n'.repeat(EXEMPTION_WINDOW_LINES) +
        '<Modal animationType="slide" />\n',
    );
    writeFixture(root, 'app/F.tsx', '// sheet-slide-ok:\n<Modal animationType="slide" />\n');
    expect(findSlidingSheets(root)).toEqual([
      { file: 'app/E.tsx', line: EXEMPTION_WINDOW_LINES + 2 },
      { file: 'app/F.tsx', line: 2 },
    ]);
  });

  it('SPARES the shape in prose — a comment about the rule is not a Modal', () => {
    writeFixture(
      root,
      'components/G.tsx',
      '// never <Modal animationType="slide"> here\n/* nor\n   animationType: \'slide\' */\nconst x = 1;\n',
    );
    expect(findSlidingSheets(root)).toEqual([]);
  });

  it('does not read a different prop or value as the literal', () => {
    writeFixture(
      root,
      'components/H.tsx',
      '<Modal transitionType="slide" />\n<Modal animationType="slideUp" />\n<Sheet slideAnimationType="slide" />\n',
    );
    expect(findSlidingSheets(root)).toEqual([]);
  });

  it('FLAGS a transparent Modal on the platform helper, and SPARES a page sheet, a full screen and the rise', () => {
    writeFixture(
      root,
      'components/J.tsx',
      'const sheetAnimation = useSheetAnimationType();\n' +
        '<Modal visible transparent animationType={sheetAnimation} onRequestClose={() => close()}>\n</Modal>\n',
    );
    writeFixture(
      root,
      'components/K.tsx',
      'const sheetAnimation = useSheetAnimationType();\n' +
        '<Modal visible animationType={sheetAnimation} presentationStyle="pageSheet" />\n' +
        '<Modal visible animationType={sheetAnimation} />\n' +
        '<Modal visible transparent={false} animationType={sheetAnimation} />\n',
    );
    writeFixture(root, 'components/L.tsx', '<RisingSheet visible onScrimPress={() => close()}>\n</RisingSheet>\n');
    writeFixture(root, 'components/M.tsx', '<Modal visible transparent animationType="fade" />\n');
    expect(findPlatformBottomSheets(root)).toEqual([{ file: 'components/J.tsx', line: 2 }]);
  });
});
