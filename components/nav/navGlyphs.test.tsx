import { render } from '@testing-library/react-native';
import { HomeGlyph, HistoryGlyph, RecordGlyph, FoodsGlyph } from './navGlyphs';
import { VomitGlyph } from '../event/eventGlyphs';
import { theme } from '../../constants/theme';
import { Animated, StyleSheet } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { useTabGestures } from '../motion/tabMotion';

// The tab-bar glyph family (CUL-599 / spec §1 DP-1) and the contract it shares with
// the event family. Not the artwork — that is the Designer's call at 22pt on device
// (and CUL-493's, for the six glyphs still to come) — but the two things about these
// marks that a future edit could silently break:
//
//   1. that both families are still drawn on ONE line, which is the entire argument
//      for hoisting GlyphSvg out of eventGlyphs.tsx in the first place; and
//   2. that the bowl's base line stays clear of the bowl.
//
// (2) needs saying out loud, because navGlyphs.tsx opens with "The paths are VERBATIM
// from the design authority… do not redraw them here" and the bowl is the one path
// that deliberately is not. A reader who trusts the header over the exception —
// exactly what a header is for — restores the mock's geometry in good faith, and the
// defect comes back. This suite is what turns that into a failing test instead.

const NAV_GLYPHS = [
  ['Home', HomeGlyph],
  ['History', HistoryGlyph],
  ['Record', RecordGlyph],
  ['Foods', FoodsGlyph],
] as const;

// Structural node shapes, annotated inline — the house idiom for reaching into a
// rendered tree (see TrialCompletionSheet.test.tsx).
type GlyphNode = { type: unknown; props: Record<string, unknown> };

const displayNameOf = (node: { type: unknown }) =>
  typeof node.type === 'string' ? node.type : (node.type as { displayName?: string })?.displayName;

const nodesOf = (element: React.ReactElement, displayNames: string[]): GlyphNode[] =>
  render(element).UNSAFE_root.findAll((node: { type: unknown }) =>
    displayNames.includes(displayNameOf(node) ?? ''),
  ) as GlyphNode[];

const svgOf = (element: React.ReactElement) => nodesOf(element, ['Svg'])[0];
const drawingOf = (element: React.ReactElement) =>
  nodesOf(element, ['Path', 'Circle', 'Rect', 'Line']).map((node) => JSON.stringify(node.props));

// The line rule, as values rather than as a wrapper reference. Asserting the drawn
// RESULT (rather than that both families import the same module) is what makes this
// survive a refactor: fork the wrapper and keep these identical and nothing is wrong;
// fork it and let one family drift and this fails, which is the actual rule.
const HOUSE_LINE = {
  viewBox: '0 0 24 24',
  fill: 'none',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
};

const lineOf = (element: React.ReactElement) => {
  const { viewBox, fill, strokeWidth, strokeLinecap, strokeLinejoin } = svgOf(element).props;
  return { viewBox, fill, strokeWidth, strokeLinecap, strokeLinejoin };
};

describe('the nav glyphs are drawn on the house line', () => {
  it.each(NAV_GLYPHS)('%s conforms to the 24-box, no-fill, round-cap line', (_name, Glyph) => {
    expect(lineOf(<Glyph />)).toEqual(HOUSE_LINE);
  });

  it.each(NAV_GLYPHS)('%s passes the icon-kit trio through to the drawing', (_name, Glyph) => {
    const { props } = svgOf(<Glyph size={22} color={theme.colorAccent} strokeWidth={2} />);
    expect(props.width).toBe(22);
    expect(props.height).toBe(22);
    expect(props.stroke).toBe(theme.colorAccent);
    expect(props.strokeWidth).toBe(2);
  });

  it('draws the same line as the event family', () => {
    // The invariant the shared wrapper exists to hold: the tab bar and the event
    // icons are one drawn language. They sit in different folders answering to
    // different maps, so nothing but this stops them diverging a stroke at a time.
    expect(lineOf(<FoodsGlyph />)).toEqual(lineOf(<VomitGlyph />));
  });
});

describe('the glyphs are different marks', () => {
  it('gives each tab its own geometry — no glyph masquerades as another', () => {
    const drawings = NAV_GLYPHS.map(([, Glyph]) => drawingOf(<Glyph />).join('|'));
    expect(new Set(drawings).size).toBe(NAV_GLYPHS.length);
  });

  it('does not reuse an event glyph for a tab', () => {
    expect(drawingOf(<FoodsGlyph />)).not.toEqual(drawingOf(<VomitGlyph />));
  });
});

describe('the bowl keeps its base line clear of the bowl', () => {
  // The mock's bowl was a straight rim with `a8 8` beneath it — a true semicircle, so
  // the body descends by the full radius — and a base line at y=20 against a body
  // reaching y=21. At the bar's 22pt that line crosses the bowl's INTERIOR and reads
  // as a fill level rather than the mat the bowl stands on. navGlyphs.tsx re-centres
  // it; these assertions are what keep it re-centred.
  const [body, base] = drawingOf(<FoodsGlyph />).map((props) => JSON.parse(props).d as string);

  // `M4 <rim>h16a<r> <r> 0 0 1-16 0Z` — rim y, then the arc radius.
  const bodyGeometry = /^M[\d.]+ ([\d.]+)h[\d.]+a([\d.]+) /.exec(body);
  // `M<x> <y>h<len>` — the base line's y.
  const baseGeometry = /^M[\d.]+ ([\d.]+)h[\d.]+$/.exec(base);

  it('is drawn as a rim-over-arc body plus a separate straight base line', () => {
    // Guards the parse itself: if the bowl is ever redrawn in another idiom, this
    // fails loudly rather than letting the geometry assertions silently pass on nulls.
    expect(bodyGeometry).not.toBeNull();
    expect(baseGeometry).not.toBeNull();
  });

  it('puts the base line below the bowl, not across it', () => {
    const rimY = Number(bodyGeometry?.[1]);
    const radius = Number(bodyGeometry?.[2]);
    const baseY = Number(baseGeometry?.[1]);
    // A semicircular body bottoms out a full radius below its rim.
    expect(baseY).toBeGreaterThan(rimY + radius);
  });

  it('keeps the whole mark inside the 24 box', () => {
    const baseY = Number(baseGeometry?.[1]);
    // The re-centring is only worth anything if it did not just push the glyph out
    // the bottom — the bar centres all four tabs on one icon row.
    expect(baseY).toBeLessThan(24);
  });

  it('bakes the position in rather than translating the bowl at render time', () => {
    // The mock reached its (broken) position with transform="translate(0 2)". A
    // transform would also put the glyph low against its siblings once every tab
    // shares one icon slot, so the correction is in the path data or it is not made.
    drawingOf(<FoodsGlyph />).forEach((props) => expect(props).not.toContain('transform'));
  });
});

describe('at rest, a moving glyph is the drawing it was (CUL-2254)', () => {
  // The bar hands every glyph its gesture values, which split the clock and the bowl into
  // stacked layers. At rest the stack must be today's glyph: the same marks, on the same
  // line, in the same box, with every transform the identity.
  const restValues = () => renderHook(() => useTabGestures({ index: 0, appActive: true })).result.current.values;
  const valueOf = (v: unknown) =>
    typeof v === 'number' ? v : (v as { __getValue: () => number }).__getValue();

  it.each(NAV_GLYPHS)('%s draws the same marks with and without its motion', (_name, Glyph) => {
    const still = drawingOf(<Glyph size={22} color={theme.colorAccent} />).sort();
    const moving = drawingOf(<Glyph size={22} color={theme.colorAccent} motion={restValues()} />).sort();
    expect(moving).toEqual(still);
  });

  it.each(NAV_GLYPHS)('%s draws every layer on the house line at the glyph’s size', (_name, Glyph) => {
    const layers = nodesOf(<Glyph size={22} color={theme.colorAccent} motion={restValues()} />, ['Svg']);
    expect(layers.length).toBeGreaterThan(0);
    layers.forEach((svg) => {
      expect(svg.props.width).toBe(22);
      expect(svg.props.height).toBe(22);
      expect(svg.props.viewBox).toBe(HOUSE_LINE.viewBox);
      expect(svg.props.stroke).toBe(theme.colorAccent);
    });
  });

  it.each(NAV_GLYPHS)('%s holds every transform at the identity while nothing plays', (_name, Glyph) => {
    const identity: Record<string, number> = { scaleX: 1, scaleY: 1, scale: 1, translateY: 0, translateX: 0 };
    const views = render(<Glyph size={22} motion={restValues()} />).UNSAFE_root.findAll(
      (n: { type: unknown }) => n.type === Animated.View,
    );
    expect(views.length).toBeGreaterThan(0);
    views.forEach((n: { props: { style: unknown } }) => {
      const t = (StyleSheet.flatten(n.props.style as never) as { transform?: Record<string, unknown>[] }).transform ?? [];
      t.forEach((step) =>
        Object.entries(step).forEach(([k, v]) => {
          if (k === 'rotate') expect(['0deg', '-0deg']).toContain((v as { __getValue: () => string }).__getValue());
          else expect(valueOf(v)).toBe(identity[k]);
        }),
      );
    });
  });

  it('the clock moves only its minute hand: the face and the hour hand sit outside the turning layer', () => {
    const tree = render(<HistoryGlyph size={22} motion={restValues()} />).UNSAFE_root;
    const [turning] = tree.findAll((n: { type: unknown }) => n.type === Animated.View);
    const inside = turning.findAll((n: { type: unknown }) => displayNameOf(n) === 'Path' || displayNameOf(n) === 'Circle');
    expect(inside.map((n: { props: { d?: string } }) => n.props.d)).toEqual(['M12 8v4']);
  });

  it('Record is the mock’s thread icon, its beads filled in the tab’s tint (CUL-3329)', () => {
    const marks = nodesOf(<RecordGlyph size={22} color={theme.colorAccent} />, ['Path', 'Circle']).map(({ props }) =>
      props.d ?? [props.cx, props.cy, props.r, props.fill, props.stroke].join(' '),
    );
    const bead = (y: number) => `6.5 ${y} 1.9 ${theme.colorAccent} none`;
    expect(marks).toEqual(['M6.5 5v14', bead(6), 'M11.5 6H19', bead(12), 'M11.5 12h5', bead(18), 'M11.5 18H19']);
  });

  it('Record’s gesture starts with nothing drawn: no thread, each entry 4 units up and unseen, and the drop never over-inks', () => {
    const values = restValues();
    type Layer = { opacity?: unknown; transformOrigin?: string; transform: Record<string, unknown>[] };
    const layers = (): Layer[] =>
      render(<RecordGlyph size={24} motion={values} />)
        .UNSAFE_root.findAll((n: { type: unknown }) => n.type === Animated.View)
        .map((n: { props: { style: unknown } }) => StyleSheet.flatten(n.props.style as never) as Layer);
    values.threadY.setValue(0);
    [values.entry1, values.entry2, values.entry3].forEach((v) => v.setValue(0));
    const [thread, ...entries] = layers();
    expect(valueOf(thread.transform[0].scaleY)).toBe(0);
    expect(parseFloat(String(thread.transformOrigin).split(' ')[1])).toBeCloseTo((5 / 24) * 100, 6);
    expect(entries).toHaveLength(3);
    entries.forEach((e) => {
      expect(valueOf(e.transform[0].translateY)).toBe(-4);
      expect(valueOf(e.opacity)).toBe(0);
    });
    // The spring's one overshoot: the entry runs past its place, its ink stops at full.
    values.entry2.setValue(1.05);
    const second = layers()[2];
    expect(valueOf(second.transform[0].translateY)).toBeCloseTo(0.2, 6);
    expect(valueOf(second.opacity)).toBe(1);
  });
});
