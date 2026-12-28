import { render, fireEvent, act } from '@testing-library/react-native';
import { StyleSheet, processColor } from 'react-native';
import { NyxTabBar, PET_ROUTE_NAME, TAB_HEIGHT, type TabBarProps } from './NyxTabBar';
import { usePetStore } from '../../store/petStore';
import { colorRoles, theme } from '../../constants/theme';
import type { Pet } from '../../store/petStore';

// The tab bar (CUL-599 / spec §1 DP-1). The ladder's arithmetic is pinned in
// lib/petTabLabel.test.ts; this suite pins what the BAR does with it — that the
// glyphs render, that the pet's name reaches the label and the full name always
// reaches VoiceOver, that focus is drawn without moving anything, and that a pet
// switch re-titles the tab (the last of the four acceptance criteria).

jest.mock('../../lib/storage', () => ({
  // CUL-1856: a warm signed-link cache, so the photo renders on the first frame
  // from a SIGNED url; the public shape (/object/public/) never appears.
  getPetPhotoUrl: () => new Promise(() => {}),
  peekPetPhotoUrl: (path: string) => `https://signed.test/object/sign/nyx-pet-photos/${path}?token=t`,
  evictPetPhotoUrl: () => {},
  petPhotoVersion: () => 0,
  subscribePetPhotoVersions: () => () => {},
}));

// The ladder is a function of the window width, and jest-expo's default window is
// 750pt wide — a frame no supported phone has, on which every name fits at the top
// rung and the ladder never engages. Every acceptance criterion here is stated at a
// width on purpose, so a reader can see which frame the ruling is about.
// The edge iOS reports for its vertical bar: null wherever its bars lie flat.
const mockBarEdge = jest.fn<'leading' | 'trailing' | null, []>(() => null);
jest.mock('expo-status-bar', () => ({ useVerticalBarEdgeIOS: () => mockBarEdge() }));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 320, height: 568, scale: 2, fontScale: 1 })),
}));
const mockedUseWindowDimensions =
  require('react-native/Libraries/Utilities/useWindowDimensions').default as jest.Mock;

/** 320pt — the narrowest supported frame (iPhone SE 1st gen), and the AC's frame. */
const NARROWEST = 320;

// The PetAvatar disc is decoration and is hidden from assistive tech (CUL-617),
// which RTL's queries skip exactly as VoiceOver does — so a query for the
// initial has to opt in.
const INSIDE_AVATAR = { includeHiddenElements: true } as const;

function setWindowWidth(width: number) {
  mockedUseWindowDimensions.mockReturnValue({ width, height: 568, scale: 2, fontScale: 1 });
}

// react-native-svg resolves to native RNSVG* host components under the test
// renderer, so glyphs are asserted by their host type + drawn path rather than by
// a testID the production tree would otherwise have to carry.
function collect(node: any, type: string): any[] {
  const out: any[] = [];
  const visit = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === type) out.push(n);
    (n.children ?? []).forEach(visit);
  };
  visit(node);
  return out;
}

function pathData(tree: any): string[] {
  return collect(tree, 'RNSVGPath')
    .map((n) => n.props?.d)
    .filter((d): d is string => typeof d === 'string');
}

const HOUSE_PATH = 'M4 11 12 4l8 7v9h-5v-5h-6v5H4z';
// The clock's hands, two paths since CUL-2254 so the minute hand can turn alone (the
// split the motion mock draws; round caps at the centre cover what the join did).
const MINUTE_HAND_PATH = 'M12 8v4';
const HOUR_HAND_PATH = 'M12 12l2.5 2';
// The corrected bowl (see navGlyphs.tsx): the mock's own base line sat inside the
// bowl's interior at render size, so the shape is re-centred and the line moved clear.
const BOWL_PATH = 'M4 7.5h16a8 8 0 0 1-16 0Z';
const BOWL_BASE_PATH = 'M8.5 17.5h7';

const ROUTES = [
  { key: 'index-1', name: 'index' },
  { key: 'history-1', name: 'history' },
  { key: 'foods-1', name: 'foods' },
  { key: 'profile-1', name: PET_ROUTE_NAME },
];

const TITLES: Record<string, string> = {
  index: 'Home',
  history: 'History',
  foods: 'Foods',
  [PET_ROUTE_NAME]: 'Pet',
};

function makePet(overrides: Partial<Pet> = {}): Pet {
  return {
    id: 'pet-1',
    name: 'Biscuit',
    species: 'dog',
    photo_path: null,
    ...overrides,
  } as Pet;
}

function makeProps(focusedIndex = 0): TabBarProps & {
  emitter: { emit: jest.Mock };
  navigateToTab: jest.Mock;
} {
  return {
    state: { routes: ROUTES, index: focusedIndex },
    descriptors: Object.fromEntries(
      ROUTES.map((r) => [r.key, { options: { title: TITLES[r.name] } }]),
    ),
    emitter: { emit: jest.fn(() => ({ defaultPrevented: false })) },
    navigateToTab: jest.fn(),
  };
}

function setActivePet(pet: Pet | null) {
  usePetStore.setState({ pets: pet ? [pet] : [], activePet: pet });
}

beforeEach(() => {
  setWindowWidth(NARROWEST);
  setActivePet(makePet());
});

afterEach(() => {
  usePetStore.setState({ pets: [], activePet: null });
});

describe('the three house-line glyphs', () => {
  it('draws the house, the clock and the bowl — verbatim from the mock', () => {
    const { toJSON } = render(<NyxTabBar {...makeProps()} />);
    const drawn = pathData(toJSON());
    expect(drawn).toContain(HOUSE_PATH);
    expect(drawn).toContain(MINUTE_HAND_PATH);
    expect(drawn).toContain(HOUR_HAND_PATH);
    expect(drawn).toContain(BOWL_PATH);
    // The base line must clear the bowl's body (which descends to y=15.5), or it
    // renders as a fill level rather than a base — the mock's own drawing bug.
    expect(drawn).toContain(BOWL_BASE_PATH);
    // The clock's face is a circle, not a path — asserted separately so a swap to
    // a path-drawn ring is a visible test change rather than a silent redraw.
    // (The pet's ring is the other circle, unpainted while its tab is not focused.)
    expect(collect(toJSON(), 'RNSVGCircle').length).toBe(2);
  });

  it('draws no glyph for the pet tab — the pet is the glyph', () => {
    // Three tabs carry a glyph; the fourth carries the avatar. A path under the pet tab
    // would mean the bar had grown a paw again (round 1's option B, which D1 did not ship).
    const view = render(<NyxTabBar {...makeProps(3)} />);
    const petTab = view.getByLabelText('Biscuit — pet profile');
    expect(collect(petTab, 'RNSVGPath')).toHaveLength(0);
    // Its one drawing is the ring: a circle.
    expect(collect(petTab, 'RNSVGCircle')).toHaveLength(1);
    expect(collect(view.getByLabelText('Home'), 'RNSVGPath')).toHaveLength(1);
  });

  it('tints the focused glyph differently from the unfocused ones', () => {
    // The stroke is set once on the <Svg> (the house line's single point of
    // control), so it is read there rather than off each path. The exact colour
    // packing is react-native-svg's business; the distinction is ours.
    // Each layer of a glyph carries its tab's tint, so a tab's layers agree.
    const view = render(<NyxTabBar {...makeProps(0)} />);
    const tintOf = (label: string) => {
      const strokes = collect(view.getByLabelText(label), 'RNSVGSvgView').map((n) => JSON.stringify(n.props?.stroke));
      expect(new Set(strokes).size).toBe(1);
      return strokes[0];
    };
    // Home focused, History + Foods not: two distinct tints.
    expect(tintOf('History')).toBe(tintOf('Foods'));
    expect(tintOf('Home')).not.toBe(tintOf('History'));
  });
});

describe('the Pet tab is the pet', () => {
  it('labels the tab with the pet name, not the word "Pet"', () => {
    const { queryByText, getByText } = render(<NyxTabBar {...makeProps()} />);
    expect(getByText('Biscuit')).toBeTruthy();
    expect(queryByText('Pet')).toBeNull();
  });

  it('renders the initial chip when the pet has no photo', () => {
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    expect(getByText('B', INSIDE_AVATAR)).toBeTruthy();
  });

  it('keeps the initial under the photo, so the tab is never a blank disc', () => {
    // Reversed by CUL-617. This asserted the opposite — "the initial is the
    // fallback, not a companion to the photo" — which is exactly what left an
    // empty circle on the bar whenever the photo was in flight or 404ing. The
    // initial is now the FLOOR the photo sits on, and this tab is the reason:
    // it is the pet's identity anchor on every screen (CUL-599).
    setActivePet(makePet({ photo_path: 'pet-1/avatar.jpg' }));
    const { UNSAFE_getAllByType, getByText } = render(<NyxTabBar {...makeProps()} />);
    const { Image } = require('react-native');
    const uris = UNSAFE_getAllByType(Image).map((n: any) => n.props.source?.uri);
    expect(uris).toContain('https://signed.test/object/sign/nyx-pet-photos/pet-1/avatar.jpg?token=t');
    expect(getByText('B', INSIDE_AVATAR)).toBeTruthy();
  });

  it('re-renders the tab when the active pet changes (AC)', () => {
    const { getByText, queryByText } = render(<NyxTabBar {...makeProps()} />);
    expect(getByText('Biscuit')).toBeTruthy();

    act(() => setActivePet(makePet({ id: 'pet-2', name: 'Mochi' })));

    expect(getByText('Mochi')).toBeTruthy();
    expect(queryByText('Biscuit')).toBeNull();
    expect(getByText('M', INSIDE_AVATAR)).toBeTruthy();
  });

  it('keeps the configured title while no pet has loaded yet', () => {
    // Cold start: the store is empty for a beat. A blank slot in the bar would be
    // worse than the generic word, so the route's own title stands in.
    setActivePet(null);
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    expect(getByText('Pet')).toBeTruthy();
  });
});

describe('the fallback ladder, as rendered', () => {
  it('falls back to "Pet" for a name that cannot fit (AC)', () => {
    setActivePet(makePet({ name: 'Schrodingers Cat' }));
    const { getByText, queryByText } = render(<NyxTabBar {...makeProps()} />);
    // 320pt is the jest-expo default window width — the narrowest supported frame,
    // which is exactly the one the acceptance criteria are stated against.
    expect(getByText('Pet')).toBeTruthy();
    expect(queryByText('Schrodingers Cat')).toBeNull();
  });

  it('drops "Bartholomew" a rung rather than cutting it (AC)', () => {
    setActivePet(makePet({ name: 'Bartholomew' }));
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    const label = getByText('Bartholomew');
    const style = Array.isArray(label.props.style)
      ? Object.assign({}, ...label.props.style.filter(Boolean))
      : label.props.style;
    expect(style.fontSize).toBe(theme.textTabLabelTight);
  });

  it('renders an ordinary name at the top rung', () => {
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    const style = Array.isArray(getByText('Biscuit').props.style)
      ? Object.assign({}, ...getByText('Biscuit').props.style.filter(Boolean))
      : getByText('Biscuit').props.style;
    expect(style.fontSize).toBe(theme.textXS);
  });

  it('keeps a long name whole on a wider phone', () => {
    // The ladder is width-aware, not a per-name verdict: the name that drops a rung
    // on an SE renders at the top rung on a modern phone.
    setWindowWidth(393);
    setActivePet(makePet({ name: 'Bartholomew' }));
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    const style = Array.isArray(getByText('Bartholomew').props.style)
      ? Object.assign({}, ...getByText('Bartholomew').props.style.filter(Boolean))
      : getByText('Bartholomew').props.style;
    expect(style.fontSize).toBe(theme.textXS);
  });

  it('drops a full-width-script name a rung rather than tail-cutting it', () => {
    // Before full-width scripts were modelled, this name was charged roughly HALF
    // its true width, passed the fit test at 11pt, and was then ellipsised by
    // numberOfLines={1} — a mid-word cut, which D2 forbids. It now takes the rung
    // it actually fits, with its name intact.
    setActivePet(makePet({ name: '白い小さな猫' }));
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    const node = getByText('白い小さな猫');
    const style = Array.isArray(node.props.style)
      ? Object.assign({}, ...node.props.style.filter(Boolean))
      : node.props.style;
    expect(style.fontSize).toBe(theme.textTabLabelTight);
  });

  it('falls back for a full-width-script name that fits at neither rung', () => {
    setActivePet(makePet({ name: '白い小さな猫のミケ' }));
    const { getByText, queryByText } = render(<NyxTabBar {...makeProps()} />);
    expect(getByText('Pet')).toBeTruthy();
    expect(queryByText('白い小さな猫のミケ')).toBeNull();
  });

  it('never renders a truncated name — no ellipsis rung', () => {
    setActivePet(makePet({ name: 'Schrodingers Cat' }));
    const { queryByText } = render(<NyxTabBar {...makeProps()} />);
    ['Schrodinger…', 'Schrodingers…', 'Schrodinge…', 'Schrod…'].forEach((cut) => {
      expect(queryByText(cut)).toBeNull();
    });
  });
});

describe('accessibility', () => {
  it('speaks the full name at the rung that renders "Pet" (AC)', () => {
    setActivePet(makePet({ name: 'Schrodingers Cat' }));
    const { getByLabelText, queryByText } = render(<NyxTabBar {...makeProps()} />);
    expect(queryByText('Pet')).toBeTruthy();
    expect(getByLabelText('Schrodingers Cat — pet profile')).toBeTruthy();
  });

  it('speaks the full name at the other rungs too', () => {
    const { getByLabelText } = render(<NyxTabBar {...makeProps()} />);
    expect(getByLabelText('Biscuit — pet profile')).toBeTruthy();

    act(() => setActivePet(makePet({ name: 'Bartholomew' })));
    expect(getByLabelText('Bartholomew — pet profile')).toBeTruthy();
  });

  it('marks exactly the focused tab as selected', () => {
    const { getAllByRole } = render(<NyxTabBar {...makeProps(2)} />);
    const selected = getAllByRole('button').map((n) => n.props.accessibilityState?.selected);
    expect(selected).toEqual([false, false, true, false]);
  });

  it('leaves the non-pet tabs on their own labels', () => {
    const { getByLabelText } = render(<NyxTabBar {...makeProps()} />);
    ['Home', 'History', 'Foods'].forEach((label) => {
      expect(getByLabelText(label)).toBeTruthy();
    });
  });
});

describe('the active state draws without moving anything', () => {
  // The ring is an SVG stroke since CUL-2254 (so it can draw itself in). At rest it is
  // the band the border painted: a 26pt box, radius 12, 2 wide (11 to 13), fully drawn.
  const ringOf = (view: ReturnType<typeof render>) =>
    view.queryByTestId('nyx-tab-ring', { includeHiddenElements: true });
  const avatarBox = (view: ReturnType<typeof render>) =>
    collect(view.getByLabelText('Biscuit — pet profile'), 'View')
      .map((n) => StyleSheet.flatten(n.props?.style))
      .filter((s) => s && s.width === 26 && s.height === 26);

  it('rings the avatar in the selected edge, fully drawn, when the pet tab is focused', () => {
    const view = render(<NyxTabBar {...makeProps(3)} />);
    const ring = ringOf(view);
    expect(ring).not.toBeNull();
    const [circle] = collect(view.getByLabelText('Biscuit — pet profile'), 'RNSVGCircle');
    expect(circle.props.r).toBe(12);
    expect(circle.props.strokeWidth).toBe(2);
    const length = 2 * Math.PI * 12;
    expect(circle.props.strokeDasharray).toEqual([length, length]);
    // At rest the whole ring is drawn: no offset left to travel.
    // react-native-svg writes a zero offset as null (no offset): the same full ring.
    expect(circle.props.strokeDashoffset ?? 0).toBe(0);
    expect(circle.props.stroke).toEqual({ type: 0, payload: processColor(colorRoles.selected.edge) });
  });

  it('paints no ring when the pet tab is not focused, and keeps the ring box laid out', () => {
    // The no-shift rule: the avatar's box is the slot in both states, so the whole bar
    // cannot twitch on navigation. The ring stays mounted (so a tap's draw always starts
    // at twelve o'clock, however late focus lands) and is not painted.
    const blurred = render(<NyxTabBar {...makeProps(0)} />);
    const [circle] = collect(blurred.getByLabelText('Biscuit — pet profile'), 'RNSVGCircle');
    expect(circle.props.strokeOpacity).toBe(0);
    const focused = render(<NyxTabBar {...makeProps(3)} />);
    expect(collect(focused.getByLabelText('Biscuit — pet profile'), 'RNSVGCircle')[0].props.strokeOpacity).toBe(1);
    expect(avatarBox(blurred)).toHaveLength(1);
    expect(avatarBox(render(<NyxTabBar {...makeProps(3)} />))).toHaveLength(1);
  });

  it('lays out a clear dot slot on every tab, so focus never changes a tab’s height', () => {
    const tree = render(<NyxTabBar {...makeProps(1)} />).toJSON();
    const slots = collect(tree, 'View')
      .map((n) => StyleSheet.flatten(n.props?.style))
      .filter((s) => s && s.width === 4 && s.height === 4 && s.marginTop !== undefined);
    expect(slots.length).toBe(4);
    for (const s of slots) expect(s.backgroundColor).toBeUndefined();
  });

  it('gives every label the same leading, so a rung change cannot move the tick', () => {
    setActivePet(makePet({ name: 'Bartholomew' }));
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    const leading = (text: string) => {
      const node = getByText(text);
      const style = Array.isArray(node.props.style)
        ? Object.assign({}, ...node.props.style.filter(Boolean))
        : node.props.style;
      return style.lineHeight;
    };
    // 'Bartholomew' renders a rung down from 'Home'; the line box must not follow.
    expect(leading('Bartholomew')).toBe(leading('Home'));
  });
});

describe('geometry', () => {
  const flat = (style: any) =>
    Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style;

  it('pins tab labels against Dynamic Type', () => {
    // Spec §1 — the platform tab-bar convention, and the assumption the ladder
    // rests on: it fits a name to a tab at a KNOWN size, so a scaled label would
    // overflow the tab the ladder just fitted it to. Asserted on every label,
    // because one un-pinned tab is the one that clips.
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    ['Home', 'History', 'Foods', 'Biscuit'].forEach((label) => {
      expect(getByText(label).props.allowFontScaling).toBe(false);
    });
  });

  it('holds every label on one line', () => {
    const { getByText } = render(<NyxTabBar {...makeProps()} />);
    ['Home', 'History', 'Foods', 'Biscuit'].forEach((label) => {
      expect(getByText(label).props.numberOfLines).toBe(1);
    });
  });

  it('is tall enough for what it draws, and clears the 44pt tap floor', () => {
    // The AC's other half — four tabs render glyph + label at 320pt WITHOUT clip.
    // The ladder covers the horizontal fit; this covers the vertical one, which is
    // what the extra row (glyph, then tick) actually spends.
    const tree = render(<NyxTabBar {...makeProps()} />).toJSON() as any;
    const bar = flat(tree.props.style);
    const content = bar.height - bar.paddingTop - bar.paddingBottom;

    // icon slot 26 + gap 3 + leading 14 + gap 2 + tick 4.
    expect(content).toBeGreaterThanOrEqual(49);
    // The touchable fills that content box, so it is also the tap target's height;
    // at 320pt across four tabs the width is 80. Both clear §8's 44pt floor.
    expect(content).toBeGreaterThanOrEqual(44);
    expect(NARROWEST / ROUTES.length).toBeGreaterThanOrEqual(44);
  });
});

describe('navigation', () => {
  it('navigates to an unfocused tab', () => {
    const props = makeProps(0);
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('History'));
    expect(props.navigateToTab).toHaveBeenCalledWith('history-1');
  });

  it('does not re-navigate to the tab already focused', () => {
    const props = makeProps(0);
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('Home'));
    expect(props.emitter.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'index-1', canPreventDefault: true });
    expect(props.navigateToTab).not.toHaveBeenCalled();
  });

  it('honours a prevented tabPress', () => {
    const props = makeProps(0);
    props.emitter.emit.mockReturnValue({ defaultPrevented: true });
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('Foods'));
    expect(props.navigateToTab).not.toHaveBeenCalled();
  });

  it('reaches the pet tab through the pet’s own name', () => {
    const props = makeProps(0);
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('Biscuit — pet profile'));
    expect(props.navigateToTab).toHaveBeenCalledWith('profile-1');
  });
});

// CUL-2242 — at regular (the unfolded Duo) the bar is a rail down the right edge, under
// the status bar; at compact it is the phone's bottom row, unchanged. The side itself is
// the tab layout's `tabBarPosition`; this suite pins what the bar draws on each side.
describe('the bar goes where the system bars go (CUL-2703)', () => {
  const { SafeAreaInsetsContext } = require('react-native-safe-area-context');
  const { TAB_RAIL_WIDTH } = require('../../hooks/useLayoutClass');
  const { railFootFor } = require('./NyxTabBar');
  const STRIP = theme.layoutSystemBarMinWidth;
  type Edge = 'leading' | 'trailing' | null;

  // A pose: the window's width, the edge iOS reports for its vertical bar, the insets.
  function renderAt(width: number, edge: Edge = null, props = makeProps(0)) {
    setWindowWidth(width);
    mockBarEdge.mockReturnValue(edge);
    const insets = {
      top: edge ? 0 : 24,
      bottom: 20,
      left: edge === 'leading' ? STRIP : 0,
      right: edge === 'trailing' ? STRIP : 0,
    };
    const view = render(
      <SafeAreaInsetsContext.Provider value={insets}>
        <NyxTabBar {...props} />
      </SafeAreaInsetsContext.Provider>,
    );
    const bar = StyleSheet.flatten(view.getByTestId('nyx-tab-bar').props.style);
    return { ...view, bar, props, insets };
  }

  afterEach(() => mockBarEdge.mockReturnValue(null));

  it.each([320, 390, 440])('a phone (%ipt) keeps the bottom row, its style untouched', (w) => {
    const { bar, getByLabelText } = renderAt(w);
    expect(StyleSheet.flatten(getByLabelText('History').props.style).flex).toBe(1);
    expect(bar.flexDirection).toBe('row');
    expect(bar.height).toBe(TAB_HEIGHT);
    expect(bar.width).toBeUndefined();
    expect(bar.paddingLeft).toBeUndefined();
    expect(bar.paddingRight).toBeUndefined();
    expect(bar.paddingHorizontal).toBeUndefined();
  });

  // D2 = A: unfolded and upright iOS lays its bars flat, so ours is the bottom row at any
  // width. The bar spans the window and holds its tabs to the column.
  it('the unfolded Duo upright (669pt) keeps the bottom row, its tabs held to the column', () => {
    const { bar, getByLabelText } = renderAt(669);
    expect(bar.flexDirection).toBe('row');
    expect(bar.height).toBe(TAB_HEIGHT);
    expect(bar.width).toBeUndefined();
    expect(bar.paddingLeft).toBe((669 - theme.layoutColumnMaxWidth) / 2);
    expect(bar.paddingRight).toBe((669 - theme.layoutColumnMaxWidth) / 2);
    expect(StyleSheet.flatten(getByLabelText('History').props.style).flex).toBe(1);
  });

  // D1 = A: where iOS stands its bars in the strip, ours is a rail in that strip.
  it.each([
    ['folded', 466],
    ['unfolded on its side', 951],
  ])('%s (%ipt): the tabs stand in the system strip, at its foot, above the +', (_label, w) => {
    const { bar, insets } = renderAt(w, 'trailing');
    expect(bar.flexDirection).toBe('column');
    expect(bar.height).toBeUndefined();
    // The rail is the strip: one strip, not ours beside the system one.
    expect(bar.width).toBe(STRIP);
    // Foot first, with the + and its gap beneath: the top of the strip is the system
    // clock and camera, and iOS reports no line where they end.
    expect(bar.justifyContent).toBe('flex-end');
    expect(bar.paddingBottom).toBe(railFootFor(insets.bottom));
    expect(bar.paddingTop).toBeUndefined();
    // The divider faces the content, on the rail's left.
    expect(bar.borderLeftWidth).toBe(1);
    expect(bar.borderRightWidth).toBeUndefined();
    expect(bar.borderTopWidth).toBeUndefined();
  });

  it('a strip on the left edge stands the rail there, its divider on the right', () => {
    const { bar } = renderAt(951, 'leading');
    expect(bar.flexDirection).toBe('column');
    expect(bar.width).toBe(STRIP);
    expect(bar.borderRightWidth).toBe(1);
    expect(bar.borderLeftWidth).toBeUndefined();
  });

  it('gives every rail tab a fixed box that clears the 44pt floor, not a share of the height', () => {
    const { getByLabelText } = renderAt(466, 'trailing');
    for (const label of ['Home', 'History', 'Foods', 'Biscuit — pet profile']) {
      const tab = StyleSheet.flatten(getByLabelText(label).props.style);
      expect(tab.flex).toBeUndefined();
      expect(tab.height).toBeGreaterThanOrEqual(theme.hitTarget);
      expect(tab.width).toBe(TAB_RAIL_WIDTH);
    }
  });

  // The folded Duo is the shortest screen with a rail: four tabs, the + and the room the
  // system keeps at the top must all fit in its height.
  it('four rail tabs and the + leave the top of a 678pt strip to the system', () => {
    const { RAIL_TAB_HEIGHT } = require('./NyxTabBar');
    const tabsTop = 678 - railFootFor(20) - 4 * RAIL_TAB_HEIGHT;
    // The clock and battery end about 150pt down on the device check's screenshot; the
    // rest is the Dynamic Island's to grow into.
    expect(tabsTop).toBeGreaterThanOrEqual(250);
  });

  it('fits the pet’s name to one tab of the rail', () => {
    setActivePet(makePet({ name: 'Schrodingers Cat' }));
    const { queryByText, getByLabelText } = renderAt(466, 'trailing');
    // Too long for an 80pt tab at either rung: the ladder falls back, VoiceOver keeps it.
    expect(queryByText('Pet')).toBeTruthy();
    expect(getByLabelText('Schrodingers Cat — pet profile')).toBeTruthy();
  });

  // AC 3: a re-tap is the screens' to answer (Home returns to the Signal, History to
  // today), and they hear it through this event on either side.
  it('a re-tap on the focused tab still emits tabPress and navigates nowhere', () => {
    const { getByLabelText, props } = renderAt(466, 'trailing', makeProps(1));
    fireEvent.press(getByLabelText('History'));
    expect(props.emitter.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'history-1', canPreventDefault: true });
    expect(props.navigateToTab).not.toHaveBeenCalled();
    fireEvent.press(getByLabelText('Home'));
    expect(props.navigateToTab).toHaveBeenCalledWith('index-1');
  });
});

// CUL-2253 — one dot for the bar, which travels to the tab you tap (mock round 2, §03).
// The hook's rules are pinned in components/motion/tabMotion.test.ts; this suite pins
// that the bar wires them: the tap is the trigger, never the index.
describe('the dot travels (CUL-2253)', () => {
  const { Animated } = require('react-native');
  let springSpy: jest.SpyInstance;
  const fake = { start: jest.fn(), stop: jest.fn() };
  const { useReducedMotionStore } = require('../../store/reducedMotionStore');
  beforeEach(() => {
    useReducedMotionStore.setState({ reduceMotion: false });
    springSpy = jest.spyOn(Animated, 'spring').mockImplementation(() => fake);
  });
  afterEach(() => {
    springSpy.mockRestore();
    useReducedMotionStore.setState({ reduceMotion: null });
  });

  // The dot is decoration, hidden from assistive tech, so its queries opt in.
  const dotNode = (view: ReturnType<typeof render>) =>
    view.getByTestId('nyx-tab-dot', { includeHiddenElements: true });
  const dotStyle = (view: ReturnType<typeof render>) => StyleSheet.flatten(dotNode(view).props.style);
  const translateX = (view: ReturnType<typeof render>) =>
    (dotStyle(view).transform as { translateX: unknown }[])[0].translateX;
  const valueOf = (v: unknown) =>
    typeof v === 'number' ? v : (v as { __getValue: () => number }).__getValue();

  it('draws one dot in the selected ink, under the focused tab, one tab wide', () => {
    const view = render(<NyxTabBar {...makeProps(2)} />);
    const tabWidth = NARROWEST / ROUTES.length;
    expect(dotStyle(view).position).toBe('absolute');
    expect(dotStyle(view).width).toBe(tabWidth);
    expect(valueOf(translateX(view))).toBe(2 * tabWidth);
    const dots = collect(view.toJSON(), 'View')
      .map((n) => StyleSheet.flatten(n.props?.style))
      .filter((s) => s && s.backgroundColor === colorRoles.selected.ink && s.width === 4);
    expect(dots.length).toBe(1);
    // Decoration: the selected state is spoken by the tab itself.
    expect(dotNode(view).props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('a tap on another tab springs the dot there on the native driver', () => {
    const props = makeProps(0);
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('Foods'));
    expect(springSpy).toHaveBeenCalledTimes(1);
    expect(springSpy.mock.calls[0][1]).toMatchObject({ toValue: 2 * (NARROWEST / ROUTES.length), useNativeDriver: true });
    expect(props.navigateToTab).toHaveBeenCalledWith('foods-1');
  });

  it('a second tap on the tab you are on springs nothing, and still emits tabPress', () => {
    const props = makeProps(1);
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('History'));
    expect(springSpy).not.toHaveBeenCalled();
    expect(props.emitter.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'history-1', canPreventDefault: true });
  });

  it('a prevented tap springs nothing', () => {
    const props = makeProps(0);
    props.emitter.emit.mockReturnValue({ defaultPrevented: true });
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('Foods'));
    expect(springSpy).not.toHaveBeenCalled();
    expect(props.navigateToTab).not.toHaveBeenCalled();
  });

  it('an index change without a tap (a deep link) places the dot with no spring', () => {
    const view = render(<NyxTabBar {...makeProps(0)} />);
    view.rerender(<NyxTabBar {...makeProps(3)} />);
    expect(springSpy).not.toHaveBeenCalled();
    expect(valueOf(translateX(view))).toBe(3 * (NARROWEST / ROUTES.length));
  });

  it('a pet switch never moves the dot, and the bar keeps its height', () => {
    const view = render(<NyxTabBar {...makeProps(1)} />);
    const before = valueOf(translateX(view));
    act(() => setActivePet(makePet({ id: 'pet-2', name: 'Schrodingers Cat' })));
    expect(springSpy).not.toHaveBeenCalled();
    expect(valueOf(translateX(view))).toBe(before);
    expect(StyleSheet.flatten(view.getByTestId('nyx-tab-bar').props.style).height).toBe(TAB_HEIGHT);
  });

  it('is silent: the bar and its motion never import the haptics module', () => {
    const fs = require('fs');
    const path = require('path');
    for (const rel of ['NyxTabBar.tsx', '../motion/tabMotion.ts']) {
      const src: string = fs.readFileSync(path.join(__dirname, rel), 'utf8');
      expect(src).not.toMatch(/(from|require\()\s*['"][^'"]*(lib\/haptics|expo-haptics)['"]/);
    }
  });
});

// CUL-2254 — each glyph answers the tap. The gesture's rules are pinned in
// components/motion/tabMotion.test.ts; this suite pins that the bar wires them: the tap
// that changes the tab plays its tab's gesture, and nothing else does.
describe('each glyph answers the tap (CUL-2254)', () => {
  const { Animated } = require('react-native');
  const { useReducedMotionStore } = require('../../store/reducedMotionStore');
  let timing: jest.SpyInstance;
  let spring: jest.SpyInstance;
  const fake = () => ({ start: jest.fn(), stop: jest.fn() });
  beforeEach(() => {
    useReducedMotionStore.setState({ reduceMotion: false });
    timing = jest.spyOn(Animated, 'timing').mockImplementation(fake);
    spring = jest.spyOn(Animated, 'spring').mockImplementation(fake);
  });
  afterEach(() => {
    timing.mockRestore();
    spring.mockRestore();
    useReducedMotionStore.setState({ reduceMotion: null });
  });
  const springsBesidesTheDot = () => spring.mock.calls.length - 1;

  it('a tap on Foods sets the bowl down: timed beats on the native driver', () => {
    const { getByLabelText } = render(<NyxTabBar {...makeProps(0)} />);
    fireEvent.press(getByLabelText('Foods'));
    expect(timing).toHaveBeenCalled();
    timing.mock.calls.forEach((c) => expect(c[1].useNativeDriver).toBe(true));
  });

  it('a tap on History turns the minute hand on its own spring', () => {
    const { getByLabelText } = render(<NyxTabBar {...makeProps(0)} />);
    fireEvent.press(getByLabelText('History'));
    expect(springsBesidesTheDot()).toBe(1);
    expect(spring.mock.calls.some((c) => c[1].toValue === -360)).toBe(true);
  });

  it('a tap on the pet draws the ring in on the JS driver', () => {
    const { getByLabelText } = render(<NyxTabBar {...makeProps(0)} />);
    fireEvent.press(getByLabelText('Biscuit — pet profile'));
    expect(timing.mock.calls.some((c) => c[1].duration === 380 && c[1].useNativeDriver === false)).toBe(true);
  });

  it('a second tap on the tab you are on plays nothing', () => {
    const { getByLabelText } = render(<NyxTabBar {...makeProps(2)} />);
    fireEvent.press(getByLabelText('Foods'));
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });

  it('a prevented tap plays nothing', () => {
    const props = makeProps(0);
    props.emitter.emit.mockReturnValue({ defaultPrevented: true });
    const { getByLabelText } = render(<NyxTabBar {...props} />);
    fireEvent.press(getByLabelText('History'));
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });

  it('a deep link into a tab plays nothing, and the ring it lands on is drawn whole', () => {
    const view = render(<NyxTabBar {...makeProps(0)} />);
    view.rerender(<NyxTabBar {...makeProps(3)} />);
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
    const [circle] = collect(view.getByLabelText('Biscuit — pet profile'), 'RNSVGCircle');
    expect(circle.props.strokeDashoffset ?? 0).toBe(0);
  });

  it('a pet switch plays nothing: the ring does not redraw', () => {
    render(<NyxTabBar {...makeProps(3)} />);
    act(() => setActivePet(makePet({ id: 'pet-2', name: 'Schrodingers Cat' })));
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });

  it('Reduce Motion: a tap plays nothing', () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    const { getByLabelText } = render(<NyxTabBar {...makeProps(0)} />);
    fireEvent.press(getByLabelText('Foods'));
    fireEvent.press(getByLabelText('History'));
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });
});

describe('the opening (CUL-3345)', () => {
  const { Animated } = require('react-native');
  const { SafeAreaInsetsContext } = require('react-native-safe-area-context');
  const { columnFor, sidesFor, tabRailFor } = require('../../hooks/useLayoutClass');
  const { beginHandover, endHandover, openingHandover } = require('../motion/openingHandover');
  const { homeDotSeatFor } = require('./NyxTabBar');
  const HIDDEN = { includeHiddenElements: true } as const;
  const TWIN = 'nyx-tab-opening-twin';
  const HEIGHT = 852;

  afterEach(() => {
    act(() => endHandover());
    mockBarEdge.mockReturnValue(null);
  });

  // The seat the film lands on is read against the style the bar really renders.
  it.each([
    [320, null], [375, null], [393, null], [440, null], [669, null], [466, 'trailing'], [466, 'leading'],
  ] as const)('at %ipt (system bar: %s) the seat is the centre of the dot the bar draws', (width, edge) => {
    setWindowWidth(width);
    mockBarEdge.mockReturnValue(edge);
    const insets = { top: 0, bottom: 34, left: 0, right: 0 };
    const view = render(
      <SafeAreaInsetsContext.Provider value={insets}>
        <NyxTabBar {...makeProps(0)} />
      </SafeAreaInsetsContext.Provider>,
    );
    const sides = sidesFor(insets, edge);
    const seat = homeDotSeatFor({
      frame: { width, height: HEIGHT }, rail: tabRailFor(sides), column: columnFor(width, sides), safeBottom: 34, tabCount: 4,
    });
    const track = StyleSheet.flatten(view.getByTestId('nyx-tab-dot', HIDDEN).props.style);
    const bar = StyleSheet.flatten(view.getByTestId('nyx-tab-bar').props.style);
    expect(HEIGHT - seat.y).toBe(track.bottom + 2);
    if (edge === null) {
      expect(seat.x).toBe(track.left + track.width / 2);
    } else {
      const inner = bar.width - 1;
      expect(edge === 'trailing' ? width - seat.x : seat.x).toBe(inner / 2);
    }
  });

  it('the film counts the tabs the app has, and lands the dot at its size', () => {
    const { TAB_COUNT } = require('../motion/OpeningFilm');
    const { TAB_DOT_R } = require('../motion/openingMotion');
    const layout = require('fs').readFileSync(require('path').join(__dirname, '../../app/(tabs)/_layout.tsx'), 'utf8');
    expect(layout.match(/<Tabs\.Screen name=/g)).toHaveLength(TAB_COUNT);
    expect(layout.match(/<Tabs\.Screen name="(\w+)"/)[1]).toBe('index');
    const view = render(<NyxTabBar {...makeProps(0)} />);
    const dot = view.getByTestId('nyx-tab-dot', HIDDEN).children[0] as unknown as { props: { style: object } };
    expect(StyleSheet.flatten(dot.props.style)).toMatchObject({ width: 2 * TAB_DOT_R, height: 2 * TAB_DOT_R });
  });

  it('with no film the bar is as it was: the dot in full, no twin, before and after one', () => {
    const view = render(<NyxTabBar {...makeProps(0)} />);
    const before = JSON.stringify(view.toJSON());
    expect(StyleSheet.flatten(view.getByTestId('nyx-tab-dot', HIDDEN).props.style).opacity).toBe(1);
    expect(view.queryByTestId(TWIN, HIDDEN)).toBeNull();
    act(() => beginHandover());
    expect(view.getByTestId(TWIN, HIDDEN)).toBeTruthy();
    expect(StyleSheet.flatten(view.getByTestId('nyx-tab-dot', HIDDEN).props.style).opacity).toBe(0);
    act(() => endHandover());
    expect(JSON.stringify(view.toJSON())).toBe(before);
  });

  it('the twin is Home as an unfocused tab, laid out as the tab is, and says nothing', () => {
    const view = render(<NyxTabBar {...makeProps(0)} />);
    act(() => beginHandover());
    const twin = view.getByTestId(TWIN, HIDDEN);
    const style = StyleSheet.flatten(twin.props.style);
    expect(style).toMatchObject({ position: 'absolute', backgroundColor: theme.colorSurface, alignItems: 'center', justifyContent: 'center' });
    expect(twin.props.accessibilityElementsHidden).toBe(true);
    expect(twin.props.pointerEvents).toBe('none');
    const stroke = (node: any) => JSON.stringify(collect(node, 'RNSVGSvgView')[0].props.stroke);
    expect(stroke(twin)).toBe(stroke(view.getByLabelText('History')));
  });

  it('only Home, and only while you are on it, has a twin', () => {
    const view = render(<NyxTabBar {...makeProps(1)} />);
    act(() => beginHandover());
    expect(view.queryByTestId(TWIN, HIDDEN)).toBeNull();
  });

  it('the shared values rest where the app draws itself', () => {
    const read = (v: InstanceType<typeof Animated.Value>) => v.__getValue();
    expect(read(openingHandover.plus)).toBe(1);
    expect(read(openingHandover.dot)).toBe(1);
    expect(read(openingHandover.tabInk)).toBe(1);
    expect(read(openingHandover.house)).toBe(0);
  });
});

// CUL-3329 — History's tab is Record where the `record` switch is on. The title is the
// layout's (`app/(tabs)/_layout.test.tsx`); the glyph and the gesture are the bar's. Every
// suite above renders the bar with the switch off and is unchanged by it.
describe('the tab is Record where the switch is on (CUL-3329)', () => {
  const { Animated } = require('react-native');
  const { useReducedMotionStore } = require('../../store/reducedMotionStore');
  const navGlyphs = require('./navGlyphs');
  const THREAD_PATH = 'M6.5 5v14';
  let timing: jest.SpyInstance;
  let spring: jest.SpyInstance;
  const fake = () => ({ start: jest.fn(), stop: jest.fn() });
  beforeEach(() => {
    useReducedMotionStore.setState({ reduceMotion: false });
    timing = jest.spyOn(Animated, 'timing').mockImplementation(fake);
    spring = jest.spyOn(Animated, 'spring').mockImplementation(fake);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    useReducedMotionStore.setState({ reduceMotion: null });
  });

  const recordProps = (focused = 0) => {
    const props = makeProps(focused);
    props.descriptors['history-1'].options.title = 'Record';
    return { ...props, recordOpen: true };
  };

  it('draws the thread for the clock, says Record to the eye and to VoiceOver, and goes to the same route', () => {
    const props = recordProps();
    const view = render(<NyxTabBar {...props} />);
    const tab = view.getByLabelText('Record');
    expect(view.getByText('Record')).toBeTruthy();
    expect(view.queryByText('History')).toBeNull();
    expect(pathData(tab)).toContain(THREAD_PATH);
    expect(pathData(view.toJSON())).not.toContain(MINUTE_HAND_PATH);
    fireEvent.press(tab);
    expect(props.navigateToTab).toHaveBeenCalledWith('history-1');
  });

  it('changes no other tab', () => {
    const on = render(<NyxTabBar {...recordProps()} />);
    const off = render(<NyxTabBar {...makeProps()} />);
    for (const label of ['Home', 'Foods', 'Biscuit — pet profile']) {
      const drawn = pathData(on.getByLabelText(label));
      expect(drawn).toEqual(pathData(off.getByLabelText(label)));
    }
  });

  it('a tap draws the thread and drops three entries, all on the native driver', () => {
    const { getByLabelText } = render(<NyxTabBar {...recordProps()} />);
    fireEvent.press(getByLabelText('Record'));
    expect(timing).toHaveBeenCalledTimes(1);
    // The dot, and one spring per entry; never the clock's hand.
    expect(spring).toHaveBeenCalledTimes(4);
    expect(spring.mock.calls.some((c) => c[1].toValue === -360)).toBe(false);
    [...timing.mock.calls, ...spring.mock.calls].forEach((c) => expect(c[1].useNativeDriver).toBe(true));
  });

  it('Reduce Motion: a tap plays nothing and the icon stays whole', () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    const view = render(<NyxTabBar {...recordProps()} />);
    // The icon's own drawing and pose; the dot, outside the tab, jumps (rule 7).
    const icon = () => JSON.stringify(collect(view.toJSON(), 'View').find((n) => n.props?.accessibilityLabel === 'Record')?.children[0]);
    const before = icon();
    expect(before).toContain(THREAD_PATH);
    fireEvent.press(view.getByLabelText('Record'));
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
    view.rerender(<NyxTabBar {...recordProps()} />);
    expect(icon()).toBe(before);
  });

  // The differential is against the glyph's ABSENCE (C-36), never on against off.
  it('switch off: the bar is the bar with no Record glyph to draw', () => {
    const treeOf = (props: TabBarProps) => JSON.stringify(render(<NyxTabBar {...props} />).toJSON());
    const [offAbsent, off, on] = [makeProps(1), { ...makeProps(1), recordOpen: false }, recordProps(1)].map(treeOf);
    expect(off).toContain(MINUTE_HAND_PATH); // non-vacuity: the bar did draw
    jest.spyOn(navGlyphs, 'RecordGlyph').mockImplementation(() => null);
    expect(treeOf(makeProps(1))).toBe(off);
    expect(offAbsent).toBe(off);
    // The stub reaches the bar: with the switch on, it takes the icon away.
    expect(treeOf(recordProps(1))).not.toBe(on);
  });
});
