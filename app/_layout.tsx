import { useEffect, useRef } from 'react';
import { lockPortrait } from '../lib/screenOrientation';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import * as Linking from 'expo-linking';
import { fontMap } from '../lib/fonts';
import { supabase } from '../lib/supabase';
import {
  useAuthStore,
  loadPersistedRecoveryGate,
  releaseRecoveryGate,
} from '../store/authStore';
import { usePetStore } from '../store/petStore';
import { initDb } from '../lib/db';
import { clipWipeForSignOut, consumeClipLossConfirmation, wipeLocalSession } from '../lib/session';
import {
  coldStartDecision,
  coldStartResume,
  signedOutRoute,
  navigateAfterSignOut,
  recoveryAdoption,
  readUnlessSignedOut,
  recoveryOwnsColdStart,
} from '../lib/authRouting';
import { isAuthDeepLink } from '../lib/authDeepLink';
import { isRecoveryDeepLink } from '../lib/passwordRecovery';
import {
  handleRecoveryDeepLink,
  abandonRecovery,
  loadRecoveryPhase,
  clearRecoveryPhase,
  discardInterruptedRecovery,
} from '../lib/recoveryDeepLink';
import { currentSignOutEpoch } from '../lib/signOutEpoch';
import { isSignOutWriteFenceUp } from '../lib/signOutWriteFence';
import { clearSharedLinkOnReturn, clearSharedLinkWithoutSession, ensureShareBinding } from '../lib/sharedLink';
import { PASSWORD_RECOVERY_ENABLED } from '../constants/flags';
import { purgeRetiredStorage } from '../lib/retiredStorage';
import { useSync } from '../hooks/useSync';
import { PendingReportKeepsHost } from '../components/reportV2/PendingReportKeepsHost';
import { currentKeepUser, noteSignedOutKeepLoss, pendingKeepCount } from '../lib/reportKeep';
import { useKeepLossStore } from '../store/keepLossStore';
import { useSyncTimezone } from '../hooks/useSyncTimezone';
import { useClaimSignUpName } from '../hooks/useClaimSignUpName';
import { useWidgetSnapshots } from '../hooks/useWidgetSnapshots';
import { useNotificationScheduling } from '../hooks/useNotificationScheduling';
import { useFollowUpNotificationSync } from '../hooks/useFollowUps';
import { useVetReminderSync } from '../hooks/useVetReminders';
import { useAppActive } from '../hooks/useAppActive';
import { initAppConfig, refreshAppConfig } from '../hooks/useAppConfig';
import { hydrateBetaOptIns } from '../lib/betaFeatures';
import { MealCompletionCard } from '../components/ui/MealCompletionCard';
import { IntakeDoorHost } from '../components/log/IntakeDoorHost';
import { LogSheetHost } from '../components/log/LogSheetHost';
import { MedicationCompletionCard } from '../components/ui/MedicationCompletionCard';
import { NamedCompletionCard } from '../components/ui/NamedCompletionCard';
import { Snackbar } from '../components/ui/Snackbar';
import { ColdStartOverlay } from '../components/ColdStartOverlay';
import { LayoutColumn, heldScreenLayout } from '../components/ui/LayoutColumn';
import { FlightHost } from '../components/motion/FlightHost';
import { Opening } from '../components/motion/Opening';
import { noteSessionRetained, startOpeningRead, useOpeningStore } from '../store/openingStore';
import { startReducedMotionRead, useReducedMotionStore } from '../store/reducedMotionStore';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { recordRouteOptions } from '../lib/recordRoute';
import { installCrashHandlers } from '../lib/crashHandlers';
import { CrashBoundary } from '../components/CrashBoundary';
import { clearExamCopy } from '../lib/examRoomCopy';

// Hold the native splash until the font gate releases, so the first painted
// frame is already in the v1.2 faces — no system→custom flash, and no blank
// frame between the auto-hidden splash and the first render (the failure mode of
// a bare `return null` gate). Errors are swallowed: a splash-control hiccup must
// never block startup.
SplashScreen.preventAutoHideAsync().catch(() => {});

// CUL-1123: ask the OS for Reduce Motion now, at module load, so the answer is in
// flight before the first render; the gate below waits for it beside the fonts. Every
// `useReducedMotion()` in the tree then reads the real value on its first render.
startReducedMotionRead();

// CUL-3360: what the phone remembers of the opening (its switch, its setting, the day the
// long one last played), in flight at the same moment and waited for by the same gate.
startOpeningRead();

// CUL-1841: a fatal global error and an unhandled promise rejection land on the one
// designed crash screen, installed at module load so a failure during the first render
// is already covered. Nothing about the error leaves the phone.
installCrashHandlers();

// CUL-2429: the exam room's offline copy (the whole record, band photos included) is deleted when
// the room closes, but a crash or a kill with the room open skips that. Sweep it here, at module
// load, so it runs before any route (a deep link to the room included) can mount and read it. A
// copy never outlives the next launch. Never throws.
clearExamCopy();

const STANDS_STILL = { animation: 'none' } as const;

// The boundary sits above everything this file renders, so a render error in the root
// layout itself lands on the same screen as one in any route below it.
export default function RootLayout() {
  return (
    <CrashBoundary>
      <RootLayoutTree />
    </CrashBoundary>
  );
}

function RootLayoutTree() {
  const { setSession, setLoading } = useAuthStore();
  const { isOnboarded } = usePetStore();

  // Font-load gate: hold the tree until the v1.2 faces resolve so type never
  // flashes from system → custom on first paint. On a load error we render
  // anyway (system fallback) rather than brick the app on a font fetch.
  const [fontsLoaded, fontError] = useFonts(fontMap);

  useSync();
  // B-290: keep the App Group widget snapshots current — debounced re-publish on
  // event/pet-store changes + each hydration tick. Inert off iOS.
  useWidgetSnapshots();
  // B-085: keep user_profiles.timezone populated with the device zone so the
  // detection engine's detector ⑥ can run (engine input only — never surfaced).
  useSyncTimezone();
  // CUL-3440: the name typed at sign up reaches the profile on every way of signing in.
  useClaimSignUpName();
  // B-661 PR 4: reconcile the 9pm daily-summary schedule against the owner's
  // preference on each foreground, and route a notification tap to /day-summary
  // (behind the auth gate). Inert until PR 3 ships the toggle — nothing is enabled,
  // so it only ever cancels a stray schedule (a second sign-out-leak backstop).
  useNotificationScheduling();
  // Engines v3 PR-36: the follow-up's question after "I've called", reconciled the same way
  // (each foreground and hydration tick). Off unless engines_v3_en14 and the owner's switch.
  useFollowUpNotificationSync();
  // CUL-2727: the vet visit reminders (three days before at 6pm, and the morning of),
  // reconciled the same way plus on every local appointment write. Off until the owner
  // turns the category on (PR-04), so until then it only ever cancels.
  useVetReminderSync();

  // B-329: load the server-flippable app_config flags on start, then refresh on
  // every foreground (a PM flag flip reaches the client without a reinstall). Values
  // are render-only — every gate is re-checked server-side (B-252). Refresh is also
  // fired on sign-in below, since an unauthenticated fetch is RLS-denied.
  const appActive = useAppActive();
  const prevActive = useRef(appActive);
  useEffect(() => {
    initAppConfig().catch(() => {});
    // B-712 PR 3: load the local per-device beta opt-ins (Gate 2, default off) so a
    // cohort owner who turned the widget on keeps it across relaunches. Until this
    // resolves every beta reads off — the safe default (the widget shows the neutral
    // empty door rather than stale real data before opt-in is confirmed).
    hydrateBetaOptIns().catch(() => {});
  }, []);
  useEffect(() => {
    if (appActive && !prevActive.current) {
      refreshAppConfig().catch(() => {});
      // CUL-3253: the app came back to the Landing after a sign-out or a start with no stored
      // session, so a share that landed as that sign-out wiped has no account to go to; it goes
      // now, not at the next cold start. Never on a kept session still restoring (lib/sharedLink).
      if (!useAuthStore.getState().session) clearSharedLinkOnReturn();
    }
    prevActive.current = appActive;
  }, [appActive]);

  useEffect(() => {
    // CUL-2298: the app is portrait; only exam-room mode turns (lib/screenOrientation.ts).
    // iOS holds portrait natively from the plist default; this lock is Android's.
    void lockPortrait();
  }, []);

  useEffect(() => {
    // B-301: drop the retired auth-probe log left on devices that ran builds
    // 33/34. Fire-and-forget — never gates startup.
    purgeRetiredStorage();

    initDb().catch(console.error);

    // CUL-868 / CUL-1222 — the device pass's dev switches, on the console rather than on a
    // screen. `__seedNoticed('<petId>')` seeds three weeks of looks (every Noticed floor
    // is measured in answered days) and refuses any account but the fixture account;
    // `__forceColdStart()` arms one blocking first sync for the next reload. `__DEV__` is
    // false in a release binary and Metro strips the branch, so neither reaches an owner,
    // and no shipped screen carries a control that would have to be hidden from owners.
    // Runbook: docs/device-pass-fixture-runbook.md.
    if (__DEV__) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { seedNoticedLooks } = require('../lib/lookDevSeed');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { forceNextColdStart } = require('../lib/devColdStart');
      (globalThis as Record<string, unknown>).__seedNoticed = seedNoticedLooks;
      (globalThis as Record<string, unknown>).__forceColdStart = forceNextColdStart;
    }

    // Cold start FROM a recovery link (B-280 §6.4): the deep-link handler owns the
    // ENTIRE auth transition — provenance (FR-14), the gate (FR-6), and the
    // wipe-before-exchange (FR-7). Run it instead of the normal cold-start routing
    // so the two do not race on setSession / router.replace. `getLinkingURL()` is
    // synchronous, so this reads the launch URL without racing.
    if (isRecoveryDeepLink(Linking.getLinkingURL())) {
      // Keep isLoading TRUE until the handler has finished routing — releasing it
      // synchronously here would let a consumer of `isLoading` (e.g. the Landing's
      // auth CTAs) observe loading:false with no session and no recovery route yet
      // applied, flashing the login wall on the exact screen Jordan's "lands the
      // owner in the app" rule protects (code-reviewer). `.finally` covers success
      // and failure alike.
      //
      // A gate left armed by an earlier launch is settled FIRST (rls-privacy-reviewer,
      // CUL-1973): a process death mid-reset, then a relaunch by tapping the email again,
      // never runs `initColdStart`'s resume, so a refused link (its marker went with the
      // wipe) would leave the previous owner's session to the listener. The new link
      // supersedes the old reset either way.
      void discardInterruptedRecovery()
        .then((clear) => (clear ? handleRecoveryDeepLink(Linking.getLinkingURL()) : undefined))
        .catch((e: unknown) => console.warn('[recovery] launch failed:', e instanceof Error ? e.message : e))
        .finally(() => setLoading(false));
    } else {
      // Whatever throws, the loading gate opens: a stuck `isLoading` blanks the Landing.
      void initColdStart()
        .catch((e: unknown) => console.warn('[auth] cold start failed:', e instanceof Error ? e.message : e))
        .finally(() => setLoading(false));
    }

    async function initColdStart() {
      // Load the persisted FR-6 gate alongside getSession. A force-quit on the
      // set-password screen (§10 row 21) persists BOTH the recovery session and this
      // gate; without loading it, the restored session would fall through to Home
      // with the password still unchanged (Trap 1). Read in parallel so a normal
      // cold start pays only one round-trip of latency, not two.
      // CUL-1971: behind the sign-out epoch. A SIGNED_OUT that lands while these are
      // in flight owns the session and the routing; adopt nothing it has begun wiping.
      const reads = await readUnlessSignedOut(currentSignOutEpoch, () => Promise.all([
        loadPersistedRecoveryGate(),
        loadRecoveryPhase(),
        supabase.auth.getSession(),
      ]));
      if (!reads) {
        setLoading(false);
        return;
      }
      const [gateArmed, phase, { data: { session }, error }] = reads;
      // A warm recovery link that arrived while these reads were in flight owns the
      // session and the routing now (rls-privacy-reviewer, CUL-1973): its flush queues on
      // auth-js's lock behind this getSession, so its wipe (and the epoch bump) can come
      // AFTER the reads resolve, and adopting A here would land inside its exchange
      // window, where the listener refuses everything. Write and route nothing.
      if (recoveryOwnsColdStart(useAuthStore.getState())) {
        setLoading(false);
        return;
      }
      // The single most diagnostic moment: did the persisted session survive to this
      // cold start? We read `error` too — getSession returns null-WITH-error when the
      // token was within its expiry margin and the refresh network call FAILED
      // (offline/flaky on resume). That is NOT a sign-out; treating it as one is the
      // frequent-logout bug.
      const decision = coldStartDecision(session, error);

      // No gate: any phase left on disk is stale (a reset that finished, or one whose
      // gate write failed). Clear it so it can never vouch for a later resume.
      if (!gateArmed) await clearRecoveryPhase();

      if (gateArmed) {
        // Resume an interrupted reset (§10 row 21), but only for the user the exchange
        // adopted (CUL-1973): the gate alone cannot say whose session the keychain
        // holds, and a process death before the exchange saved B leaves the previous
        // owner A there. `coldStartResume` decides; this only carries it out.
        const resume = coldStartResume({
          sessionUserId: session?.user.id ?? null,
          storeSessionUserId: useAuthStore.getState().session?.user.id ?? null,
          decision,
          phase,
        });
        const store = useAuthStore.getState();
        if (resume.action === 'resume-form') {
          // A live recovery session behind the gate → the set-password form, with its
          // user pinned so the listener and the save adopt and write to no one else.
          store.setRecoveryInProgress(true);
          store.setRecoveryUserId(resume.userId);
          setSession(session);
          router.replace('/(auth)/reset-password');
        } else if (resume.action === 'await-refresh') {
          // A TRANSIENT refresh failure on resume (null-with-error) after an adopted
          // exchange — the recovery session is almost certainly still in storage, so do
          // NOT release the gate over a network blip. Keep it and let autoRefresh
          // recover: the listener adopts its session only if it is the pinned user, and
          // the FR-6 branch renders the form. Land on the auth entry meanwhile (the
          // recovery session guard holds the redirect).
          // A session the listener adopted before the gate loaded and that is not the
          // pinned user is dropped, so the form waits for the pinned user's refresh.
          if (resume.dropStoreSession) setSession(null);
          store.setRecoveryInProgress(true);
          store.setRecoveryUserId(resume.userId);
          router.replace('/(auth)');
          supabase.auth.startAutoRefresh().catch(() => {});
        } else if (resume.action === 'reconcile') {
          // The exchange never adopted this session, or adopted someone else: end the
          // reset the FR-15 way (failure state, local sign-out with the keychain purge,
          // gate released) and land on "Couldn't finish that", which offers a fresh
          // link. The store is nulled first, synchronously, in case the listener
          // adopted the stored session before the gate had loaded. The wipe runs here
          // too: the death may have come before the handler's own (§6.4 step 4), and a
          // sign-out that falls back to the keychain purge emits no SIGNED_OUT to run it.
          // The window opens first, synchronously, so an emission of A during the wipe
          // is refused rather than racing a second reconcile. Not awaited: the reconcile's
          // signOut POSTs /logout, which RN never times out, and the loading gate must not
          // wait on it. The failure screen renders from `recoveryScreen`, set at once.
          store.setRecoveryExchangePending(true);
          store.setRecoveryScreen('failed');
          setSession(null);
          store.setRecoveryInProgress(true);
          router.replace('/(auth)/reset-password');
          void (async () => {
            // CUL-2573: this wipe has no flush and no warning before it; count what it takes.
            const lostUser = await currentKeepUser();
            useKeepLossStore.getState().note(lostUser, await pendingKeepCount(lostUser));
            // Links PR-13 (C2): nobody chose this sign-out, so the phone clips are held for the
            // account that was signed in; any other account signing in purges them.
            await wipeLocalSession({ clips: { kind: 'hold', userId: lostUser } });
            await abandonRecovery('failed');
          })().catch((e: unknown) =>
            console.warn('[recovery] resume reconcile failed:', e instanceof Error ? e.message : e));
        } else {
          // to-auth (null-without-error): the recovery session genuinely expired.
          // Nothing to resume — release the gate and route to auth rather than wedge
          // the owner on a formless set-password screen.
          await releaseRecoveryGate();
          await clearRecoveryPhase();
          router.replace('/(auth)');
        }
      } else if (decision === 'proceed') {
        // Writing the store is the routing: the Landing's session guard replaces to
        // the tabs the moment this write lands (the TestFlight login-every-launch fix).
        setSession(session);
      } else if (decision === 'to-auth') {
        // Genuinely no stored session (fresh install / cold start after a real
        // sign-out). The Signal-led Landing is the unauthenticated entry point.
        setSession(null);
        // CUL-3253: a share that landed as the last sign-out wiped has no account to go to; its
        // address leaves the App Group now rather than at the next sign-in.
        clearSharedLinkWithoutSession();
        // …EXCEPT on a cold start FROM an auth link (B-432 confirmation; B-280
        // recovery). Those links have no session BY DEFINITION — establishing one is
        // their entire job — so the bounce would replace the route expo-router just
        // opened from the link. (A recovery link is handled above; this covers a
        // confirm link and is the general guard.)
        if (!isAuthDeepLink(Linking.getLinkingURL())) {
          router.replace('/(auth)');
        }
      } else {
        // retain — a transient refresh failure. Do NOT null the store: a good
        // session may already have arrived (or is about to) via INITIAL_SESSION or
        // the autoRefresh ticker; setSession(null) here would clobber it and tear
        // down sync. Force an immediate refresh retry instead (B-609 known limit: an
        // offline cold start waits on the Landing).
        // Noted before the gate opens, so the opening never reads "no session" as signed out.
        noteSessionRetained();
        supabase.auth.startAutoRefresh().catch(() => {});
      }
      // Release the initial-load gate only after the session decision above, so a
      // consumer of `isLoading` never observes loading:false with the session not
      // yet applied.
      setLoading(false);
    }

    // Warm deep links (app already running). `handleRecoveryDeepLink` ignores every
    // non-recovery link (the widget's `nyx:///history?…` / `nyx:///log?…`, a confirm
    // link), so attaching this unconditionally is safe and interferes with nothing.
    const linkSub = Linking.addEventListener('url', ({ url }) => {
      void handleRecoveryDeepLink(url);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      // FR-9 (B-054 Trust & Safety gate): a real sign-out is signalled ONLY by
      // SIGNED_OUT — auth-js emits it from _removeSession on every genuine removal
      // (explicit signOut, or a NON-retryable refresh failure), and never for a
      // transient one. So SIGNED_OUT is the sole authority for "route to auth":
      // routing on a bare `!session` used to bounce the owner on a transient
      // INITIAL_SESSION-with-no-session (the sibling of the cold-start bug above).
      if (event === 'SIGNED_OUT') {
        // FR-9 local teardown, extracted to lib/session so the post-deletion
        // fallback (DeleteAccountSheet) runs the identical sequence — one source
        // of truth for the wipe. Awaited so it completes before any subsequent
        // sign-in starts re-hydrating.
        //
        // CUL-2573: a sign-out the owner did not confirm (a refresh failure, the confirm screen's
        // account switch) wipes report copies still waiting to be kept, and its session is
        // already gone, so they cannot be tried. Count them first; `PendingReportKeepsHost` says
        // it after the wipe. Settings' sign-out warned before it and was confirmed; a deleted
        // account has no reports left to keep a copy in.
        const before = useAuthStore.getState();
        await noteSignedOutKeepLoss({ userId: before.session?.user.id ?? null, justDeletedAccount: before.justDeletedAccount });
        // Links PR-13 (C2, T-12, criterion 17): an account deletion, or a sign-out the owner chose
        // past the clip count (Settings, the confirm screen's account switch), purges the phone
        // clips. Any other (a refresh failure, an eviction from another device, a password
        // reset's local sign-out, a chosen one whose count could not be read) holds them for the
        // account that was signed in: the same account signing back in gets them back, any other
        // purges them.
        await wipeLocalSession({
          clips: clipWipeForSignOut({
            deliberateSignOut: before.deliberateSignOut,
            justDeletedAccount: before.justDeletedAccount,
            clipLossConfirmed: consumeClipLossConfirmation(),
            userId: before.session?.user.id ?? null,
          }),
        });
        setSession(null);
        const store = useAuthStore.getState();
        // B-280 §6.4 step 8: a SIGNED_OUT while the recovery gate is STILL armed is
        // the FR-15 reconcile signOut on a FAILED exchange. The recovery handler
        // owns that path's routing (it already showed the failure screen) AND the
        // gate release — so here we run ONLY the teardown, then defer. Routing or
        // releasing the gate here would race the handler. (The FR-7 wipe at step 4
        // fires NO event — it nulls the store directly — so it never reaches here.)
        // MFU-9: this path does not unwind the stack; the Signal route's session fence
        // still draws nothing of the record once the session is null.
        if (store.recoveryInProgress) return;
        // FR-20 (§7.2.4): tell an INVOLUNTARY sign-out (a revoked refresh token — the
        // FR-18 eviction on another device) apart from a deliberate one, and land the
        // former on login with the §5.6b banner that names the likely cause without
        // asserting it. Deletion keeps its own B-039 banner. Gated on the recovery
        // flag inside signedOutRoute so PR 2 stays inert until enablement.
        const route = signedOutRoute({
          justDeletedAccount: store.justDeletedAccount,
          deliberateSignOut: store.deliberateSignOut,
          recoveryEnabled: PASSWORD_RECOVERY_ENABLED,
        });
        if (store.deliberateSignOut) store.setDeliberateSignOut(false); // consume the one-shot
        if (route.armBanner) store.setSignedOutInvoluntarily(true);
        // MFU-9: unwind the stack first, so no record screen stays mounted under auth.
        navigateAfterSignOut(router, route.path);
        return;
      }
      // Only WRITE a session we actually have. A non-SIGNED_OUT event can still carry
      // a null session — auth-js's own INITIAL_SESSION emission does an independent
      // getSession and, on a transient refresh failure, invokes this callback with
      // (INITIAL_SESSION, null) — the sibling of the cold-start bug above. Since
      // SIGNED_OUT is the ONLY authoritative logout (handled above), nulling the
      // store on that transient null would clobber a good session racing in from the
      // getSession callback / autoRefresh and needlessly tear down sync. So set only
      // when present; otherwise leave the last-known session untouched.
      if (session) {
        // During the recovery exchange window adopt NOTHING: the recovery handler adopts
        // exactly the session the exchange returned (CUL-1205), so no emission of the
        // pre-recovery owner A, whatever its name, can reach the store mid-flush
        // (rls-privacy re-reviews). With the gate armed after the window, adopt only the
        // user the reset is for: a resumed retain's later TOKEN_REFRESHED for anyone else
        // ends the reset instead of rendering the form on them (CUL-1973). Inert with no
        // reset under way, so normal auth is untouched.
        const st = useAuthStore.getState();
        const adoption = recoveryAdoption({
          recoveryExchangePending: st.recoveryExchangePending,
          recoveryInProgress: st.recoveryInProgress,
          recoveryUserId: st.recoveryUserId,
          sessionUserId: session.user.id,
        });
        if (adoption === 'refuse') return;
        if (adoption === 'abandon') {
          router.replace('/(auth)/reset-password');
          await abandonRecovery('failed');
          return;
        }
        setSession(session);
        // FR-6 / Trap 1: the recovery exchange's session must land on set-password,
        // never fall through to Home. The Landing guard and the §6.5 tabs gate also
        // enforce this, but pinning it here routes the recovery session correctly the
        // instant it is adopted, regardless of which screen was foreground. Returns
        // before the config fetch — it runs after the reset completes and routes to
        // the tabs.
        if (useAuthStore.getState().recoveryInProgress) {
          router.replace('/(auth)/reset-password');
          return;
        }
        // Config's SELECT policy is `authenticated`, so a fetch only succeeds once a
        // session exists. This one listener covers every fetchable transition:
        // INITIAL_SESSION (cold start with a persisted session), SIGNED_IN, and
        // TOKEN_REFRESHED — so it's the single authoritative "on start"/sign-in fetch,
        // with no duplicate SELECTs from initAppConfig or the getSession callback.
        refreshAppConfig().catch(() => {});
        // Links PR-11 (CUL-3195): Share to Culprit's binding token for this account, kept on
        // the same transitions, so the share extension stamps what it hands over with it.
        // Never while a sign-out's wipe is running: a token written then would outlive it.
        if (!isSignOutWriteFenceUp()) ensureShareBinding(session.user.id);
      }
    });

    return () => {
      linkSub.remove();
      subscription.unsubscribe();
    };
  }, []);

  // Auth init (above) runs in parallel while fonts resolve; only the rendered
  // tree waits. Fonts ready (or a load error → system fallback) releases the
  // gate and hides the native splash that's been held since module load.
  const fontGateReleased = fontsLoaded || !!fontError;
  // CUL-1123: the tree also waits for the Reduce Motion answer, so nothing triggered on
  // mount starts before the app knows whether it may move. The read is a native call
  // started at module load and answers long before the fonts, so this costs nothing in
  // practice; it is bounded (`REDUCED_MOTION_GATE_MS`), so it can never hold the splash.
  const motionGateOpen = useReducedMotionStore((s) => s.gateOpen);
  // CUL-3360: and for the opening's memory, bounded the same way (`OPENING_READ_MS`).
  const openingRead = useOpeningStore((s) => s.read);
  const gateReleased = fontGateReleased && motionGateOpen && openingRead;
  const opening = useOpeningStore((s) => s.stage === 'covering');
  // The record screen opens with the platform's own push, and with none under Reduce
  // Motion (History v2 §3.10 / §4 "Open a record", HV-10 / CUL-1167): the native push slides
  // whatever the setting, so the route says it, as the Signal route does. Every door into a
  // record takes it, flag or no flag: Reduce Motion is the owner's, not a feature's.
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    // Under an opening the picture is the film's first frame, and `Opening` lets it go.
    if (gateReleased && useOpeningStore.getState().stage !== 'covering') {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [gateReleased]);

  if (!gateReleased) {
    return null;
  }

  return (
    <>
      <StatusBar style="auto" />
      {/* Every route sits in the content column (CUL-2237), and holds it INSIDE itself
          (CUL-2703): the stack fills the window and `screenLayout` wraps each screen, since
          a native screen clips to its own bounds and a column around the stack cut the tabs
          to a 560pt band on the unfolded Duo. The routes that own a navigator hold their
          own screens (`heldScreenLayout`). The sheet hosts and the completion cards sit in
          the same column, drawn over the stack. The flight, the snackbar and the cold-start
          cover stay outside it, in their order from before: the flight is placed in window
          coordinates, the snackbar draws over it, and the cover hides the window. A `Modal`
          (the sheets) presents in its own window, outside this tree: `useSheetCap` holds
          those. */}
      <Stack screenOptions={{ headerShown: false }} screenLayout={heldScreenLayout}>
        <Stack.Screen name="(auth)" />
        {/* Under the opening the app is already where it is going: nothing slides in. */}
        <Stack.Screen name="(tabs)" options={opening ? STANDS_STILL : undefined} />
        <Stack.Screen name="onboarding" options={opening ? STANDS_STILL : undefined} />
        <Stack.Screen name="log" options={{ presentation: 'modal' }} />
        <Stack.Screen name="food-capture" options={{ presentation: 'modal' }} />
        <Stack.Screen name="medication-capture" options={{ presentation: 'modal' }} />
        <Stack.Screen name="food/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="medication/[id]" options={{ presentation: 'modal' }} />
        <Stack.Screen name="add-pet" options={{ presentation: 'modal' }} />
        <Stack.Screen name="archived-pets" options={{ presentation: 'modal' }} />
        <Stack.Screen name="edit-event" options={{ presentation: 'modal' }} />
        <Stack.Screen name="mix" options={{ presentation: 'modal' }} />
        <Stack.Screen name="event/[id]" options={recordRouteOptions(reducedMotion)} />
        <Stack.Screen name="weight-history" />
        <Stack.Screen name="vet-document/[id]" />
        <Stack.Screen name="day-summary" />
        <Stack.Screen name="ask" />
        <Stack.Screen name="report" />
        {/* CUL-2299: the exam room fades the report screen to black itself (instant under
            Reduce Motion), so the route is transparent with no native transition. */}
        <Stack.Screen
          name="exam-room"
          options={{ presentation: 'transparentModal', animation: 'none', gestureEnabled: false }}
        />
        {/* Links PR-15 (CUL-3224): *Add to which log?* rises over what opened it on the
            app's own sheet motion, so the route is transparent with no native transition. */}
        <Stack.Screen
          name="add-link"
          options={{ presentation: 'transparentModal', animation: 'none', gestureEnabled: false }}
        />
        {/* CUL-3345: the opening's test screen, dev builds only. Transparent, so the film
            plays over the real Home standing under it. */}
        <Stack.Screen
          name="dev/opening"
          options={{ presentation: 'transparentModal', animation: 'none', gestureEnabled: false }}
        />
        <Stack.Screen name="rundown" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="settings/notifications" />
        <Stack.Screen name="settings/ai-reading" />
        <Stack.Screen name="settings/beta" />
        <Stack.Screen name="settings/feedback" />
        <Stack.Screen name="settings/password" />
      </Stack>
      <LayoutColumn overlay>
        {/* The Noticed card's intake door (CUL-870 / N-3b). It is mounted HERE, beside the
            completion cards, rather than inside the card that opens it: the sheet writes a
            meal, and a meal write reachable from Home's import closure is a third Home
            write class (`guards/homeWrites.test.ts`, §3.2). The card publishes a request
            through `store/uiStore.ts` and this host owns the surface — the same separation
            the FAB and every other meal path already have. */}
        <IntakeDoorHost />
        {/* The log sheet (CUL-503 / CUL-504). Every "start a log" door opens this one
            sheet through `store/uiStore.ts`: the FAB, the Home nudge, Ask's empty record
            and the day summary. It lives HERE, not in the tabs layout beside the FAB,
            because Ask and the day summary are stack screens pushed over the tabs and a
            sheet has to present from above them. */}
        <LogSheetHost />
        {/* CUL-2522 / CUL-2576: a sent report's keep the app was closed on is tried again,
            and a miss is said once, in a notice a sign-out closes. */}
        <PendingReportKeepsHost />
        <MealCompletionCard />
        <MedicationCompletionCard />
        <NamedCompletionCard />
      </LayoutColumn>
      {/* The flight's clone (D2-6 / CUL-1069): the clone lives HERE, above the whole
          stack, because a push would unmount anything inside a screen — the Signal's chart
          lifts off Home and lands on its screen across the transition. After the completion
          cards since CUL-1643, and above them by its own zIndex: the FAB's meal mark lands
          INTO the meal card's check. Renders nothing when no flight is up; hidden from
          touch and from assistive tech. */}
      <FlightHost />
      {/* Above the flight, as before the column; it insets itself by the gutter. */}
      <Snackbar />
      <ColdStartOverlay />
      {/* CUL-3360: the opening, over all of it and inside the crash boundary. A layer, never
          a route: Home reads its record only while it is the screen in front. */}
      <Opening />
    </>
  );
}
