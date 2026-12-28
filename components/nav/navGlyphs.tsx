import { Fragment, type ComponentType, useMemo } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Circle, Path } from 'react-native-svg';
import { GlyphSvg, type GlyphProps } from '../glyphs/GlyphSvg';
import { theme } from '../../constants/theme';
import { GLYPH_UNITS, TAB_GESTURE, type TabGestureValues } from '../motion/tabMotion';

// The tab-bar glyph family (CUL-599 / spec §1 DP-1), drawn on the same
// house line as the event family (components/event/eventGlyphs.tsx) through the
// shared GlyphSvg wrapper — the bar joins the icon language the event glyphs are
// moving to rather than starting a second one.
//
// The paths are VERBATIM from the design authority: app-polish mock round 1 §01
// option B, unchanged through round 2 §01's converged frame (Record's are its own mock's,
// CUL-3329, named at the glyph). Do not redraw them
// here — a change to the drawing is a mock round, not an edit.
//
// There is no Pet glyph: D1 ruled the Pet tab IS the pet (PetAvatar + the pet's
// name), so round 1's fourth glyph — the option-B paw — was never built.
//
// THE LAYERS (CUL-2254). Each glyph answers a tap that chooses its tab
// (`components/motion/tabMotion.ts`), so a part that moves alone is drawn in its own
// `GlyphSvg`, stacked exactly over the rest in the same box: the clock's minute hand
// over its face and hour hand, the bowl over its mat. Same viewBox, same size, same
// line, so at rest the stack is the one drawing it was. The clock's single hand path
// became two (`M12 8v4` and `M12 12l2.5 2`, the split the motion mock draws): round
// caps meeting at the centre cover what the round join covered. Without `motion` a
// glyph is one `GlyphSvg`, as it always was.

/** A tab glyph: the icon-kit trio, plus the tab bar's gesture values when it moves. */
export type NavGlyphProps = GlyphProps & { motion?: NavGlyphMotion };
/** The house's two scales are only read here, so the opening may derive them from its own
 *  clock (`openingHouse`). */
export type NavGlyphMotion = Omit<TabGestureValues, 'houseX' | 'houseY'> &
  Record<'houseX' | 'houseY', Animated.Value | Animated.AnimatedInterpolation<number>>;
export type NavGlyph = ComponentType<NavGlyphProps>;

/** One viewBox unit in points at this size. */
const unitPt = (size: number | undefined) => (size ?? GLYPH_UNITS) / GLYPH_UNITS;
const boxOf = (size: number | undefined) => {
  const side = size ?? GLYPH_UNITS;
  return { width: side, height: side };
};

// Home — the house. Pitched roof, flat eaves, a door.
// It settles about its base (the motion's `houseOrigin`).
export function HomeGlyph({ motion, ...props }: NavGlyphProps) {
  const house = (
    <GlyphSvg {...props}>
      <Path d="M4 11 12 4l8 7v9h-5v-5h-6v5H4z" />
    </GlyphSvg>
  );
  if (!motion) return house;
  return (
    <Animated.View
      style={[
        boxOf(props.size),
        styles.house,
        { transform: [{ scaleX: motion.houseX }, { scaleY: motion.houseY }] },
      ]}
    >
      {house}
    </Animated.View>
  );
}

// History — the clock. The record read backwards in time; pairs with the History
// tab's own time-ordered list.
// The minute hand runs back an hour about the centre; the face and the hour hand hold.
export function HistoryGlyph({ motion, ...props }: NavGlyphProps) {
  const face = <Circle cx={12} cy={12} r={8} />;
  const minuteHand = <Path d="M12 8v4" />;
  const hourHand = <Path d="M12 12l2.5 2" />;
  if (!motion) {
    return (
      <GlyphSvg {...props}>
        {face}
        {minuteHand}
        {hourHand}
      </GlyphSvg>
    );
  }
  const rotate = motion.minuteDeg.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '1deg'] });
  return (
    <View style={boxOf(props.size)}>
      <GlyphSvg {...props}>
        {face}
        {hourHand}
      </GlyphSvg>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
        <GlyphSvg {...props}>{minuteHand}</GlyphSvg>
      </Animated.View>
    </View>
  );
}

// Record — the thread and three entries on it: History's tab where the `record` switch is on
// (CUL-3329). The paths are VERBATIM from docs/culprit-record-mockups.html (`GLYPH.thread`,
// ratified round 2, PM 2026-12-22). The beads are filled in the tab's tint, with no stroke.
// The thread draws down from its top; each entry, bead and line together, drops onto it.
const RECORD_ENTRIES = [
  { value: 'entry1', beadY: 6, line: 'M11.5 6H19' },
  { value: 'entry2', beadY: 12, line: 'M11.5 12h5' },
  { value: 'entry3', beadY: 18, line: 'M11.5 18H19' },
] as const;

export function RecordGlyph({ motion, ...props }: NavGlyphProps) {
  const ink = props.color ?? theme.colorTextSecondary;
  const thread = <Path d="M6.5 5v14" />;
  const entries = RECORD_ENTRIES.map(({ value, beadY, line }) => ({
    value,
    marks: (
      <Fragment key={value}>
        <Circle cx={6.5} cy={beadY} r={1.9} fill={ink} stroke="none" />
        <Path d={line} />
      </Fragment>
    ),
  }));
  if (!motion) {
    return (
      <GlyphSvg {...props}>
        {thread}
        {entries.map((entry) => entry.marks)}
      </GlyphSvg>
    );
  }
  const dropPt = TAB_GESTURE.entryFromUnits * unitPt(props.size);
  return (
    <View style={boxOf(props.size)}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.thread, { transform: [{ scaleY: motion.threadY }] }]}>
        <GlyphSvg {...props}>{thread}</GlyphSvg>
      </Animated.View>
      {entries.map(({ value, marks }) => (
        <Animated.View
          key={value}
          style={[
            StyleSheet.absoluteFill,
            {
              // The drop runs past its place and settles; the ink stops at full.
              opacity: motion[value].interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
              transform: [
                { translateY: motion[value].interpolate({ inputRange: [0, 1], outputRange: [dropPt, 0] }) },
              ],
            },
          ]}
        >
          <GlyphSvg {...props}>{marks}</GlyphSvg>
        </Animated.View>
      ))}
    </View>
  );
}

// Foods — the bowl. The mock's SHAPE holds (a straight rim over a half-round body);
// its second path did not, and this is the one place the verbatim rule above is
// knowingly set aside — because the defect is in the drawing's geometry, not its
// intent. The mock put the base line at y=20 against a bowl whose bottom reaches
// y=21: the rim spans 16pt, so `a8 8` is a semicircle and the body descends a full
// 8pt. At the bar's 22pt that line therefore crosses the bowl's INTERIOR and reads
// as a fill level rather than the base it is meant to be.
//
// Re-centred instead: rim 7.5, body bottom 15.5, line clear of it at 17.5, where it
// reads as the mat the bowl stands on. Found by the parallel CUL-599 session
// (PR #701) and ported here verbatim — it is the same correction, and two glyph
// families diverging on the same mark is exactly what the shared wrapper prevents.
// A build draft the Designer confirms at 22pt on device, the standing the
// loose-stool ripple already ships under (B-745).
//
// It is set down: the bowl lifts and lands, and the mat spreads about its own line as it
// does (the motion's `matOrigin`).
export function FoodsGlyph({ motion, ...props }: NavGlyphProps) {
  const bowl = <Path d="M4 7.5h16a8 8 0 0 1-16 0Z" />;
  const mat = <Path d="M8.5 17.5h7" />;
  const bowlUnits = motion?.bowlUnits;
  const unit = unitPt(props.size);
  const lift = useMemo(() => (bowlUnits ? Animated.multiply(bowlUnits, unit) : null), [bowlUnits, unit]);
  if (!motion || !lift) {
    return (
      <GlyphSvg {...props}>
        {bowl}
        {mat}
      </GlyphSvg>
    );
  }
  return (
    <View style={boxOf(props.size)}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.mat, { transform: [{ scaleX: motion.matX }] }]}>
        <GlyphSvg {...props}>{mat}</GlyphSvg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateY: lift }] }]}>
        <GlyphSvg {...props}>{bowl}</GlyphSvg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  house: { transformOrigin: TAB_GESTURE.houseOrigin },
  thread: { transformOrigin: TAB_GESTURE.threadOrigin },
  mat: { transformOrigin: TAB_GESTURE.matOrigin },
});
