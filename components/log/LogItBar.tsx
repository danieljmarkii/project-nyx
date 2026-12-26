import { useState } from 'react';
import { Animated, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { PressSettle } from '../ui/PressSettle';
import { CompletionMark } from '../ui/CompletionMark';
import { WhorlSpinner } from '../brand/WhorlSpinner';
import { LOG_IT_MOTION, useLogItMorph } from '../motion/completionMotion';
import { useReducedMotion } from '../../hooks/useReducedMotion';

// The log sheet's save bar: a live sentence that IS the save, and the dark *Log it* on it
// that closes into the check once the write has landed. Lifted whole out of
// `SimpleEventConfirm` when the weight stage became its second user (CUL-3352; C-30), so
// Vomit and Weight cannot come to answer a save in two different ways.
//
// It draws state and owns none of it. The caller says when the write is in flight, when it
// COMMITTED (never on the tap: no check is ever drawn for a log that did not save) and when
// Undo took it back.

interface Props {
  /** What will be written, or what was: the caller freezes it at the commit. */
  text: string;
  onPress: () => void;
  submitting: boolean;
  committed: boolean;
  removed: boolean;
  /** A celebrate beat's gold (`commitToneOf`). A symptom, an Other or a weight never. */
  celebrate: boolean;
  /** There is nothing to save yet. `text` then says what is missing, and is the whole
   *  label, so "dimmed" is heard with its reason (C-7). */
  unready?: boolean;
}

export function LogItBar({ text, onPress, submitting, committed, removed, celebrate, unready = false }: Props) {
  const reducedMotion = useReducedMotion();
  const [pillWidth, setPillWidth] = useState(0);
  const morph = useLogItMorph({
    committed,
    reduced: reducedMotion,
    celebrate,
    pillWidth,
  });

  // Summary pill — the save. A live sentence in the confirm register; the one
  // dark mark on the surface (the FAB's echo) is the commit. What it reads is
  // exactly what gets written.
  // CUL-3162: it settles under the finger (PressSettle, PR-01), and once the write
  // has COMMITTED the dark Log it closes into a teal circle and the check writes
  // itself. The sentence stays where it is. Committed, the pill leaves the
  // accessibility tree: the beat under it announces the sentence and the pet as
  // one node, and Undo is the first control.
  return (
    <PressSettle
      style={[styles.summaryPill, unready && styles.summaryUnready, removed && styles.summaryRemoved]}
      onPress={onPress}
      activeOpacity={0.85}
      disabled={submitting || committed || unready}
      settle={!committed && !unready}
      accessibilityRole="button"
      accessibilityLabel={unready ? text : `Log it — ${text}`}
      accessibilityElementsHidden={committed}
      importantForAccessibility={committed ? 'no-hide-descendants' : 'auto'}
      testID="confirm-log-it"
    >
      <ThemedText style={[styles.summaryText, unready && styles.summaryTextUnready]} numberOfLines={2}>{text}</ThemedText>
      <View
        style={[styles.logItPill, unready && styles.logItPillUnready, committed && styles.logItPillCommitted]}
        onLayout={(e: LayoutChangeEvent) => {
          // The width the close starts from: measured, never typed. Frozen once the
          // close has begun, so the in-flow label hidden under the morph cannot move it.
          // Only the resting label's width: the spinner can lay the slot out narrower
          // mid-write, and the close draws over the label's slot, not the spinner's.
          if (!committed && !submitting) setPillWidth(e.nativeEvent.layout.width);
        }}
      >
        {committed ? (
          // The hook decides the gold (none under Reduce Motion, read at the commit).
          <LogItCheck morph={morph} celebrate={celebrate} removed={removed} />
        ) : null}
        {submitting && !committed ? (
          <WhorlSpinner size="sm" ground="day" tint={theme.colorTextOnDark} />
        ) : (
          // Committed, the label stays in flow at opacity 0 so the slot keeps its
          // width and the sentence beside it never re-wraps.
          <ThemedText style={[styles.logItText, committed && styles.committedHidden]}>Log it</ThemedText>
        )}
      </View>
    </PressSettle>
  );
}

// ── The Log it pill's check (CUL-3162, Delight PR-03) ──
//
// Drawn only while the confirm is COMMITTED (the caller's gate), so every layer here is a
// presentation of a write that already landed. Three layers, back to front: the gold
// (celebrate only, never under Reduce Motion), the closing fill (the dark pill becoming a
// teal circle), and the circle that carries `CompletionMark`, the cards' own check and pen.
// The mark's disc is the same teal as the circle, so the check is what appears.

const LOG_IT_GLOW_SIZE = 68;

// The pill's footprint as three shapes the native driver can move (completionMotion's
// note): the left cap slides onto the right one while the bar between their centres
// scales away against it.
function LogItShapes({ morph, fill }: { morph: ReturnType<typeof useLogItMorph>; fill: object }) {
  const bar = morph.width - morph.circle;
  return (
    <>
      <View style={[styles.logItCap, styles.logItCapRight, fill]} />
      <Animated.View
        style={[styles.logItBar, fill, { width: bar, transform: [{ translateX: morph.barTranslateX }, { scaleX: morph.barScaleX }] }]}
      />
      <Animated.View style={[styles.logItCap, fill, { transform: [{ translateX: morph.capTranslateX }] }]} />
    </>
  );
}
// The gold starts after a 2pt gap of the pill's ground beyond the circle (r 22 of 34),
// the cards' halo rule (`CompletionMark`): the gold never touches the disc.
const LOG_IT_GLOW_GAP = (LOG_IT_MOTION.circlePt / 2 + 2) / (LOG_IT_GLOW_SIZE / 2);
const LOG_IT_GLOW_ID = 'culprit-log-it-glow';

function LogItCheck({ morph, celebrate, removed }: {
  morph: ReturnType<typeof useLogItMorph>;
  celebrate: boolean;
  removed: boolean;
}) {
  // Removed: the check comes off. A check beside the word "Removed" is two signals.
  if (removed) return null;
  return (
    <View style={styles.logItLayers} pointerEvents="none" testID="log-it-check">
      {celebrate && morph.glowOpacity ? (
        <Animated.View style={[styles.logItGlow, { opacity: morph.glowOpacity }]} testID="log-it-glow">
          <Svg width={LOG_IT_GLOW_SIZE} height={LOG_IT_GLOW_SIZE}>
            <Defs>
              <RadialGradient id={LOG_IT_GLOW_ID} cx="50%" cy="50%" r="50%">
                <Stop offset={0} stopColor={theme.colorMomentGlow} stopOpacity={0} />
                <Stop offset={LOG_IT_GLOW_GAP} stopColor={theme.colorMomentGlow} stopOpacity={0} />
                <Stop offset={LOG_IT_GLOW_GAP + 0.01} stopColor={theme.colorMomentGlow} stopOpacity={0.34} />
                <Stop offset={1} stopColor={theme.colorMomentGlow} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={LOG_IT_GLOW_SIZE / 2} cy={LOG_IT_GLOW_SIZE / 2} r={LOG_IT_GLOW_SIZE / 2} fill={`url(#${LOG_IT_GLOW_ID})`} />
          </Svg>
        </Animated.View>
      ) : null}
      {/* The close: the dark shapes, and the teal copy fading in over them. */}
      <Animated.View style={[styles.logItShapes, { width: morph.width, opacity: morph.darkOpacity }]} testID="log-it-close">
        <LogItShapes morph={morph} fill={styles.logItDark} />
      </Animated.View>
      <Animated.View style={[styles.logItShapes, { width: morph.width, opacity: morph.tealOpacity }]}>
        <LogItShapes morph={morph} fill={styles.logItTeal} />
      </Animated.View>
      <Animated.View style={[styles.logItCircle, { opacity: morph.circleOpacity }]}>
        <CompletionMark halo={false} motion={morph.mark} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // ── Summary pill (the save) ──
  // Solid action indigo with a white label (R5 of CUL-1279's round, CUL-2161): a
  // symptom save is an action, never the teal of a good fact.
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space1,
    backgroundColor: colorRoles.action.fill,
    borderWidth: 1,
    borderColor: colorRoles.action.fill,
    borderRadius: theme.radiusMedium,
    paddingLeft: theme.space2,
    paddingRight: theme.space0_5,
    paddingVertical: theme.space0_5,
    marginTop: theme.space1,
    minHeight: 52,
  },
  summaryText: {
    flex: 1,
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.labelOnFill,
  },
  logItPill: {
    backgroundColor: theme.colorNeutralDark,
    borderRadius: theme.radiusFull,
    paddingHorizontal: theme.space2,
    paddingVertical: theme.space1,
    minHeight: 40,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Nothing to save yet: the quiet ground, never the action's own colour at half strength.
  summaryUnready: {
    backgroundColor: theme.colorSurfaceSubtle,
    borderColor: theme.colorSurfaceSubtle,
  },
  summaryTextUnready: {
    color: theme.colorTextSecondary,
  },
  logItPillUnready: {
    backgroundColor: theme.colorTextTertiary,
  },
  // ── CUL-3162: the pill once the write has committed ──
  // The slot keeps its laid-out width (the label stays in flow, hidden) and gives up its
  // own fill to the moving layer, so the sentence beside it never re-wraps.
  logItPillCommitted: {
    backgroundColor: 'transparent',
  },
  committedHidden: {
    opacity: 0,
  },
  // Undo removed the row: the receipt steps back behind the beat's "Removed" line.
  summaryRemoved: {
    opacity: 0.5,
  },
  logItLayers: {
    ...StyleSheet.absoluteFill,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  // The close's footprint: the pill's own box, right-aligned, the shapes inside it.
  logItShapes: {
    position: 'absolute',
    right: 0,
    height: LOG_IT_MOTION.circlePt,
  },
  logItCap: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: LOG_IT_MOTION.circlePt,
    height: LOG_IT_MOTION.circlePt,
    borderRadius: theme.radiusFull,
  },
  logItCapRight: {
    left: undefined,
    right: 0,
  },
  logItBar: {
    position: 'absolute',
    left: LOG_IT_MOTION.circlePt / 2,
    top: 0,
    height: LOG_IT_MOTION.circlePt,
  },
  logItDark: {
    backgroundColor: theme.colorNeutralDark,
  },
  logItTeal: {
    backgroundColor: colorRoles.positive.glyphOnLight,
  },
  logItCircle: {
    width: LOG_IT_MOTION.circlePt,
    height: LOG_IT_MOTION.circlePt,
    borderRadius: theme.radiusFull,
    backgroundColor: colorRoles.positive.glyphOnLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Centred on the circle at the slot's right edge; it paints past the slot, unclipped.
  logItGlow: {
    position: 'absolute',
    right: (LOG_IT_MOTION.circlePt - LOG_IT_GLOW_SIZE) / 2,
    width: LOG_IT_GLOW_SIZE,
    height: LOG_IT_GLOW_SIZE,
  },
  logItText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextOnDark,
  },
});
