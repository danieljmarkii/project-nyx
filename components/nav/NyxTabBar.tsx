import { useMemo } from 'react';
import { Animated, View, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import {
  TAB_RAIL_WIDTH, useColumn, useSafeBottom, useTabRail, type Gutters, type TabRailGeometry,
} from '../../hooks/useLayoutClass';
import { fabBottomFor, FAB_DISC } from '../../lib/fanBudget';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { PetAvatar } from '../pet/PetAvatar';
import { usePetStore } from '../../store/petStore';
import { useAppActive } from '../../hooks/useAppActive';
import { useTabDot, useTabGestures, type TabGesture } from '../motion/tabMotion';
import { openingHandover, openingHouse, openingTabGrey, useOpeningPlaying } from '../motion/openingHandover';
import { HomeGlyph, HistoryGlyph, RecordGlyph, FoodsGlyph, type NavGlyph } from './navGlyphs';
import {
  petTabAccessibilityLabel,
  resolvePetTabLabel,
  tabLabelBudget,
  TAB_LABEL_SIDE_PADDING,
} from '../../lib/petTabLabel';

// The tab bar (CUL-599; app-polish spec §1 DP-1, rulings D1 + D2).
//
// It replaced four grey words — text-as-icon, chosen by the original comment to
// dodge a clipping issue in the default Expo tab container, with a colour swap as
// the only active state. That is the most-seen chrome in the app, so the ruling gave
// it a face: house-line glyphs + labels, and the Pet tab IS the pet — their avatar
// and their name, which in a multi-pet household also answers Sam's "whose data am
// I looking at" for free, in the chrome, at all times.
//
// Owning the whole bar (rather than configuring Expo's) is inherited, not new: the
// clipping constraint that forced it still holds. What is new is that the bar lives
// here instead of inside app/(tabs)/_layout.tsx, so the ladder's rungs and the a11y
// contract are pinned by tests rather than by whoever last looked at a phone.
//
// No flag: chrome replaced outright (spec §8 — the beta two-gate ceremony is for
// features with a server cost or a reversible surface, not for the nav bar).

/**
 * The structural shape of what expo-router hands a custom `tabBar`. Declared here
 * rather than imported from react-navigation so this file renders in a test with a
 * plain object — the alternative is a navigation container per assertion.
 */
export interface TabBarProps {
  state: {
    routes: { key: string; name: string }[];
    index: number;
  };
  descriptors: Record<
    string,
    {
      options: { title?: string; tabBarAccessibilityLabel?: string };
    }
  >;
  // expo-router 58 hands a bar the tab view's emitter and a by-key navigate, not the
  // navigator prop (CUL-2236): the layout passes its props through uncast, so tsc
  // holds this shape to the router's.
  emitter: {
    emit: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => {
      defaultPrevented: boolean;
    };
  };
  navigateToTab: (routeKey: string) => void;
  /** Whether History's tab is Record (the `record` switch, CUL-3329). The layout reads the
   *  switch once and sets the title by it too, so the word and the icon agree. */
  recordOpen?: boolean;
}

/**
 * Route → glyph. The Pet tab is deliberately absent: it renders the pet, not a
 * glyph, so `undefined` here is the signal to take the avatar branch rather than a
 * gap to fill. A route with no entry falls back to label-only — a new tab should
 * look unfinished, never crash the bar.
 */
const ROUTE_GLYPHS: Record<string, NavGlyph> = {
  index: HomeGlyph,
  history: HistoryGlyph,
  foods: FoodsGlyph,
};

/** The route whose label is the pet's name (spec §1: "Pet tab = PetAvatar mini"). */
export const PET_ROUTE_NAME = 'profile';

/** The tab that is Record where the `record` switch is on: same route (Record spec T-2). */
const HISTORY_ROUTE_NAME = 'history';

/** Home, the tab the opening lands on. */
const HOME_ROUTE_NAME = 'index';

/** Route → the gesture its glyph answers a tap with (CUL-2254). A route with none plays
 *  nothing: the dot still travels. */
const ROUTE_GESTURES: Record<string, TabGesture> = {
  index: 'home',
  history: 'history',
  foods: 'foods',
  [PET_ROUTE_NAME]: 'pet',
};

// The icon slot is a fixed height that BOTH branches centre inside, so the glyph
// tabs and the avatar tab put their labels on the same baseline. The avatar's ring
// sits round it inside a slot-sized box (RN has no outset shadow), which is why the
// avatar is the slot minus two ring widths: ringed and unringed occupy exactly the
// same space, and the bar cannot shift as you navigate.
//
// The ring was a border; it is an SVG stroke since CUL-2254, so it can draw itself in
// from twelve o'clock. Centred on the box, its radius half a ring width in from the
// edge, a ring width wide: exactly the band the border painted (radius 11 to 13).
const ICON_SLOT = 26;
const GLYPH_SIZE = 22;
const RING_WIDTH = 2;
const AVATAR_SIZE = ICON_SLOT - RING_WIDTH * 2;
const RING_CENTRE = ICON_SLOT / 2;
const RING_RADIUS = RING_CENTRE - RING_WIDTH / 2;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// The 4pt teal dot under the active tab. Each tab still lays out a clear slot of the
// dot's size (the no-shift reasoning as the ring: the column's height never depends on
// focus), and the bar draws ONE dot over the slots that travels between them (CUL-2253,
// `components/motion/tabMotion.ts`).
const TICK_SIZE = theme.space0_5;

// An explicit label leading, not RN's font-derived default. Load-bearing for the
// ladder: the pet tab's label changes SIZE between rungs, and a size-derived line
// box would change the row's height with it, walking the tick up and down as you
// switch pets. Fixed leading makes every rung the same height.
const LABEL_LINE_HEIGHT = 14;
const GLYPH_LABEL_GAP = 3;
const LABEL_TICK_GAP = 2;

// Derived, not asserted: the bar must be tall enough to hold what it draws, and a
// stated total is a number that goes stale the first time a part moves. The bar it
// replaces held 46pt of content (one 13pt label); this holds 49, so the bar grew —
// the bottom padding is untouched, being the home-indicator allowance, not content.
const TAB_CONTENT_HEIGHT =
  ICON_SLOT + GLYPH_LABEL_GAP + LABEL_LINE_HEIGHT + LABEL_TICK_GAP + TICK_SIZE;
const TAB_TOP_PAD = theme.space1;
const TAB_BOTTOM_PAD = Platform.OS === 'ios' ? theme.space3 : theme.space1;

/**
 * The bar's total height, INCLUDING the home-indicator allowance.
 *
 * Exported because three surfaces have to clear this bar — the meal and medication
 * completion cards and the Snackbar — and each of them used to carry its own
 * `Platform.OS === 'ios' ? 80 : 60`, commented "tab bar height from
 * app/(tabs)/_layout.tsx". That was already a copy of a copy; changing the bar here
 * made all three silently wrong at once, which is the same staleness the derivation
 * above exists to prevent, one file out. One definition, four consumers.
 */
export const TAB_HEIGHT = TAB_CONTENT_HEIGHT + TAB_TOP_PAD + TAB_BOTTOM_PAD;

// The rail (CUL-2242, re-seated by CUL-2703). Each tab is the bottom bar's tab turned on
// its side: the same slot, label and tick, in a box with the bar's own top and bottom
// padding, so a tab reads the same whichever edge it stands on.
//
// The rail IS the strip iOS stands its own bars in, so the top of it is the system's: the
// camera, the clock and the battery, and a Live Activity growing down from the camera.
// iOS reports no line where its part ends (the top inset is 0 there), so the tabs stand
// at the rail's FOOT, above the +, which is where Apple's own tab bar stays in the strip.
// The room between is the system's to grow into.
export const RAIL_TAB_HEIGHT = TAB_CONTENT_HEIGHT + TAB_TOP_PAD * 2;
const RAIL_PLUS_GAP = theme.space2;
/** The rail's one border, on the edge that faces the content. */
const RAIL_DIVIDER = 1;

/** The rail's foot: the +'s seat (`fabBottomFor`), its disc, and the gap the tabs keep above it. */
export function railFootFor(safeBottom: number): number {
  return fabBottomFor(true, safeBottom) + FAB_DISC + RAIL_PLUS_GAP;
}

/** The rail's dot track, from its foot: the first tab's tick slot. */
function railDotBottomFor(safeBottom: number, tabCount: number): number {
  return railFootFor(safeBottom) + TAB_TOP_PAD + (tabCount - 1) * RAIL_TAB_HEIGHT;
}

/**
 * The centre of the dot under the FIRST tab, Home, in window points (CUL-3345): where the
 * opening drops its own. The same numbers the bar's dot is styled from, so the two cannot
 * part; `NyxTabBar.test.tsx` reads the rendered style against it.
 */
export function homeDotSeatFor(args: {
  frame: { width: number; height: number };
  rail: TabRailGeometry | null;
  column: { width: number; gutters: Gutters };
  safeBottom: number;
  tabCount: number;
}): { x: number; y: number } {
  const { frame, rail, column, safeBottom, tabCount } = args;
  if (rail) {
    // Centred between the rail's outer edge and its one-sided divider.
    const fromEdge = (rail.width - RAIL_DIVIDER) / 2;
    return {
      x: rail.edge === 'left' ? fromEdge : frame.width - fromEdge,
      y: frame.height - railDotBottomFor(safeBottom, tabCount) - TICK_SIZE / 2,
    };
  }
  return {
    x: column.gutters.left + column.width / Math.max(tabCount, 1) / 2,
    y: frame.height - TAB_BOTTOM_PAD - TICK_SIZE / 2,
  };
}

export function NyxTabBar({ state, descriptors, emitter, navigateToTab, recordOpen = false }: TabBarProps) {
  // Subscribed, not read once: switching pets must re-title the tab, and the
  // selector keeps that to the two fields the bar actually draws.
  const petName = usePetStore((s) => s.activePet?.name ?? null);
  const petPhotoPath = usePetStore((s) => s.activePet?.photo_path ?? null);

  // The ladder is a function of the tab's width, and the tab's width is the column
  // split between the routes — so it re-resolves on rotation and on a foldable,
  // rather than baking in the width the app happened to launch at. Where the bar is a
  // rail (CUL-2242) every tab is one rail tab wide, so the ladder fits the name to that.
  // The bottom bar spans the window and holds its tabs to the column (CUL-2703).
  const { width, gutters } = useColumn();
  const rail = useTabRail();
  const safeBottom = useSafeBottom();
  const held = gutters.left > 0 || gutters.right > 0;
  const labelBudget = rail
    ? tabLabelBudget(TAB_RAIL_WIDTH, 1)
    : tabLabelBudget(width, state.routes.length);
  const petLabel = resolvePetTabLabel(petName, labelBudget);

  // One tab's length along the bar: the rail stacks fixed boxes, the bottom row splits
  // the column (the bar's padding is the column's gutters, so its inner width IS it).
  const tabCount = state.routes.length;
  const stepPt = rail ? RAIL_TAB_HEIGHT : width / Math.max(tabCount, 1);
  const appActive = useAppActive();
  const dot = useTabDot({ index: state.index, stepPt, appActive });
  const gestures = useTabGestures({ index: state.index, appActive });
  const openingPlaying = useOpeningPlaying();
  // While the opening plays, the Home icon answers the dot's landing with its own squash.
  const openingMotion = useMemo(() => ({ ...gestures.values, ...openingHouse }), [gestures.values]);
  const ringOffset = useMemo(
    () => Animated.multiply(gestures.values.ringUndrawn, RING_LENGTH),
    [gestures.values],
  );

  return (
    <View
      testID="nyx-tab-bar"
      style={
        rail
          ? [
              styles.rail,
              rail.edge === 'left' ? styles.railOnLeft : styles.railOnRight,
              { width: rail.width, paddingBottom: railFootFor(safeBottom) },
            ]
          : [styles.tabBar, held && { paddingLeft: gutters.left, paddingRight: gutters.right }]
      }
    >
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const isFocused = state.index === index;
        const isPetTab = route.name === PET_ROUTE_NAME;
        const isRecordTab = recordOpen && route.name === HISTORY_ROUTE_NAME;
        const Icon = isRecordTab ? RecordGlyph : ROUTE_GLYPHS[route.name];
        const gesture = isRecordTab ? 'record' : ROUTE_GESTURES[route.name];
        const inOpening = openingPlaying && isFocused && route.name === HOME_ROUTE_NAME;
        const tint = isFocused ? theme.colorNeutralDark : theme.colorTextTertiary;

        // The pet tab's label is the pet; every other tab keeps its route title.
        // A pet tab with no pet loaded yet still renders its configured title
        // ("Pet"), so the bar is never mid-boot with a blank slot.
        const label = isPetTab ? petLabel.text : options.title ?? route.name;
        const labelSize = isPetTab ? petLabel.fontSize : theme.textXS;

        // The full name rides the a11y label at EVERY rung — the half of the
        // ladder that makes falling back to "Pet" acceptable. VoiceOver never says
        // "Pet" when the pet is Schrodingers Cat.
        const accessibilityLabel = isPetTab
          ? petTabAccessibilityLabel(petName)
          : options.tabBarAccessibilityLabel ?? label;

        return (
          <TouchableOpacity
            key={route.key}
            style={[styles.tab, rail ? styles.railTab : styles.barTab]}
            onPress={() => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!isFocused && !event.defaultPrevented) {
                // The tap is the trigger, never the index change (mock §03 rule 1).
                dot.travel(index);
                gestures.play(index, gesture);
                navigateToTab(route.key);
              }
            }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityState={{ selected: isFocused }}
            accessibilityLabel={accessibilityLabel}
          >
            <View style={styles.iconSlot}>
              {isPetTab ? (
                <View style={styles.avatarRing}>
                  <Animated.View style={{ transform: [{ scale: gestures.values.avatarScale }] }}>
                    <PetAvatar name={petName ?? label} photoPath={petPhotoPath} size={AVATAR_SIZE} />
                  </Animated.View>
                  {/* Mounted in both states, so a tap's draw starts from twelve o'clock
                      even when focus lands a few frames after it; unfocused, it is not
                      painted. */}
                  <Svg
                      testID="nyx-tab-ring"
                      style={StyleSheet.absoluteFill}
                      width={ICON_SLOT}
                      height={ICON_SLOT}
                      viewBox={`0 0 ${ICON_SLOT} ${ICON_SLOT}`}
                    >
                      <AnimatedCircle
                        cx={RING_CENTRE}
                        cy={RING_CENTRE}
                        r={RING_RADIUS}
                        fill="none"
                        stroke={colorRoles.selected.edge}
                        strokeOpacity={isFocused ? 1 : 0}
                        strokeWidth={RING_WIDTH}
                        strokeDasharray={[RING_LENGTH, RING_LENGTH]}
                        strokeDashoffset={ringOffset}
                        // From twelve o'clock: a circle's stroke starts at three.
                        transform={`rotate(-90 ${RING_CENTRE} ${RING_CENTRE})`}
                      />
                  </Svg>
                </View>
              ) : (
                Icon && <Icon size={GLYPH_SIZE} color={tint} strokeWidth={1.75} motion={inOpening ? openingMotion : gestures.values} />
              )}
            </View>
            <ThemedText
              style={[
                styles.tabLabel,
                { fontSize: labelSize, color: tint },
                isFocused && styles.tabLabelActive,
              ]}
              // Belt and braces to the ladder: the ladder is what KEEPS a name
              // whole, and this is what guarantees a mis-estimate can only cost a
              // tail, never a second line that pushes the tick out of the bar.
              numberOfLines={1}
              // Spec §1: tab labels stay fixed-size under Dynamic Type — the
              // platform tab-bar convention, and the assumption the ladder rests
              // on (it measures against a known font size; a scaled label would
              // overflow the tab the ladder just fitted it to). The pet's name is
              // reachable at full size on the Pet tab and in the switcher sheet,
              // and VoiceOver speaks it from the label above at any setting.
              allowFontScaling={false}
            >
              {label}
            </ThemedText>
            <View style={styles.tickSlot} />
            {/* The opening (CUL-3345): this tab as it looks when you are not on it, over
                the inked one, fading as the dot lands. Mounted only while a film plays, and
                laid out as the tab is, so nothing under it moves. */}
            {inOpening && Icon && (
              <Animated.View
                testID="nyx-tab-opening-twin"
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[StyleSheet.absoluteFill, styles.tab, styles.openingTwin, { opacity: openingTabGrey }]}
              >
                <View style={styles.iconSlot}>
                  <Icon size={GLYPH_SIZE} color={theme.colorTextTertiary} strokeWidth={1.75} motion={openingMotion} />
                </View>
                <ThemedText
                  style={[styles.tabLabel, { fontSize: labelSize, color: theme.colorTextTertiary }]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  {label}
                </ThemedText>
                <View style={styles.tickSlot} />
              </Animated.View>
            )}
          </TouchableOpacity>
        );
      })}
      <Animated.View
        testID="nyx-tab-dot"
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={
          rail
            ? [
                styles.dotTrackRail,
                {
                  bottom: railDotBottomFor(safeBottom, tabCount),
                  opacity: openingHandover.dot,
                  transform: [{ translateY: dot.offset }],
                },
              ]
            : [
                styles.dotTrackBar,
                {
                  left: held ? gutters.left : 0,
                  width: stepPt,
                  opacity: openingHandover.dot,
                  transform: [{ translateX: dot.offset }],
                },
              ]
        }
      >
        <View style={styles.dot} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: 'row',
    backgroundColor: theme.colorSurface,
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    height: TAB_HEIGHT,
    paddingBottom: TAB_BOTTOM_PAD,
    paddingTop: TAB_TOP_PAD,
  },
  // Down the system's strip, the tabs at its foot and the + beneath them (the FAB places
  // itself there). The divider stands on the edge that faces the content.
  rail: {
    flexDirection: 'column',
    justifyContent: 'flex-end',
    alignItems: 'center',
    backgroundColor: theme.colorSurface,
    borderColor: theme.colorBorder,
  },
  railOnRight: {
    borderLeftWidth: RAIL_DIVIDER,
  },
  railOnLeft: {
    borderRightWidth: RAIL_DIVIDER,
  },
  // A fixed box, never `flex: 0`: react-native-web spells that with a zero basis, which
  // beats the height and lays every tab out zero tall.
  railTab: {
    width: TAB_RAIL_WIDTH,
    height: RAIL_TAB_HEIGHT,
  },
  barTab: {
    flex: 1,
  },
  tab: {
    alignItems: 'center',
    justifyContent: 'center',
    // The same 6pt the ladder's budget subtracts. It was missing here while the
    // budget assumed it, which meant the arithmetic was protected by a padding that
    // did not exist — two errors pointing opposite ways, not a working system. The
    // touchable still spans the full tab, so the 44pt tap floor is untouched.
    paddingHorizontal: TAB_LABEL_SIDE_PADDING,
  },
  iconSlot: {
    height: ICON_SLOT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The ring's box: slot-sized in every state, so the avatar does not jump a pixel when
  // the tab takes focus. The ring is drawn over it only while the tab is focused.
  avatarRing: {
    width: ICON_SLOT,
    height: ICON_SLOT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontWeight: theme.weightMedium,
    lineHeight: LABEL_LINE_HEIGHT,
    letterSpacing: theme.trackingWide,
    marginTop: GLYPH_LABEL_GAP,
  },
  openingTwin: {
    backgroundColor: theme.colorSurface,
  },
  tabLabelActive: {
    fontWeight: theme.weightSemibold,
  },
  tickSlot: {
    width: TICK_SIZE,
    height: TICK_SIZE,
    marginTop: LABEL_TICK_GAP,
  },
  // The dot's track: one tab long, at the slots' line, from the first tab. The bar's sits
  // on the bottom padding; the rail's spans the strip's width, so it centres as the tabs do.
  dotTrackBar: {
    position: 'absolute',
    bottom: TAB_BOTTOM_PAD,
    alignItems: 'center',
  },
  dotTrackRail: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  dot: {
    width: TICK_SIZE,
    height: TICK_SIZE,
    borderRadius: theme.radiusFull,
    backgroundColor: colorRoles.selected.ink,
  },
});
