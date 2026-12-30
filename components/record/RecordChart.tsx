import { memo, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { Animated, PanResponder, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import Svg, { Circle as SvgCircle, Defs, Line, Path, Pattern, Rect } from 'react-native-svg';
import { colorRoles, shadows, theme } from '../../constants/theme';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import {
  MARKER_LINE,
  PIN_R,
  PIN_Y,
  PLOT_FOOT,
  PLOT_TOP,
  chartSpokenOf,
  dayAtOffset,
  offsetAtX,
  offsetOf,
  panFor,
  pinAt,
  recordChartLayoutOf,
  weekEndFrom,
  xOfOffset,
  type Bar,
  type ChapterLayer,
  type ChartLabel,
  type Circle,
  type RecordChartInput,
  type RecordChartLayout,
} from '../../lib/recordChart';
import { PRESS_IN_SPRING, PRESS_OUT_SPRING } from '../motion/pressMotion';
import { ThemedText } from '../ui/ThemedText';

// RecordChart: the one chart on Record, in every view (CUL-3326; docs/nyx-record-requirements.md
// §2.2, §2.3; the drawing is docs/culprit-record-mockups.html round 3, and
// docs/culprit-weight-mockups.html round 1 for Weight). `lib/recordChart.ts` decides where every
// mark goes; this file draws them and moves the marker.
//
// A DRAG RENDERS NOTHING. The finger writes three native Animated values: the marker's place on
// the strip, its week, and how far the strip has slid. The chapter under the marker is lit by
// interpolating its place, so no mark is drawn twice. The day goes out through `onDay` while the
// finger moves and through `onSettle` once it lifts. The chart is memoised, so a page that keeps
// the day in its own state draws only its caption, as long as every prop it hands over (`input`, the
// callbacks, `ref`, `initialDay`) is the same from one render to the next. The finger is read on the JS thread (the app has no
// native gesture package); the moving is native.
//
// THE COUNT IS READ AT THE MARKER, not printed on every dot (R-4, R-5; the exception is recorded
// in docs/nyx-chart-standard.md §4). The page's caption says it; VoiceOver hears the same words,
// a week at a swipe.
//
// A FADED MARK IS NEVER A LOST ONE. Every chapter but the marker's draws at 40 %, under the 3:1 a
// mark needs, and moving the marker into it brings it to full (constants/theme.contrast.test.ts
// records both). The hatch and the visits never fade.
//
// THE LINE RUNS UNDER THE MARKS. It is as wide as a dose, so drawn on top it would hide the one
// given on the day it stands on. A tick also clears a gap in the line, since a note's is its colour.
//
// No haptic: a drag crosses weeks of vomits, and a tick per week would count them.

/** How faint a chapter is while the marker is in another. */
export const CHAPTER_REST = 0.4;
/** A finger that moved less than this tapped. */
const TAP_SLOP = 3;
/** How near an edge, in weeks, the strip starts to slide, and how fast at the very edge. */
const EDGE_WEEKS = 3;
const SLIDE_PT_PER_S = 360;
const GRIP_SCALE = 1.35;
/** After the list stops moving the marker, how long before VoiceOver's value catches up. */
const REST_MS = theme.durationMedium;
const KNOB = 18;
const LABEL_BOX = 200;

export interface RecordChartHandle {
  /** The list leads: put the marker on a day. Renders nothing, calls neither callback, and is
   *  ignored while a finger is on the chart, so the two never fight. */
  moveTo: (day: string) => void;
}

interface Props {
  /** Memoise it: a new object draws the chart again. */
  input: RecordChartInput;
  width: number;
  /** Where the marker starts. Today when absent. */
  initialDay?: string;
  /** The day under the finger, each time it changes. */
  onDay?: (day: string) => void;
  /** Where a drag, a tap or a swipe landed: the list goes here. */
  onSettle?: (day: string) => void;
  /** Written with the marker's place across the chart, for the page's thread to the list. The
   *  chart hands it to the native side, so it can drive a transform or an opacity only. */
  markerX?: Animated.Value;
  /** Said under the chart: what this view holds back, and why. */
  note?: string | null;
  ref?: Ref<RecordChartHandle>;
}

export const RecordChart = memo(function RecordChart(props: Props) {
  const layout = useMemo(() => recordChartLayoutOf(props.input, props.width), [props.input, props.width]);
  // Nothing logged: the page's empty state stands here instead (§7).
  return layout === null ? null : <Chart {...props} layout={layout} />;
});

function Chart({ input, layout, initialDay, onDay, onSettle, markerX, note = null, ref }: Props & { layout: RecordChartLayout }) {
  const reducedMotion = useReducedMotion();
  const [spokenDay, setSpokenDay] = useState(() => dayAtOffset(layout, clampOffset(layout, offsetOf(layout, initialDay ?? input.today))));

  const [values] = useState(() => {
    const offset = clampOffset(layout, offsetOf(layout, initialDay ?? input.today));
    const x = xOfOffset(layout, offset);
    const pan = panFor(layout, x, layout.maxPan);
    return {
      offset,
      panAt: pan,
      x: new Animated.Value(x),
      weekX: new Animated.Value(Math.floor(offset / 7) * layout.weekW),
      pan: new Animated.Value(pan),
      grip: new Animated.Value(1),
    };
  });
  // Everything a gesture reads, fresh at the moment it reads it: the responder is made once.
  const now = useRef({ day: dayAtOffset(layout, values.offset), pan: values.panAt, layout, onDay, onSettle, markerX, reducedMotion });
  const dragging = useRef(false);
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [moves] = useState(() => {
    const slideTo = (pan: number): void => {
      now.current.pan = pan;
      values.pan.setValue(pan);
    };
    const place = (offset: number): void => {
      const { layout: l } = now.current;
      now.current.day = dayAtOffset(l, offset);
      values.x.setValue(xOfOffset(l, offset));
      values.weekX.setValue(Math.floor(offset / 7) * l.weekW);
      now.current.markerX?.setValue(xOfOffset(l, offset) - now.current.pan);
    };
    /** Place it, sliding the strip when it would stand at an edge. */
    const goTo = (offset: number): void => {
      const { layout: l, pan } = now.current;
      slideTo(panFor(l, xOfOffset(l, offset), pan));
      place(offset);
    };
    return { slideTo, place, goTo };
  });

  // The page can hand over a new callback without the marker moving.
  useLayoutEffect(() => {
    Object.assign(now.current, { onDay, onSettle, markerX, reducedMotion });
  }, [onDay, onSettle, markerX, reducedMotion]);

  // A new view keeps the day and the window. A new width or an earlier first entry keeps the same
  // weeks on screen, and under a finger the strip never jumps. A day the record no longer holds
  // moves to one it does, and the page and VoiceOver are told.
  useLayoutEffect(() => {
    const { layout: was, day, pan } = now.current;
    now.current.layout = layout;
    const same = ((pan / was.weekW) + offsetOf(layout, was.firstDay) / 7) * layout.weekW;
    moves.slideTo(Math.max(0, Math.min(layout.maxPan, same)));
    const offset = clampOffset(layout, offsetOf(layout, day));
    if (dragging.current) moves.place(offset);
    else moves.goTo(offset);
    if (now.current.day === day) return;
    setSpokenDay(now.current.day);
    now.current.onDay?.(now.current.day);
  }, [layout, moves]);

  // Hand the values to the native side before the first touch: a value the JS side still owns
  // moves its view by rendering it.
  useEffect(() => {
    const { x, weekX, pan, grip } = values;
    Animated.parallel(
      ([[x, xOfOffset(now.current.layout, offsetOf(now.current.layout, now.current.day))],
        [weekX, Math.floor(offsetOf(now.current.layout, now.current.day) / 7) * now.current.layout.weekW],
        [pan, now.current.pan],
        [grip, 1],
        ...(markerX ? [[markerX, xOfOffset(now.current.layout, offsetOf(now.current.layout, now.current.day)) - now.current.pan] as const] : [])] as const).map(([value, toValue]) => Animated.timing(value, { toValue, duration: 0, useNativeDriver: true })),
    ).start();
  }, [values, markerX]);

  const [gesture] = useState(() => {
    let finger = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;
    let frame: number | null = null;
    let frameAt = 0;

    const report = (offset: number): void => {
      const day = dayAtOffset(now.current.layout, offset);
      if (day === now.current.day) return;
      moves.place(offset);
      now.current.onDay?.(day);
    };
    const follow = (): void => {
      const { layout: l, pan } = now.current;
      // The day under the finger, held inside the window: the finger can leave the chart.
      const x = Math.max(0, Math.min(l.width - 0.01, finger));
      report(offsetAtX(l, x + pan));
    };
    const stopSliding = (): void => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };
    /** How hard the finger leans on an edge: -1 at the left one, 1 at the right, 0 between. */
    const lean = (): number => {
      const { layout: l, pan } = now.current;
      const zone = EDGE_WEEKS * l.weekW;
      if (finger < zone && pan > 0) return -Math.min(1, (zone - finger) / zone);
      if (finger > l.width - zone && pan < l.maxPan) return Math.min(1, (finger - l.width + zone) / zone);
      return 0;
    };
    const slide = (at: number): void => {
      const by = lean();
      if (by === 0) {
        frame = null;
        return;
      }
      const { layout: l, pan } = now.current;
      const seconds = Math.min(0.05, Math.max(0, at - frameAt) / 1000);
      frameAt = at;
      moves.slideTo(Math.max(0, Math.min(l.maxPan, pan + by * SLIDE_PT_PER_S * seconds)));
      // The marker's day may not change while its place in the window does.
      now.current.markerX?.setValue(xOfOffset(l, offsetOf(l, now.current.day)) - now.current.pan);
      follow();
      frame = requestAnimationFrame(slide);
    };
    const startSliding = (): void => {
      if (frame !== null || lean() === 0) return;
      frame = requestAnimationFrame((at) => {
        frameAt = at;
        slide(at);
      });
    };
    const grip = (held: boolean): void => {
      if (now.current.reducedMotion) return;
      Animated.spring(values.grip, { ...(held ? PRESS_IN_SPRING : PRESS_OUT_SPRING), toValue: held ? GRIP_SCALE : 1, useNativeDriver: true }).start();
    };
    const settle = (): void => {
      setSpokenDay(now.current.day);
      now.current.onSettle?.(now.current.day);
    };
    const end = (): void => {
      stopSliding();
      dragging.current = false;
      if (moved) grip(false);
    };

    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        startX = e.nativeEvent.locationX;
        startY = e.nativeEvent.locationY;
        finger = startX;
        moved = false;
        dragging.current = true;
      },
      onPanResponderMove: (_, g) => {
        if (!moved) {
          if (Math.abs(g.dx) <= TAP_SLOP || Math.abs(g.dx) < Math.abs(g.dy)) return;
          moved = true;
          grip(true);
        }
        finger = startX + g.dx;
        follow();
        startSliding();
      },
      // Until the finger has gone sideways a scroll around the chart may have it.
      onPanResponderTerminationRequest: () => !moved,
      // The same for Android, where this is read once, at the touch.
      onShouldBlockNativeResponder: () => false,
      onPanResponderRelease: (_, g) => {
        const { layout: l, pan, day } = now.current;
        const tapped = !moved && Math.abs(g.dy) <= TAP_SLOP;
        end();
        if (tapped) {
          // A note's mark is smaller than a finger: near one, the tap means its week.
          const pin = pinAt(l, startX + pan, startY);
          moves.goTo(weekEndFrom(l, pin !== null ? offsetOf(l, pin) : Math.floor(((startX + pan) / l.weekW) * 7), 0));
          if (now.current.day !== day) now.current.onDay?.(now.current.day);
        }
        if (moved || tapped) settle();
      },
      onPanResponderTerminate: () => {
        end();
        if (moved) settle();
      },
    });
    return { handlers: responder.panHandlers, stop: stopSliding, settle };
  });

  useEffect(
    () => () => {
      gesture.stop();
      if (rest.current !== null) clearTimeout(rest.current);
    },
    [gesture],
  );

  useImperativeHandle(ref, () => ({
    moveTo: (day) => {
      if (dragging.current) return;
      const l = now.current.layout;
      moves.goTo(clampOffset(l, offsetOf(l, day)));
      // The spoken value follows once the list rests: a value per scroll event would render.
      const restSoon = (): void => {
        if (rest.current !== null) clearTimeout(rest.current);
        rest.current = setTimeout(() => {
          if (dragging.current) restSoon();
          else setSpokenDay(now.current.day);
        }, REST_MS);
      };
      restSoon();
    },
  }), [moves]);

  const onAccessibilityAction = (e: AccessibilityActionEvent): void => {
    const by = e.nativeEvent.actionName === 'increment' ? 1 : e.nativeEvent.actionName === 'decrement' ? -1 : 0;
    if (by === 0) return;
    const l = now.current.layout;
    const next = weekEndFrom(l, offsetOf(l, now.current.day), by);
    if (dayAtOffset(l, next) === now.current.day) return;
    moves.goTo(next);
    now.current.onDay?.(now.current.day);
    gesture.settle();
  };

  const spoken = useMemo(() => chartSpokenOf(input, spokenDay), [input, spokenDay]);
  const height = PLOT_TOP + layout.plotH + PLOT_FOOT;
  const [across] = useState(() => ({
    marker: Animated.subtract(values.x, values.pan),
    week: Animated.subtract(values.weekX, values.pan),
    strip: Animated.multiply(values.pan, -1),
  }));

  return (
    <View>
      <View
        style={{ width: layout.width, height }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`${input.view.label}, week by week`}
        accessibilityValue={{ text: spoken }}
        accessibilityActions={ACTIONS}
        onAccessibilityAction={onAccessibilityAction}
        testID="record-chart"
        {...gesture.handlers}
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.week, { width: layout.weekW, height: layout.plotH, transform: [{ translateX: across.week }] }]}
          testID="record-chart-week"
        />
        <Animated.View pointerEvents="none" style={[styles.marker, { transform: [{ translateX: across.marker }] }]} testID="record-chart-line">
          <View style={styles.markerLine} />
        </Animated.View>
        <Drawing layout={layout} marker={values.x} strip={across.strip} />
        <Animated.View pointerEvents="none" style={[styles.marker, { transform: [{ translateX: across.marker }] }]} testID="record-chart-marker">
          <Animated.View style={[styles.knob, { top: PLOT_TOP + layout.plotH - 2, transform: [{ scale: values.grip }] }]} />
        </Animated.View>
      </View>
      {(layout.also !== null || note !== null) && (
        <View>
          {/* The marker's line carries on under these words, to the page's thread below them. */}
          <Animated.View pointerEvents="none" style={[styles.tail, { transform: [{ translateX: across.marker }] }]} testID="record-chart-tail" />
          {layout.also !== null && <ThemedText style={styles.also} testID="record-chart-also">{layout.also}</ThemedText>}
          {note !== null && <ThemedText style={styles.also} testID="record-chart-held">{note}</ThemedText>}
        </View>
      )}
    </View>
  );
}

const ACTIONS = [{ name: 'increment' as const }, { name: 'decrement' as const }];

const clampOffset = (l: RecordChartLayout, offset: number): number => Math.max(l.minOffset, Math.min(l.maxOffset, offset));

// ── The drawing ──────────────────────────────────────────────────────────────────

/** Everything that does not follow the finger. Memoised: it draws again for a new view, a new
 *  width or a new record, and for nothing else. */
const Drawing = memo(function Drawing({ layout, marker, strip }: { layout: RecordChartLayout; marker: Animated.Value; strip: Animated.AnimatedInterpolation<number> }) {
  const { plotH, contentW, width } = layout;
  const height = PLOT_TOP + plotH + PLOT_FOOT;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[styles.clip, { width, height }]}>
        <Animated.View style={{ width: contentW, height, transform: [{ translateX: strip }] }} testID="record-chart-strip">
          <TickGaps layout={layout} />
          <Ground layout={layout} />
          {layout.chapters.map((chapter, i) => (
            <Chapter key={i} chapter={chapter} layout={layout} marker={marker} />
          ))}
          {layout.matches.length > 0 && <Matches layout={layout} />}
          {layout.weight !== null && <Weight weight={layout.weight} layout={layout} />}
          {layout.pins.length > 0 && <Pins layout={layout} />}
          {layout.labels.map((label) => <Name key={`${label.text}-${label.y}`} label={label} />)}
          {layout.months.map((m) => (
            <ThemedText key={m.x} maxFontSizeMultiplier={1} style={[styles.small, styles.month, { left: m.x, top: PLOT_TOP + plotH + 12 }]}>
              {m.text}
            </ThemedText>
          ))}
        </Animated.View>
      </View>
      {layout.pinnedLabels.map((label) => <Name key={`${label.text}-${label.y}`} label={label} />)}
    </View>
  );
});

/** The gap every tick opens in the marker's line. One layer under all the marks: a gap drawn
 *  with its own chapter would cover the last tick of the chapter before. */
function TickGaps({ layout }: { layout: RecordChartLayout }) {
  const gaps = layout.chapters
    .flatMap((c) => [...c.notes, ...c.doses])
    .map((b): Bar => ({ x: b.x - 1, y: b.y - 1.5, w: b.w + 2, h: b.h + 3 }));
  if (gaps.length === 0) return null;
  return (
    <Svg width={layout.contentW} height={layout.plotH} style={[styles.layer, { top: PLOT_TOP }]}>
      <Marks bars={gaps} fill={theme.colorNeutralLight} testID="record-chart-tick-gaps" />
    </Svg>
  );
}

/** The weeks with nothing logged, and the visits: the same whichever chapter is lit. */
function Ground({ layout }: { layout: RecordChartLayout }) {
  const { hatches, visits, plotH, contentW } = layout;
  const id = `record-hatch-${useId().replace(/:/g, '')}`;
  return (
    <Svg width={contentW} height={PLOT_TOP + plotH} style={styles.layer}>
      {hatches.length > 0 && (
        <Defs>
          <Pattern id={id} patternUnits="userSpaceOnUse" width={HATCH} height={HATCH} patternTransform="rotate(45)">
            <Line x1={0} y1={0} x2={0} y2={HATCH} stroke={theme.colorBorderStrong} strokeWidth={1.5} />
          </Pattern>
        </Defs>
      )}
      {hatches.map((h) => (
        <Rect key={h.x} x={h.x} y={PLOT_TOP} width={h.w} height={h.h} fill={`url(#${id})`} testID="record-chart-hatch" />
      ))}
      {visits.length > 0 && (
        <>
          <Path
            d={visits.map((x) => `M${n(x)} ${PLOT_TOP - 6}V${PLOT_TOP + plotH}`).join('')}
            stroke={theme.colorTextDisabled}
            strokeWidth={1}
            strokeDasharray="2 3"
          />
          <Path d={barsPath(visits.map((x) => ({ x: x - 3, y: PLOT_TOP - 13, w: 6, h: 6 })))} fill={theme.colorTextSecondary} testID="record-chart-visits" />
        </>
      )}
    </Svg>
  );
}
const HATCH = 5;

function Chapter({ chapter, layout, marker }: { chapter: ChapterLayer; layout: RecordChartLayout; marker: Animated.Value }) {
  const { plotH } = layout;
  // A step at each edge. No day's middle sits on one, so the marker is always wholly in or out.
  const lit = (rest: number) =>
    marker.interpolate({
      inputRange: [chapter.from - 0.01, chapter.from, chapter.to, chapter.to + 0.01],
      outputRange: [rest, 1, 1, rest],
      extrapolate: 'clamp',
    });
  // Its own box, no wider than its marks: a chapter is a layer, and a long record holds six.
  const all = [...chapter.meals, ...chapter.treats, ...chapter.notes, ...chapter.doses];
  const circles = [...chapter.symptom, ...chapter.words, ...chapter.wordsHollow];
  const left = Math.floor(Math.min(chapter.band.x, ...all.map((b) => b.x), ...circles.map((c) => c.x - c.r)) - 1);
  const right = Math.ceil(Math.max(chapter.band.x + chapter.band.w, ...all.map((b) => b.x + b.w), ...circles.map((c) => c.x + c.r)) + 1);
  const box = `${left} 0 ${right - left} ${plotH}`;
  return (
    <>
      <Animated.View style={[styles.layer, { left, top: PLOT_TOP, opacity: lit(CHAPTER_REST) }]} testID="record-chart-chapter">
        <Svg width={right - left} height={plotH} viewBox={box}>
          <Marks bars={chapter.meals} fill={colorRoles.positive.glyphOnLight} testID="record-chart-meals" />
          <Marks bars={chapter.treats} fill={theme.colorAccentSoft} testID="record-chart-treats" />
          <Marks circles={chapter.symptom} fill={theme.colorEventSymptom} testID="record-chart-symptom" />
          <Marks circles={chapter.words} fill={theme.colorTextSecondary} testID="record-chart-words" />
          <Marks circles={chapter.wordsHollow} fill={theme.colorNeutralLight} stroke={theme.colorTextSecondary} testID="record-chart-words-hollow" />
          <Marks bars={chapter.notes} fill={colorRoles.action.onLight} testID="record-chart-notes" />
          <Marks bars={chapter.doses} fill={theme.colorEventMedication} testID="record-chart-doses" />
        </Svg>
      </Animated.View>
      <Animated.View
        style={[styles.band, { left: chapter.band.x, width: chapter.band.w, top: PLOT_TOP + plotH + 5, opacity: lit(BAND_REST) }]}
        testID="record-chart-band"
      />
    </>
  );
}
/** The band's own rest: a line of ink, so it can go fainter than a mark. */
const BAND_REST = 0.16;

/** One kind of mark in one chapter, as one path: a long record holds hundreds. */
function Marks({ circles = [], bars = [], fill, stroke, testID }: { circles?: Circle[]; bars?: Bar[]; fill: string; stroke?: string; testID: string }) {
  if (circles.length + bars.length === 0) return null;
  return <Path d={circlesPath(circles) + barsPath(bars)} fill={fill} stroke={stroke} strokeWidth={stroke ? 1.3 : undefined} testID={testID} />;
}

/** The weeks a search or a filter found something in. */
function Matches({ layout }: { layout: RecordChartLayout }) {
  return (
    <Svg width={layout.contentW} height={layout.plotH} style={[styles.layer, { top: PLOT_TOP }]}>
      {layout.matches.map((m) => (
        <Rect key={m.x} x={m.x} y={m.y} width={m.w} height={m.h} rx={2} fill={colorRoles.action.onLight} opacity={m.shade} testID="record-chart-match" />
      ))}
    </Svg>
  );
}

/** The weeks with a note: a page with two lines on it, above the plot. */
function Pins({ layout }: { layout: RecordChartLayout }) {
  return (
    <Svg width={layout.contentW} height={PLOT_TOP} style={styles.layer}>
      {layout.pins.map(({ week, x }) => (
        <SvgCircle key={week} cx={x} cy={PIN_Y} r={PIN_R} fill={theme.colorSurface} stroke={colorRoles.action.onLight} strokeWidth={1.3} testID="record-chart-pin" />
      ))}
      <Path
        d={layout.pins.map(({ x }) => `M${n(x - 2)} ${PIN_Y - 1}h4M${n(x - 2)} ${n(PIN_Y + 1.4)}h2.6`).join('')}
        stroke={colorRoles.action.onLight}
        strokeWidth={1.1}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function Weight({ weight, layout }: { weight: NonNullable<RecordChartLayout['weight']>; layout: RecordChartLayout }) {
  const { points, ring } = weight;
  return (
    <>
      <Svg width={layout.contentW} height={layout.plotH} style={[styles.layer, { top: PLOT_TOP }]}>
        {points.length > 1 && (
          <Path
            d={points.map((p, i) => `${i === 0 ? 'M' : 'L'}${n(p.x)} ${n(p.y)}`).join('')}
            fill="none"
            stroke={theme.colorTextDisabled}
            strokeWidth={1.5}
            strokeDasharray="3 4"
            testID="record-chart-weight-line"
          />
        )}
        {points.length > 0 && <Path d={circlesPath(points)} fill={theme.colorTextPrimary} testID="record-chart-weight-dots" />}
        {ring !== null && (
          <SvgCircle
            cx={ring.x}
            cy={ring.y}
            r={7}
            fill={theme.colorNeutralLight}
            stroke={colorRoles.action.onLight}
            strokeWidth={1.5}
            strokeDasharray="3 3"
            testID="record-chart-weight-ring"
          />
        )}
      </Svg>
      {points.map((p, i) => p.label && <Name key={i} label={p.label} style={styles.value} />)}
      {ring !== null && <Name label={{ text: 'Your first goes here', x: ring.x - 16, y: ring.y, align: 'right' }} style={styles.invite} />}
    </>
  );
}

/** A word set against `x`, its middle on `y`. Fixed to the drawing's size at every text size:
 *  the chart speaks the same words, and the caption above it grows. */
function Name({ label, style }: { label: ChartLabel; style?: object }) {
  return (
    <ThemedText
      maxFontSizeMultiplier={1}
      numberOfLines={1}
      style={[
        styles.small,
        styles.name,
        { left: label.align === 'left' ? label.x : label.x - LABEL_BOX, top: PLOT_TOP + label.y - theme.lineHeightXS / 2, textAlign: label.align },
        style,
      ]}
    >
      {label.text}
    </ThemedText>
  );
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

function circlesPath(circles: readonly Circle[]): string {
  return circles.map(({ x, y, r }) => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`).join('');
}

function barsPath(bars: readonly Bar[]): string {
  return bars.map(({ x, y, w, h }) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`).join('');
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  layer: { position: 'absolute', left: 0, top: 0 },
  week: {
    position: 'absolute',
    left: 0,
    top: PLOT_TOP,
    borderRadius: theme.radiusXS,
    backgroundColor: colorRoles.action.onLight,
    opacity: 0.09,
  },
  marker: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 0 },
  markerLine: {
    position: 'absolute',
    left: -MARKER_LINE / 2,
    top: PLOT_TOP,
    bottom: 0,
    width: MARKER_LINE,
    backgroundColor: colorRoles.action.onLight,
  },
  tail: {
    position: 'absolute',
    left: -MARKER_LINE / 2,
    top: 0,
    bottom: 0,
    width: MARKER_LINE,
    backgroundColor: colorRoles.action.onLight,
  },
  knob: {
    ...shadows.md,
    position: 'absolute',
    left: -KNOB / 2,
    width: KNOB,
    height: KNOB,
    borderRadius: theme.radiusFull,
    borderWidth: 3,
    borderColor: theme.colorSurface,
    backgroundColor: colorRoles.action.onLight,
  },
  band: { position: 'absolute', height: 4, borderRadius: theme.radiusFull, backgroundColor: theme.colorTextPrimary },
  small: { fontSize: theme.textXS, lineHeight: theme.lineHeightXS, color: theme.colorTextTertiary },
  name: { position: 'absolute', width: LABEL_BOX },
  month: { position: 'absolute' },
  value: { fontSize: theme.textSM, fontWeight: theme.weightSemibold, color: theme.colorTextPrimary },
  invite: { fontSize: theme.textSM, fontWeight: theme.weightMedium, color: colorRoles.action.onLight },
  also: { fontSize: theme.textXS, lineHeight: theme.lineHeightXS, color: theme.colorTextTertiary, marginTop: theme.space0_5 },
});
