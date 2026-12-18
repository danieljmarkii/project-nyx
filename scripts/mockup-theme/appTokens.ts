// The mock tokens the app holds outside constants/theme.ts (CUL-3235).
//
// A build ready round may type no size (.claude/rules/docs.md, the mock round contract),
// but icon glyph sizes, the dim behind a sheet and the largest-text multiplier live in
// component constants and in React Native itself, not in theme.ts. Each is read here
// from the file that holds it, so a mock draws the value the app ships and a renamed
// or moved constant THROWS rather than leaving a stale number in theme.css.
//
// Read as source text, not imported: emit.ts runs under plain Node, which resolves no
// path alias and loads no .tsx, and the RN multiplier lives in Objective-C.
// guards/mockupThemeCss.test.ts imports the exported constants independently.
import * as fs from 'fs';
import * as path from 'path';

export type AppToken = { key: string; value: number | string; source: string };

type Spec =
  | { key: string; file: string; read: RegExp; what: string }
  // A size the app writes only as a literal: held here, and the guard pins that the app
  // ships it (an emitter-held value no product file uses would be a mock-only size).
  | { key: string; literal: number; what: string };

export const APP_TOKEN_SPECS: Spec[] = [
  { key: 'iconSmall', literal: 14, what: 'lucide size={14}: checks, small chevrons, trend arrows' },
  {
    key: 'iconInline',
    file: 'components/dayRow/SpineNodeRow.tsx',
    read: /const LINK_GLYPH_SIZE = (\d+);/,
    what: 'LINK_GLYPH_SIZE',
  },
  {
    key: 'iconChevron',
    file: 'lib/headerName.ts',
    read: /export const HEADER_CHEVRON_SIZE = (\d+);/,
    what: 'HEADER_CHEVRON_SIZE',
  },
  {
    key: 'iconButton',
    file: 'components/ui/PrimaryButton.tsx',
    read: /export const BUTTON_ICON_SIZE = (\d+);/,
    what: 'BUTTON_ICON_SIZE',
  },
  { key: 'iconTab', file: 'components/nav/NyxTabBar.tsx', read: /const GLYPH_SIZE = (\d+);/, what: 'GLYPH_SIZE' },
  {
    // The app dims nothing but this scrim: no saturate or blur under a sheet. The house
    // dim; a sheet passing RisingSheet's scrimStyle draws its own colour instead.
    key: 'colorSheetDim',
    file: 'components/motion/RisingSheet.tsx',
    read: /scrim: \{ backgroundColor: theme\.(\w+) \}/,
    what: 'styles.scrim',
  },
  {
    // The app sets no maxFontSizeMultiplier on body text, so the largest text is RN's
    // own iOS AX5 multiplier (the table Fabric lays text out with). A few elements cap
    // it (HeaderAction, the wordmark, DayMark): a mock of those draws their cap instead.
    key: 'fontScaleLargest',
    file: 'node_modules/react-native/React/Base/RCTUtils.mm',
    read: /UIContentSizeCategoryAccessibilityExtraExtraExtraLarge : @([\d.]+)/,
    what: 'RCTFontSizeMultiplier, AX5',
  },
];

export function readAppTokens(repoRoot: string, theme: Record<string, string | number>): AppToken[] {
  return APP_TOKEN_SPECS.map((spec) => {
    if ('literal' in spec) {
      return { key: spec.key, value: spec.literal, source: `scripts/mockup-theme/appTokens.ts, no app constant: ${spec.what}` };
    }
    const text = fs.readFileSync(path.join(repoRoot, spec.file), 'utf8');
    const m = spec.read.exec(text);
    if (!m) {
      throw new Error(
        `appTokens: ${spec.what} not found in ${spec.file} for --${spec.key}. ` +
          'Point its spec in scripts/mockup-theme/appTokens.ts at where the value lives now.',
      );
    }
    if (spec.key.startsWith('color')) {
      const value = theme[m[1]];
      if (value === undefined) throw new Error(`appTokens: theme.${m[1]} (from ${spec.file}) does not exist`);
      return { key: spec.key, value, source: `${spec.file} ${spec.what} = theme.${m[1]}` };
    }
    return { key: spec.key, value: Number(m[1]), source: `${spec.file} ${spec.what}` };
  });
}
