// CUL-578 — the accent-on-light AA guard.
//
// The theme mints an "ink" for every tint it also mints (colorAccentInk on
// colorAccentLight, colorEventSymptomInk on colorEventSymptomLight, and the two
// later siblings), because the bright category colours are GLYPH tints — tuned for
// the 3:1 non-text target — and fall well short of AA when they carry small TEXT.
// The theme file says so in prose at :51-58 and :237-242; prose is not a check, and
// the same defect has now been found three times by audit (CUL-27 on TodayZone's door,
// CUL-578 on TrendZone's and the Badge tint pairs, CUL-744 on the residual 76).
//
// So this file pins BOTH halves of the reason the ink tokens exist:
//   • every ink clears WCAG AA for normal text (4.5:1) on the ground it is for, and
//   • the bright colour it replaced does NOT.
// The second half is the one that earns its place: without it, "simplifying" an ink
// back to the brand accent is a green one-token edit. With it, that edit red-lights
// and has to argue with the ratio.
//
// Consumption is asserted where it renders (Badge.test.tsx, TrendZone.test.tsx,
// FilterChip.test.tsx and ScopeMenu.test.tsx read the flattened style off the tree),
// and the CLASS is held by guards/accentOnLight.test.ts, which fails the build on an
// accent-coloured text node that has not had its ground decided either way. This file
// is deliberately only about the tokens — it is one end of that chain, not a
// restatement of the others.

import { colorRoles, theme } from './theme';
import { CATEGORY_TINT } from '../components/log/EventTypePicker';
import { DAY_ROW_ICON_GROUND, DAY_ROW_TINT } from '../components/surfaces/patterns/dayRowTint';
import { NODE_TINT_DAY, NODE_TINT_DAY_GROUND, NODE_TINT_NIGHT, NODE_TINT_NIGHT_GROUND } from '../components/recap/nodeTints';
import { DELTA_TONE_COLOR } from '../components/dashboard/cardTokens';
import { SEGMENT_COLOR, SEGMENT_GROUND } from '../components/dashboard/CompositionCard';
import { CHAPTER_REST } from '../components/record/RecordChart';
import { MATCH_SHADE_FLOOR } from '../lib/recordChart';
import { SIGNAL_RAIL, SIGNAL_RAIL_GROUND } from '../components/surfaces/signal/railTint';

/** WCAG 2.1 relative luminance of an #rrggbb colour (sRGB, linearized). */
function relativeLuminance(hex: string): number {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(c.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio between two opaque #rrggbb colours. Order-independent. */
export function contrastRatio(fg: string, bg: string): number {
  const [lighter, darker] = [relativeLuminance(fg), relativeLuminance(bg)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/** WCAG AA, normal-size text. Every ink below carries small text (9–15px), never large. */
const AA_NORMAL_TEXT = 4.5;

describe('contrastRatio — the measure itself', () => {
  // Anchored on the two ends WCAG defines exactly, so a mistake in the linearization
  // cannot make every assertion below quietly generous.
  it('is 21:1 for black on white and 1:1 for a colour on itself', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#00C2A8', '#00C2A8')).toBeCloseTo(1, 5);
  });
});

describe('text inks clear AA on the grounds they are for', () => {
  const pairs: ReadonlyArray<[label: string, ink: string, ground: string]> = [
    // The two CUL-578 repoints.
    ['accent ink on its own tint (Badge accent)', theme.colorAccentInk, theme.colorAccentLight],
    ['accent ink on the white Card (TrendZone door + sublabels)', theme.colorAccentInk, theme.colorSurface],
    ['symptom ink on its own tint (Badge symptom)', theme.colorEventSymptomInk, theme.colorEventSymptomLight],
    // The rest of the ink family, pinned while the rule is being written down: same
    // class, same reason, and each one's ratio is already asserted in a theme comment.
    ['accent ink on the neutral-light ground', theme.colorAccentInk, theme.colorNeutralLight],
    ['symptom ink on white', theme.colorEventSymptomInk, theme.colorSurface],
    ['medication ink on its own tint', theme.colorEventMedicationInk, theme.colorEventMedicationLight],
    ['attention ink on its wash', theme.colorAttentionInk, theme.colorAttentionLight],
    // CUL-871 — the chosen look chip. Its ground is the DEEPER wash, which is the
    // whole reason this ink exists (see the failing half below).
    ['selected accent ink on the deep wash (a chosen look chip)', theme.colorAccentInkSelected, theme.colorAccentWashDeep],
  ];

  it.each(pairs)('%s', (_label, ink, ground) => {
    expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
});

describe('the bright category colours do NOT clear AA as text on light', () => {
  // This is why the inks exist. Each of these was shipped as small text at some point
  // and found by an audit; the ratios are the ones CUL-27 and CUL-578 measured.
  const failing: ReadonlyArray<[label: string, colour: string, ground: string]> = [
    ['brand teal on its own tint', theme.colorAccent, theme.colorAccentLight],
    ['brand teal on the white Card', theme.colorAccent, theme.colorSurface],
    ['symptom rose on its own tint', theme.colorEventSymptom, theme.colorEventSymptomLight],
    // CUL-871 — and the pair one step further in. The ORDINARY accent ink, which is
    // correct on colorAccentLight, is the failing half on the deeper wash a chosen
    // look chip stands on. This row is what makes the selected ink un-simplifiable.
    ['accent ink on the DEEP wash', theme.colorAccentInk, theme.colorAccentWashDeep],
  ];

  it.each(failing)('%s — so it is never the colour of a text label there', (_label, colour, ground) => {
    expect(contrastRatio(colour, ground)).toBeLessThan(AA_NORMAL_TEXT);
  });

  // The measured values, recorded so a token edit that changes them is a visible diff
  // rather than a silent shift inside the pass/fail band above.
  it('records the measured ratios the audits cited', () => {
    expect(contrastRatio(theme.colorAccent, theme.colorSurface)).toBeCloseTo(2.26, 2);
    expect(contrastRatio(theme.colorAccentInk, theme.colorSurface)).toBeCloseTo(5.17, 2);
    expect(contrastRatio(theme.colorAccentInk, theme.colorAccentLight)).toBeCloseTo(4.75, 2);
    expect(contrastRatio(theme.colorEventSymptomInk, theme.colorEventSymptomLight)).toBeCloseTo(6.68, 2);
    // CUL-871 / R16, the round-4 product read's two measurements, recorded so the
    // 20%-louder chip cannot drift back under the floor unnoticed.
    expect(contrastRatio(theme.colorAccentInk, theme.colorAccentWashDeep)).toBeCloseTo(4.40, 2);
    expect(contrastRatio(theme.colorAccentInkSelected, theme.colorAccentWashDeep)).toBeCloseTo(5.69, 2);
  });
});

describe('the FAB pair — an indigo disc and its white plus (CUL-322 D3 = C; CUL-1626)', () => {
  // A NON-TEXT target (WCAG 1.4.11): the disc must clear 3:1 against the ground it
  // floats over, and the plus 3:1 against the disc. Three grounds, because the FAB
  // floats over Home's colorNeutralLight container, the white Cards scrolling under
  // it, and — while its menu is open — the indigo scrim laid over both.
  //
  // CUL-1063 shipped the disc as colorAccentInk, the one teal that cleared 3:1 with
  // a white plus, and the PM read it on device as drab. D3 = C inverted the pair: the
  // brand night became the disc and the BRIGHT teal the glyph (in-app brand spec §1
  // rule 3 then named the FAB as its one exception; its 2026-10-25 rewrite makes indigo
  // the action everywhere on light, so the FAB is no longer an exception). CUL-1626 (PM, 2026-10-06) kept the
  // disc and took the glyph white: CUL-1279's G4 = C keeps teal for a good fact, never
  // the primary action. Teal on the disc still passes contrast, so no row here can
  // stop it coming back; FAB.test.tsx pins the colour the bars render instead.
  const NON_TEXT = 3;

  const passing: ReadonlyArray<[label: string, fg: string, bg: string]> = [
    ['the disc on the app ground', theme.colorBrandNightElevated, theme.colorNeutralLight],
    ['the disc over a white Card', theme.colorBrandNightElevated, theme.colorSurface],
    ['the disc over its own open scrim', theme.colorBrandNightElevated, over(theme.colorScrim, theme.colorNeutralLight)],
    ['the white plus on the disc', theme.colorTextOnDark, theme.colorBrandNightElevated],
  ];

  it.each(passing)('%s clears 3:1', (_label, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(NON_TEXT);
  });

  // The failing halves, each the pair a later "tidy" would reach for. A white plus
  // on the bright teal is why CUL-1063 could not draw the round-4 frame; the bright
  // teal as the disc fails both grounds. Without these rows either edit is green.
  const failing: ReadonlyArray<[label: string, fg: string, bg: string]> = [
    ['the bright accent as the disc, on the app ground', theme.colorAccent, theme.colorNeutralLight],
    ['the bright accent as the disc, over a white Card', theme.colorAccent, theme.colorSurface],
    ['a white plus on the bright accent', theme.colorTextOnDark, theme.colorAccent],
  ];

  it.each(failing)('%s does NOT — so it is never the FAB', (_label, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeLessThan(NON_TEXT);
  });

  it('records the measured ratios the PR body and the brand spec cite', () => {
    expect(contrastRatio(theme.colorBrandNightElevated, theme.colorNeutralLight)).toBeCloseTo(14.25, 2);
    expect(contrastRatio(theme.colorBrandNightElevated, theme.colorSurface)).toBeCloseTo(14.87, 2);
    expect(contrastRatio(theme.colorTextOnDark, theme.colorBrandNightElevated)).toBeCloseTo(14.87, 2);
    expect(contrastRatio(theme.colorAccent, theme.colorNeutralLight)).toBeCloseTo(2.17, 2);
  });
});

/** An `rgba(r, g, b, a)` token laid over an opaque ground, as the eye sees it: the one
 *  honest way to measure a translucent mark (WCAG measures the rendered colours). */
function over(rgba: string, ground: string): string {
  const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(rgba);
  if (!m) throw new Error(`not an rgba token: ${rgba}`);
  const alpha = Number(m[4]);
  const g = ground.replace('#', '');
  const bg = [0, 2, 4].map((i) => parseInt(g.slice(i, i + 2), 16));
  const mixed = [m[1], m[2], m[3]].map((v, i) => Math.round(Number(v) * alpha + bg[i] * (1 - alpha)));
  return `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

describe('the day mark’s line — a NON-TEXT mark, told apart by shape (CUL-1165)', () => {
  // History v2 spec §3.4 / §5.7, AC 26. The line under a logged day, whole or broken
  // (a meal left unfinished; under a medication filter, a dose not given in full), is a
  // graphical object, so its floor is WCAG 1.4.11's 3:1 against the box it sits in, not
  // the 4.5:1 text floor. The broken line is the SAME colour, dashed: the difference is
  // shape, so it only reads if the colour itself is visible. Two boxes carry a line: the
  // white one of a logged day, and the rose one of a vomit day, where the line draws white
  // and still breaks, so an unfinished meal on a vomit day is not painted over.
  const NON_TEXT = 3;

  const passing: ReadonlyArray<[label: string, line: string, box: string]> = [
    ['the logged line on a logged day’s white box', theme.colorAccentGlyph, theme.colorSurface],
    ['the line on a vomit day’s rose box (solid white)', theme.colorTextOnDark, theme.colorEventSymptom],
  ];

  it.each(passing)('%s clears 3:1', (_label, line, box) => {
    expect(contrastRatio(line, box)).toBeGreaterThanOrEqual(NON_TEXT);
  });

  // The failing half: the three colours this change retired. Each one drew a line an
  // owner could not see, and the paler "left some" line was the only thing telling an
  // unfinished meal apart, so a later "soften the line back" is a red build here rather
  // than a tidy-looking diff.
  const failing: ReadonlyArray<[label: string, line: string, box: string]> = [
    ['the retired logged line (colorAccentSoft) on white', theme.colorAccentSoft, theme.colorSurface],
    ['the retired left-some line (colorAccentWashDeep) on white', theme.colorAccentWashDeep, theme.colorSurface],
    ['the retired on-rose line (55% white) on the rose', over(theme.colorTextOnDarkFaint, theme.colorEventSymptom), theme.colorEventSymptom],
    // And the brand teal itself, so "just use colorAccent" is not the tempting repair.
    ['the brand teal on white', theme.colorAccent, theme.colorSurface],
  ];

  it.each(failing)('%s does NOT, so it is never the line', (_label, line, box) => {
    expect(contrastRatio(line, box)).toBeLessThan(NON_TEXT);
  });

  it('records the measured ratios', () => {
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorSurface)).toBeCloseTo(3.27, 2);
    expect(contrastRatio(theme.colorTextOnDark, theme.colorEventSymptom)).toBeCloseTo(3.67, 2);
    expect(contrastRatio(theme.colorAccentSoft, theme.colorSurface)).toBeCloseTo(1.64, 2);
    expect(contrastRatio(theme.colorAccentWashDeep, theme.colorSurface)).toBeCloseTo(1.18, 2);
    expect(contrastRatio(over(theme.colorTextOnDarkFaint, theme.colorEventSymptom), theme.colorEventSymptom)).toBeCloseTo(2.0, 2);
  });

  it('the glyph is not a text colour: it fails AA on white, where text takes the ink', () => {
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorSurface)).toBeLessThan(AA_NORMAL_TEXT);
  });
});

describe('and on a DARK ground the pairing INVERTS — which is why the sweep was a walk', () => {
  // CUL-744 repointed 76 of the 81 accent-as-text sites to the ink and deliberately left
  // five alone. This block is why those five are correct rather than missed.
  //
  // The ink is not "the safer teal". It is the teal for a LIGHT ground, and on a dark one
  // it is the failing half of the pair — so a mechanical repoint of all 81 sites would
  // have shipped a WORSE defect than the one being fixed, on the night surfaces, under a
  // green diff and a green test run. Pinning the inversion here is what stops a later
  // "simplify to one accent token" pass from looking free.
  const darkGrounds: ReadonlyArray<[label: string, ground: string]> = [
    // No accent text sits on it since CUL-1691 PR 1 moved the Snackbar to daylight;
    // the inversion is kept so a later sweep still meets it.
    ['the dark-button ground', theme.colorNeutralDark],
    ['the brand night ground (Landing, Day Summary)', theme.colorBrandNight],
    ['the elevated brand night (the recap offer card)', theme.colorBrandNightElevated],
  ];

  it.each(darkGrounds)('%s — the bright accent CLEARS AA there', (_label, ground) => {
    expect(contrastRatio(theme.colorAccent, ground)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });

  it.each(darkGrounds)('%s — and the ink DOES NOT', (_label, ground) => {
    expect(contrastRatio(theme.colorAccentInk, ground)).toBeLessThan(AA_NORMAL_TEXT);
  });

  it('records the measured ratios behind the four night-ground keeps', () => {
    // The dark-button ground's inversion, not a keep (the Snackbar left it, CUL-1691).
    expect(contrastRatio(theme.colorAccent, theme.colorNeutralDark)).toBeCloseTo(8.75, 2);
    expect(contrastRatio(theme.colorAccent, theme.colorBrandNight)).toBeCloseTo(8.09, 2);
    expect(contrastRatio(theme.colorAccent, theme.colorBrandNightElevated)).toBeCloseTo(6.57, 2);
    // The counterfactual, so the cost of a blind sweep is a number and not an adjective.
    // The dark-button ground's inversion, not a keep.
    expect(contrastRatio(theme.colorAccentInk, theme.colorNeutralDark)).toBeCloseTo(3.83, 2);
    expect(contrastRatio(theme.colorAccentInk, theme.colorBrandNightElevated)).toBeCloseTo(2.88, 2);
  });
});

// ── The completion card's daylight ground (CUL-1691 PR 1, spec §1) ─────────────────
// The three completion cards and the Snackbar moved from colorNeutralDark to white. Every
// pair the spec's colour map cites is measured here, so a token edit that moves one is a
// visible diff. Text pairs clear 4.5:1; the disc, the check and the panel's rail are
// non-text and clear 3:1.
describe('the completion card on its daylight ground (CUL-1691)', () => {
  const NON_TEXT = 3;
  const WHITE = '#FFFFFF';

  const text: ReadonlyArray<[label: string, ink: string, ground: string, ratio: number]> = [
    ['title, Undo, Change time, the Snackbar message on the card', theme.colorTextPrimary, theme.colorSurface, 19.8],
    ['sub-line, prompts, combo row, Removed detail', theme.colorTextSecondary, theme.colorSurface, 7.81],
    ['in-doubt reason, vehicle label', theme.colorTextTertiary, theme.colorSurface, 4.74],
    ['the Snackbar action', theme.colorAccentInk, theme.colorSurface, 5.17],
    ['the selected intake / vehicle chip (white on the near-black pill)', WHITE, theme.colorNeutralDark, 19.8],
    ['the selected adherence chip, Given (white on the teal ink)', WHITE, theme.colorAccentInk, 5.17],
    ['the selected adherence chip, Partial / Missed / Refused (white on the rose ink)', WHITE, theme.colorEventSymptomInk, 8.02],
    ['the trial panel eyebrow on its wash', theme.colorAttentionInk, theme.colorAttentionLight, 7.29],
  ];

  it.each(text)('%s clears AA', (_label, ink, ground, ratio) => {
    expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    expect(contrastRatio(ink, ground)).toBeCloseTo(ratio, 1);
  });

  const nonText: ReadonlyArray<[label: string, fg: string, ground: string, ratio: number]> = [
    ['the disc on the card', theme.colorAccentGlyph, theme.colorSurface, 3.27],
    ['the knocked-out check on the disc', WHITE, theme.colorAccentGlyph, 3.27],
    ['the trial panel rail on its wash', theme.colorAttentionRail, theme.colorAttentionLight, 3.3],
  ];

  it.each(nonText)('%s clears the 3:1 non-text target', (_label, fg, ground, ratio) => {
    expect(contrastRatio(fg, ground)).toBeGreaterThanOrEqual(NON_TEXT);
    expect(contrastRatio(fg, ground)).toBeCloseTo(ratio, 1);
  });

  // The defects the move fixed, recorded as numbers: white on the bright accent was
  // the adherence chip's selected label on every ground, and the bright gold rail
  // would vanish on the amber wash.
  it('the fills and rail it replaced fail', () => {
    expect(contrastRatio(WHITE, theme.colorAccent)).toBeLessThan(AA_NORMAL_TEXT);
    expect(contrastRatio(WHITE, theme.colorEventSymptom)).toBeLessThan(AA_NORMAL_TEXT);
    expect(contrastRatio(theme.colorMomentGlow, theme.colorAttentionLight)).toBeLessThan(NON_TEXT);
  });
});

// ── The month and the weekly chart's day marks (CUL-1224; BRK-32, GAP-5) ──────────────
// CUL-1074 brief 3 was settled by measurement, not by a ruling: text on the rose clears
// 4.5:1. Both halves are pinned, so a later "back to the authority's white" fails here.
describe('CUL-1224 — the day mark at the accessibility floor', () => {
  it('text on the rose takes the primary ink, which clears AA; the white it replaced does not', () => {
    expect(contrastRatio(theme.colorTextPrimary, theme.colorEventSymptom)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    expect(contrastRatio(theme.colorTextPrimary, theme.colorEventSymptom)).toBeCloseTo(5.39, 2);
    expect(contrastRatio(theme.colorTextOnDark, theme.colorEventSymptom)).toBeLessThan(AA_NORMAL_TEXT);
  });

  it('a grey day, a day ahead and a day before the record have readable dates; the idle grey was not', () => {
    expect(contrastRatio(theme.colorTextSecondary, theme.colorSurfaceSubtle)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    expect(contrastRatio(theme.colorTextTertiary, theme.colorSurface)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    // The tertiary ink is NOT enough on the grey day's ground, which is why that date is
    // the secondary one.
    expect(contrastRatio(theme.colorTextTertiary, theme.colorSurfaceSubtle)).toBeLessThan(AA_NORMAL_TEXT);
    expect(contrastRatio(theme.colorTickIdle, theme.colorSurface)).toBeCloseTo(1.66, 2);
  });

  it('a logged tick differs from an unlogged one in lightness, not only hue', () => {
    // A non-text pair that must be told apart; the soft teal was 1.01:1 from the idle grey.
    expect(contrastRatio(theme.colorAccentSoft, theme.colorTickIdle)).toBeLessThan(1.1);
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorTickIdle)).toBeGreaterThan(1.9);
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorSurface)).toBeGreaterThanOrEqual(3);
  });

  it('the layer marks fail on the rose by colour alone, which is why they carry a white edge and a shape', () => {
    expect(contrastRatio(theme.colorEventMedication, theme.colorEventSymptom)).toBeLessThan(1.5);
    expect(contrastRatio(theme.colorEventSymptomInk, theme.colorEventSymptom)).toBeLessThan(3);
    expect(contrastRatio(theme.colorTextOnDark, theme.colorEventSymptom)).toBeGreaterThanOrEqual(3);
  });
});

// ── The log sheet's tinted tile circles (CUL-1637) ────────────────────────────────────
// Each picker tile draws a category glyph on a pale wash: a NON-TEXT pair, so the floor
// is 3:1. The meal tile shipped the bright teal on the mint wash at 2.08:1. This walks
// the real map rather than restating its tokens, so a new tile, or a revert to the
// bright tint, is measured here the moment it lands.
describe('CUL-1637 — every picker tile glyph clears 3:1 on its circle', () => {
  const NON_TEXT = 3;

  it.each(Object.entries(CATEGORY_TINT))('%s', (_type, { fg, bg }) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(NON_TEXT);
  });

  it('the meal glyph is the accent glyph, and the bright meal tint it replaced fails on the wash', () => {
    expect(CATEGORY_TINT.meal.fg).toBe(theme.colorAccentGlyph);
    expect(contrastRatio(theme.colorEventMeal, theme.colorEventMealLight)).toBeLessThan(NON_TEXT);
  });

  it('records the measured ratios', () => {
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorEventMealLight)).toBeCloseTo(3.01, 2);
    expect(contrastRatio(theme.colorEventMeal, theme.colorEventMealLight)).toBeCloseTo(2.08, 2);
    // The thinnest of the rest: rose on its own wash. Recorded so a token nudge that
    // drops it under the floor is a visible diff, not a surprise.
    expect(contrastRatio(theme.colorEventSymptom, theme.colorEventSymptomLight)).toBeCloseTo(3.06, 2);
  });
});

// ── The Patterns month drill-in's row glyphs (CUL-1659) ───────────────────────────────
// The same bright teal, on a different surface: each day row draws its category glyph on
// a white chip. Walks the shipped map against the shipped ground, so a new category or a
// revert to the bright meal tint is measured here.
describe('CUL-1659 — every month drill-in row glyph clears 3:1 on its chip', () => {
  const NON_TEXT = 3;

  it('the chip is white, the ground the ratios below are measured on', () => {
    expect(DAY_ROW_ICON_GROUND).toBe(theme.colorSurface);
  });

  it.each(Object.entries(DAY_ROW_TINT))('%s', (_category, fg) => {
    expect(contrastRatio(fg, DAY_ROW_ICON_GROUND)).toBeGreaterThanOrEqual(NON_TEXT);
  });

  it('the meal glyph is the accent glyph, and the bright meal tint it replaced fails on white', () => {
    expect(DAY_ROW_TINT.meal).toBe(theme.colorAccentGlyph);
    expect(contrastRatio(theme.colorEventMeal, DAY_ROW_ICON_GROUND)).toBeCloseTo(2.26, 2);
    expect(contrastRatio(theme.colorAccentGlyph, DAY_ROW_ICON_GROUND)).toBeCloseTo(3.27, 2);
  });
});

describe('the filled destructive button (CUL-1900)', () => {
  it('its white label clears AA on the destructive red', () => {
    expect(contrastRatio(theme.colorTextOnDark, theme.colorDestructive)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    expect(contrastRatio(theme.colorTextOnDark, theme.colorDestructive)).toBeCloseTo(4.83, 1);
  });
});

describe('colour roles: every role is pinned on its ground (CUL-2145)', () => {
  // The role layer exists so a screen asks for a JOB on a GROUND and gets a colour that
  // reads there. That promise is only as good as this table: each row is a role on the
  // ground it is named for, at the WCAG floor its use needs (4.5:1 text, 3:1 a glyph or
  // a control's edge). The coverage test below reds on a role with no row, so a new
  // role cannot ship unpinned, and the resolution test reds on a role that types a hex
  // instead of naming a theme token (the layer adds no hues; colorAction is a token).
  const TEXT = AA_NORMAL_TEXT;
  const NON_TEXT = 3;

  // Concern is the safety register: a concern role may keep or raise its contrast,
  // never lower it (the principles' hue table, v2.1). So its floor is today's measured
  // ratio, truncated to two places, not the WCAG minimum: a lighter rose that still
  // cleared 3:1 is a quieter warning, and that is the edit these rows exist to stop.
  const CONCERN_FLOOR = {
    glyphOnLight: 3.67,
    textOnLight: 8.01,
    textOnWash: 6.67,
    glyphOnWash: 3.05,
    onNight: 6.80,
    onNightElevated: 5.52,
  } as const;

  type Leaf = string;
  type Row = readonly [role: Leaf, ground: Leaf, floor: number];
  // A ground is a role path or a theme token name.
  const PINS: ReadonlyArray<Row> = [
    ['action.onLight', 'colorSurface', TEXT],
    ['action.onLight', 'colorNeutralLight', TEXT],
    ['action.onLight', 'colorSurfaceSubtle', TEXT],
    ['action.onNight', 'colorBrandNight', TEXT],
    ['action.onNight', 'colorBrandNightElevated', TEXT],
    ['action.labelOnFill', 'action.onLight', TEXT],
    ['action.fill', 'colorSurface', NON_TEXT],
    ['action.labelOnFill', 'action.fill', TEXT],
    // The night button (CUL-2200, C3): the label on the moonlight fill, and the fill on
    // each dark ground it is drawn on (the Landing's night, the paywall's near black).
    ['action.labelOnNightFill', 'action.onNight', TEXT],
    ['action.onNight', 'colorSurfaceDark', NON_TEXT],
    // The logo's dot on the night it is drawn on (CUL-3345); exempt, and clear of the floor.
    ['brand.markDot', 'colorBrandNight', NON_TEXT],
    ['positive.glyphOnLight', 'colorSurface', NON_TEXT],
    ['positive.textOnLight', 'colorSurface', TEXT],
    ['positive.textOnLight', 'positive.wash', TEXT],
    ['positive.glyphOnLight', 'positive.wash', NON_TEXT],
    ['positive.fillOnLight', 'colorSurface', NON_TEXT],
    ['positive.fillOnTrack', 'colorChartEmpty', NON_TEXT],
    ['action.labelOnFill', 'positive.fillUnderLabel', TEXT],
    ['positive.fillUnderLabel', 'colorSurface', NON_TEXT],
    ['positive.onNight', 'colorBrandNight', TEXT],
    ['positive.onNight', 'colorBrandNightElevated', TEXT],
    ['selected.ink', 'selected.ground', TEXT],
    ['selected.edge', 'colorSurface', NON_TEXT],
    ['concern.glyphOnLight', 'colorSurface', CONCERN_FLOOR.glyphOnLight],
    ['concern.textOnLight', 'colorSurface', CONCERN_FLOOR.textOnLight],
    ['concern.textOnLight', 'concern.wash', CONCERN_FLOOR.textOnWash],
    ['concern.glyphOnLight', 'concern.wash', CONCERN_FLOOR.glyphOnWash],
    ['concern.onNight', 'colorBrandNight', CONCERN_FLOOR.onNight],
    ['concern.onNight', 'colorBrandNightElevated', CONCERN_FLOOR.onNightElevated],
    ['attention.text', 'attention.wash', TEXT],
    ['attention.rail', 'attention.wash', NON_TEXT],
    ['medication.glyphOnLight', 'colorSurface', NON_TEXT],
    ['medication.textOnLight', 'colorSurface', TEXT],
    ['medication.textOnLight', 'medication.wash', TEXT],
    ['medication.glyphOnLight', 'medication.wash', NON_TEXT],
    ['medication.onNight', 'colorBrandNight', TEXT],
    ['medication.onNight', 'colorBrandNightElevated', TEXT],
    ['destructive.onLight', 'colorSurface', TEXT],
    ['destructive.onDark', 'colorSurfaceDark', TEXT],
    ['destructive.textOnWash', 'colorDestructiveLight', TEXT],
    ['text.primaryOnLight', 'colorSurface', TEXT],
    ['text.secondaryOnLight', 'colorSurface', TEXT],
    ['text.primaryOnNight', 'colorBrandNight', TEXT],
    ['text.mutedOnNight', 'colorBrandNight', TEXT],
  ];

  function roleLeaves(node: object, prefix = ''): Array<[path: string, value: string]> {
    return Object.entries(node).flatMap(([k, v]): Array<[string, string]> =>
      typeof v === 'string' ? [[`${prefix}${k}`, v]] : roleLeaves(v as object, `${prefix}${k}.`),
    );
  }
  const LEAVES = new Map(roleLeaves(colorRoles));

  function resolve(name: Leaf): string {
    const fromRole = LEAVES.get(name);
    if (fromRole !== undefined) return fromRole;
    const fromTheme = (theme as Record<string, unknown>)[name];
    if (typeof fromTheme !== 'string') throw new Error(`no role or theme colour named ${name}`);
    return fromTheme;
  }

  it('walks a non-empty layer', () => {
    // Non-vacuity: an empty colorRoles would pass every test below.
    expect(LEAVES.size).toBeGreaterThanOrEqual(25);
  });

  it.each(PINS)('%s on %s clears %p:1', (role, ground, floor) => {
    expect(LEAVES.has(role)).toBe(true);
    expect(contrastRatio(resolve(role), resolve(ground))).toBeGreaterThanOrEqual(floor);
  });

  it('pins every role, as a mark or as the ground a mark is pinned on', () => {
    const pinned = new Set(PINS.flatMap(([role, ground]) => [role, ground]));
    const unpinned = [...LEAVES.keys()].filter((path) => !pinned.has(path));
    expect(unpinned).toEqual([]);
  });

  it('resolves every role to a theme token, never a typed hex', () => {
    const themeColours = new Set<unknown>(Object.values(theme));
    const strays = [...LEAVES].filter(([, value]) => !themeColours.has(value)).map(([path]) => path);
    expect(strays).toEqual([]);
  });

  it('encodes the rulings: indigo acts, teal states a good fact (G4 C; R1 to R3)', () => {
    expect(colorRoles.action.onLight).toBe(theme.colorAction);
    expect(colorRoles.selected.ink).toBe(theme.colorAction);
    expect(colorRoles.action.onNight).toBe(theme.colorMoonlight);
    expect([colorRoles.positive.glyphOnLight, colorRoles.positive.textOnLight]).toEqual([
      theme.colorAccentGlyph,
      theme.colorAccentInk,
    ]);
  });

  // The banner label's ink (CUL-2151): the red it replaced fails as text on its own
  // wash, so pointing textOnWash back at colorDestructive reds here as well as above.
  it('the destructive ink clears AA on the danger wash, and the destructive red does not', () => {
    expect(contrastRatio(colorRoles.destructive.textOnWash, theme.colorDestructiveLight)).toBeCloseTo(5.30, 1);
    expect(contrastRatio(theme.colorDestructive, theme.colorDestructiveLight)).toBeLessThan(AA_NORMAL_TEXT);
  });

  // A ratio floor alone lets a concern role stop being rose: the destructive red clears
  // the rose's floor on white (4.83 against 3.67) and black text clears every one. A
  // brighter hue that is no longer the symptom colour is a quieter warning by another
  // route, so the concern roles are pinned to the rose tokens themselves.
  it('keeps every concern role on the rose family', () => {
    expect(colorRoles.concern).toEqual({
      glyphOnLight: theme.colorEventSymptom,
      textOnLight: theme.colorEventSymptomInk,
      wash: theme.colorEventSymptomLight,
      onNight: theme.colorEventSymptomOnNight,
    });
  });

  // The failing halves, each the shortcut a later edit would reach for. Without these
  // rows "point positive.glyphOnLight back at the brand teal" or "let action.onNight be
  // the indigo too" reads as a tidy one-token diff.
  // The fill leaves (CUL-2178, C2 of CUL-1279): the ratios the round measured, and the
  // shortcut that fails. The glyph teal reads on white but not in the grey track, so a
  // progress fill pointed back at fillOnLight reds here.
  it('records the fill leaves, and the glyph teal failing in a track', () => {
    expect(contrastRatio(colorRoles.positive.fillOnLight, theme.colorSurface)).toBeCloseTo(3.27, 2);
    expect(contrastRatio(colorRoles.positive.fillOnTrack, theme.colorChartEmpty)).toBeCloseTo(4.53, 2);
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorChartEmpty)).toBeCloseTo(2.87, 2);
    expect(contrastRatio(theme.colorAccentGlyph, theme.colorChartEmpty)).toBeLessThan(NON_TEXT);
    expect(colorRoles.action.fill).toBe(theme.colorAction);
    expect(contrastRatio(colorRoles.action.labelOnFill, colorRoles.action.fill)).toBeCloseTo(9.42, 2);
  });

  // The button (CUL-2200): C1's indigo fill and C3's moonlight one, at the ratios the round
  // measured, and the shortcut that fails: the indigo fill carried onto the night.
  it('records the button pairs, and the indigo fill sinking on the paywall dark ground', () => {
    expect(contrastRatio(colorRoles.action.labelOnNightFill, colorRoles.action.onNight)).toBeCloseTo(15.8, 1);
    expect(contrastRatio(colorRoles.action.onNight, theme.colorBrandNight)).toBeCloseTo(15.8, 1);
    expect(contrastRatio(colorRoles.action.fill, theme.colorSurfaceDark)).toBeLessThan(NON_TEXT);
  });

  it('the brand teal fails as a glyph on white, and the action indigo fails on the night', () => {
    expect(contrastRatio(theme.colorAccent, theme.colorSurface)).toBeLessThan(NON_TEXT);
    expect(contrastRatio(theme.colorAction, theme.colorBrandNight)).toBeLessThan(NON_TEXT);
  });
});

// ── CUL-1666 — the teal walk: each site that keeps a tint map, on its ground ──────────
// The walk moved every light-ground glyph onto a role (pinned above). What survives as a
// map, or keeps the bright teal because its ground is dark, is measured here against the
// ground it is exported with, so a revert or a new entry is a red build. Ratios recorded
// to two places so a token nudge is a visible diff.
describe('CUL-1666 — the walked sites that keep a map or a dark ground', () => {
  const NON_TEXT = 3;

  /** An #rrggbb mark drawn at `opacity` over an opaque ground, as the screen composites it. */
  function drawnOver(fg: string, ground: string, opacity: number): string {
    const ch = (h: string, i: number) => parseInt(h.replace('#', '').slice(i, i + 2), 16);
    return (
      '#' +
      [0, 2, 4]
        .map((i) => Math.round(ch(fg, i) * opacity + ch(ground, i) * (1 - opacity)).toString(16).padStart(2, '0'))
        .join('')
    );
  }

  describe('the Signal door rails, as drawn on the card', () => {
    it('the rail hangs on the white card', () => {
      expect(SIGNAL_RAIL_GROUND).toBe(theme.colorSurface);
    });

    it.each(Object.entries(SIGNAL_RAIL))('%s clears 3:1', (_cls, { color, opacity }) => {
      expect(contrastRatio(drawnOver(color, SIGNAL_RAIL_GROUND, opacity), SIGNAL_RAIL_GROUND)).toBeGreaterThanOrEqual(NON_TEXT);
    });

    // Safety keeps exactly what it had: the walk may raise a concern mark, never lower it.
    it('keeps the safety rail the rose at 0.85, and the insight rail the positive glyph at full strength', () => {
      expect(SIGNAL_RAIL.safety).toEqual({ color: theme.colorEventSymptom, opacity: 0.85 });
      expect(SIGNAL_RAIL.insight).toEqual({ color: colorRoles.positive.glyphOnLight, opacity: 1 });
    });

    it('records the ratios, and the two shortcuts that fail', () => {
      const drawn = (fg: string, o: number) => contrastRatio(drawnOver(fg, SIGNAL_RAIL_GROUND, o), SIGNAL_RAIL_GROUND);
      expect(drawn(theme.colorEventSymptom, 0.85)).toBeCloseTo(3.13, 2);
      expect(drawn(colorRoles.positive.glyphOnLight, 1)).toBeCloseTo(3.27, 2);
      // The rail it replaced, and the glyph teal kept at the old opacity.
      expect(drawn(theme.colorAccent, 0.85)).toBeLessThan(NON_TEXT);
      expect(drawn(colorRoles.positive.glyphOnLight, 0.85)).toBeLessThan(NON_TEXT);
    });
  });

  describe('the recap night tints (the day spine, and the primer that previews it)', () => {
    it('are drawn on the brand night', () => {
      expect(NODE_TINT_NIGHT_GROUND).toBe(theme.colorBrandNight);
    });

    it.each(Object.entries(NODE_TINT_NIGHT))('%s clears 3:1', (_category, fg) => {
      expect(contrastRatio(fg, NODE_TINT_NIGHT_GROUND)).toBeGreaterThanOrEqual(NON_TEXT);
    });

    it('records the meal teal on the night', () => {
      expect(NODE_TINT_NIGHT.meal).toBe(theme.colorEventMeal);
      expect(contrastRatio(NODE_TINT_NIGHT.meal, NODE_TINT_NIGHT_GROUND)).toBeCloseTo(8.09, 2);
    });
  });

  // The mock round's sites (W1 to W6, PM 2026-10-23): the maps that survive, on their grounds.
  describe('the day spine tints (Home and History)', () => {
    it('are drawn on white', () => {
      expect(NODE_TINT_DAY_GROUND).toBe(theme.colorSurface);
    });

    it.each(Object.entries(NODE_TINT_DAY))('%s clears 3:1', (_category, fg) => {
      expect(contrastRatio(fg, NODE_TINT_DAY_GROUND)).toBeGreaterThanOrEqual(NON_TEXT);
    });

    it('the meal dot is the positive glyph, and the bright meal teal it replaced fails on white', () => {
      expect(NODE_TINT_DAY.meal).toBe(colorRoles.positive.glyphOnLight);
      expect(contrastRatio(theme.colorEventMeal, NODE_TINT_DAY_GROUND)).toBeLessThan(NON_TEXT);
      expect(NODE_TINT_DAY.symptom).toBe(theme.colorEventSymptom);
    });
  });

  describe("the metric delta's tone (an arrow and the delta's TEXT, on the white card)", () => {
    it('positive is the teal ink and clears text AA; concern keeps the rose', () => {
      expect(DELTA_TONE_COLOR.positive).toBe(colorRoles.positive.textOnLight);
      expect(contrastRatio(DELTA_TONE_COLOR.positive, theme.colorSurface)).toBeCloseTo(5.17, 2);
      expect(contrastRatio(theme.colorAccent, theme.colorSurface)).toBeLessThan(AA_NORMAL_TEXT);
      expect(DELTA_TONE_COLOR.concern).toBe(theme.colorEventSymptom);
    });
  });

  it("the meals share bar's meal segment clears 3:1 on its card", () => {
    expect(SEGMENT_GROUND).toBe(theme.colorSurface);
    expect(SEGMENT_COLOR.meal).toBe(colorRoles.positive.glyphOnLight);
    expect(contrastRatio(SEGMENT_COLOR.meal, SEGMENT_GROUND)).toBeCloseTo(3.27, 2);
  });

  // Two sites keep the bright teal because their ground is dark; each names it in a comment.
  it('the paywall checks on colorSurfaceDark, and the recap trial strip on colorBrandNightElevated', () => {
    expect(contrastRatio(theme.colorAccent, theme.colorSurfaceDark)).toBeCloseTo(8.26, 2);
    expect(contrastRatio(theme.colorAccent, theme.colorBrandNightElevated)).toBeCloseTo(6.57, 2);
  });

  // The light-ground moves, recorded: each now reads through a role pinned above.
  it('records the light-ground repoints', () => {
    // Auth heroes and the onboarding done orb: the glyph on its wash circle.
    expect(contrastRatio(colorRoles.positive.glyphOnLight, colorRoles.positive.wash)).toBeCloseTo(3.01, 2);
    // Chevrons and switch tracks on white; the selected ink on its wash.
    expect(contrastRatio(colorRoles.action.onLight, theme.colorSurface)).toBeCloseTo(9.42, 2);
    expect(contrastRatio(colorRoles.selected.ink, colorRoles.selected.ground)).toBeCloseTo(7.93, 2);
    // What each replaced.
    expect(contrastRatio(theme.colorAccent, colorRoles.positive.wash)).toBeCloseTo(2.08, 2);
    expect(contrastRatio(theme.colorAccent, theme.colorSurface)).toBeCloseTo(2.26, 2);
  });
});

describe("CUL-3326 — Record's chart, on the page's ground", () => {
  const GROUND = theme.colorNeutralLight;
  /** What a mark at an opacity comes out as on an opaque ground. */
  const over = (hex: string, alpha: number): string =>
    `#${[1, 3, 5]
      .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * alpha + parseInt(GROUND.slice(i, i + 2), 16) * (1 - alpha)))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')}`;
  const MARKS: [string, string][] = [
    ['a symptom', theme.colorEventSymptom],
    ['a meal', colorRoles.positive.glyphOnLight],
    ['a dose', theme.colorEventMedication],
    ['a word', theme.colorTextSecondary],
    ['a weigh-in', theme.colorTextPrimary],
    ['a note, the marker and the ring', colorRoles.action.onLight],
  ];

  it.each(MARKS)('%s clears 3:1 in the chapter under the marker', (_, color) => {
    expect(contrastRatio(color, GROUND)).toBeGreaterThanOrEqual(3);
  });

  it('its words clear text AA', () => {
    for (const ink of [theme.colorTextTertiary, theme.colorTextPrimary, colorRoles.action.onLight]) {
      expect(contrastRatio(ink, GROUND)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  });

  it('the palest week a search found something in is still a mark (CUL-3331)', () => {
    expect(contrastRatio(over(theme.colorAction, MATCH_SHADE_FLOOR), GROUND)).toBeGreaterThanOrEqual(3);
  });

  // The two halves that do NOT clear it, recorded so neither can sink further unseen. Both are
  // the ratified drawing (R-5): the marker brings a chapter to full, and a treat is told from a
  // meal by its place in the bar and by the caption's own count.
  it('records the chapters at rest and the treats, which do not', () => {
    const rest = MARKS.slice(0, 3).map(([, color]) => contrastRatio(over(color, CHAPTER_REST), GROUND));
    rest.forEach((ratio) => {
      expect(ratio).toBeGreaterThanOrEqual(1.4);
      expect(ratio).toBeLessThan(3);
    });
    expect(contrastRatio(theme.colorAccentSoft, GROUND)).toBeCloseTo(1.57, 1);
  });
});
