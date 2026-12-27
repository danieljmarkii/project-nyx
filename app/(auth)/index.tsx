import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, type ViewInstance, View, Text, TouchableOpacity, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { theme, colorRoles } from '../../constants/theme';
import { useAuthStore } from '../../store/authStore';
import { noteWelcomeMark, useOpeningStore } from '../../store/openingStore';
import { openingHandover } from '../../components/motion/openingHandover';
import { purgeStaleClipHold } from '../../lib/phoneClips';
import { PrimaryButton } from '../../components/ui/PrimaryButton';
import { CulpritMark } from '../../components/brand/CulpritMark';
import { NightHeroGround } from '../../components/onboarding/NightHeroGround';
import { useColumnWidth } from '../../hooks/useLayoutClass';
import { ThemedText } from '../../components/ui/ThemedText';
import { STACK_FONT_SCALE } from '../../components/ui/IdentityRow';

// The Culprit Landing hero (B-284 PR N2b, spec §4; hero recomposed 2026-07-26) —
// the unauthenticated entry point. A full-bleed night ground (aurora + whorl
// ground + starfield, NightHeroGround) carries the carved moon at hero scale
// with a STATIC Signal dot, the "Culprit" wordmark, the one-line positioning
// sub, and the unchanged Create-account / Log-in stack.
//
// The ring-train ping is retired from this surface (PM-ratified 2026-07-26,
// Option B of docs/culprit-landing-hero-mockups.html). Two reasons, recorded so
// nobody re-adds it as polish: (1) the pulse contract (spec §3) ties `live` to a
// fresh unseen finding, and a logged-out screen has none — the ping here was
// decoration wearing a semantic costume; (2) the B-322 ring train never played
// clean on device. The hero's richness now comes from the static whorl ground
// (the getculprit.app watermark, NightHeroGround), and the Landing carries zero
// ambient loops.
//
// The value-preview carousel that used to live here now sits one tap behind the
// "See how it works" link, on its own LIGHT screen (app/(auth)/how-it-works.tsx) —
// the register rule §1.2: the hero is the app's brand moment (night); the previews
// are records/education (light). The hero leads; the value education is a door, not
// a wall.
//
// THIS SCREEN IS THE COLD-START INITIAL ROUTE — for everyone, signed in or not.
// Since B-251 PR 5 added this file, `(auth)/index` and `(tabs)/index` both match
// the root URL "/", and expo-router's route sort breaks the tie by group order,
// so `(auth)` wins. app/_layout's cold-start `getSession()` 'proceed' branch only
// writes the store — nothing routed a restored session past this screen, so a
// signed-in owner cold-started onto the login wall every single launch (the
// TestFlight login-every-open bug: Supabase showed each stored session refreshing
// successfully seconds before a fresh password login abandoned it). The guard
// below is the missing route: a live session on a FOCUSED Landing replaces to the
// tabs. Focus matters — signup mints a session while this screen sits unfocused
// beneath it in the stack, and redirecting from under an in-flight signup would
// hijack its own replace to onboarding. The recovery gate blocks the redirect for
// the same reason it exists at all (B-280 Trap 1): a recovery session must land
// on set-password, never Home.
//
// The auth CTAs hold until the cold-start session decision lands (isLoading) so a
// returning owner sees the night ground + moon — a brand beat, not a login wall
// flash — before the redirect fires. A genuinely signed-out cold start decides in
// milliseconds (a keychain read, no network), so the CTAs appear effectively
// immediately for the owner who actually needs them.
//
// UNDER THE OPENING (CUL-3360) this screen is bare night until it is known to be where the
// launch ends, so a signed-in owner's launch never paints it; the guard above runs either
// way. When it is the end, it draws itself whole under the film, says where its mark stands
// (`noteWelcomeMark`), and its mark, name and buttons come up through `openingHandover`,
// which rests at 1: with no film they are as they always were.
//
// The moon renders `ground="night"`, no `live` — CulpritMark owns the carve (the
// mask cutout, so the ground + stars show through the crescent) and renders its
// static frame (crisp resting dot, no ring, no scale) when the pulse is off.
export default function LandingScreen() {
  const width = useColumnWidth();
  // ~44% of the column's width (spec §4; the screen's width on every phone). The moon is the screen's focal graphic.
  const moonSize = Math.round(width * 0.44);
  // At the accessibility sizes the hero and the buttons outgrow the screen, and a fixed
  // column drew Log in over the sub (CUL-2265), so there the page scrolls. Below them it
  // keeps its fixed column: a scroller rasterizes its content on a layer of its own, which
  // re-antialiases the moon's carve, and the brand moment stays exactly as it was.
  const scrolls = useWindowDimensions().fontScale >= STACK_FONT_SCALE;

  const session = useAuthStore((s) => s.session);
  const isLoading = useAuthStore((s) => s.isLoading);
  const recoveryInProgress = useAuthStore((s) => s.recoveryInProgress);

  // Focus tracking for the redirect guard. Initial false is safe: the focus
  // effect lands before any async session decision can, so the cold-start
  // redirect never races it.
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // The missing cold-start route (see header): a live session on the focused
  // Landing belongs in the app. Covers both the 'proceed' decision (session set
  // right after getSession resolves) and the 'retain' recovery (a transient
  // refresh failure whose retry succeeds while the owner is still sitting here —
  // TOKEN_REFRESHED writes the store and this effect fires). usePet (tabs
  // layout) owns the session-but-not-onboarded bounce, so "/(tabs)" is correct
  // for every live session that isn't mid-recovery.
  useEffect(() => {
    if (focused && session && !recoveryInProgress) {
      router.replace('/(tabs)');
    }
  }, [focused, session, recoveryInProgress]);

  // CUL-3231 instance 5: every launch with no session lands here, so a phone clip hold older
  // than 30 days (an account deleted on another phone) purges here. Once the cold-start
  // decision is in, and only when getSession itself reads no session (lib/phoneClips.ts); a
  // retained session never purges.
  useEffect(() => {
    if (!isLoading && !session) void purgeStaleClipHold();
  }, [isLoading, session]);

  // Hold the CTAs while the cold-start decision is pending (isLoading) and once
  // a session exists (redirect in flight) — the login wall must never flash at
  // an owner who is already signed in.
  const showAuthActions = !isLoading && !session;

  const covered = useOpeningStore((s) => s.stage === 'covering' && !s.onWelcome);
  // With the opening on, the clock is light here as it is all through the film.
  const openingOn = useOpeningStore((s) => s.enabled);
  // Padded from the hook, whose insets are there on the first render. The native SafeAreaView
  // learns its own a pass later, which would move the mark after the film had aimed at it.
  const { top, bottom } = useSafeAreaInsets();
  const markRef = useRef<ViewInstance>(null);
  const onMarkLayout = useCallback(() => {
    markRef.current?.measureInWindow((x, y, size) => {
      if (size > 0) noteWelcomeMark({ x, y, size });
    });
  }, []);

  if (covered) return <View style={styles.root} testID="landing-covered" />;

  return (
    <View style={styles.root}>
      {openingOn && focused && <StatusBar style="light" />}
      <NightHeroGround />
      <View style={[styles.safe, { paddingTop: top, paddingBottom: bottom }]}>
        <LandingBody scrolls={scrolls}>
          {/* The mark never moves inside its lockup, so only the hero hears of a shift. */}
          <View style={[styles.hero, scrolls ? styles.heroScrolling : styles.heroFixed]} onLayout={onMarkLayout}>
            {/* Moon + wordmark are one "Culprit" a11y image so a screen reader hears
                the brand once (the moon stays a silent child via accessible={false},
                exactly as it does inside AuthBrandMark). */}
            <View style={styles.lockup} accessible accessibilityRole="image" accessibilityLabel="Culprit">
              <Animated.View ref={markRef} style={{ opacity: openingHandover.mark }}>
                <CulpritMark size={moonSize} ground="night" accessible={false} />
              </Animated.View>
              <Animated.View style={{ opacity: openingHandover.word }}>
                <Text style={styles.wordmark} maxFontSizeMultiplier={WORDMARK_MAX_SCALE}>
                  Culprit
                </Text>
              </Animated.View>
            </View>
            {showAuthActions && (
              <>
                <Animated.View style={wayIn}>
                  <ThemedText style={styles.sub}>
                    Track symptoms, find triggers. Walk into your next vet visit with answers, not guesses.
                  </ThemedText>
                </Animated.View>
                {/* Tertiary affordance, deliberately NOT a filled button — keeps "Create
                    account" the single obvious action while the value previews stay one
                    tap away. */}
                <Animated.View style={wayIn}>
                  <TouchableOpacity
                    onPress={() => router.push('/(auth)/how-it-works')}
                    style={styles.learnMore}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="See how it works"
                    testID="landing-how-it-works"
                  >
                    <ThemedText style={styles.learnMoreText}>See how it works ›</ThemedText>
                  </TouchableOpacity>
                </Animated.View>
              </>
            )}
          </View>

          {/* Pinned + persistent once the session decision lands (spec §4); at the
              accessibility sizes it scrolls with the hero, below the fold. */}
          {showAuthActions && (
            <Animated.View style={[styles.cta, wayIn]}>
              <PrimaryButton
                label="Create account"
                onPress={() => router.push('/(auth)/signup')}
                // The action on the night ground: moonlight, since indigo cannot show
                // on the indigo night (CUL-2200, C3).
                variant="night"
                testID="landing-create-account"
              />
              <TouchableOpacity
                onPress={() => router.push('/(auth)/login')}
                style={styles.loginButton}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Log in"
                testID="landing-log-in"
              >
                <ThemedText style={styles.loginText}>Log in</ThemedText>
              </TouchableOpacity>
            </Animated.View>
          )}
        </LandingBody>
      </View>
    </View>
  );
}

/** The words and the buttons rise their last few points as they come up (the mock's 10). */
const wayIn = {
  opacity: openingHandover.way,
  transform: [{ translateY: openingHandover.way.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
};

// The Landing's column: a scroll whose content grows to fill at the accessibility sizes,
// the plain fixed column at every other size (see `scrolls` above). Crossing the threshold
// remounts the hero and buttons; the focus and redirect state live in the screen above.
function LandingBody({ scrolls, children }: { scrolls: boolean; children: ReactNode }) {
  if (!scrolls) return <>{children}</>;
  return (
    <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} bounces={false}>
      {children}
    </ScrollView>
  );
}

// The wordmark's text-scale cap (PM, 2026-10-30, CUL-2278): at AX5 "Culprit" grew to
// ~301pt, past a 320 phone's 272pt column, and lost its first and last letters. It is the
// brand, one word, and never wraps, so it stops growing where it still fits. Newsreader
// sets "Culprit" 84.4pt wide at 28pt, so 3.22 fills the column exactly; 3.1 (262pt) is the
// largest tenth that keeps room for iOS's shaping to differ from Chromium's by a few
// points. Every size through AX3 (2.643) scales under the cap, untouched.
const WORDMARK_MAX_SCALE = 3.1;

const styles = StyleSheet.create({
  // Night ground base sits behind the SVG + safe areas so the field is full-bleed
  // even before/around the SVG paints (no light flash at the edges).
  root: {
    flex: 1,
    backgroundColor: theme.colorBrandNight,
  },
  safe: {
    flex: 1,
    paddingHorizontal: theme.space3,
  },
  scroll: {
    flexGrow: 1,
  },
  // The fixed column: the hero takes what the buttons leave.
  heroFixed: {
    flex: 1,
  },
  // In the scroll a zero flex basis would collapse the hero to the buttons' leftovers, so
  // it grows from its own height. Its own entry, never an override of `flex: 1`: web drops
  // an undefined style key, so `flex: undefined` would leave the basis at zero there.
  heroScrolling: {
    flexGrow: 1,
  },
  hero: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space2,
  },
  lockup: {
    alignItems: 'center',
    gap: theme.space1,
  },
  // "Culprit" in the Newsreader display face on the moonlight fill (15.8:1). No
  // fontWeight — only the 400 face is loaded (constants/theme.ts note).
  wordmark: {
    fontFamily: theme.fontDisplay,
    fontSize: theme.text2XL,
    color: theme.colorMoonlight,
    letterSpacing: theme.trackingTight,
  },
  sub: {
    fontSize: theme.textMD,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextOnNightMuted,
    textAlign: 'center',
    paddingHorizontal: theme.space2,
  },
  learnMore: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: theme.space1,
  },
  learnMoreText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    // A link is an action, and on the night the action is moonlight (CUL-2200, C3).
    color: colorRoles.action.onNight,
  },
  cta: {
    gap: theme.space1,
    paddingTop: theme.space1,
    paddingBottom: theme.space2,
  },
  loginButton: {
    minHeight: theme.space5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loginText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextOnNight,
  },
});
