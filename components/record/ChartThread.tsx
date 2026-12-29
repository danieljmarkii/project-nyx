// The thread from the chart's marker to the list's spine (CUL-3327; docs/nyx-record-requirements.md
// §2.3): it ties the day under the marker to the day at the top of the entries.
//
// IT MOVES WITH THE MARKER AND NEVER BY ITSELF. The chart hands its marker to the native side,
// so nothing here may read it in JS: the line is a bar stretched from the spine, with a bend at
// each end that slides, all by transform. It has no easing of its own, so Reduce Motion leaves
// nothing to still. Drawn twice, once each side of the spine, one of them hidden. Close to the
// spine there is no room for two bends, so it fades there.
import { useMemo } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colorRoles, theme } from '../../constants/theme';

const HEIGHT = theme.space3;
const BEND = theme.space1;
const LINE = 1.5;
const MID = HEIGHT / 2;
/** The stroke's own half, so a bend's line stands on its place. */
const HALF = -LINE / 2;
/** Wider than any column, so the stretch never runs past its range. */
const FAR = 2000;

interface Props {
  /** The marker's place across the chart. */
  markerX: Animated.Value;
  /** Where the chart starts, and where the list's spine runs, both from the page's left edge. */
  chartX: number;
  spineX: number;
}

export function ChartThread({ markerX, chartX, spineX }: Props) {
  return (
    <View style={styles.box} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="record-thread">
      <Side markerX={markerX} chartX={chartX} spineX={spineX} side={1} />
      <Side markerX={markerX} chartX={chartX} spineX={spineX} side={-1} />
    </View>
  );
}

function Side({ markerX, chartX, spineX, side }: Props & { side: 1 | -1 }) {
  const moves = useMemo(() => {
    // How far out the marker stands on this side of the spine.
    const out = Animated.multiply(Animated.subtract(markerX, spineX - chartX), side);
    return {
      opacity: out.interpolate({ inputRange: [BEND, BEND * 2], outputRange: [0, 1], extrapolate: 'clamp' }),
      bar: out.interpolate({ inputRange: [BEND * 2, FAR], outputRange: [0, FAR - BEND * 2], extrapolate: 'clamp' }),
      bend: out.interpolate({ inputRange: [BEND * 2, FAR], outputRange: [BEND, FAR - BEND], extrapolate: 'clamp' }),
    };
  }, [markerX, chartX, spineX, side]);
  return (
    <Animated.View style={[styles.side, { left: spineX, opacity: moves.opacity }]}>
      <View style={side === -1 ? styles.mirror : null}>
        <Animated.View style={[styles.bar, { transform: [{ translateX: BEND }, { scaleX: moves.bar }] }]} />
        <Bend d={`M0 ${HEIGHT}V${MID + BEND}Q0 ${MID} ${BEND} ${MID}`} />
        <Animated.View style={[styles.slide, { transform: [{ translateX: moves.bend }] }]}>
          <Bend d={`M0 ${MID}Q${BEND} ${MID} ${BEND} ${MID - BEND}V0`} />
        </Animated.View>
      </View>
    </Animated.View>
  );
}

function Bend({ d }: { d: string }) {
  return (
    <Svg width={BEND + LINE} height={HEIGHT} viewBox={`${-LINE / 2} 0 ${BEND + LINE} ${HEIGHT}`} style={styles.bend}>
      <Path d={d} stroke={colorRoles.action.onLight} strokeWidth={LINE} fill="none" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  // Quieter than the marker's own line, and one shade where the pieces meet.
  box: { height: HEIGHT, overflow: 'hidden', opacity: 0.55 },
  side: { position: 'absolute', top: 0, width: 0, height: HEIGHT },
  mirror: { transform: [{ scaleX: -1 }] },
  slide: { position: 'absolute', top: 0, left: 0 },
  bend: { position: 'absolute', top: 0, left: 0, marginLeft: HALF },
  bar: {
    position: 'absolute',
    left: 0,
    top: MID - LINE / 2,
    width: 1,
    height: LINE,
    transformOrigin: 'left',
    backgroundColor: colorRoles.action.onLight,
  },
});
