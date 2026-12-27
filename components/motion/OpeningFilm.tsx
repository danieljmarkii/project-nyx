import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colorRoles, theme } from '../../constants/theme';
import { useAppActive } from '../../hooks/useAppActive';
import { useColumn, useSafeBottom, useTabRail, useWindowFrame, type ColumnGeometry, type TabRailGeometry } from '../../hooks/useLayoutClass';
import { FAB_DISC, fabSeatFor } from '../../lib/fanBudget';
import { homeDotSeatFor } from '../nav/NyxTabBar';
import { beginHandover, endHandover, openingHandover } from './openingHandover';
import {
  BITE_R, DOT_R, MOON_R, PLUS_LENGTH, PLUS_WEIGHT, openingFilm, openingTables,
  type Handover, type LayerTables, type OpeningEnd, type OpeningFilm as Film, type OpeningKind, type OpeningSeats, type Table,
} from './openingMotion';

// Draws the opening (CUL-3345): `openingMotion.ts` says where every layer is, this binds
// it to one native driver clock counting milliseconds in a straight line. Every layer is a
// flat shape that only moves, scales or fades; there is no mask, no clip and no animated
// SVG (the crescent is a still drawing inside a moving View), which is what went wrong in
// July.
//
// It takes no touch and is hidden from assistive tech: Home is under it, and Home is what
// a finger or VoiceOver is for. However it ends (played out, the app left, unmounted mid
// way) the real + and the real dot are put back by the same `endHandover`.

/** The app's four tabs (`app/(tabs)/_layout.tsx`); the first is Home. */
export const TAB_COUNT = 4;
/** The clock and the battery, in from their edges, on the status bar's line. */
const CLOCK_IN = { left: 64, right: 48, y: 28 } as const;

/** The film's landing places on this window, from the + and the tab bar's own geometry. */
export function openingSeatsFor(args: {
  frame: { width: number; height: number };
  rail: TabRailGeometry | null;
  column: ColumnGeometry;
  safeBottom: number;
}): OpeningSeats {
  const { frame, rail, column, safeBottom } = args;
  const { width, height } = frame;
  const fab = fabSeatFor({ rail, gutterRight: column.gutters.right, safeBottom });
  const fromSide = fab.inset + FAB_DISC / 2;
  const { y } = CLOCK_IN;
  return {
    width,
    height,
    plus: { x: fab.side === 'left' ? fromSide : width - fromSide, y: height - fab.bottom - FAB_DISC / 2 },
    dot: homeDotSeatFor({ frame, rail, column, safeBottom, tabCount: TAB_COUNT }),
    // Where the system's bars stand in a side strip, so do the clock and the battery.
    clock: rail
      ? [{ x: rail.edge === 'left' ? rail.width / 2 : width - rail.width / 2, y }]
      : [{ x: CLOCK_IN.left, y }, { x: width - CLOCK_IN.right, y }],
  };
}

export function useOpeningSeats(): OpeningSeats {
  const { width, height } = useWindowFrame();
  const rail = useTabRail();
  const column = useColumn();
  const safeBottom = useSafeBottom();
  const { left, right } = column.gutters;
  const railEdge = rail?.edge ?? null;
  const railWidth = rail?.width ?? 0;
  return useMemo(
    () =>
      openingSeatsFor({
        frame: { width, height },
        rail: railEdge ? { edge: railEdge, width: railWidth } : null,
        column: { width: column.width, gutters: { left, right } },
        safeBottom,
      }),
    [width, height, railEdge, railWidth, column.width, left, right, safeBottom],
  );
}

type Clock = Animated.Value;
const bind = (t: Clock, table: Table) =>
  typeof table === 'number' ? table : t.interpolate({ ...table, extrapolate: 'clamp' });
const move = (t: Clock, l: LayerTables) => ({
  opacity: bind(t, l.o),
  transform: [
    { translateX: bind(t, l.x) },
    { translateY: bind(t, l.y) },
    { scaleX: bind(t, l.sx) },
    { scaleY: bind(t, l.sy) },
  ],
});

/** A disc centred on its layer's own point. */
const disc = (r: number, backgroundColor: string) => ({
  left: -r, top: -r, width: 2 * r, height: 2 * r, borderRadius: r, backgroundColor,
});

const HOME: OpeningEnd = { to: 'home' };

/** How long past its length a stretch may run before the film stops waiting to hear it ended. */
export const STALL_MS = 1000;

interface Life {
  over: boolean;
  running: Animated.CompositeAnimation | null;
  later: (ms: number, run: () => void) => void;
  /** Plays `anim`, `ms` long, then `next`, once, HOWEVER it ends. React Native stops a value's
   *  animation when the last view reading it unmounts (`AnimatedValue.__detach`), so "it did
   *  not finish" may only mean a button has gone. A film that waited for a clean finish would
   *  stand over the app for good (CUL-3389). */
  play: (anim: Animated.CompositeAnimation, ms: number, next: () => void) => void;
  stop: () => void;
  /** Plays from `from` to the end. */
  last: (film: Film, from: number) => void;
}

const PIECES: readonly (keyof Handover)[] = ['plus', 'dot', 'tabInk', 'house', 'mark', 'word', 'way'];

/** One stretch of the film, from `from` to `to`, with the app's own pieces beside it. */
function stretch(t: Clock, film: Film, from: number, to: number, withApp: boolean): Animated.CompositeAnimation {
  const duration = to - from;
  const run = (value: Animated.Value, toValue: number, easing: (x: number) => number) =>
    Animated.timing(value, { toValue, duration, easing, useNativeDriver: true });
  const clock = run(t, to, Easing.linear);
  if (!withApp) return clock;
  // The app's pieces rest at 0 until this stretch, so their progress IS the easing.
  const landed = film.handover(film.dur);
  const pieces = PIECES.filter((key) => landed[key] !== null).map((key) =>
    run(openingHandover[key], 1, (x) => film.handover(from + x * duration)[key] ?? 0));
  // Never together: a piece whose view has gone stops alone, and the picture plays on.
  return Animated.parallel([clock, ...pieces], { stopTogether: false });
}

export interface OpeningFilmProps {
  kind: OpeningKind;
  seats: OpeningSeats;
  /** How long the first picture stands before anything moves. */
  leadIn?: number;
  /** A phone still getting Home ready: the finished logo holds this long. */
  holdFor?: number;
  /** Where it ends. Null while the launch does not know yet: the finished logo stands still
   *  until it does. Read once; a film never changes its mind. */
  end?: OpeningEnd | null;
  /** It stands on the finished logo, waiting for `end`. */
  onHold?: () => void;
  /** The night's edge has passed the clock. */
  onClockDark?: () => void;
  onDone: () => void;
}

export const OpeningFilm = memo(function OpeningFilm({
  kind, seats, leadIn = 0, holdFor = 0, end = HOME, onHold, onClockDark, onDone,
}: OpeningFilmProps) {
  // The ending in play. One that arrives after the start is taken up only at the finished
  // logo, where every ending is the same picture and the clock has stopped: tables swapped
  // under a running native clock would draw a frame from the clock's stale JavaScript copy.
  const [ending, setEnding] = useState(end);
  // One object for Home whoever asks, so being told "Home" at the logo costs no new tables.
  const playedEnd = ending === null || ending.to === 'home' ? HOME : ending;
  // Fixed at mount: a film plays the window it opened on. A caller remounts it (by key) to
  // play again.
  const { film, tables } = useMemo(() => {
    const f = openingFilm(kind, seats, playedEnd);
    return { film: f, tables: openingTables(f) };
  }, [kind, seats, playedEnd]);
  const t = useRef(new Animated.Value(0)).current;
  const appActive = useAppActive();
  const calls = useRef({ onHold, onClockDark, onDone });
  calls.current = { onHold, onClockDark, onDone };
  const finish = useRef<() => void>(() => {});

  // Before the first paint, so no frame shows the film's pieces and the app's together.
  useLayoutEffect(() => {
    beginHandover();
    return endHandover;
  }, []);

  // One film's life. The first effect plays it, all the way when it knows where it ends and
  // to the finished logo when it does not; the second plays the rest once it is told.
  const life = useRef<Life | null>(null);
  const [atHold, setAtHold] = useState(false);
  const opened = useRef({ film, known: ending !== null });

  useEffect(() => {
    const { film: first, known } = opened.current;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const me: Life = {
      over: false,
      running: null,
      later: (ms, run) => {
        timers.push(setTimeout(run, ms));
      },
      play: (anim, ms, next) => {
        let ended = false;
        const end = () => {
          if (ended || me.over) return;
          ended = true;
          next();
        };
        me.running = anim;
        anim.start(end);
        me.later(ms + STALL_MS, end);
      },
      stop: () => {
        me.over = true;
        timers.forEach(clearTimeout);
        const anim = me.running;
        me.running = null;
        anim?.stop();
      },
      last: (played, from) => {
        me.later(Math.max(0, played.clockAt - from), () => calls.current.onClockDark?.());
        me.play(stretch(t, played, from, played.dur, true), played.dur - from, () => finish.current());
      },
    };
    life.current = me;
    finish.current = () => {
      if (me.over) return;
      me.stop();
      calls.current.onClockDark?.();
      endHandover();
      calls.current.onDone();
    };
    t.setValue(0);
    me.later(leadIn, () => {
      if (known && holdFor <= 0) {
        me.last(first, 0);
        return;
      }
      me.play(stretch(t, first, 0, first.hold, false), first.hold, () => {
        if (known) me.later(holdFor, () => me.last(first, first.hold));
        else {
          setAtHold(true);
          calls.current.onHold?.();
        }
      });
    });
    return me.stop;
  }, [t, leadIn, holdFor]);

  useEffect(() => {
    if (atHold && end && ending === null) setEnding(end);
  }, [atHold, end, ending]);
  // Once the ending's own tables are on the layers.
  useEffect(() => {
    if (atHold && ending !== null && life.current && !life.current.over) life.current.last(film, film.hold);
  }, [atHold, ending, film]);

  // The app left mid film: it is over, never paused (the fold's rule).
  useEffect(() => {
    if (!appActive) finish.current();
  }, [appActive]);

  const S = useMemo(() => {
    const R = film.nightR;
    const { width, height } = seats;
    return {
      light: [styles.fill, styles.light, { opacity: bind(t, tables.light.o) }],
      crescent: [styles.layer, disc(R, theme.colorMoonlight), move(t, tables.crescent)],
      night: [styles.layer, disc(R, theme.colorBrandNight), move(t, tables.night)],
      sky: [styles.fill, move(t, tables.sky)],
      skyImage: { width: 2 * R, height: 2 * R },
      stars: [styles.fill, move(t, tables.stars)],
      star: STARS.map(([x, y, r, opacity]) => [
        styles.layer,
        disc(r, theme.colorStar),
        { left: (x - 0.5) * width + R - r, top: (y - 0.5) * height + R - r, opacity },
      ]),
      tone: [styles.layer, disc(R, theme.colorBrandNightElevated), move(t, tables.tone)],
      full: [styles.layer, disc(MOON_R, theme.colorMoonlight), move(t, tables.full)],
      bite: [styles.layer, disc(BITE_R, theme.colorBrandNight), move(t, tables.bite)],
      moon: [styles.layer, styles.moon, move(t, tables.moon)],
      plusUp: [styles.layer, styles.plusUp, move(t, tables.plusUp)],
      plusAcross: [styles.layer, styles.plusAcross, move(t, tables.plusAcross)],
      teal: [styles.layer, disc(DOT_R, DOT_TEAL), move(t, tables.teal)],
      indigo: [styles.layer, disc(DOT_R, DOT_INDIGO), move(t, tables.indigo)],
      veil: [styles.fill, styles.veil, { opacity: bind(t, tables.veil.o) }],
    };
  }, [film, seats, t, tables]);

  return (
    <View
      testID="opening-film"
      style={styles.fill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View testID="opening-light" style={S.light} />
      <Animated.View testID="opening-crescent" style={S.crescent} />
      <Animated.View testID="opening-night" style={S.night}>
        <Animated.View testID="opening-sky" style={S.sky}>
          <Image source={SKY} style={S.skyImage} fadeDuration={0} />
        </Animated.View>
        <Animated.View testID="opening-stars" style={S.stars}>
          {S.star.map((style, i) => (
            <View key={i} style={style} />
          ))}
        </Animated.View>
      </Animated.View>
      <Animated.View testID="opening-tone" style={S.tone} />
      <Animated.View testID="opening-full" style={S.full} />
      <Animated.View testID="opening-bite" style={S.bite} />
      <Animated.View testID="opening-moon" style={S.moon}>
        <Svg width={2 * MOON_R} height={2 * MOON_R} viewBox="-330 -330 660 660">
          <Path d={CRESCENT} fill={theme.colorMoonlight} />
        </Svg>
      </Animated.View>
      <Animated.View testID="opening-plusUp" style={S.plusUp} />
      <Animated.View testID="opening-plusAcross" style={S.plusAcross} />
      <Animated.View testID="opening-teal" style={S.teal} />
      <Animated.View testID="opening-indigo" style={S.indigo} />
      <Animated.View testID="opening-veil" style={S.veil} />
    </View>
  );
});

// The logo's own two colours for the one dot: it leaves the mark teal and lands the tab
// bar's, so it is two dots stacked and a fade between them, never a colour animation.
const DOT_TEAL = colorRoles.brand.markDot;
const DOT_INDIGO = colorRoles.selected.ink;

// The sky in a round image (scripts/opening/bake-sky.mjs says why it is baked).
const SKY = require('../../assets/opening-sky.png') as number;

/** The Landing's stars: place as a fraction of the window, radius, opacity. */
const STARS: readonly (readonly [x: number, y: number, r: number, opacity: number])[] = [
  [0.22, 0.15, 0.85, 1], [0.75, 0.21, 0.8, 0.95], [0.12, 0.3, 0.6, 0.7], [0.45, 0.11, 0.55, 0.62],
  [0.86, 0.37, 0.7, 0.82], [0.6, 0.52, 0.5, 0.6], [0.31, 0.6, 0.6, 0.74], [0.83, 0.66, 0.5, 0.63],
  [0.16, 0.74, 0.7, 0.86], [0.53, 0.83, 0.5, 0.62], [0.7, 0.88, 0.6, 0.68], [0.38, 0.44, 0.5, 0.6],
];

/** The icon's crescent, in icon units: the moon's edge the long way, the bite's edge back. */
const CRESCENT = (() => {
  const x = (330 ** 2 - 270 ** 2 + 189 ** 2) / (2 * 189);
  const y = Math.sqrt(330 ** 2 - x ** 2);
  return `M${x} ${-y}A330 330 0 1 0 ${x} ${y}A270 270 0 0 1 ${x} ${-y}Z`;
})();

const BAR_R = PLUS_WEIGHT / 2;

const styles = StyleSheet.create({
  fill: StyleSheet.absoluteFill,
  layer: { position: 'absolute' },
  light: { backgroundColor: theme.colorFirstLight },
  veil: { backgroundColor: theme.colorBrandNight },
  moon: { left: -MOON_R, top: -MOON_R, width: 2 * MOON_R, height: 2 * MOON_R },
  plusUp: {
    left: -BAR_R, top: -PLUS_LENGTH / 2, width: PLUS_WEIGHT, height: PLUS_LENGTH,
    borderRadius: BAR_R, backgroundColor: theme.colorTextOnDark,
  },
  plusAcross: {
    left: -PLUS_LENGTH / 2, top: -BAR_R, width: PLUS_LENGTH, height: PLUS_WEIGHT,
    borderRadius: BAR_R, backgroundColor: theme.colorTextOnDark,
  },
});
