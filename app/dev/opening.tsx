import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { Redirect, router, useLocalSearchParams, useNavigation } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { theme } from '../../constants/theme';
import { PrimaryButton, SegmentedControl, ThemedText } from '../../components/ui';
import { OpeningFilm, useOpeningSeats } from '../../components/motion/OpeningFilm';
import type { OpeningSeats } from '../../components/motion/openingMotion';
import { useColumn, useSafeBottom } from '../../hooks/useLayoutClass';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { useAuthStore } from '../../store/authStore';

// The opening's test screen (CUL-3345). Dev builds only: in a release build `__DEV__` is
// false and a stray link lands Home, drawing nothing. Opened at `nyx://dev/opening`.
//
// It exists so the PM can judge the opening in the hand before anything an owner sees
// changes. The route is a transparent modal (`app/_layout.tsx`), so what stands under the
// film is the real Home with the real pet, its real + and its real tab bar.
//
// The controls leave while a film plays and stay away when it ends, so the last frame can
// be judged as Home. A tap brings them back, and ends a film that is still playing.

/** What a slow phone waits for Home, the mock's own. */
const SLOW_HOLD = 2400;
/** The first picture stands this long: the launch splash the real opening starts from. */
const FIRST_PICTURE = 400;
/** Home reads its record only while it is the screen in front, so a cold start gives it this
 *  long before the test screen stands on it. */
const HOME_LOADS = 3500;
/** Busy app: the JavaScript thread blocked this long, then let go for the rest. */
const BUSY = { block: 120, breathe: 12 } as const;

type Length = 'long' | 'short';
interface Run {
  id: number;
  seats: OpeningSeats;
  length: Length;
  slow: boolean;
  busy: boolean;
  still: boolean;
}

/** Blocks the JavaScript thread in chunks until the returned function is called. */
function keepBusy(): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const chunk = () => {
    const until = Date.now() + BUSY.block;
    while (Date.now() < until);
    timer = setTimeout(chunk, BUSY.breathe);
  };
  timer = setTimeout(chunk, BUSY.breathe);
  return () => clearTimeout(timer);
}

export default function OpeningTestRoute() {
  // A release build keeps the route but never this screen: a stray deep link lands Home.
  if (!__DEV__) return <Redirect href="/" />;
  return <OpeningTestScreen />;
}

interface StackRoute {
  name: string;
  state?: { index?: number };
}

/** Is the screen right under this one the tabs, on Home? */
function standsOnHome(routes: readonly StackRoute[]): boolean {
  const under = routes[routes.length - 2];
  return under?.name === '(tabs)' && (under.state?.index ?? 0) === 0;
}

function OpeningTestScreen() {
  const navigation = useNavigation();
  const signedIn = useAuthStore((s) => s.session !== null);
  // `returned` is this screen's own trip Home, taken at its word so it can never go twice.
  const { returned } = useLocalSearchParams<{ returned?: string }>();
  const [placed] = useState(() => returned === '1' || standsOnHome(navigation.getState()?.routes ?? []));

  // Opened from another tab or screen, or from a cold start with nothing under it: go
  // Home, let it load as the front screen, then come back standing on it. The timer
  // outlives this screen on purpose, since going Home closes it.
  const sent = useRef(false);
  useEffect(() => {
    if (placed || !signedIn || sent.current) return;
    sent.current = true;
    router.dismissTo('/(tabs)');
    setTimeout(() => router.push('/dev/opening?returned=1'), HOME_LOADS);
  }, [placed, signedIn]);

  if (!placed) {
    return (
      <View style={styles.waiting}>
        <ThemedText variant="body">
          {signedIn ? 'Going Home first.' : 'Log in first. The opening plays over the real Home.'}
        </ThemedText>
      </View>
    );
  }
  return <OpeningControls />;
}

function OpeningControls() {
  const seats = useOpeningSeats();
  const { gutters } = useColumn();
  const safeBottom = useSafeBottom();
  const [length, setLength] = useState<Length>('long');
  const [slow, setSlow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [still, setStill] = useState(reducedMotionNow);
  const [controls, setControls] = useState(true);
  const [run, setRun] = useState<Run | null>(null);
  const [clockDark, setClockDark] = useState(true);
  const runs = useRef(0);

  const play = (next: Length) => {
    runs.current += 1;
    setLength(next);
    setControls(false);
    setClockDark(false);
    setRun({ id: runs.current, seats, length: next, slow, busy, still });
  };
  const done = useCallback(() => {
    setRun(null);
    setClockDark(true);
  }, []);
  const onClockDark = useCallback(() => setClockDark(true), []);
  const showControls = () => {
    done();
    setControls(true);
  };

  // A fold or a turn moves the real + and dot, so a film aimed at the old seats is over.
  const aimedAt = run?.seats;
  useEffect(() => {
    if (aimedAt && aimedAt !== seats) done();
  }, [aimedAt, seats, done]);

  const blocking = run?.busy ?? false;
  useEffect(() => (blocking ? keepBusy() : undefined), [blocking]);

  return (
    // The route sits in the content column; the film is drawn in window points.
    <View style={[styles.window, { left: -gutters.left, width: seats.width, height: seats.height }]}>
      <StatusBar style={clockDark ? 'dark' : 'light'} />
      {run && (
        <OpeningFilm
          key={run.id}
          kind={run.still ? 'reduced' : run.length}
          seats={run.seats}
          leadIn={FIRST_PICTURE}
          holdFor={run.slow ? SLOW_HOLD : 0}
          onClockDark={onClockDark}
          onDone={done}
        />
      )}
      {controls ? (
        <View style={[styles.panel, { bottom: safeBottom + theme.space6 + theme.space5 }]}>
          <ThemedText variant="subheading">The opening (dev)</ThemedText>
          <SegmentedControl
            options={[
              { value: 'long', label: 'Long' },
              { value: 'short', label: 'Short' },
            ]}
            value={length}
            onChange={play}
          />
          <Toggle label="Slow phone" value={slow} onChange={setSlow} />
          <Toggle label="Busy app" value={busy} onChange={setBusy} />
          <Toggle label="Reduce Motion" value={still} onChange={setStill} />
          <PrimaryButton label="Replay" onPress={() => play(length)} />
          <PrimaryButton label="Close" variant="secondary" onPress={() => router.back()} />
        </View>
      ) : (
        <Pressable
          testID="opening-show-controls"
          style={StyleSheet.absoluteFill}
          onPress={showControls}
          accessibilityRole="button"
          accessibilityLabel="Show the controls"
        />
      )}
    </View>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <ThemedText variant="body">{label}</ThemedText>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colorNeutralLight },
  window: { position: 'absolute', top: 0 },
  panel: {
    position: 'absolute',
    left: theme.space3,
    right: theme.space3,
    padding: theme.space2,
    gap: theme.space1,
    borderRadius: theme.radiusLarge,
    backgroundColor: theme.colorSurface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colorBorder,
  },
  toggle: {
    minHeight: theme.hitTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
