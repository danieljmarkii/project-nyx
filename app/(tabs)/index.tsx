import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type ViewInstance, type ScrollViewInstance, AppState, Dimensions, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from 'expo-router';
import { useEvents } from '../../hooks/useEvents';
import { useSyncStore } from '../../store/syncStore';
import { usePetStore } from '../../store/petStore';
import { useEventStore } from '../../store/eventStore';
import { snackbarEpoch, useSnackbarStore } from '../../store/snackbarStore';
import { REFRESH_NOT_REACHED } from '../../constants/refreshCopy';
import { theme } from '../../constants/theme';
import { pullToRefresh } from '../../lib/sync';
import { regenerateSignal } from '../../lib/signal';
import { HomeHeader } from '../../components/home/HomeHeader';
import { PullToRefreshSky } from '../../components/home/PullToRefreshSky';
import { CrossPetSafetyBanner } from '../../components/home/CrossPetSafetyBanner';
import { SignalZone } from '../../components/home/SignalZone';
import { FollowUpLine } from '../../components/home/FollowUpLine';
import { CopiedLinkOfferSlot } from '../../components/home/CopiedLinkOffer';
import { TrialStrip } from '../../components/home/TrialStrip';
import { AppointmentStrip } from '../../components/vetvisits/AppointmentStrip';
import { LookExits, exitVisibility, lookRectInPage, type LayoutBox } from '../../components/home/LookExits';
import { pullThreshold } from '../../lib/haptics';
import { useDietTrial } from '../../hooks/useDietTrial';
import { resolveTrialStrip, notEatingFact, trialResponseSoFarLine } from '../../lib/dietTrialCard';
import { readIntakeDecline, vomitLineMayReassure } from '../../lib/dietTrialFacts';
import { TodayCard } from '../../components/surfaces/home/TodayCard';
import { CoverageDoor } from '../../components/surfaces/home/CoverageDoor';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { useUiStore } from '../../store/uiStore';
import { useCanvas } from '../../hooks/useLayoutClass';
import { homeFeedBleed, homeFeedStyles } from '../../components/home/homeFeedLayout';
import { RowSpeechContext, type RowSpeech } from '../../components/dayRow/rowSpeech';
import { RunRevealContext, useRunRevealHost } from '../../components/motion/runRevealMotion';

/**
 * The slice of the tab navigator this screen needs to hear a Home-tab re-tap.
 * `addListener` returns its own unsubscribe, which is what the effect below cleans
 * up with.
 */
type TabPressNavigation = {
  isFocused: () => boolean;
  addListener: (event: 'tabPress', callback: () => void) => () => void;
};

// Keep the "Checking for anything new…" band up long enough to read, even if the
// sync + regen return almost instantly (the band would otherwise flash).
const MIN_REFRESH_MS = 700;

export default function HomeScreen() {
  const { loadTodayEvents } = useEvents();
  // B-054 §6 — reactive refresh-after-hydrate: re-read Today whenever a sync
  // cycle finishes, so rows another device pushed appear without a reload.
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  // Scroll-to-top on a Home-tab re-tap (CUL-600, spec §2 SHOULD). The header's
  // CulpritMark used to own this jump; D4 retired the mark, so the standard platform
  // affordance replaces it rather than the behaviour being lost. The Signal zone is
  // the FIRST thing in the scroll body (right under the banner), so "scroll to the
  // Signal" is just scrolling to top — no measured y-offset/onLayout tracking needed.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [refreshing, setRefreshing] = useState(false);
  // The Noticed grid's pinned exits (CUL-871, T-21) need three numbers Home is the only
  // one that has: where the look header sits in the scroll content, how far the feed is
  // scrolled, and how tall the viewport is. They are held here rather than in the card
  // because the card cannot see two of them — and drawn by `LookExits`, which decides
  // from them (`exitVisibility`) rather than being told. The header measures inside the
  // Today card, so its rect is the card's box in the scroll content composed with the
  // header's box inside the card (CUL-1220, BRK-16).
  const [todayCardBox, setTodayCardBox] = useState<LayoutBox | null>(null);
  const [lookHeaderBox, setLookHeaderBox] = useState<LayoutBox | null>(null);
  // At regular Home lays out for the canvas (CUL-2239): the feed steps out of the root
  // column to the window, and the Signal's column leads with Today beside it. Null at
  // compact, where the two columns stack into main's one. The Today column's box (its
  // page y for the look's rect, its x and width for the exits) is measured at every
  // width, never derived from the split's flex arithmetic.
  const canvas = useCanvas();
  const [splitOrigin, setSplitOrigin] = useState<{ x: number; y: number } | null>(null);
  const [todayColumn, setTodayColumn] = useState<{ x: number; y: number; width: number } | null>(null);
  // The scroll offset lives in a ref, and reaches state (re-rendering the whole feed)
  // only while the Noticed grid is open: `LookExits` draws nothing unless the grid has
  // published its overlay, so a scroll with the grid closed has nothing to repaint.
  // Setting state on every event re-rendered Home ten times a second for every account.
  const scrollYRef = useRef(0);
  const [scrollY, setScrollY] = useState(0);
  const gridOpen = useUiStore((s) => s.captureOverlay !== null);
  // The grid opens at the offset the ref kept while it was closed. A LAYOUT effect, so
  // the frame that first draws the exits is never painted against a stale offset.
  useLayoutEffect(() => {
    if (gridOpen) setScrollY(scrollYRef.current);
  }, [gridOpen]);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  // A run that opens out of sight moves the feed just far enough to show its first meal
  // (CUL-1735, D3). The body View is the scroll's frame, so it is the viewport measured.
  const bodyRef = useRef<ViewInstance>(null);
  const runReveal = useRunRevealHost({
    measureViewport: (done) => bodyRef.current?.measureInWindow((_x, y, _w, h) => done(y, y + h)),
    scrollBy: (dy) => scrollRef.current?.scrollTo({ y: scrollYRef.current + dy, animated: !reducedMotionNow() }),
    windowHeight: () => Dimensions.get('window').height,
  });

  // Re-tapping the Home tab scrolls the feed back to the Signal (spec §2 SHOULD).
  // NyxTabBar already emits `tabPress` on every press, addressed to the tapped
  // route's key, so this listener only ever hears Home's own taps. The focus check is
  // what makes it a RE-tap: arriving at Home from another tab leaves the scroll
  // position where the owner left it, which is what every platform does.
  //
  // `useNavigation()` is typed as the generic navigator prop, whose `addListener`
  // union has no `tabPress` — that event belongs to the tab navigator specifically,
  // and react-navigation is a transitive dependency of expo-router rather than one we
  // declare. So the two members this screen actually uses are named structurally and
  // the cast happens once, at the boundary, instead of an `as never` per argument
  // (the same call NyxTabBar's local `TabBarProps` makes for the same reason).
  //
  // Under Reduce Motion the feed jumps (CUL-1123), read at the tap.
  const navigation = useNavigation() as unknown as TabPressNavigation;
  useEffect(
    () =>
      navigation.addListener('tabPress', () => {
        if (navigation.isFocused()) {
          scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotionNow() });
        }
      }),
    [navigation],
  );
  // Same loader as the Pet-tab card, so the two surfaces cannot disagree about
  // the same trial (B-417 PR 4). `inputIsForPet` fails closed for B-789 below.
  const activePetId = usePetStore((s) => s.activePet?.id ?? null);
  // The spine's rows may speak a read that lands only while Home is the screen in front
  // (CUL-1224, BRK-28; `components/dayRow/rowSpeech.ts`). Today's rows are the active
  // pet's record (TodayCard reads that pet's day), so its name is the record's.
  const todayPetName = usePetStore((s) => s.activePet?.name ?? null);
  const rowSpeech = useMemo<RowSpeech>(
    () => ({ petName: todayPetName, mayAnnounce: () => navigation.isFocused() && AppState.currentState === 'active' }),
    [todayPetName, navigation],
  );
  const {
    input: trialInput,
    inputIsForPet: trialFactsFresh,
    loadedPetId: trialPetId,
  } = useDietTrial(activePetId);
  // CUL-1975 — the active pet's own intake-decline read, tagged with the pet it answered
  // for so a switch never lends one pet's "eating fine" to another (C-9). Re-read on a
  // sync and on a local log (`todayEvents` is a new array on every write), so a refused
  // meal logged offline reaches the withhold without waiting for the Signal.
  const activeSpecies = usePetStore((s) => s.activePet?.species ?? null);
  const todayEvents = useEventStore((s) => s.todayEvents);
  const [deviceIntake, setDeviceIntake] = useState<{ petId: string; declining: boolean | null } | null>(null);
  useEffect(() => {
    if (!activePetId || !activeSpecies) {
      setDeviceIntake(null);
      return;
    }
    let cancelled = false;
    readIntakeDecline({ id: activePetId, name: todayPetName ?? 'your pet', species: activeSpecies }, Date.now())
      // `null` is a check that did not answer (CUL-1972), kept apart from `[]`.
      .then((facts) => (facts === null ? null : facts.length > 0))
      .catch(() => null)
      .then((declining) => {
        if (!cancelled) setDeviceIntake({ petId: activePetId, declining });
      });
    return () => {
      cancelled = true;
    };
  }, [activePetId, activeSpecies, todayPetName, hydrationTick, todayEvents]);
  // Derived in render, so the instant the active pet changes the old answer stops counting.
  const deviceSaysEating = deviceIntake?.petId === activePetId && deviceIntake.declining === false;
  // B-789 (§5.2) — withhold every falling vomit pair on the Signal (the event-driven trial_response
  // `fewer` card, and since CUL-1216 a falling vomit reflection, the lead card's week line
  // and a vomit chronicity card's compare) whenever the active pet's
  // record carries a NOT-EATING concern (a live intake decline or a diet refusal). The card fires
  // from the server `trial_response` finding, which is blind to the refusal: a diet-trial cat
  // refusing the prescribed diet from day 1 has uniform-low intake, so the relative-decline detector
  // never fires and no safety card leads — yet a reassuring "0 vomiting · was 20" would render over a
  // starving cat. Computed from the SAME `trialInput` the strip below withholds a falling vomit line on
  // (`notEatingFact`), so the card and the strip can never disagree about the same refusal. Null,
  // a trial read in part (CUL-3554), withholds too: it is not evidence of eating.
  //
  // FAIL CLOSED on stale/unloaded facts (adversarial-reviewer): `useDietTrial` loads async and is
  // heavier than the Signal-cache read, and it RETAINS the previous pet's `trialInput` across a
  // switch — so a non-null `trialInput` is not proof it belongs to the pet the Signal is for, and a
  // plain `trialInput ? … : false` let the reassuring card render before the facts landed (cold
  // start) or over the wrong pet (a switch). Absence of a refusal fact during a load is NOT evidence
  // of eating (n=1 never reassures), so suppress until the facts are confirmed for the active pet
  // (`inputIsForPet`). That flag stays true across a same-pet sync, so this never flickers the
  // card on a routine refresh.
  //
  // CUL-1975 — and the device's OWN eating check, for every pet. For a pet with no trial,
  // `trialInput` is the loader's base input (no decline fields: the loader returns before
  // its decline read), so the line above reads `false` and only a Signal that already
  // holds an `intake_decline` could withhold — a stale cache (offline logging, a rating
  // added after the fact) left "vomited 2 times this week, down from 5" over a cat the
  // phone can see has stopped eating. Get ready made the same fix (CUL-1093). Unknown
  // withholds (CUL-1972): a check that threw, one not yet answered, or one answered for
  // another pet is not evidence of eating, so only a confirmed "no decline" for the
  // active pet lets the pair through.
  const withholdFallingVomit =
    (trialFactsFresh && trialInput ? notEatingFact(trialInput) !== false : !trialFactsFresh) ||
    !deviceSaysEating;
  // CUL-1360 — the trial row, for the Signal's anchor: which trial a cached trial finding
  // counted. From the same `trialInput`, only once it is confirmed for the active pet (the
  // pet it names is checked again inside the zone), so a switch never anchors one pet's
  // findings on another pet's trial.
  const signalTrial =
    trialFactsFresh && trialInput && trialPetId
      ? { petId: trialPetId, trial: trialInput.trial, nowMs: trialInput.nowMs }
      : null;
  // B-789 — the trial strip's standing vomit line (CUL-13) is the SAME reassuring summary the card
  // carries, and `resolveTrialStrip` reads the retained `trialInput` directly, so across a pet switch it
  // can lag onto the previous (eating) pet's count over a now-active refuser. Withhold that ONE line
  // until the active pet's facts are confirmed (the same fail-closed rule as the card), so the strip and
  // the card can never disagree about the same refusal — not even during the switch window. The rest of
  // the strip is untouched, and a fresh input passes through unchanged, so the steady state is
  // byte-identical (`resolveTrialStrip` already withholds this line on a not-eating record, unless it rose: CUL-3660).
  // CUL-871 / CUL-873 — the SAME register, read for a different question, handed down as
  // THREE states because the Noticed card has two readers of it that must take ignorance
  // opposite ways (C-12: ask what its `null` costs THIS caller).
  //
  //   • the EMERGENCY DOOR reads `=== true` — a positive fact or nothing, never ignorance
  //     (T-20). A door that escalated on unloaded facts would read *Call your vet today.*
  //     forever for a healthy pet whose trial card failed to load once: cry wolf.
  //   • the WITHHELD PREDICATE reads `null` as unanswered and fails CLOSED. Drawing a
  //     quiet run before the facts land is the direction that cannot be taken back.
  //
  // `withholdFallingVomit` above is a third reading of the same register — "may this card
  // reassure?" — and it collapses ignorance to suppression for its own reason. Three
  // questions, one fact, each answer named where it is read.
  // `notEatingFact`, not `isAnimalNotEating`: a trial read whose eating check did not
  // answer is null here (CUL-1972), so the withheld predicate fails closed on it while
  // the door, reading `=== true`, stays shut.
  const trialNotEating: boolean | null =
    trialFactsFresh && trialInput ? notEatingFact(trialInput) : null;
  const rawTrialStrip = trialInput ? resolveTrialStrip(trialInput) : null;
  // CUL-1975 — the strip's vomit line is the same reassuring summary, so the device's own
  // eating check withholds its falling form too: `resolveTrialStrip` reads the trial
  // input's declines, which are `[]` when that read threw (CUL-1972).
  // The FALL only (the adversarial pass, #7): with the check merely unanswered nothing
  // louder leads Home, so a rising count keeps its line. `!trialFactsFresh` keeps its
  // whole-line rule, which is about whose facts these are.
  // A check that did not answer keeps the count without the comparison (CUL-3554); one that found
  // a decline, or facts that are another pet's, take the whole line.
  const deviceUnknown = deviceIntake?.petId !== activePetId || deviceIntake.declining === null;
  const counts = trialInput?.trialResponse ?? null;
  const trialStripModel =
    rawTrialStrip && (!trialFactsFresh || (!deviceSaysEating && vomitLineMayReassure(counts)))
      ? {
          ...rawTrialStrip,
          trialResponseLine:
            trialFactsFresh && deviceUnknown && counts && rawTrialStrip.trialResponseLine !== null
              ? trialResponseSoFarLine(counts)
              : null,
        }
      : rawTrialStrip;
  // Design v2 — the whole day (D2-4 / CUL-1066; GA by CUL-1071). Today is the spine with
  // the look as its header, the medication strip's one-tap write is retired (a dose is a
  // fact on the spine once logged; Q1 ruled "that's the FAB's job"), the Trend card is
  // retired, and the coverage door closes the feed.
  const todayColumnTop = splitOrigin && todayColumn ? splitOrigin.y + todayColumn.y : null;
  const pinnedRect = lookRectInPage(todayCardBox, lookHeaderBox, todayColumnTop);
  // The exits hold to the Today column at regular, at the same reach past its edges the
  // body's padding gives them over the one column at compact.
  const exitsFrame =
    canvas && splitOrigin && todayColumn
      ? { left: splitOrigin.x + todayColumn.x - theme.space3, width: todayColumn.width + 2 * theme.space3 }
      : null;

  useEffect(() => {
    loadTodayEvents();
  }, [loadTodayEvents, hydrationTick]);

  // Manual pull-to-refresh (B-284 §5): sync down any other-device writes AND
  // regenerate the Signal, so a pull genuinely "checks for anything new". The night
  // band (PullToRefreshSky) is the only indicator — the RefreshControl's native
  // spinner is hidden (transparent). A failed refresh leaves prior data, and a sync that
  // could not read the server says so (CUL-3437): with no signal another phone's entries
  // are missing and the band would otherwise close as if it had checked.
  const onRefresh = useCallback(async () => {
    // The threshold itself: RN only calls onRefresh once the pull is committed, so an
    // abandoned half-pull never buzzes.
    pullThreshold();
    const started = Date.now();
    setRefreshing(true);
    const pet = usePetStore.getState().activePet;
    const epoch = snackbarEpoch();
    let reached = false;
    try {
      [reached] = await Promise.all([
        pullToRefresh().catch((e) => {
          console.warn('[home] refresh sync failed:', e);
          return false;
        }),
        pet
          ? regenerateSignal(pet.id).catch((e) => console.warn('[home] refresh signal failed:', e))
          : Promise.resolve(),
      ]);
      // The cycle is run directly here (not via the useSync wrapper), so it never
      // bumps the hydration tick the Today card re-reads on. Bump it so a pull refreshes
      // Today too — not just the Signal, which regenerateSignal ticks itself.
      useSyncStore.getState().bumpHydrationTick();
    } finally {
      const elapsed = Date.now() - started;
      if (elapsed < MIN_REFRESH_MS) {
        await new Promise((r) => setTimeout(r, MIN_REFRESH_MS - elapsed));
      }
      setRefreshing(false);
    }
    // Polite: it never takes down an Undo.
    if (!reached) useSnackbarStore.getState().show({ message: REFRESH_NOT_REACHED }, { polite: true, epoch });
  }, []);

  // The feed's two halves (CUL-2239): stacked at compact, in main's order; side by side
  // at regular.
  const lead = (
    <>
      {/* Cross-pet safety banner (multi-pet §4) — ABOVE the Signal because it
          belongs to a DIFFERENT pet; renders nothing for single-pet households
          or when no other pet has a cached safety finding. */}
      <CrossPetSafetyBanner />
      {/* GAP-13 (CUL-1566): the zone speaks a safety finding that arrives while Home is
          in front, through the same focus check the spine's rows ask. The zone names
          its own pet; it reads only `mayAnnounce` from this. */}
      <RowSpeechContext.Provider value={rowSpeech}>
        <SignalZone
          withholdFallingVomit={withholdFallingVomit}
          signalTrial={signalTrial}
          trialNotEating={trialNotEating}
        />
      </RowSpeechContext.Provider>
      {/* Engines v3 PR-36 (CUL-1419) — "What did the vet say?" once a call's question
          is due: one navigation line under the Signal, never a card or a control (C-33).
          Dark behind engines_v3_en14. */}
      <FollowUpLine />
      {/* Links PR-15 (CUL-3224, D-V2): a copied link, offered after the Signal so it is never
          above a safety or concern card (P3). Dark behind `links`; it writes nothing. */}
      <CopiedLinkOfferSlot />
      {/* B-417 §4.2 — a running trial gets a compact strip here, BELOW Signal
          and ABOVE Today. Deliberate: Principle 3 says safety insights always
          lead, and a trial is context, not an insight. `resolveTrialStrip`
          returns null unless a trial is ACTIVE, so Home gains nothing when
          there isn't one. */}
      {/* CUL-903 VV-5 (§4.1 A2) — the appointment strip, BETWEEN the Signal and the
          trial strip, in the trial strip's register for the same reason the strip
          below it gives: a visit that is coming is CONTEXT, not an insight, so a
          live safety or intake card keeps its place above it with its own ask
          intact. Nothing here changes, dates or re-phrases a Signal string because
          an appointment exists, and the strip never gains urgency styling.

          It draws nothing unless this pet has a booking inside the five-day window
          (or one whose day just passed, asked once).

          It carries ONE write: *It didn't* → `cancelled_at`. That is Home's third
          write class and a Tier-2 amendment to `docs/nyx-med-strip-requirements.md`
          §0.1, PM-approved 2026-09-11 as one CONFIRMATION and no form — see the
          component header and `guards/homeWrites.test.ts`. */}
      <AppointmentStrip />
      <TrialStrip model={trialStripModel} petId={trialPetId} />
    </>
  );
  const today = (
    <>
      {/* D2-4 — Today as a spine with the look as its header (the slot CUL-864 ruled
          for the look, after the standing strips and before Today: the look is the
          owner's own observation, not an insight), then the coverage door (the one
          door to Patterns on Home; left-aligned, C-5). The header's rect feeds the
          pinned exits (T-21). `trialNotEating` is the trial's own refusal register,
          THREE-STATE (CUL-873); see its declaration above. */}
      <RowSpeechContext.Provider value={rowSpeech}>
        <RunRevealContext.Provider value={runReveal.request}>
          <TodayCard
            trialNotEating={trialNotEating}
            onLayout={(e) => setTodayCardBox({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })}
            onLookLayout={(e) =>
              setLookHeaderBox({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })
            }
          />
        </RunRevealContext.Provider>
      </RowSpeechContext.Provider>
      <CoverageDoor />
    </>
  );

  const exits = (
    <LookExits
      {...exitVisibility({
        cardTop: pinnedRect?.top ?? null,
        cardHeight: pinnedRect?.height ?? null,
        scrollY,
        viewportHeight,
      })}
    />
  );

  return (
    // 'top' is intentionally NOT a SafeAreaView edge here — the HomeHeader owns
    // the top inset so its white surface bleeds behind the status bar. Letting
    // SafeAreaView pad the top would paint the inset with the grey screen bg,
    // leaving a grey strip above the white header.
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      {/* Pinned identity strip (B-076) — stays put while the zones scroll, so
          the AI Signal still leads the scrollable intelligence surface. */}
      <HomeHeader />
      {/* Relative wrapper so the pull-to-refresh night band overlays the top of the
          feed (below the pinned header, so it's already clear of the safe-area inset). */}
      <View
        ref={bodyRef}
        style={[styles.body, homeFeedBleed(canvas)]}
        onLayout={(e) => setViewportHeight(e.nativeEvent.layout.height)}
      >
        <PullToRefreshSky active={refreshing} />
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={homeFeedStyles.scroll}
          showsVerticalScrollIndicator={false}
          onScroll={(e) => {
            scrollYRef.current = e.nativeEvent.contentOffset.y;
            if (gridOpen) setScrollY(scrollYRef.current);
          }}
          // 16ms would repaint the exits every frame for a decision that only changes
          // at two thresholds; 100ms is under the eye's tolerance for a control
          // appearing and costs a fraction of the bridge traffic.
          scrollEventThrottle={100}
          onContentSizeChange={runReveal.onContentSizeChange}
          // The owner has taken the feed: a reveal not yet landed never does.
          onScrollBeginDrag={runReveal.cancel}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              // Hide the native indicator — the night band is the only feedback.
              tintColor="transparent"
              colors={['transparent']}
            />
          }
        >
          {/* Principle 3 at regular: the Signal's column is the first one, read first and
              leading at the top of the feed, so a safety card leads exactly as it does on a
              phone; Today and the coverage door sit beside it, and a screen reader walks the
              phone's order. One tree at every width, so a fold or an unfold restyles the
              feed and never remounts it (a half-picked look, an open run, survive). At
              compact both columns stack with the feed's own gap, drawing main's pixels. */}
          <View
            testID="home-split"
            style={[styles.split, canvas && styles.splitRow]}
            onLayout={(e) => setSplitOrigin({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y })}
          >
            <View testID="home-column-lead" style={[styles.splitColumn, canvas && styles.splitColumnShare]}>
              {lead}
            </View>
            <View
              testID="home-column-today"
              style={[styles.splitColumn, canvas && styles.splitColumnShare]}
              onLayout={(e) =>
                setTodayColumn({ x: e.nativeEvent.layout.x, y: e.nativeEvent.layout.y, width: e.nativeEvent.layout.width })
              }
            >
              {today}
            </View>
          </View>
        </ScrollView>
        {/* The second absolute layer (the first is the night band above). It draws
            nothing at all unless the Noticed grid is open — `LookExits` reads the card's
            published handles and returns null otherwise. */}
        {exitsFrame ? (
          <View testID="home-exits-frame" style={[styles.exitsFrame, exitsFrame]} pointerEvents="box-none">
            {exits}
          </View>
        ) : (
          exits
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colorNeutralLight },
  body: { flex: 1 },
  // The feed's scroll padding and its bleed: components/home/homeFeedLayout.ts.
  // CUL-2239: the feed's two columns, each stacking with the feed's gap. At compact they
  // stack too; at regular they share the row equally, top-aligned so the Signal's column
  // never sinks to meet Today's height.
  split: { gap: theme.space3 },
  splitRow: { flexDirection: 'row', alignItems: 'flex-start' },
  splitColumn: { gap: theme.space3 },
  splitColumnShare: { flex: 1, minWidth: 0 },
  exitsFrame: { position: 'absolute', top: 0, bottom: 0 },
});
