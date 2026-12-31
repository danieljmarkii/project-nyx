import { notifySignedOut, flushPendingForSignOut } from './sync';
import { clearLocalData, getDb, getSyncStatus } from './db';
import { fenceConnection, lowerSignOutWriteFence, raiseSignOutWriteFence } from './signOutWriteFence';
import { clearCaptureFolders } from './transientFiles';
import { applyClipWipe, countPhoneClipsKept, type ClipWipe } from './phoneClips';
import { clearSharedLinkData, clearSharedLinkWithoutSession } from './sharedLink';
import { takePastedLink } from './pastedLink';
import { takeLogItNow } from './logItNow';
import { pendingKeepsBeforeSignOut } from './reportKeep';
import { clearKeepSessionState } from './reportKeepLedger';
import { clearWidgetData } from './appGroup';
import { clearCatalogFlushSkips } from './inboxFoodRefs';
import { countUnclaimedInbox, ingestCaptureInbox } from './captureInbox';
import { fenceWidgetPublish } from './widgetSnapshot';
import { clearWidgetTimeline } from './widgetBridge';
import { clearRecoveryRequest } from './recoveryMarker';
import { usePetStore, clearPersistedActivePetId } from '../store/petStore';
import { useOnboardingDraftStore } from '../store/onboardingDraftStore';
import { useMomentStore } from '../store/momentStore';
import { useUiStore } from '../store/uiStore';
import { useEventStore } from '../store/eventStore';
import { useSnackbarStore } from '../store/snackbarStore';
import { useAskStore } from '../store/askStore';
import { useHistoryListStore } from '../store/historyListStore';
import { useSyncStore } from '../store/syncStore';
import { useAiConsentStore } from '../store/aiConsentStore';
import { useMealScreenFlagStore } from '../store/mealScreenFlagStore';
import { useRecordReadingStore } from '../store/recordReadingStore';
import { usePhotoMarkStore } from '../store/photoMarkStore';
import { useRecordSummaryStore } from '../store/recordSummaryStore';
import { useVisitSummaryStore } from '../store/visitSummaryStore';
import { clearVisitSummaryHandoffs } from './visitSummaryHandoff';
import { clearTrialWarnings } from './trialWarningMemory';
import { clearGapWarnings } from './gapWarningMemory';
import { clearTrialContextCache, clearTrialHeadsUpLedger } from './trialContaminant';
import { clearCachedAppConfig } from './appConfig';
import { clearBetaOptIns } from './betaFeatures';
import { clearVisitDayPlans } from './visitDayPlan';
import { clearHeldSwitches } from './visitHeldSwitch';
import { clearVisitPaperwork } from './visitPaperwork';
import { clearDailyRecapOffer } from './dailyRecapOffer';
import { clearSignalArrival } from './signalArrival';
import { clearSignalFold } from './signalFold';
import { clearAppointmentAsked } from './appointmentAsked';
import { clearCareQuestionAsked } from './careQuestionAsked';
import { clearCareVisitTicks } from './careVisitConcerns';
import { clearLookWithheld } from './lookWithheld';
import { clearObservationFold } from './observationFold';
import { cancelPendingSignalRegens } from './signal';
import { clearSpentTaps } from './spentTaps';
import { clearRemovalNotices } from './removalNotice';
import { cancelAllAnalysisWatches } from './analysis';
import { abortFlight } from '../components/motion/flightMotion';
import { AUTH_STORAGE_KEY, supabase } from './supabase';
import { ChunkedSecureStoreAdapter, hasItem } from './secureStore';
import { cancelAllScheduledNotifications, clearNotificationInteractions } from './notifications';
import { fenceFollowUpNotifications, setFollowUpNotificationsOn } from './followUpNotifications';
import { fenceVetReminderNotifications } from './vetReminderNotifications';

/**
 * Remove the persisted auth session from the keychain by hand, the storage half of
 * auth-js's own `_removeSession`, for the paths where a local `signOut` failed and
 * nothing else will (CUL-1974: the recovery reconcile and the account-deletion
 * teardown both used to inline it). Resolves `true` only when a read-back that can
 * see a failing keychain finds the session gone.
 *
 * Why the read-back: `removeItem` swallows its own keychain errors, so a failed
 * delete only shows as the key still being there, and `getItem` swallows read errors
 * too (reads null), so a keychain failing on BOTH reads and deletes would pass a
 * `getItem` check (CUL-1976). `hasItem` throws instead; a throw counts as not purged.
 * One retry, then the caller decides what a surviving credential means for it.
 */
export async function purgeStoredAuthSession(): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await ChunkedSecureStoreAdapter.removeItem(AUTH_STORAGE_KEY);
    await ChunkedSecureStoreAdapter.removeItem(`${AUTH_STORAGE_KEY}-code-verifier`);
    try {
      if (!(await hasItem(AUTH_STORAGE_KEY))) return true;
    } catch (e) {
      console.warn('[session] keychain read-back failed:', e instanceof Error ? e.message : e);
    }
  }
  console.warn('[session] stored session may survive the purge');
  return false;
}

/**
 * B-430 — the pre-sign-out drain. Push everything that can still be pushed, then
 * report what is STILL unsent, so the caller can ask the owner before the wipe
 * destroys it.
 *
 * The gap: `wipeLocalSession()` below clears local SQLite unconditionally,
 * INCLUDING rows still at `synced = 0`. So a sign-out has always silently
 * destroyed offline captures — the meals logged in a basement flat, the symptom
 * photographed in a car park at 6am. It was latent until B-280's D6b ruling made
 * it involuntarily reachable, but a deliberate sign-out has cost the same data all
 * along, and on a household sharing one credential across two phones a sign-out is
 * a routine act rather than a rare one.
 *
 * FLUSH-BEFORE-WIPE, NOT QUARANTINE-ACROSS-THE-WIPE. The alternative — holding
 * unsynced rows back from the wipe and prompting later — collides head-on with
 * FR-9, which is the reason the wipe exists: a shared or borrowed device must not
 * leak the prior account's health record to whoever signs in next. A retained
 * cache of that account's meals, symptom events and photos IS that leak, however
 * it is labelled, and it would need its own account-scoped storage and its own
 * "whose rows are these?" answer at the next sign-in. Flushing keeps the wipe
 * absolute and puts the residue where it belongs: an honest sentence to the owner
 * about what could not be saved.
 *
 * Deliberately does NOT sign out, wipe, or prompt. The mechanism is here; the
 * decision is the UI's.
 *
 * Best-effort throughout: a flush that fails (offline, mid-air) must never block
 * the owner from signing out, so every failure degrades to "report what we know"
 * rather than throwing.
 */
//
// THE WIDGET INBOX (CUL-2508). A capture tapped on the iOS widget waits in the App Group
// inbox until the app takes it in, and the wipe deletes that inbox (`clearWidgetData`). It is
// in neither SQLite nor the server, so a count of rows alone let sign-out destroy it with the
// warning silent. So, before the push, one ingest takes in whatever can land (it then rides
// the push like any row); after it, what is STILL waiting is counted into `pendingCount`.
// The inbox is counted BEFORE the rows: a record the ingest moves across between the two
// reads is then counted twice, never zero. A listing that cannot be read counts one
// (CUL-2507's ruling for the report's freshness line, kept the same here). The ingest runs
// under the current sign-out epoch: it moves only inside `wipeLocalSession`, after this.
export async function flushForSignOut(): Promise<{
  pendingCount: number;
  quarantinedCount: number;
  /** Sent vet reports whose copy is not yet kept (CUL-2522), named apart in the warning. */
  keepCount: number;
  /** Phone clips the wipe would delete (Links PR-13, criterion 17), named apart in the warning. */
  clipCount: number;
}> {
  const petIds = new Set(usePetStore.getState().pets.map((p) => p.id));
  await ingestCaptureInbox(petIds).catch((e: unknown) =>
    console.warn('[session] pre-sign-out inbox ingest failed:', e));
  await flushPendingForSignOut().catch((e) =>
    console.warn('[session] pre-sign-out flush failed:', e));
  // CUL-2522: a sent report's keep the app was closed on lives in a local ledger the wipe takes
  // with it; try it now, and count what still waits as unsent (it never throws).
  const keeps = await pendingKeepsBeforeSignOut();
  // Links PR-13 (criterion 17): a phone clip never reaches the server, so no flush saves it, and
  // the count is asked whatever the queue says. It never throws; a read it cannot finish errs
  // toward counting.
  const clips = await countPhoneClipsKept().catch((e: unknown) => {
    console.warn('[session] pre-sign-out clip count failed:', e);
    return 1;
  });
  let inboxCount: number;
  try {
    inboxCount = countUnclaimedInbox(petIds);
  } catch (e) {
    console.warn('[session] pre-sign-out inbox read failed:', e);
    inboxCount = 1;
  }
  try {
    const status = await getSyncStatus();
    return {
      pendingCount: status.pendingCount + inboxCount,
      quarantinedCount: status.quarantinedCount,
      keepCount: keeps,
      clipCount: clips,
    };
  } catch (e) {
    // A status read that fails tells us nothing, and "nothing" must not read as
    // "all clear" — that would silently skip the warning on exactly the broken
    // device most likely to be holding unsent rows. Report one unsent item so the
    // owner is asked rather than assumed-at.
    console.warn('[session] pre-sign-out status read failed:', e);
    return { pendingCount: 1 + inboxCount, quarantinedCount: 0, keepCount: keeps, clipCount: clips };
  }
}

/**
 * The sentence shown before a sign-out that would destroy unsent work, or null
 * when there is nothing to warn about (the overwhelmingly common case — the
 * owner is online, the flush drained the queue, and sign-out proceeds silently).
 *
 * Voice: names the number, names the consequence in plain words, blames nobody.
 * It does NOT say "sync failed" or "error" — from the owner's side nothing failed,
 * they simply logged something while their phone could not reach the network. It
 * does not tell them to connect to the internet either: the flush just tried that.
 */
export function unsentSignOutWarning(counts: {
  pendingCount: number;
  quarantinedCount: number;
  keepCount?: number;
  /** Links PR-13 (criterion 17): phone clips the wipe would delete. */
  clipCount?: number;
}): { title: string; message: string } | null {
  const total = counts.pendingCount + counts.quarantinedCount;
  const keeps = counts.keepCount ?? 0;
  const clips = counts.clipCount ?? 0;
  if (total <= 0 && keeps <= 0 && clips <= 0) return null;
  // CUL-2522: a sent report whose copy is not kept is named as what it is, never as an "entry".
  const copies = keeps === 1
    ? 'A copy of a vet report you sent isn’t saved to your vet reports yet.'
    : `${keeps} copies of vet reports you sent aren’t saved to your vet reports yet.`;
  // Links PR-13 (spec §5.4, the §08 frame): a phone clip is only ever on this phone, so this
  // alert says so whenever one is kept, even with nothing waiting to sync, and never offers a
  // later retry: signing back in does not bring it back. "Your Photos are untouched" answers
  // the fear the word "deletes" raises.
  const videos = clips === 1 ? '1 video is' : `${clips} videos are`;
  const them = clips === 1 ? 'it' : 'them';
  const clipLoss =
    `Signing out deletes Culprit’s copy of ${them}, and signing back in won’t bring ${them} back. ` +
    'Your Photos are untouched.';
  if (total <= 0 && clips > 0) {
    return {
      title: `${videos} only on this phone`,
      message: clipLoss + (keeps > 0 ? ` ${copies}` : ''),
    };
  }
  if (total <= 0) {
    return {
      title: 'A report copy isn’t saved yet',
      message: `${copies} Signing out clears this phone, so it would be lost. You can stay signed in and try again later.`,
    };
  }
  const entries = total === 1 ? '1 entry' : `${total} entries`;
  return {
    title: 'Some entries are still on this phone',
    message:
      `${entries} ${total === 1 ? "hasn't" : "haven't"} reached your records yet.` + (keeps > 0 ? ` ${copies}` : '') + ' Signing out clears this ' +
      'phone, so they would be lost.' +
      // With clips kept too, "try again later" would read as covering them, and nothing does: a
      // clip is said in its own sentences, and the way out is only to stay.
      (clips > 0
        ? ` ${videos} only on this phone too, and signing back in won’t bring ${them} back. ` +
          'Your Photos are untouched. You can stay signed in to keep everything here.'
        : ' You can stay signed in and try again later.'),
  };
}

// The local teardown that must run on sign-out AND on post-deletion sign-out
// (B-054 FR-9): abort in-flight hydration, wipe the synced SQLite copy + the
// on-device attachment files, clear the device-local active-pet selection, and
// reset the in-memory pet store. Single source of truth so the SIGNED_OUT auth
// handler (app/_layout.tsx) and the post-deletion fallback (DeleteAccountSheet)
// run the exact same sequence and can't drift — a stale local copy of pet-health
// data left behind after an account *deletion* is precisely what B-039 exists to
// prevent. Best-effort + idempotent: a wipe failure is logged, never thrown, so
// teardown always completes, and re-running it (e.g. the fallback after the event
// already fired) is harmless.
//
// EVERY step runs through `wipeStep` / `wipeStepAsync` (CUL-2947, rls-privacy-reviewer).
// The wipe used to rely on each callee never throwing, and only the in-memory list was
// wrapped: one throw anywhere skipped every step after it, in-memory clears and the
// AsyncStorage tail alike, and left that much of the previous account on the phone. A new
// step goes through one of the two; `session.test.ts` fails on a bare call.
function wipeStep(what: string, run: () => void): void {
  try {
    run();
  } catch (e) {
    console.warn(`[session] ${what} failed:`, e);
  }
}

async function wipeStepAsync(what: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    console.warn(`[session] ${what} failed:`, e);
  }
}

// Links PR-13 (CUL-3222, spec §5.4, C2): what the wipe does with the phone clips, decided by
// the CALLER, who alone knows why the session ended. Required, so no caller can forget it:
// `purge` for a sign-out the owner chose and for an account deletion; `hold` with the user id
// that was signed in for one the owner did not choose (a refresh failure, an eviction, the
// recovery reconcile). A hold with no user id purges (lib/phoneClips.ts `applyClipWipe`).
export interface WipeOptions {
  clips: ClipWipe;
}

// Set by a chosen sign-out (Settings, the confirm screen's account switch) once the owner has
// seen the clip count, or there was none to show; consumed by the SIGNED_OUT handler. A
// deliberate sign-out whose count could not be read holds the clips instead of purging them:
// the next account's sign-in purges them anyway (C2), and the same account coming back keeps
// them. Criterion 17: a purge the owner chose is a purge they were told about.
let clipLossConfirmed = false;

/** A chosen sign-out: the owner passed the clip count (or nothing was kept) and went on. */
export function confirmClipLossForNextSignOut(): void {
  clipLossConfirmed = true;
}

/** The sign-out failed, so the confirmation must not carry to a later one. */
export function withdrawClipLossConfirmation(): void {
  clipLossConfirmed = false;
}

/** The SIGNED_OUT handler reads it once; it never carries to the next sign-out. */
export function consumeClipLossConfirmation(): boolean {
  const was = clipLossConfirmed;
  clipLossConfirmed = false;
  return was;
}

/**
 * The SIGNED_OUT handler's clip decision (C2, T-12, criterion 17), here so it is tested: an
 * account deletion purges, and so does a deliberate sign-out the owner confirmed past the clip
 * count; every other sign-out holds the clips for the account that was signed in.
 */
export function clipWipeForSignOut(state: {
  deliberateSignOut: boolean;
  justDeletedAccount: boolean;
  clipLossConfirmed: boolean;
  userId: string | null;
}): ClipWipe {
  return state.justDeletedAccount || (state.deliberateSignOut && state.clipLossConfirmed)
    ? { kind: 'purge' }
    : { kind: 'hold', userId: state.userId };
}

export async function wipeLocalSession(options: WipeOptions): Promise<void> {
  // Abort any in-flight hydration BEFORE wiping, so a sync mid-cycle can't
  // re-populate the store after clearLocalData runs.
  wipeStep('stopping the pull', () => notifySignedOut());
  // CUL-2956 (rls-privacy-reviewer): from here to the last line no write lands. A save that
  // starts after this point used to wait for the wipe's seal and commit after the wipe's last
  // read-back, its row and its photo left on the phone. The fence refuses it at the call,
  // and the photo copy with it (lib/signOutWriteFence.ts). Raised first and on its own, so the
  // file writers are fenced even if the connection cannot be reached to wrap.
  wipeStep('raising the write fence', () => raiseSignOutWriteFence());
  wipeStep('fencing the database writes', () => fenceConnection(getDb()));
  // CUL-642 (rls-privacy-reviewer): the Signal regen's per-pet debounce timers are
  // account state resting in JS memory, and they are cancelled HERE — before the
  // first `await` — for the same reason `notifySignedOut()` runs first. A timer that
  // fires mid-teardown would kick a sync flush and an Edge Function call against a
  // queue this function is in the middle of wiping; worse, one left to fire after the
  // NEXT account signs in carries the previous owner's pet UUID under the new
  // account's token (`supabase.functions` resolves the auth header at request time),
  // which persists that UUID server-side in `ai_usage.scope_id` under a user who can
  // read it back. Health data is refused by RLS either way; the identifier is not.
  // Same FR-9 parity rule as the App Group / moment-store / trial-cache clears below:
  // wipe every place account state rests, not just SQLite.
  wipeStep('cancelling the Signal rebuilds', () => cancelPendingSignalRegens());
  // CUL-1952 (rls-privacy-reviewer): a widget publish already reading SQLite would
  // otherwise land AFTER clearWidgetData / clearWidgetTimeline below and put this
  // owner's pet back on a signed-out Home Screen, where no later publish heals it.
  // Fenced here, before the first await, so every write it would make after this
  // line is dropped and every write it made before is erased by the clears below.
  wipeStep('fencing the widget publish', () => fenceWidgetPublish());
  // HV-10 (CUL-1167): the removal notices are the previous owner's event ids resting in
  // memory for a few seconds (`lib/removalNotice.ts`). An id matches no other account's
  // row, and it goes anyway: every place account state rests, not just SQLite.
  wipeStep('clearing the removal notices', () => clearRemovalNotices());
  // CUL-2576: the report-keep sets (in flight, answered, awaiting a dismissal) hold report ids of
  // this account. They reach nothing under the next one, and they go anyway.
  wipeStep('clearing the report-keep sets', () => clearKeepSessionState());
  // CUL-3554: the last trial read per pet. After `notifySignedOut`, so a read still running adds none.
  wipeStep('clearing the trial warnings', () => clearTrialWarnings());
  // CUL-3653: the entries behind the last vomiting warning per pet, on the same terms.
  wipeStep('clearing the gap warnings', () => clearGapWarnings());
  // CUL-1127 (rls-privacy-reviewer): realtime channels are account state too, and nothing
  // closed them. Each is a socket subscription joined under the signing-out owner's token
  // and filtered on one of their row ids, and its owner (a screen) is not guaranteed to
  // unmount before the next account signs in; the socket would then rejoin every channel
  // under the NEW owner's token, carrying the previous owner's ids to the server. RLS
  // refuses the rows; it does not refuse the identifier (CUL-642's class).
  //
  // Two halves, in this order. The analysis watches first and synchronously, before the
  // first await, like the Signal timers above: each holds fallback timers that would
  // otherwise tick mid-teardown and re-read an event under whichever session is current
  // (the save each tick makes is already fenced by the sign-out epoch, `refreshReadCopy`).
  // Then every channel, whoever opened it — the food screen's extraction channel, and any
  // added later — so the teardown does not depend on a registry each new channel must
  // remember to join. In realtime-js 2.105 each channel's leave resolves locally (the
  // channel is already `leaving`, so nothing waits on a server reply) and the list is
  // empty before the next owner's `SIGNED_IN` re-authenticates the socket. NOT awaited
  // anyway: the wipe below does not depend on the socket, and a sign-out must never
  // wait on it if a later client version does. A failure is logged, never thrown.
  //
  // THE BLIND SPOT, stated so it does not read as coverage (C-38): this closes what is
  // LIVE when the wipe runs. A read started before sign-out whose screen is still
  // mounted under another route can finish afterwards and OPEN a new watch; fencing that
  // open is CUL-1256.
  wipeStep('stopping the analysis watches', () => cancelAllAnalysisWatches());
  // MFU-9 (CUL-1071): the Signal flight is account state resting in JS memory too. Its
  // record carries the finding's title and the chart element, painted at the ROOT by
  // `FlightHost`, above the auth redirect; a sign-out landing mid-flight (or inside the
  // staged TTL) would leave the previous owner's chart over the next person's login.
  // Synchronous, before the first await, like the timers above.
  wipeStep('ending the Signal flight', () => abortFlight());
  wipeStep('closing realtime channels', () => {
    supabase.removeAllChannels().catch((e: unknown) =>
      console.warn('[session] closing realtime channels failed:', e));
  });
  await wipeStepAsync('local wipe', () => clearLocalData());
  // CUL-2956: a photo copied just before the sign-out began whose row the fence then refused
  // is named by no row, so the row wipe cannot find it. Once the rows are gone nothing in the
  // capture folders is named by anything, so they go wholesale.
  wipeStep('clearing the capture folders', () => clearCaptureFolders());
  // Links PR-13 (C2, T-12): the clip folder, by the caller's decision. After the row wipe, which
  // never deletes a clip (lib/db.ts), so a hold keeps every file and a purge takes every one,
  // a file no row names included.
  await wipeStepAsync('settling the phone clips', () => applyClipWipe(options.clips));
  // B-290 (FR-9 parity): the App Group container is OUTSIDE the app sandbox and
  // holds account data on a Home Screen surface — per-pet snapshots and any
  // un-ingested widget captures. Wipe it with the rest, or the next sign-in on
  // this device inherits (and could even ingest) the previous account's data.
  // (The shared-keychain session copy is cleared by the auth adapter's own
  // removeItem on SIGNED_OUT — lib/secureStore.ts.)
  wipeStep('clearing the widget data', () => clearWidgetData());
  // Links PR-11 (CUL-3195): Share to Culprit's hand-off. The App Group's share folder holds
  // this account's binding token and any address shared but not yet taken; the sandbox holds
  // whose token it is. Both go, so the extension finds no token and saves nothing until the
  // next account signs in, and nothing one account shared reaches another's sheet.
  wipeStep('clearing the shared link', () => clearSharedLinkData());
  // CUL-3253: every wipe is a decision that nobody is signed in, whichever path ran it (a
  // sign-out, an account deletion's fallback, a failed recovery). Marked here, so a return to
  // the app before the next sign-in sweeps a share that landed as this wipe ran.
  wipeStep('marking the shared link signed out', () => clearSharedLinkWithoutSession());
  // The two in-memory link hand-offs (a paste on its way to the sheet, a link on its way to
  // the log flow) are taken here, empty, so neither can reach the next account's screen.
  wipeStep('clearing the pasted link', () => { takePastedLink(); });
  wipeStep('clearing the log-it-now link', () => { takeLogItNow(); });
  // W5: the widget's own timeline lives in the App Group's UserDefaults, not in
  // the container directory clearWidgetData() deletes — so it needs its own
  // wipe, or the Home Screen keeps showing the previous account's pet.
  wipeStep('clearing the widget timeline', () => clearWidgetTimeline());
  // B-661 (Trust & Safety, non-negotiable): a scheduled local notification lives
  // in the OS, entirely outside the app sandbox clearLocalData wipes — so a 9pm
  // Day Summary scheduled by the account signing out would still fire on a shared
  // device and name the previous owner's pet on the lock screen. Same leak class
  // as the App Group wipe above. Cancel every scheduled notification on sign-out;
  // then clear the interaction ledger (AsyncStorage, also outside SQLite — the
  // previous owner's per-category notification-interaction history). Both are
  // internally best-effort (never throw), so teardown always continues.
  // Engines v3 PR-36: fence the follow-up reconcile BEFORE the cancel-all, so one already
  // reading cannot schedule this account's question after it, and drop the device-local
  // switch beside it (the next account starts off, G6). A failure is logged, never thrown.
  wipeStep('fencing the follow-up notifications', () => fenceFollowUpNotifications());
  // CUL-2727: the vet visit reminders' fence, for the same reason, before the cancel-all.
  wipeStep('fencing the vet reminders', () => fenceVetReminderNotifications());
  await wipeStepAsync('follow-up switch clear', () => setFollowUpNotificationsOn(false));
  await wipeStepAsync('cancelling scheduled notifications', () => cancelAllScheduledNotifications());
  await wipeStepAsync('clearing the notification ledger', () => clearNotificationInteractions());
  // Device-local active-pet selection is account state too — wipe it and the
  // in-memory pet list so the next sign-in starts clean (FR-9 parity).
  await wipeStepAsync('clearing the active pet', () => clearPersistedActivePetId());
  wipeStep('clearing the pets from memory', () => usePetStore.getState().reset());
  // CUL-641 (rls-privacy-reviewer): the completion moment is account data resting in
  // JS memory, and the three cards are mounted in the ROOT layout — above the auth
  // redirect — so an involuntary sign-out (a revoked refresh token, an eviction from
  // another device) landing while a card is up leaves it rendering "Saved to {previous
  // owner's pet}'s record" and "Weight · 26.5 lbs" over the next person's login screen.
  // `hide()` is not enough: it clears `visible` and deliberately KEEPS the payload.
  // Pre-existing, and named here because this issue added `previousSnapshotKg` — a
  // second health value — to that payload. Same FR-9 parity rule as the App Group and
  // notification wipes above: wipe every place account data rests, not just SQLite.
  // CUL-1255 (rls-privacy-reviewer): `hide()` first, for its timers, not its state. A card
  // presented with `delayMs` (the picker path's ~450ms) holds a pending reveal that would
  // otherwise fire after this line and paint the previous owner's record back up.
  wipeStep('cancelling the completion card reveal', () => useMomentStore.getState().hide());
  wipeStep('clearing the completion card', () =>
    useMomentStore.setState({ visible: false, payload: null, removed: false }));
  // The same leak through the root-mounted SHEETS. The log sheet and the intake door
  // each open on a request in the UI store and mount in the root layout, so a sign-out
  // landing while one was up left it over the next person's login screen, still naming
  // the previous owner's pet and holding any note typed into it. The capture overlay
  // goes with them: its summary names the pet too. Requests only: `logSheetOpens` is the
  // sheet's mount key, and `fabMenuOpen` mirrors the FAB's own menu, which the FAB
  // releases when it unmounts. Best-effort: nothing here may stop the teardown.
  wipeStep('closing the open sheets', () =>
    useUiStore.setState({ logSheet: null, intakeDoor: null, captureOverlay: null }));
  // The rest of the record resting in memory (rls-privacy-reviewer, release QA 1.2.0).
  // Today's events live in the event store, which nothing wiped, and the legacy Home's
  // TodayZone filters them by date, not by pet, with no pet gate: the next account's
  // Home painted the previous owner's same-day symptoms ("1 vomit · 1 loose stool
  // logged") until its own pets arrived. The snackbar keeps its payload through
  // `hide()` (a food's name, an Undo closure), Ask holds the last conversation about the
  // previous pet, and History's list store holds its rows. Each step on its own, so one
  // failure never skips another; nothing here may stop the teardown.
  const inMemory: [string, () => void][] = [
    ['today', () => useEventStore.setState({ todayEvents: [], todayRead: null })],
    // Two entries where a step had two calls: the first throwing must not skip the second.
    ['the snackbar timer', () => useSnackbarStore.getState().hide()],
    ['snackbar', () => useSnackbarStore.setState({ payload: null })],
    ['the Ask pet', () => useAskStore.getState().focusPet(null)],
    ['ask', () => useAskStore.getState().startNew()],
    ['history', () => useHistoryListStore.getState().reset()],
    // CUL-1255: the queue counts behind the sync banner. An owner who signed out past
    // the "entries still on this phone" warning left them here, and the next account's
    // banner said its entries were waiting until its own first cycle finished. The
    // wipe above emptied the queue, so zero is the truth.
    ['sync counts', () => useSyncStore.getState().setPendingStatus(0, null, 0)],
    // CUL-2940: the "a change here wasn't kept" notice names the previous account's pets.
    ['booking notices', () => useSyncStore.getState().clearBookingChangesNotKept()],
    // CUL-2826: and its visit twin.
    ['visit notices', () => useSyncStore.getState().clearVisitChangesNotKept()],
    // CUL-1834: the cached AI consent answer. Keyed by user id already, so a stale
    // entry could not answer for the next account, but it is that account's answer to
    // a privacy question and it does not stay on a shared phone (FR-9 parity).
    ['ai consent', () => useAiConsentStore.getState().reset()],
    ['record reading', () => useRecordReadingStore.getState().reset()],
    ['record summary', () => useRecordSummaryStore.getState().reset()],
    ['photo marks', () => usePhotoMarkStore.getState().reset()],
    // CUL-2088: a trial heads-up waiting for a meal's screen names a food and a trial.
    ['meal screen heads-up', () => useMealScreenFlagStore.getState().reset()],
    // CUL-3026: a visit summary refusal held for a visit's row names that account's visits.
    ['visit summary holds', () => useVisitSummaryStore.getState().reset()],
    // CUL-3026: a stashed summary line or send set holds that account's words.
    ['visit summary handoffs', () => clearVisitSummaryHandoffs()],
  ];
  for (const [what, clear] of inMemory) wipeStep(`clearing ${what} from memory`, clear);
  // Clear any half-finished onboarding entry (a typed pet name/type) so it can't
  // carry into the next account's onboarding on this device (B-251 PR 7).
  wipeStep('clearing the onboarding draft', () => useOnboardingDraftStore.getState().reset());
  // B-280 FR-12: the recovery marker holds the address a reset was requested for.
  // It is account state, so it goes with the rest — otherwise the request screen
  // pre-fills the PREVIOUS owner's email for the next person to sign in on a
  // shared device, which is Sam's household iPad exactly.
  //
  // ORDERING NOTE for the §6.4 handler, which is easy to get wrong: the wipe runs
  // at step 4 (`setSession(null)` + this call, invoked DIRECTLY — B-576 option (d),
  // NOT via a pre-exchange `signOut()`, which would delete the PKCE verifier the
  // exchange needs), BEFORE the exchange at step 5. So FR-12's pre-fill on a failure
  // state must come from the value the handler already read at step 2 (the
  // provenance check) and holds in memory for the attempt — not from a re-read of
  // disk, which this line has by then cleared.
  //
  // Deliberately NOT cleared here: the FR-6 recovery gate. The §6.4 handler calls
  // this wipe directly while the gate is armed, so clearing the gate here would
  // destroy it at the exact moment it is needed — the same trap `justDeletedAccount`
  // avoids by not being touched on teardown (spec §6.3).
  await wipeStepAsync('clearing the recovery marker', () => clearRecoveryRequest());
  // B-351 slice 4: the active-trial protein context is memoized per pet in a
  // module-level Map with a 5-minute TTL. It is account data — the trial's target
  // protein and the trial food's own protein set — and it lives in JS memory, so
  // clearLocalData never touches it. Without this, signing into a second account
  // within the TTL could evaluate the new account's meals against the previous
  // account's trial (pet ids are uuids so a collision is not the risk; a lingering
  // context for a pet id that is simply gone is). Same FR-9 parity reasoning as the
  // App Group wipe above: wipe every place account data rests, not just SQLite.
  wipeStep('clearing the trial context cache', () => clearTrialContextCache());
  // HV-11 (CUL-1168): which links into History have been applied, keyed by pet id and a
  // nonce, in JS memory (`lib/spentTaps.ts`). Not health data; an identifier of the last
  // account, wiped with the rest for the same FR-9 parity.
  wipeStep('clearing the spent link taps', () => clearSpentTaps());
  // …and the persisted "which foods have we already flagged" ledger, which lives
  // in AsyncStorage (outside the SQLite clearLocalData wipes) and is per-account
  // bookkeeping. Awaited-with-catch like the rest: never throws, always completes.
  await wipeStepAsync('trial heads-up ledger clear', () => clearTrialHeadsUpLedger());
  // B-712 — the Beta-features opt-ins (Gate 2), an AsyncStorage-resident per-device
  // preference. Not health data, but it is account-adjacent device state: the prior
  // owner's beta choices must not carry to the next person on a shared device. Same
  // FR-9 parity rule as the active-pet selection and the app_config cache. Wipes both
  // the in-memory store and the key; internally best-effort.
  await wipeStepAsync('clearing the beta opt-ins', () => clearBetaOptIns());
  // B-402 — the app_config last-known-good cache, also AsyncStorage-resident. The
  // flags are global product config rather than this account's data, which is why
  // this is hygiene and not a health-data leak — but the same blob holds the
  // experimental allowlist, i.e. a set of other users' UUIDs left on a device the
  // next person signs into. Same rule as the two clears above: wipe every place
  // account-session state rests, not just SQLite. The next launch resolves from the
  // shipped defaults until the first authenticated fetch, exactly as a fresh
  // install does.
  await wipeStepAsync('clearing the app_config cache', () => clearCachedAppConfig());
  // CUL-2572 — the catalog cache flush's skip ledger holds the inbox food ids read on the days it
  // skipped, this account's ids, so it goes with the account. The wipe also empties the caches the
  // flush exists to clean, so a count carried to the next account could only fire its flush early.
  // Never throws.
  await wipeStepAsync('clearing the catalog flush ledger', () => clearCatalogFlushSkips());
  // CUL-902 (VV-4) — the in-room paperwork pointers: appointment id → the Vet Files
  // document groups photographed during that visit, AsyncStorage-resident. Not the
  // record (the documents themselves are SQLite rows clearLocalData already wipes),
  // but each entry is a POINTER INTO the prior owner's health record, and a shared
  // device must not carry one into the next account. Same FR-9 parity rule as the
  // clears above; internally best-effort.
  await wipeStepAsync('clearing the visit paperwork pointers', () => clearVisitPaperwork());
  // CUL-2929 (Correct the visit row 11) — what the owner chose for the trial on a booking's
  // Today face and has not saved yet, AsyncStorage-resident beside the pointers above. It
  // names the prior owner's trial and can carry why it ended, so it goes with the session.
  await wipeStepAsync('clearing the visit day plans', () => clearVisitDayPlans());
  // CUL-2951 — a *Switched* held past Save until a new trial starts, keyed by the visit. It
  // names the prior owner's trial, so it goes with the session like the day plans above.
  await wipeStepAsync('clearing the held switches', () => clearHeldSwitches());
  // DR-3 (§4) — the Daily Recap offer markers (the 30-day "Not now" quiet + the two
  // once-ever value-moment flags), AsyncStorage-resident like the ledgers above.
  // Account-adjacent device state: the prior owner's "already offered / quieted for
  // 30 days" must not carry to the next person on a shared device, or a fresh account
  // never sees the banner it should. Same FR-9 parity rule as the clears above.
  await wipeStepAsync('clearing the Daily Recap offer', () => clearDailyRecapOffer());
  // CUL-601 (§4) — the per-pet first-insight arrival markers, AsyncStorage-resident
  // like the clears above. Not health data, but leaving them behind breaks the feature
  // in the direction that cannot be noticed: the next account's pet reaches its first
  // real insight and the moment is silently skipped, because a marker written for a
  // pet id this device no longer knows says it already played. (Pet ids are uuids, so
  // a literal collision is not the risk — an inherited "already played" map is.) Same
  // FR-9 parity rule as the rest of this list.
  await wipeStepAsync('clearing the first-insight markers', () => clearSignalArrival());
  // CUL-784 (fold spec DF-6 / FS-10) — the per-pet Signal fold entries, AsyncStorage-
  // resident like the arrival markers above. A fold is a fact about a READER, so it is
  // account-adjacent device state in the strictest sense: the next person on a shared
  // device must not inherit "already read" against cards about a pet they have never
  // seen — and a fold left behind would compress a card the moment that account's own
  // finding set happened to share a key. Same FR-9 parity rule as the rest of this list.
  await wipeStepAsync('clearing the Signal folds', () => clearSignalFold());
  // CUL-803 (incident spec §5.3) — the per-record observation folds, the Signal fold's
  // sibling and AsyncStorage-resident for the same reason. Same FR-9 parity rule: the
  // next person on a shared device must not open an incident belonging to a pet they
  // have never seen and find its findings already compressed.
  await wipeStepAsync('clearing the observation folds', () => clearObservationFold());
  // CUL-873 (daily-look spec T-16) — the per-pet withheld-day marks, the fold's sibling
  // and AsyncStorage-resident for the same reason. This one is closer to health data than
  // the folds are: a mark records that on a given day THIS device judged that animal's
  // eating to need attention. Leaving it behind would both leak that judgment and, on the
  // next account, suppress a coverage footer for a pet whose record never earned it. Same
  // FR-9 parity rule as the rest of this list.
  await wipeStepAsync('clearing the withheld-day marks', () => clearLookWithheld());
  // CUL-903 (vet-visits spec §4.1 A2b) — the per-appointment "this device already
  // asked" marks, AsyncStorage-resident like the folds above. Account-adjacent device
  // state in both directions: leaving it behind would suppress the after-the-day ask for
  // a booking the next account did make (the id space is uuids, so the risk is the
  // inherited MAP, not a collision), and the mark itself records that a particular
  // animal had a vet appointment on a particular day. Same FR-9 parity rule as the rest
  // of this list.
  await wipeStepAsync('clearing the appointment asks', () => clearAppointmentAsked());
  // Engines v3 PR-35 — the care questions' ask-once memory (`lib/careQuestionAsked.ts`):
  // which trial, course or visit this device already asked about, keyed by its id, and
  // the day it last asked. Each key names a record in the previous owner's account; same
  // FR-9 parity rule.
  await wipeStepAsync('clearing the care question asks', () => clearCareQuestionAsked());
  // …and the in-room ticks on Home's concerns (`lib/careVisitConcerns.ts`), keyed by the
  // previous owner's appointment ids.
  await wipeStepAsync('clearing the visit concern ticks', () => clearCareVisitTicks());
  // CUL-2956: LAST. Every step above is wrapped and cannot throw past here, so this always runs.
  wipeStep('lowering the write fence', () => lowerSignOutWriteFence());
}
