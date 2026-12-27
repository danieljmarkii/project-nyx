import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { theme } from '../../constants/theme';
import { useAppActive } from '../../hooks/useAppActive';
import { useAllowlistFlagsRaw } from '../../hooks/useAppConfig';
import { resolveAllowlistFlag } from '../../lib/appConfig';
import {
  DECIDE_WITHIN_MS, FIRST_PICTURE_MS, HOLD_CEILING_MS, MEASURE_WITHIN_MS, PHOTO_WAIT_MS, PICTURE_FADE_MS,
  openingFor, sentByOf, type Opening as Version,
} from '../../lib/opening';
import { toLocalDayKey } from '../../lib/utils';
import { useAuthStore } from '../../store/authStore';
import { endOpening, noteLongPlayed, rememberSwitch, showWelcome, useOpeningStore } from '../../store/openingStore';
import { usePetStore } from '../../store/petStore';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { STACK_FONT_SCALE } from '../ui/IdentityRow';
import { OpeningFilm, useOpeningSeats } from './OpeningFilm';
import type { OpeningEnd, OpeningKind, OpeningSeats } from './openingMotion';

// The opening in the real app (CUL-3360): from the tap to Home. Mounted once by the root
// layout, above every screen and inside the crash boundary, so a crash takes it down with
// the rest. The screen it ends on mounts and loads underneath from the first moment.
//
// THE ORDER. The launch picture stays up until the app is in front and the session decision
// is in (or DECIDE_WITHIN_MS). Then this launch's version is chosen, once. With a film, the
// picture goes when the film's first frame has been laid out, which is the same picture.
// With none, it goes when there is a screen to show that is not the welcome screen on its
// way to somewhere else.
//
// WHERE IT ENDS is learned from the app, never decided here: the route the app is on, the
// session decision, and Home's own reports. This file moves no route and reads no session it
// was not handed.

const FADE: OpeningEnd = { to: 'fade' };
const HOME: OpeningEnd = { to: 'home' };

type Launch = 'undecided' | 'signed-in' | 'signed-out' | 'resetting';
type Place = 'welcome' | 'home' | 'elsewhere';

function useLaunch(): Launch {
  const signedIn = useAuthStore((s) => s.session !== null);
  const isLoading = useAuthStore((s) => s.isLoading);
  const resetting = useAuthStore((s) => s.recoveryInProgress || s.recoveryExchangePending || s.recoveryScreen !== null);
  const retained = useOpeningStore((s) => s.retained);
  if (resetting) return 'resetting';
  if (isLoading) return 'undecided';
  if (signedIn) return 'signed-in';
  return retained ? 'undecided' : 'signed-out';
}

function usePlace(): Place {
  const [group, screen] = useSegments() as readonly (string | undefined)[];
  if (group === '(tabs)') return 'home';
  if (group === undefined || (group === '(auth)' && (screen === undefined || screen === 'index'))) return 'welcome';
  return 'elsewhere';
}

/** The pet is known, the Signal has answered, and its photo is there, known to be missing, or
 *  has had its short wait.
 *  An account whose every pet is archived has none of the three to wait for. */
function useHomeCanDraw(): boolean {
  const petId = usePetStore((s) => s.activePet?.id ?? null);
  const petless = usePetStore((s) => s.petsLoaded && s.isOnboarded && s.activePet === null);
  const photoFor = useOpeningStore((s) => s.photoFor);
  const signalFor = useOpeningStore((s) => s.signalFor);
  const answered = petId !== null && signalFor === petId;
  const photoLate = useAfter(PHOTO_WAIT_MS, answered);
  return petless || (answered && (photoFor === petId || photoLate));
}

/** Keeps this phone's copy of the account's switch, for the launch after this one. */
function useRememberedSwitch(): void {
  const raw = useAllowlistFlagsRaw().opening_film;
  const userId = useAuthStore((s) => s.user?.id ?? null);
  useEffect(() => {
    // No answer is not an off: a signed out launch and an unread config change nothing.
    if (userId !== null && raw !== undefined) rememberSwitch(resolveAllowlistFlag(raw, userId, false));
  }, [raw, userId]);
}

function useAfter(ms: number, running: boolean): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setPast(true), ms);
    return () => clearTimeout(timer);
  }, [ms, running]);
  return past;
}

/** What opened the app. A phone that cannot say gets no film: a launch never fails for one. */
function readSentBy(): ReturnType<typeof sentByOf> {
  try {
    return sentByOf(Linking.getLinkingURL(), Notifications.getLastNotificationResponse());
  } catch (e) {
    console.warn('[opening] could not read what opened the app:', e);
    return 'link';
  }
}

function hidePicture(fade: boolean): void {
  try {
    SplashScreen.setOptions({ fade, duration: PICTURE_FADE_MS });
  } catch {
    // The picture still goes, with its default.
  }
  SplashScreen.hideAsync().catch(() => {});
}

export function Opening() {
  useRememberedSwitch();
  const covering = useOpeningStore((s) => s.stage === 'covering');
  return covering ? <Cover /> : null;
}

interface Run {
  kind: OpeningKind;
  seats: OpeningSeats;
  end: OpeningEnd | null;
}

function Cover() {
  const launch = useLaunch();
  const isLoading = useAuthStore((s) => s.isLoading);
  const place = usePlace();
  const canDraw = useHomeCanDraw();
  const active = useAppActive();
  const seats = useOpeningSeats();
  const largeText = useWindowDimensions().fontScale >= STACK_FONT_SCALE;
  const mark = useOpeningStore((s) => s.mark);
  const onWelcome = useOpeningStore((s) => s.onWelcome);

  const [version, setVersion] = useState<Version | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [holding, setHolding] = useState(false);
  /** The film is over (the app left) and there is no screen to show yet. */
  const [cut, setCut] = useState(false);
  /** A tap came before there was a screen: the logo stays, and goes the moment there is one. */
  const [skipped, setSkipped] = useState(false);
  const [clockDark, setClockDark] = useState(false);

  const decideNow = useAfter(DECIDE_WITHIN_MS, active);
  const ceiling = useAfter(HOLD_CEILING_MS, holding || cut || skipped || version === 'none');
  const unmeasured = useAfter(MEASURE_WITHIN_MS, onWelcome && mark === null);

  // However it goes (played out, cut, a crash), it never comes back, and the launch picture
  // never outlives it. With no film the picture fades; under a film it has already gone.
  const pictureGone = useRef(false);
  const fades = useRef(false);
  useEffect(
    () => () => {
      endOpening();
      // One frame for the screen under it to draw itself first.
      if (!pictureGone.current) requestAnimationFrame(() => hidePicture(fades.current));
    },
    [],
  );

  // 1. Choose, once, with the launch picture still up.
  const decided = version !== null;
  useEffect(() => {
    if (decided || !active || (launch === 'undecided' && !decideNow)) return;
    const { enabled, wanted, lastLongDay } = useOpeningStore.getState();
    const chosen = openingFor({
      enabled,
      wanted,
      lastLongDay,
      reducedMotion: reducedMotionNow(),
      sentBy: readSentBy(),
      resetting: launch === 'resetting',
      now: new Date(),
    });
    fades.current = chosen === 'none';
    setVersion(chosen);
  }, [decided, active, launch, decideNow]);

  // The welcome screen is the end once nobody is signed in, or once the wait has run out
  // with no answer. It draws itself under the cover from here.
  const endsOnWelcome = place === 'welcome' && (launch === 'signed-out' || (ceiling && launch === 'undecided'));
  useEffect(() => {
    if (endsOnWelcome) showWelcome();
  }, [endsOnWelcome]);

  // 2. Where it ends, or null while the app does not know.
  const end = useMemo((): OpeningEnd | null => {
    if (place === 'elsewhere') return FADE;
    if (place === 'home') return canDraw || ceiling ? HOME : null;
    if (endsOnWelcome) {
      // Still loading at the ceiling: its buttons are not drawn, and would move the logo.
      if (version === 'still' || largeText || unmeasured || isLoading) return FADE;
      return mark ? { to: 'welcome', mark, late: run !== null } : null;
    }
    return ceiling ? FADE : null;
  }, [version, place, canDraw, ceiling, endsOnWelcome, largeText, unmeasured, isLoading, mark, run]);

  // 3. The film. Signed out has one length of its own, and nothing starts before the logo's
  // place on the welcome screen is known.
  useEffect(() => {
    if (run || cut || version === null || version === 'none' || !active) return;
    const signedOut = endsOnWelcome;
    if (signedOut && end === null) return;
    const kind: OpeningKind =
      version === 'still' || (signedOut && end?.to === 'fade') ? 'reduced' : signedOut ? 'long' : version;
    if (kind === 'long' && !signedOut) noteLongPlayed(toLocalDayKey(new Date()));
    setRun({ kind, seats, end });
  }, [run, cut, version, active, endsOnWelcome, end, seats]);
  // One that started without an end takes the first it is given on the finished logo.
  useEffect(() => {
    if (run && run.end === null && holding && end) setRun({ ...run, end });
  }, [run, holding, end]);

  // 4. No film, or one cut short: the cover stays until a screen may be seen.
  // A session kept but not refreshed, with no film to wait under: the welcome screen at once,
  // as it was before there was an opening (CUL-3389).
  const waitsForNothing = useOpeningStore((s) => s.retained) && version === 'none' && !isLoading;
  const screenIsUp = place !== 'welcome' || endsOnWelcome || launch === 'resetting' || ceiling || waitsForNothing;
  const plain = version === 'none' || cut || skipped;
  useEffect(() => {
    if (plain && screenIsUp) endOpening();
  }, [plain, screenIsUp]);
  // Straight to the end when there is a screen to see, so no frame of plain night shows.
  const screenIsUpNow = useRef(screenIsUp);
  screenIsUpNow.current = screenIsUp;
  const finish = useCallback(() => {
    if (screenIsUpNow.current) endOpening();
    else setCut(true);
  }, []);
  const skip = useCallback(() => {
    if (screenIsUpNow.current) endOpening();
    else setSkipped(true);
  }, []);

  // The film is aimed at one window and one ending. A fold, a turn, a session that arrives as
  // the logo rises, a sign out that moves the route, a password reset, and it is over.
  const aim = run?.end?.to ?? null;
  const missed =
    run !== null
    && (run.seats !== seats
      || launch === 'resetting'
      || (aim === 'home' && place !== 'home')
      || (aim === 'welcome' && (launch === 'signed-in' || place !== 'welcome')));
  useEffect(() => {
    if (missed) finish();
  }, [missed, finish]);

  const onFirstFrame = useCallback(() => {
    if (pictureGone.current) return;
    pictureGone.current = true;
    requestAnimationFrame(() => hidePicture(false));
  }, []);
  const onHold = useCallback(() => setHolding(true), []);
  const onClockDark = useCallback(() => setClockDark(true), []);

  if (!run) return null;
  return (
    // Hidden from assistive tech whole: what is under it is what VoiceOver is for.
    <View
      testID="opening"
      style={styles.cover}
      onLayout={onFirstFrame}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* The welcome screen is night too, whichever ending leads to it. */}
      <StatusBar style={clockDark && !cut && !onWelcome ? 'dark' : 'light'} />
      {cut ? (
        <View style={[StyleSheet.absoluteFill, styles.night]} />
      ) : (
        <OpeningFilm
          kind={run.kind}
          seats={run.seats}
          leadIn={FIRST_PICTURE_MS}
          end={run.end}
          onHold={onHold}
          onClockDark={onClockDark}
          onDone={finish}
        />
      )}
      {/* A tap ends it, on the way down: the owner is already on their way somewhere. */}
      <Pressable testID="opening-skip" style={StyleSheet.absoluteFill} accessible={false} onPressIn={skip} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Over everything the root draws, the first launch's silhouette (100) included.
  cover: { ...StyleSheet.absoluteFill, zIndex: 200 },
  night: { backgroundColor: theme.colorBrandNight },
});
