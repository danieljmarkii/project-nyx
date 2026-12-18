// docs/mockups/theme.css is constants/theme.ts, and nothing else (CUL-1894).
//
// A build ready mock round takes its colours only from that stylesheet
// (.claude/rules/docs.md § the mock round contract), so a stale copy is a mock drawn
// in values the app no longer ships: the class that put a 3:1-failing teal on the FAB
// mock (CUL-1063). The file is generated; this guard reds the moment it and theme.ts
// disagree, in either direction (a theme edit not regenerated, or a hand edit to the
// css), and its message names the one command that repairs it.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { theme, shadows, textStyles } from '../constants/theme';
import { themeCss } from '../scripts/mockup-theme/themeCss';
import { APP_TOKEN_SPECS, readAppTokens } from '../scripts/mockup-theme/appTokens';
import { BUTTON_ICON_SIZE } from '../components/ui/PrimaryButton';
import { HEADER_CHEVRON_SIZE } from '../lib/headerName';

const REPO_ROOT = path.resolve(__dirname, '..');
const CSS_PATH = path.join(REPO_ROOT, 'docs', 'mockups', 'theme.css');
const REGENERATE = 'node --no-warnings scripts/mockup-theme/emit.ts';

const committed = fs.readFileSync(CSS_PATH, 'utf8');
const appTokens = readAppTokens(REPO_ROOT, theme);
const expected = themeCss(theme, shadows, textStyles, appTokens);
const tokenValue = (key: string) => appTokens.find((t) => t.key === key)?.value;
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('docs/mockups/theme.css matches constants/theme.ts (CUL-1894)', () => {
  // Non-vacuity: an empty generator and an empty file would agree.
  it('carries one custom property per theme token and per shadow', () => {
    const props = committed.match(/^ {2}--[\w-]+: .+;$/gm) ?? [];
    expect(props.length).toBe(Object.keys(theme).length + Object.keys(shadows).length + appTokens.length);
    expect(committed).toContain(`  --colorAccent: ${theme.colorAccent};`);
    expect(committed).toContain(`  --space2: ${theme.space2}px;`);
    const classes = committed.match(/^\.textStyle-\w+ \{/gm) ?? [];
    expect(classes.length).toBe(Object.keys(textStyles).length);
  });

  it('is byte-identical to what the generator emits from theme.ts today', () => {
    if (committed !== expected) {
      throw new Error(
        [
          'docs/mockups/theme.css has diverged from constants/theme.ts.',
          '',
          `THE REPAIR: run \`${REGENERATE}\` and commit docs/mockups/theme.css in the same PR.`,
          'Never hand edit theme.css: it is generated, and the next run overwrites the edit.',
        ].join('\n'),
      );
    }
    expect(committed).toBe(expected);
  });

  it('refuses a token family it has no CSS unit for, rather than dropping it', () => {
    expect(() => themeCss({ zIndexSheet: 10 }, {})).toThrow(/zIndexSheet matches no token family/);
  });

  it('blends a shadow colour and its opacity into one rgba', () => {
    const css = themeCss(
      {},
      { x: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 4 } },
    );
    expect(css).toContain('  --shadow-x: 0px 2px 4px rgba(0, 0, 0, 0.2);');
  });
});

// The tokens held outside theme.ts (CUL-3235): icon glyph sizes, the dim behind a sheet
// and the largest-text multiplier. Each is pinned to its app source by a second path,
// not the regex the emitter read it with, so a reader that drifted onto the wrong
// constant reds here.
describe('the mock tokens held outside constants/theme.ts match their app sources (CUL-3235)', () => {
  it('emits every one, each with its source on the line above', () => {
    expect(appTokens.map((t) => t.key)).toEqual(APP_TOKEN_SPECS.map((s) => s.key));
    for (const t of appTokens) {
      expect(committed).toMatch(new RegExp(`/\\* [^\\n]+ \\*/\\n  --${t.key}: `));
    }
  });

  it('takes the exported icon constants by import', () => {
    expect(tokenValue('iconButton')).toBe(BUTTON_ICON_SIZE);
    expect(tokenValue('iconChevron')).toBe(HEADER_CHEVRON_SIZE);
    expect(committed).toContain(`  --iconButton: ${BUTTON_ICON_SIZE}px;`);
  });

  it('takes the unexported icon constants from the glyph each component draws', () => {
    // Read here by a pattern written apart from the emitter's: the glyph is drawn at the
    // constant, and the constant holds the emitted value.
    const pin = (file: string, name: string) => {
      const src = read(file);
      expect(src).toMatch(new RegExp(`size=\\{${name}\\}`));
      const m = new RegExp(`\\b${name}\\s*=\\s*(\\d+)\\b`).exec(src);
      return m ? Number(m[1]) : NaN;
    };
    expect(tokenValue('iconTab')).toBe(pin('components/nav/NyxTabBar.tsx', 'GLYPH_SIZE'));
    expect(tokenValue('iconInline')).toBe(pin('components/dayRow/SpineNodeRow.tsx', 'LINK_GLYPH_SIZE'));
  });

  it('holds iconSmall only because some app or component file draws size={14}', () => {
    const size = tokenValue('iconSmall');
    const uses = ['app', 'components']
      .flatMap((dir) => walk(path.join(REPO_ROOT, dir)))
      .filter((f) => read(path.relative(REPO_ROOT, f)).includes(`size={${size}}`));
    expect(uses.length).toBeGreaterThan(0);
  });

  it('dims behind a sheet with the house scrim, and nothing else', () => {
    expect(tokenValue('colorSheetDim')).toBe(theme.colorScrim);
    expect(committed).toContain(`  --colorSheetDim: ${theme.colorScrim};`);
  });

  it("takes the largest text from React Native's own AX5 multiplier", () => {
    // RN's table, AX1..AX5. A mock round drew 3.1, which is below AX4.
    const table = read('node_modules/react-native/React/Base/RCTUtils.mm');
    expect(table).toMatch(/CGFloat RCTFontSizeMultiplier\(void\)/);
    const ax = [...table.matchAll(/UIContentSizeCategoryAccessibility\w+ : @([\d.]+)/g)].map((m) => Number(m[1]));
    expect(ax).toHaveLength(5);
    expect(tokenValue('fontScaleLargest')).toBe(Math.max(...ax));
  });

  it('throws on a source constant that moved, rather than emitting a stale number', () => {
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'apptokens-'));
    try {
      expect(() => readAppTokens(fake, theme)).toThrow(/ENOENT|not found/);
      for (const spec of APP_TOKEN_SPECS) {
        if (!('file' in spec)) continue;
        const dest = path.join(fake, spec.file);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, '// renamed\n');
      }
      expect(() => readAppTokens(fake, theme)).toThrow(/not found in/);
    } finally {
      fs.rmSync(fake, { recursive: true, force: true });
    }
  });
});

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}
