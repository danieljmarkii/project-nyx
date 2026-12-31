import AsyncStorage from '@react-native-async-storage/async-storage';
import { holdTypedName, readTypedName } from './typedName';
import { CATALOG_FLUSH_SKIPS_KEY } from './inboxFoodRefs';

// The native-heavy halves are mocked; the AsyncStorage-backed halves (the recovery
// marker, the recovery gate, the active-pet key) run for real, because they are
// exactly what this test is about.
jest.mock('./sync', () => ({
  notifySignedOut: jest.fn(),
  flushPendingForSignOut: jest.fn().mockResolvedValue(undefined),
  // lib/signal's regen flushes both queues before it invokes. Stubbed so the CUL-642
  // teardown test can run the REAL debounce → regen path and observe it at the wire.
  syncPendingEvents: jest.fn().mockResolvedValue(undefined),
  syncPendingMeals: jest.fn().mockResolvedValue(undefined),
  // lib/analysis's watch saves each tick's verdict through this before its check
  // (HV-5). Stubbed so the CUL-1127 teardown test can run a REAL watch and observe
  // whether a tick reaches the wire after the wipe.
  ensureEventAttachmentsSynced: jest.fn().mockResolvedValue(undefined),
  refreshReadCopyOutcome: jest.fn().mockResolvedValue('unchanged'),
}));
jest.mock('./db', () => ({
  clearLocalData: jest.fn().mockResolvedValue(undefined),
  // CUL-2956: the connection the sign-out write fence wraps. Its own suite drives a real one.
  getDb: jest.fn(() => ({ runAsync: jest.fn(), withTransactionAsync: jest.fn() })),
  getSyncStatus: jest.fn().mockResolvedValue({
    pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0,
  }),
}));
jest.mock('./appGroup', () => ({ clearWidgetData: jest.fn() }));
// Links PR-11: Share to Culprit's App Group hand-off, wiped beside the widget data.
jest.mock('./sharedLink', () => ({ clearSharedLinkData: jest.fn(), clearSharedLinkWithoutSession: jest.fn() }));
jest.mock('./pastedLink', () => ({ takePastedLink: jest.fn() }));
jest.mock('./logItNow', () => ({ takeLogItNow: jest.fn() }));
// Links PR-13: the clip folder's own step and its count. Default: no clips on this phone.
const mockApplyClipWipe = jest.fn(async (_wipe: unknown) => undefined);
const mockCountClips = jest.fn(async () => 0);
jest.mock('./phoneClips', () => ({
  applyClipWipe: (wipe: unknown) => mockApplyClipWipe(wipe),
  countPhoneClipsKept: () => mockCountClips(),
}));
// CUL-2522: the sent-report keeps still waiting on this phone, counted with the unsent entries.
const mockPendingKeeps = jest.fn(async () => 0);
jest.mock('./reportKeep', () => ({ pendingKeepsBeforeSignOut: () => mockPendingKeeps() }));
// CUL-2508: the pre-sign-out ingest and inbox count. Default: nothing waiting.
jest.mock('./captureInbox', () => ({
  ingestCaptureInbox: jest.fn().mockResolvedValue(undefined),
  countUnclaimedInbox: jest.fn(() => 0),
}));
jest.mock('./widgetBridge', () => ({ clearWidgetTimeline: jest.fn() }));
jest.mock('./widgetSnapshot', () => ({ fenceWidgetPublish: jest.fn() }));
// lib/notifications imports expo-notifications (throws at import without the
// native module). Mock it — this test only cares that wipeLocalSession CALLS the
// sign-out cancellation; the primitive's own behavior is covered by
// notifications.test.ts.
jest.mock('./notifications', () => ({
  cancelAllScheduledNotifications: jest.fn().mockResolvedValue(undefined),
  clearNotificationInteractions: jest.fn().mockResolvedValue(undefined),
}));
// session.ts pulls lib/trialContaminant for the B-351 slice-4 teardown, and that
// module imports lib/supabase, which fail-fasts on missing env under jest. Stub
// the client only — the two teardown functions themselves run for real below
// (one is in-memory, one is AsyncStorage-backed), which is the same split the
// note above describes.
// CUL-1127: the realtime half, so the teardown test can open a real analysis watch's
// channel and see what closes it.
jest.mock('./supabase', () => {
  const channel = jest.fn((name: string) => {
    const ch: Record<string, unknown> = { name };
    ch.on = jest.fn(() => ch);
    ch.subscribe = jest.fn(() => ch);
    return ch;
  });
  return {
    supabase: {
      functions: { invoke: jest.fn().mockResolvedValue({ error: null }) },
      channel,
      removeChannel: jest.fn().mockResolvedValue('ok'),
      removeAllChannels: jest.fn().mockResolvedValue([]),
    },
  };
});

import {
  wipeLocalSession, flushForSignOut, unsentSignOutWarning, clipWipeForSignOut,
  confirmClipLossForNextSignOut, consumeClipLossConfirmation, withdrawClipLossConfirmation,
} from './session';
import { notifySignedOut, flushPendingForSignOut } from './sync';
import { clearLocalData, getSyncStatus } from './db';
import * as fence from './signOutWriteFence';
import { isSignOutWriteFenceUp } from './signOutWriteFence';
import * as transientFiles from './transientFiles';
import { clearWidgetData } from './appGroup';
import { clearSharedLinkData, clearSharedLinkWithoutSession } from './sharedLink';
import { takePastedLink } from './pastedLink';
import { takeLogItNow } from './logItNow';
import { countUnclaimedInbox, ingestCaptureInbox } from './captureInbox';
import { clearWidgetTimeline } from './widgetBridge';
import { fenceWidgetPublish } from './widgetSnapshot';
import { cancelAllScheduledNotifications, clearNotificationInteractions } from './notifications';
import { readRecoveryRequest, recordRecoveryRequest } from './recoveryMarker';
import { hasFlaggedFoodInTrial, recordFlaggedFoodInTrial } from './trialContaminant';
import { armRecoveryGate, useAuthStore } from '../store/authStore';
import { persistAppConfig, loadCachedAppConfig, APP_CONFIG_DEFAULTS } from './appConfig';
import { useBetaOptInStore, BETA_OPT_IN_STORAGE_KEY } from './betaFeatures';
import { quietDailyRecapOffer, readOfferState } from './dailyRecapOffer';
import { hasPlayedArrival, markArrivalPlayed } from './signalArrival';
import { readFoldEntries, writeFoldEntries } from './signalFold';
import { readObservationFold, setObservationFold } from './observationFold';
import { triggerSignalRegenDebounced } from './signal';
import { watchAnalysisRow, ANALYSIS_WATCH_FALLBACK_DELAYS_MS } from './analysis';
import { refreshReadCopyOutcome } from './sync';
import { supabase } from './supabase';
import { getFlightState, landFlight, stageFlight } from '../components/motion/flightMotion';
import { isHistoryDoorTapSpent, isWidgetPetTapSpent, spendHistoryDoorTap, spendWidgetPetTap } from './spentTaps';
import { useSyncStore } from '../store/syncStore';
import { useUiStore } from '../store/uiStore';
import { useEventStore } from '../store/eventStore';
import { useMomentStore } from '../store/momentStore';
import { useSnackbarStore } from '../store/snackbarStore';
import { useAskStore } from '../store/askStore';
import { useHistoryListStore } from '../store/historyListStore';
import { useAiConsentStore } from '../store/aiConsentStore';
import { usePetStore } from '../store/petStore';

const GATE_KEY = 'nyx.recoveryInProgress';
const t0 = 1_700_000_000_000;

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  (clearLocalData as jest.Mock).mockResolvedValue(undefined);
  (flushPendingForSignOut as jest.Mock).mockResolvedValue(undefined);
  (getSyncStatus as jest.Mock).mockResolvedValue({
    pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0,
  });
  useAuthStore.setState({ recoveryInProgress: false });
});

describe('wipeLocalSession — the shipped SIGNED_OUT teardown', () => {
  it('runs every teardown step', async () => {
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(notifySignedOut).toHaveBeenCalled();
    expect(clearLocalData).toHaveBeenCalled();
    expect(clearWidgetData).toHaveBeenCalled();
    expect(clearSharedLinkData).toHaveBeenCalled();
    // CUL-3253: the wipe marks the hand-off signed out, after the share folder goes.
    expect(clearSharedLinkWithoutSession).toHaveBeenCalled();
    expect((clearSharedLinkWithoutSession as jest.Mock).mock.invocationCallOrder[0])
      .toBeGreaterThan((clearSharedLinkData as jest.Mock).mock.invocationCallOrder[0]);
    // The in-memory link hand-offs are emptied too (Links PR-11).
    expect(takePastedLink).toHaveBeenCalled();
    expect(takeLogItNow).toHaveBeenCalled();
    expect(clearWidgetTimeline).toHaveBeenCalled();
    expect(cancelAllScheduledNotifications).toHaveBeenCalled();
    expect(clearNotificationInteractions).toHaveBeenCalled();
  });

  // CUL-2576: the report-keep sets are this account's report ids; the wipe empties them before
  // its first await, so no drain under the next account reads a stale one.
  it('empties the report-keep sets synchronously', () => {
    const ledger = jest.requireActual('./reportKeepLedger') as typeof import('./reportKeepLedger');
    ledger.keepsInFlight.add('r1');
    ledger.keepsAnswered.add('r2');
    ledger.missesAwaitingAck.add('r3');
    const done = wipeLocalSession({ clips: { kind: 'purge' } });
    expect([ledger.keepsInFlight.size, ledger.keepsAnswered.size, ledger.missesAwaitingAck.size]).toEqual([0, 0, 0]);
    return done;
  });

  // CUL-3554: the last trial read per pet is the previous owner's record resting in memory.
  it('empties the trial warnings synchronously', () => {
    const memory = jest.requireActual('./trialWarningMemory') as typeof import('./trialWarningMemory');
    const input = { trial: { id: 't1' }, petName: 'Mochi', nowMs: 0, intakeDeclineHeadline: 'Mochi has eaten less than usual today.' } as never;
    memory.rememberTrialWarnings('p1', input, memory.beginTrialRead());
    const later = { trial: { id: 't1' }, petName: 'Mochi', nowMs: 0, intakeDeclineUnknown: true } as never;
    expect(memory.withKnownTrialWarnings('p1', later).intakeDeclineHeadline).toBeTruthy();
    const done = wipeLocalSession({ clips: { kind: 'purge' } });
    expect(memory.withKnownTrialWarnings('p1', later).intakeDeclineHeadline).toBeUndefined();
    return done;
  });

  // CUL-3653: the entries behind the last vomiting warning, on the same terms.
  it('empties the gap warnings synchronously', () => {
    const memory = jest.requireActual('./gapWarningMemory') as typeof import('./gapWarningMemory');
    memory.keepGapAnswer('p1', { vomits: [], loggedMs: [] }, memory.beginGapRead());
    expect(memory.keptGapAnswer('p1')).toBeDefined();
    const done = wipeLocalSession({ clips: { kind: 'purge' } });
    expect(memory.keptGapAnswer('p1')).toBeUndefined();
    return done;
  });

  // CUL-1952: the widget fence moves BEFORE the first await, so a publish already
  // reading SQLite cannot write past it, and BEFORE the clears, which then erase
  // anything it wrote earlier.
  it('fences the widget publisher synchronously, before the widget clears', () => {
    (fenceWidgetPublish as jest.Mock).mockClear();
    (clearWidgetData as jest.Mock).mockClear();
    const done = wipeLocalSession({ clips: { kind: 'purge' } });
    expect(fenceWidgetPublish).toHaveBeenCalledTimes(1);
    expect(clearWidgetData).not.toHaveBeenCalled();
    return done.then(() => {
      expect((fenceWidgetPublish as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
        (clearWidgetData as jest.Mock).mock.invocationCallOrder[0],
      );
    });
  });

  // B-661 (Trust & Safety, non-negotiable). A scheduled local notification lives
  // in the OS, outside the app sandbox clearLocalData wipes — so an opted-in 9pm
  // Day Summary scheduled by the account signing out would still fire on a shared
  // device and name the previous owner's pet on the lock screen. The wipe must
  // cancel every scheduled notification, and the interaction ledger (AsyncStorage,
  // also outside SQLite) goes with it.
  it('cancels every scheduled notification so a 9pm summary can never fire after sign-out', async () => {
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(cancelAllScheduledNotifications).toHaveBeenCalledTimes(1);
    expect(clearNotificationInteractions).toHaveBeenCalledTimes(1);
  });

  it('still cancels scheduled notifications when an earlier wipe step throws', async () => {
    // The T&S cancellation is the highest-stakes step; a failure in an earlier
    // step must never skip it. Same best-effort contract as clearWidgetTimeline.
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    (clearLocalData as jest.Mock).mockRejectedValueOnce(new Error('sqlite gone'));
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(cancelAllScheduledNotifications).toHaveBeenCalled();
  });

  // B-351 slice 4. The trial heads-up ledger is per-account bookkeeping living in
  // AsyncStorage, OUTSIDE the SQLite clearLocalData wipes — so without an explicit
  // clear it survives a sign-out and the next account on this device inherits
  // "already told you about that food" for foods it has never seen.
  it('wipes the trial heads-up ledger — it is account state outside SQLite', async () => {
    await recordFlaggedFoodInTrial('t1', 'chicken-treat');
    expect(await hasFlaggedFoodInTrial('t1', 'chicken-treat')).toBe(true);
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await hasFlaggedFoodInTrial('t1', 'chicken-treat')).toBe(false);
  });

  // CUL-3440: a name still held is one no session has claimed, so a sign out must not lose it.
  it('keeps a name typed at sign up and not yet claimed', async () => {
    await holdTypedName('ada@email.com', { firstName: 'Ada', lastName: 'Okafor' });
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await readTypedName('ada@email.com')).toEqual({ firstName: 'Ada', lastName: 'Okafor' });
  });

  // B-402. The app_config bundle is cached in AsyncStorage, outside the SQLite
  // clearLocalData wipes. The values are global product config, but the same blob
  // holds the experimental allowlist — other users' UUIDs — so it must not outlive
  // the session on a shared device.
  it('clears the cached app_config bundle, allowlist UUIDs included', async () => {
    await persistAppConfig({
      values: APP_CONFIG_DEFAULTS,
      allowlist: {
        ask_enabled: ['11111111-2222-3333-4444-555555555555'],
        ask_general_enabled: false,
        engines_v3_en14: { enabled: false, allowlist: ['66666666-7777-8888-9999-000000000000'] },
        engines_v3_en3: undefined,
        engines_v3_en4: undefined,
        engines_v3_en5: undefined,
        opening_film: undefined,
        record: undefined,
        record_ai: undefined,
        report_composer_v2: undefined,
        report_document_v2: undefined,
        vet_contacts_enabled: undefined,
        visit_summary: undefined,
      },
    });
    expect(await loadCachedAppConfig()).not.toBeNull();
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await loadCachedAppConfig()).toBeNull();
  });

  // B-712 (Gate 2 / D4). The local beta opt-ins are AsyncStorage-resident device
  // state; on a shared device the prior owner's choices must not carry to the next
  // person.
  it('clears the beta opt-ins — memory and the persisted key', async () => {
    useBetaOptInStore.getState().setOptIn('ask_enabled', true);
    await Promise.resolve(); // let the fire-and-forget write-through flush
    expect(await AsyncStorage.getItem(BETA_OPT_IN_STORAGE_KEY)).not.toBeNull();

    await wipeLocalSession({ clips: { kind: 'purge' } });

    expect(useBetaOptInStore.getState().optIns).toEqual({});
    expect(await AsyncStorage.getItem(BETA_OPT_IN_STORAGE_KEY)).toBeNull();
  });

  // CUL-2572. The catalog cache flush's skip ledger holds the inbox food ids read on its skip
  // days: this account's ids, so it goes with the account.
  it('clears the catalog flush skip ledger', async () => {
    await AsyncStorage.setItem(CATALOG_FLUSH_SKIPS_KEY, JSON.stringify({ version: 1, days: ['2026-11-01'], ids: [] }));
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await AsyncStorage.getItem(CATALOG_FLUSH_SKIPS_KEY)).toBeNull();
  });

  // DR-3 (§4). The Daily Recap offer markers (the 30-day "Not now" quiet + the two
  // once-ever value-moment flags) live in AsyncStorage, outside the SQLite
  // clearLocalData wipes. On a shared device the prior owner's "already offered /
  // quieted" state must not carry to the next person, or a fresh account never sees
  // the banner it should.
  it('clears the Daily Recap offer markers — account state outside SQLite', async () => {
    await quietDailyRecapOffer();
    expect((await readOfferState()).quietUntilMs).toBeDefined();
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await readOfferState()).toEqual({});
  });

  // CUL-601 (§4). The per-pet first-insight arrival markers, AsyncStorage-resident like
  // the offer markers above. This one breaks in the direction nobody reports: an
  // inherited "already played" map means the NEXT account's pet reaches its first real
  // insight and the moment is silently skipped — a feature that fails by not happening.
  it('clears the first-insight arrival markers — a shared device never eats the next owner’s moment', async () => {
    await markArrivalPlayed('pet-a');
    expect(await hasPlayedArrival('pet-a')).toBe(true);
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await hasPlayedArrival('pet-a')).toBe(false);
  });

  // CUL-784 (fold spec DF-6). The per-pet Signal fold entries live in AsyncStorage,
  // outside the SQLite wipe. A fold is the READER's "I have read this"; inherited by the
  // next account on a shared device it would compress a card about a pet that person
  // has never seen. Asserted by name, through the module's own read.
  it('clears the Signal fold entries — a shared device never inherits the previous reader’s folds', async () => {
    await writeFoldEntries('pet-a', {
      'postprandial_timing:vomit': {
        state: 'folded',
        fingerprint: { type: 'postprandial_timing', rapidCount: 8 },
        foldedAtIso: '2026-09-03T12:00:00.000Z',
      },
    });
    expect(await readFoldEntries('pet-a')).toHaveProperty('postprandial_timing:vomit');
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await readFoldEntries('pet-a')).toEqual({});
  });

  // CUL-803 (incident spec §5.3). The Signal fold's sibling: the per-record observation
  // folds also live in AsyncStorage, outside the SQLite wipe. Inherited by the next
  // account on a shared device, they would compress the findings on an incident belonging
  // to a pet that person has never seen. Asserted by name, through the module's own read.
  it('clears the observation folds — a shared device never inherits the previous reader’s folds', async () => {
    await setObservationFold('pet-a', 'ev-1', true, '2026-09-05T12:00:00.000Z');
    expect(await readObservationFold('pet-a', 'ev-1')).toBe(true);
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await readObservationFold('pet-a', 'ev-1')).toBe(false);
  });

  it('clears the spent link taps — the last account\'s pet ids resting in memory (HV-11)', async () => {
    spendWidgetPetTap('pet-a', '1');
    spendHistoryDoorTap('["1",{"kind":"all"}]');
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(isWidgetPetTapSpent('pet-a', '1')).toBe(false);
    expect(isHistoryDoorTapSpent('["1",{"kind":"all"}]')).toBe(false);
  });

  it('never throws when a wipe step fails — teardown always completes', async () => {
    // Best-effort + idempotent is the stated contract: a failure is logged, never
    // thrown, so a later step is not skipped by an earlier one's error.
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    (clearLocalData as jest.Mock).mockRejectedValueOnce(new Error('sqlite gone'));
    await expect(wipeLocalSession({ clips: { kind: 'purge' } })).resolves.toBeUndefined();
    expect(clearWidgetTimeline).toHaveBeenCalled();
  });

  // QA (1.2.0). The log sheet and the intake door open on a request in the UI store and
  // mount in the ROOT layout, above the auth redirect, so an involuntary sign-out landing
  // while one was up left it over the next person's login screen, naming the previous
  // owner's pet and holding any typed note. The moment-store reset's leak, for sheets.
  it('takes down the root-mounted sheets, so none outlives the session', async () => {
    useUiStore.setState({
      logSheet: { initialType: 'vomit', veil: 'own' },
      intakeDoor: { petId: 'pet-a', petName: 'Mochi', sex: 'female', cardHasSelections: true },
      captureOverlay: {
        summary: 'Mochi · off, didn’t want the walk', inViewport: true, busy: false,
        onBack: jest.fn(), onDone: jest.fn(), drawsDoneBar: true,
      },
    });
    await wipeLocalSession({ clips: { kind: 'purge' } });
    const ui = useUiStore.getState();
    expect(ui.logSheet).toBeNull();
    expect(ui.intakeDoor).toBeNull();
    expect(ui.captureOverlay).toBeNull();
  });

  // The record resting in memory goes too (rls-privacy-reviewer, release QA 1.2.0): the
  // event store's today list painted the previous owner's same-day symptoms on the next
  // account's legacy Home, which filters by date and has no pet gate.
  it("takes the previous account's in-memory record with it: today, the snackbar, Ask, History", async () => {
    useEventStore.setState({
      todayEvents: [{ id: 'e1', pet_id: 'pet-a', event_type: 'vomit' } as never],
      todayRead: { petId: 'pet-a', state: 'ready' },
    });
    useSnackbarStore.setState({ visible: true, payload: { message: 'Removed Hill’s z/d' } as never });
    useAskStore.setState({ petId: 'pet-a', messages: [{ id: 'm1', role: 'user', text: 'Is Mochi itchy?' } as never] });
    useHistoryListStore.setState({ snapshot: { petId: 'pet-a' } as never });
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(useEventStore.getState().todayEvents).toEqual([]);
    expect(useEventStore.getState().todayRead).toBeNull();
    expect(useSnackbarStore.getState()).toMatchObject({ visible: false, payload: null });
    expect(useAskStore.getState()).toMatchObject({ petId: null, messages: [] });
    expect(useHistoryListStore.getState().snapshot).toBeNull();
  });

  // CUL-1255 (rls-privacy-reviewer): a card presented with a delay holds a pending reveal.
  // Clearing the state alone let that reveal fire after the wipe and repaint the card.
  it("cancels a completion card's pending reveal, so it cannot repaint after the wipe", async () => {
    jest.useFakeTimers();
    useMomentStore.getState().showNamed(
      { eventId: 'e1', petId: 'pet-a', occurredAt: '2026-10-03T08:00:00.000Z' } as never,
      { delayMs: 450 },
    );
    expect(useMomentStore.getState().payload).toBeNull();
    try {
      await wipeLocalSession({ clips: { kind: 'purge' } });
      await jest.advanceTimersByTimeAsync(10_000);
      expect(useMomentStore.getState()).toMatchObject({ visible: false, payload: null });
    } finally {
      jest.useRealTimers();
    }
  });

  // CUL-1255: the sync banner's counts. The previous owner signed out past the unsent
  // warning; the next account's banner must not say its entries are waiting.
  it("zeroes the previous account's queue counts, which the wipe has just emptied", async () => {
    useSyncStore.getState().setPendingStatus(3, '2026-10-01T08:00:00.000Z', 2);
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(useSyncStore.getState()).toMatchObject({
      pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0,
    });
  });

  // CUL-1834: the cached AI consent answer is the previous owner's answer to a privacy
  // question. Keyed by user id already, and still not left on a shared phone.
  it("clears the previous account's cached AI consent answer", async () => {
    useAiConsentStore.getState().setRow('user-a', {
      granted: true, copyVersion: '2026-10-12', source: 'backstop', decidedAt: '2026-10-14T09:00:00+00:00',
    });
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(useAiConsentStore.getState()).toMatchObject({ userId: null, row: undefined });
  });

  it('a store that throws while clearing never keeps the others, or the teardown, from running', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await recordRecoveryRequest('jordan@example.com', t0);
    useAskStore.setState({ petId: 'pet-a', messages: [{ id: 'm1', role: 'user', text: 'Is Mochi itchy?' } as never] });
    const unsubscribe = useEventStore.subscribe(() => { throw new Error('listener threw'); });
    try {
      await expect(wipeLocalSession({ clips: { kind: 'purge' } })).resolves.toBeUndefined();
    } finally {
      unsubscribe();
    }
    expect(useAskStore.getState().messages).toEqual([]);
    expect(await readRecoveryRequest()).toBeNull();
  });

  it('a failure taking the sheets down never stops the teardown', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await recordRecoveryRequest('jordan@example.com', t0);
    useUiStore.setState({ logSheet: { initialType: null, veil: 'own' } });
    const unsubscribe = useUiStore.subscribe(() => { throw new Error('listener threw'); });
    try {
      await expect(wipeLocalSession({ clips: { kind: 'purge' } })).resolves.toBeUndefined();
    } finally {
      unsubscribe();
    }
    // A step that runs after the sheets still ran.
    expect(await readRecoveryRequest()).toBeNull();
  });

  it('clears the recovery marker — it is the previous owner’s email (B-280 FR-12)', async () => {
    await recordRecoveryRequest('jordan@example.com', t0);
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(await readRecoveryRequest()).toBeNull();
  });

  it('does NOT clear the recovery gate — the §6.4 signOut is what triggers this wipe', async () => {
    // The load-bearing assertion of this file. §6.4 signs out at step 5 to let this
    // teardown run in full, THEN exchanges the recovery code at step 6 — so a wipe
    // that cleared the gate would destroy it at the exact moment it is needed, and
    // the owner would land in the tabs with their password unchanged (Trap 1). Same
    // reason `justDeletedAccount` is deliberately untouched here (§6.3).
    await armRecoveryGate();
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(useAuthStore.getState().recoveryInProgress).toBe(true);
    expect(await AsyncStorage.getItem(GATE_KEY)).toBe('1');
  });
});

// ── B-430 — sign-out no longer silently destroys offline captures ────────────
//
// wipeLocalSession clears local SQLite unconditionally, INCLUDING rows still at
// synced = 0. So signing out has always destroyed every offline capture that had
// not reached the server: the meals logged in a basement flat, the symptom
// photographed in a car park at 6am. On a household sharing one credential across
// two phones, sign-out is routine rather than rare.
//
// The fix is flush-before-wipe, NOT quarantine-across-the-wipe. Holding unsynced
// rows back from the wipe would collide head-on with FR-9, which is the reason the
// wipe exists — a shared or borrowed device must not leak the prior account's
// health record — and a retained cache of that account's meals and symptom photos
// IS that leak, whatever it is labelled. So: send what can be sent, then tell the
// owner the truth about the rest and let them decide.
describe('wipeLocalSession — the Signal regen teardown (CUL-642)', () => {
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('cancels a pending regen so it cannot fire under the NEXT account', async () => {
    // The attack this closes (rls-privacy-reviewer): account A removes an event,
    // arming a 5s regen for A's pet; A signs out at t=2s; B signs in; at t=5s the
    // timer fires and invokes generate-signal with A's pet id — under B's token,
    // because supabase-js resolves the Authorization header at REQUEST time, not at
    // arming time. RLS refuses the pet, so no health data crosses; but
    // `record_ai_usage` is SECURITY DEFINER and takes its scope id from the body, so
    // A's pet UUID lands in `ai_usage.scope_id` under B's row where B can read it.
    //
    // Asserted on the SIDE-EFFECT reaching the network, not on the timer map, because
    // the map is private and a test that reads it would pass over a wipe that cleared
    // the wrong one.
    // OBSERVED AT THE WIRE, through the real debounce and the real regen. The first
    // version of this test spied on `regenerateSignal` and asserted it was not
    // called — which was vacuous: `triggerSignalRegenDebounced` calls it through the
    // module-local binding, so the spy on the module's exports never intercepted it,
    // and the assertion was green whether or not anything was cancelled. Mutation
    // caught it (removing the wipe call tripped only the ack assertion beside it),
    // which is the CUL-613 rule earning its place inside the fix for CUL-613's own
    // failure shape.
    jest.useFakeTimers();
    const invoke = supabase.functions.invoke as jest.Mock;
    invoke.mockClear();

    triggerSignalRegenDebounced('pet-of-account-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-of-account-a']).toBe(true);

    await wipeLocalSession({ clips: { kind: 'purge' } });

    // The acknowledgment state goes with it — otherwise the next account's Home shows
    // "Noted — updating …" over a pet it has never heard of.
    expect(useSyncStore.getState().signalAcknowledging).toEqual({});

    await jest.advanceTimersByTimeAsync(20_000);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('the SAME timer DOES reach the wire without the wipe — the control', async () => {
    // Without this the assertion above cannot tell "cancelled" from "this test never
    // had a live path to the wire in the first place", which is exactly how its first
    // version passed. Runs the identical arrangement and lets the timer fire.
    jest.useFakeTimers();
    const invoke = supabase.functions.invoke as jest.Mock;
    invoke.mockClear();

    triggerSignalRegenDebounced('pet-of-account-a', 5000);
    await jest.advanceTimersByTimeAsync(5000);

    expect(invoke).toHaveBeenCalledWith('generate-signal', {
      body: { petId: 'pet-of-account-a', unsentRows: expect.any(Boolean), refusedRows: expect.any(Boolean), reason: 'log' },
    });
  });
});

describe('wipeLocalSession closes realtime and stops every analysis watch (CUL-1127)', () => {
  // The leak this closes (rls-privacy-reviewer): a realtime channel is joined under the
  // signing-out owner's token and filtered on one of their event ids, and its owner (a
  // record screen, Home's day card, History's list) need not unmount before the next
  // account signs in. The socket then rejoins under the NEXT owner's token with the
  // previous owner's id, and the watch's fallback timers re-read that event under the
  // next session. RLS refuses the rows; it does not refuse the identifier.
  //
  // Observed at the wire, with a control, as the regen test above is: the watch's tick
  // calls `refreshReadCopyOutcome` (its save to the phone's copy) before its check, so a tick
  // that fires after the wipe is a call to that function.
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('closes every channel, whoever opened it', async () => {
    const removeAll = supabase.removeAllChannels as jest.Mock;
    removeAll.mockClear();
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(removeAll).toHaveBeenCalledTimes(1);
  });

  it('a live watch cannot tick, check or give up after the wipe, and its channel is removed', async () => {
    jest.useFakeTimers();
    const read = refreshReadCopyOutcome as jest.Mock;
    read.mockClear();
    const check = jest.fn().mockResolvedValue(false);
    const onGiveUp = jest.fn();
    watchAnalysisRow('event-of-account-a', check, onGiveUp);
    const ch = (supabase.channel as jest.Mock).mock.results.at(-1)?.value;

    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(supabase.removeChannel).toHaveBeenCalledWith(ch);

    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS.at(-1)! + 1000);
    expect(read).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    // A sign-out is not a read that failed to land: nothing says so.
    expect(onGiveUp).not.toHaveBeenCalled();
  });

  it('the SAME watch DOES tick without the wipe — the control', async () => {
    jest.useFakeTimers();
    const read = refreshReadCopyOutcome as jest.Mock;
    read.mockClear();
    const check = jest.fn().mockResolvedValue(false);
    const teardown = watchAnalysisRow('event-of-account-a', check, jest.fn());

    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS[0]);
    expect(read).toHaveBeenCalledWith('event-of-account-a');
    expect(check).toHaveBeenCalled();
    teardown();
  });

  it('stops the watch BEFORE the first await, so a slow wipe cannot let a tick through', async () => {
    // The Signal-timer ordering rule: a tick that fires while `clearLocalData` is still
    // running would re-read mid-teardown. Hold the wipe open across a fallback delay.
    jest.useFakeTimers();
    const read = refreshReadCopyOutcome as jest.Mock;
    read.mockClear();
    let release: () => void = () => {};
    (clearLocalData as jest.Mock).mockImplementationOnce(
      () => new Promise<void>((resolve) => { release = resolve; }),
    );
    const check = jest.fn().mockResolvedValue(false);
    watchAnalysisRow('event-of-account-a', check, jest.fn());

    const wiping = wipeLocalSession({ clips: { kind: 'purge' } });
    expect(supabase.removeAllChannels).toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(ANALYSIS_WATCH_FALLBACK_DELAYS_MS[0] + 1000);
    expect(read).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();

    release();
    await wiping;
  });

  it('a channel that fails to close never blocks the wipe', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    (supabase.removeAllChannels as jest.Mock).mockRejectedValueOnce(new Error('socket gone'));
    (clearLocalData as jest.Mock).mockClear();
    await wipeLocalSession({ clips: { kind: 'purge' } });
    await Promise.resolve();
    expect(clearLocalData).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[session] closing realtime channels failed:', expect.any(Error));
    warn.mockRestore();
  });
});

describe('wipeLocalSession ends a Signal flight (MFU-9, CUL-1071)', () => {
  // The flight's record is the previous owner's finding title and chart, painted at the
  // root above the auth redirect. Both phases a sign-out can land in are driven: staged
  // (inside the handoff TTL) and outbound (landed on a target).
  const SOURCE = { x: 0, y: 0, width: 100, height: 50 };
  const stage = () => stageFlight({ identity: 'reflection:vomit', title: 'Vomiting, the last 8 weeks', source: SOURCE, element: null as never });

  it('a staged flight is idle after the wipe', async () => {
    stage();
    expect(getFlightState().phase).toBe('staged');
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(getFlightState()).toEqual({ phase: 'idle', flight: null });
  });

  it('an outbound flight is idle after the wipe', async () => {
    stage();
    landFlight('reflection:vomit', { x: 10, y: 10, width: 200, height: 100 });
    expect(getFlightState().phase).toBe('outbound');
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(getFlightState()).toEqual({ phase: 'idle', flight: null });
  });
});

// CUL-2947 (rls-privacy-reviewer). The wipe relied on each callee never throwing, and only
// the in-memory list was wrapped per step: one throw anywhere skipped every step after it,
// and left that much of the previous account on the phone. Each case below fails ONE step
// and asserts what sits after it still went: the in-memory record, the first AsyncStorage
// step after the in-memory list, and one near the very end.
describe('wipeLocalSession: one failed step never skips another (CUL-2947)', () => {
  const boom = (): never => { throw new Error('step failed'); };
  const listener = (store: { subscribe: (l: () => void) => () => void }) => () => store.subscribe(boom);

  // `arm` breaks one step and may hand back its undo; `own` names a mock that IS the step.
  const FAILURES: { step: string; arm: () => void | (() => void); own?: unknown }[] = [
    { step: 'the pull fence throws', arm: () => { (notifySignedOut as jest.Mock).mockImplementationOnce(boom); } },
    { step: 'the widget fence throws', arm: () => { (fenceWidgetPublish as jest.Mock).mockImplementationOnce(boom); } },
    { step: 'closing realtime throws before it returns', arm: () => { (supabase.removeAllChannels as jest.Mock).mockImplementationOnce(boom); } },
    { step: 'the SQLite wipe throws before it returns', arm: () => { (clearLocalData as jest.Mock).mockImplementationOnce(boom); } },
    { step: 'the widget data clear throws', arm: () => { (clearWidgetData as jest.Mock).mockImplementationOnce(boom); } },
    { step: 'the widget timeline clear throws', arm: () => { (clearWidgetTimeline as jest.Mock).mockImplementationOnce(boom); } },
    {
      step: 'cancelling the notifications rejects', own: cancelAllScheduledNotifications,
      arm: () => { (cancelAllScheduledNotifications as jest.Mock).mockRejectedValueOnce(new Error('step failed')); },
    },
    {
      step: 'clearing the notification ledger rejects',
      arm: () => { (clearNotificationInteractions as jest.Mock).mockRejectedValueOnce(new Error('step failed')); },
    },
    { step: 'a pet store listener throws', arm: listener(usePetStore) },
    { step: 'a completion card listener throws', arm: listener(useMomentStore) },
    { step: 'a snackbar listener throws', arm: listener(useSnackbarStore) },
  ];

  it.each(FAILURES)('$step: everything after it still goes', async ({ arm, own }) => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    // Staged so a throwing listener has a change to throw on.
    usePetStore.setState({ pets: [{ id: 'pet-a', name: 'Mochi' } as never] });
    useMomentStore.setState({ visible: true });
    useSnackbarStore.setState({ payload: { message: 'Chicken dinner logged' } as never });
    useSyncStore.getState().setPendingStatus(3, '2026-10-01T08:00:00.000Z', 2);
    useEventStore.setState({ todayEvents: [{ id: 'e1' } as never] });
    useAskStore.setState({ petId: 'pet-a', messages: [{ id: 'm1', role: 'user', text: 'Is Mochi itchy?' } as never] });
    await recordRecoveryRequest('jordan@example.com', t0);
    await writeFoldEntries('pet-a', {
      'postprandial_timing:vomit': {
        state: 'folded',
        fingerprint: { type: 'postprandial_timing', rapidCount: 8 },
        foldedAtIso: '2026-09-03T12:00:00.000Z',
      },
    });

    const disarm = arm();
    try {
      await expect(wipeLocalSession({ clips: { kind: 'purge' } })).resolves.toBeUndefined();
    } finally {
      if (typeof disarm === 'function') disarm();
    }

    if (own !== cancelAllScheduledNotifications) expect(cancelAllScheduledNotifications).toHaveBeenCalled();
    expect(useSyncStore.getState()).toMatchObject({ pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 });
    expect(useEventStore.getState().todayEvents).toEqual([]);
    expect(useAskStore.getState().messages).toEqual([]);
    expect(await readRecoveryRequest()).toBeNull();
    expect(await readFoldEntries('pet-a')).toEqual({});
  });

  // The cases above cover the steps this file can break. This covers the rest, and the next
  // one added: a step outside the two helpers is a step whose throw skips everything after it.
  it('every step of the wipe runs through wipeStep or wipeStepAsync', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const source: string = require('fs').readFileSync(require('path').join(__dirname, 'session.ts'), 'utf8');
    const start = source.indexOf('export async function wipeLocalSession(');
    const body = source.slice(start, source.indexOf('\n}\n', start)).split('\n').slice(1);
    // A statement starts at the body's own indent; deeper lines continue one.
    const statements = body.filter((l) => /^ {2}\S/.test(l) && !l.trim().startsWith('//'));
    expect(statements.length).toBeGreaterThanOrEqual(40);
    const bare = statements.filter((l) => !(
      /^ {2}wipeStep\(/.test(l)
      || /^ {2}await wipeStepAsync\(/.test(l)
      || l === '  const inMemory: [string, () => void][] = ['
      || /^ {2}[\])};]+$/.test(l) // the close of a statement that wrapped
      || l === '  for (const [what, clear] of inMemory) wipeStep(`clearing ${what} from memory`, clear);'
    ));
    expect(bare).toEqual([]);
  });
});

// CUL-2956: the fence is up for the whole wipe, the capture folders go after the rows, and
// the fence comes down as the last step. The fence's effect on a real engine is driven in
// `signOutWriteFence.test.ts`; this pins that the teardown takes it in that order.
describe('wipeLocalSession fences writes for the whole sign-out (CUL-2956)', () => {
  it('raised before the wipe, folders cleared after it, lowered last', async () => {
    const order: string[] = [];
    (clearLocalData as jest.Mock).mockImplementationOnce(async () => {
      order.push(`wipe (fence ${isSignOutWriteFenceUp() ? 'up' : 'down'})`);
    });
    const folders = jest
      .spyOn(transientFiles, 'clearCaptureFolders')
      .mockImplementation(() => void order.push(`folders (fence ${isSignOutWriteFenceUp() ? 'up' : 'down'})`));
    const fenced = jest.spyOn(fence, 'fenceConnection');
    expect(isSignOutWriteFenceUp()).toBe(false);
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(order).toEqual(['wipe (fence up)', 'folders (fence up)']);
    expect(fenced).toHaveBeenCalledTimes(1);
    expect(isSignOutWriteFenceUp()).toBe(false);
    folders.mockRestore();
    fenced.mockRestore();
  });

  it('a wipe that throws still lowers the fence', async () => {
    (clearLocalData as jest.Mock).mockRejectedValueOnce(new Error('local wipe unconfirmed'));
    await wipeLocalSession({ clips: { kind: 'purge' } });
    expect(isSignOutWriteFenceUp()).toBe(false);
  });
});

describe('flushForSignOut (B-430)', () => {
  it('PUSHES BEFORE REPORTING — the order is the entire feature', async () => {
    const order: string[] = [];
    (flushPendingForSignOut as jest.Mock).mockImplementation(async () => { order.push('flush'); });
    (getSyncStatus as jest.Mock).mockImplementation(async () => {
      order.push('status');
      return { pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 };
    });

    await flushForSignOut();

    // Reading the count first would report rows the flush was about to save, and
    // warn the owner about data that is not actually at risk — which trains them to
    // dismiss the warning that matters.
    expect(order).toEqual(['flush', 'status']);
  });

  it('reports what is STILL unsent after the attempt', async () => {
    (getSyncStatus as jest.Mock).mockResolvedValue({
      pendingCount: 3, oldestPendingAt: '2026-07-01T08:00:00.000Z', quarantinedCount: 2,
    });
    expect(await flushForSignOut()).toEqual({ pendingCount: 3, quarantinedCount: 2, keepCount: 0, clipCount: 0 });
  });

  it('counts a sent report whose copy is still waiting to be kept as unsent (CUL-2522, rls F2)', async () => {
    (getSyncStatus as jest.Mock).mockResolvedValue({ pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 });
    mockPendingKeeps.mockResolvedValueOnce(2);
    expect(await flushForSignOut()).toEqual({ pendingCount: 0, quarantinedCount: 0, keepCount: 2, clipCount: 0 });
  });

  it('names an unkept report copy as what it is, never as an "entry" (adversarial pass 2, S1)', () => {
    const only = unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 0, keepCount: 1 });
    expect(only?.title).toBe('A report copy isn’t saved yet');
    expect(only?.message).toMatch(/^A copy of a vet report you sent isn’t saved to your vet reports yet\. /);
    expect(only?.message).not.toMatch(/entr/);
    const both = unsentSignOutWarning({ pendingCount: 2, quarantinedCount: 0, keepCount: 3 });
    expect(both?.message).toMatch(/2 entries haven't reached your records yet\. 3 copies of vet reports you sent aren’t saved/);
    expect(unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 0, keepCount: 0 })).toBeNull();
    expect(JSON.stringify([only, both])).not.toMatch(/!/);
  });

  it('never blocks sign-out when the flush itself fails', async () => {
    // Offline, mid-air, a dead JWT. The owner asked to sign out; a failure to save
    // must produce a warning, never a trapped session.
    (flushPendingForSignOut as jest.Mock).mockRejectedValue(new Error('offline'));
    (getSyncStatus as jest.Mock).mockResolvedValue({
      pendingCount: 4, oldestPendingAt: null, quarantinedCount: 0,
    });
    await expect(flushForSignOut()).resolves.toEqual({ pendingCount: 4, quarantinedCount: 0, keepCount: 0, clipCount: 0 });
  });

  it('FAILS TOWARD WARNING when it cannot tell — silence would read as all-clear', async () => {
    // A status read that throws tells us nothing, and "nothing" must not become
    // "all clear": that would skip the warning on precisely the broken device most
    // likely to be holding unsent rows.
    (getSyncStatus as jest.Mock).mockRejectedValue(new Error('sqlite gone'));
    const counts = await flushForSignOut();
    expect(counts.pendingCount + counts.quarantinedCount).toBeGreaterThan(0);
    expect(unsentSignOutWarning(counts)).not.toBeNull();
  });
});

describe('flushForSignOut counts the widget inbox (CUL-2508)', () => {
  const PET_ID = 'pet-a';
  beforeEach(() => {
    (flushPendingForSignOut as jest.Mock).mockResolvedValue(undefined);
    (getSyncStatus as jest.Mock).mockResolvedValue({ pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 });
    (ingestCaptureInbox as jest.Mock).mockResolvedValue(undefined);
    (countUnclaimedInbox as jest.Mock).mockReturnValue(0);
    usePetStore.setState({ pets: [{ id: PET_ID } as never] });
  });
  afterEach(() => usePetStore.setState({ pets: [] }));

  it('warns about a capture still waiting in the inbox when every row has synced', async () => {
    (countUnclaimedInbox as jest.Mock).mockReturnValue(2);
    const counts = await flushForSignOut();
    expect(counts).toEqual({ pendingCount: 2, quarantinedCount: 0, keepCount: 0, clipCount: 0 });
    expect(unsentSignOutWarning(counts)?.message).toMatch(/^2 entries/);
  });

  it('adds the inbox to the rows still unsent', async () => {
    (getSyncStatus as jest.Mock).mockResolvedValue({ pendingCount: 3, oldestPendingAt: null, quarantinedCount: 1 });
    (countUnclaimedInbox as jest.Mock).mockReturnValue(2);
    expect(await flushForSignOut()).toEqual({ pendingCount: 5, quarantinedCount: 1, keepCount: 0, clipCount: 0 });
  });

  it('an inbox it cannot list counts one (CUL-2507), so the owner is asked', async () => {
    (countUnclaimedInbox as jest.Mock).mockImplementation(() => {
      throw new Error('list failed');
    });
    const counts = await flushForSignOut();
    expect(counts.pendingCount).toBe(1);
    expect(unsentSignOutWarning(counts)).not.toBeNull();
  });

  it('keeps the inbox count when the row status read fails too', async () => {
    (countUnclaimedInbox as jest.Mock).mockReturnValue(2);
    (getSyncStatus as jest.Mock).mockRejectedValue(new Error('sqlite gone'));
    expect((await flushForSignOut()).pendingCount).toBe(3);
  });

  it("ingests first, pushes, then counts the inbox BEFORE the rows, for the account's pets", async () => {
    const order: string[] = [];
    (ingestCaptureInbox as jest.Mock).mockImplementation(async () => { order.push('ingest'); });
    (flushPendingForSignOut as jest.Mock).mockImplementation(async () => { order.push('flush'); });
    (countUnclaimedInbox as jest.Mock).mockImplementation(() => { order.push('inbox'); return 0; });
    (getSyncStatus as jest.Mock).mockImplementation(async () => {
      order.push('rows');
      return { pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 };
    });
    await flushForSignOut();
    expect(order).toEqual(['ingest', 'flush', 'inbox', 'rows']);
    expect([...(ingestCaptureInbox as jest.Mock).mock.calls[0][0]]).toEqual([PET_ID]);
    expect([...(countUnclaimedInbox as jest.Mock).mock.calls[0][0]]).toEqual([PET_ID]);
  });

  it('a failed ingest never blocks the warning', async () => {
    (ingestCaptureInbox as jest.Mock).mockRejectedValue(new Error('boom'));
    (countUnclaimedInbox as jest.Mock).mockReturnValue(1);
    expect((await flushForSignOut()).pendingCount).toBe(1);
  });
});

describe('unsentSignOutWarning — the copy', () => {
  it('says nothing when the flush drained the queue (the common case)', () => {
    // Sign-out must stay a one-tap action for the owner who is simply online.
    expect(unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 0 })).toBeNull();
  });

  it('counts quarantined rows too — they are just as lost to the wipe', () => {
    const w = unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 1 });
    expect(w?.message).toContain('1 entry');
  });

  it('names the number, and totals both kinds', () => {
    const w = unsentSignOutWarning({ pendingCount: 2, quarantinedCount: 3 });
    expect(w?.message).toContain('5 entries');
  });

  it('offers the way out and blames nobody (nyx-voice)', () => {
    const w = unsentSignOutWarning({ pendingCount: 2, quarantinedCount: 0 })!;
    // No exclamation marks, no "error"/"failed" — from the owner's side nothing
    // failed; they logged something while the phone could not reach the network.
    expect(`${w.title} ${w.message}`).not.toMatch(/!|failed|error/i);
    // And it must not tell them to check their connection: the flush just tried.
    expect(w.message.toLowerCase()).not.toContain('internet');
    expect(w.message).toContain('stay signed in');
  });
});

// Links PR-13 (CUL-3222, criterion 17, spec §5.4 and the §08 frame).
describe('phone clips at sign-out', () => {
  beforeEach(() => {
    (flushPendingForSignOut as jest.Mock).mockResolvedValue(undefined);
    (getSyncStatus as jest.Mock).mockResolvedValue({ pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 });
    (ingestCaptureInbox as jest.Mock).mockResolvedValue(undefined);
    (countUnclaimedInbox as jest.Mock).mockReturnValue(0);
    mockPendingKeeps.mockResolvedValue(0);
    mockApplyClipWipe.mockClear();
    mockCountClips.mockReset();
    mockCountClips.mockResolvedValue(0);
  });

  it('the wipe hands the caller\'s clip decision to the clip step, purge and hold alike', async () => {
    await wipeLocalSession({ clips: { kind: 'purge' } });
    await wipeLocalSession({ clips: { kind: 'hold', userId: 'user-a' } });
    expect(mockApplyClipWipe.mock.calls).toEqual([
      [{ kind: 'purge' }],
      [{ kind: 'hold', userId: 'user-a' }],
    ]);
  });

  it('a clip step that throws never stops the steps after it', async () => {
    mockApplyClipWipe.mockRejectedValueOnce(new Error('disk'));
    await expect(wipeLocalSession({ clips: { kind: 'purge' } })).resolves.toBeUndefined();
  });

  it('counts the clips with an EMPTY queue, so the warning still fires', async () => {
    (getSyncStatus as jest.Mock).mockResolvedValue({ pendingCount: 0, oldestPendingAt: null, quarantinedCount: 0 });
    mockCountClips.mockResolvedValue(2);
    const counts = await flushForSignOut();
    expect(counts).toEqual({ pendingCount: 0, quarantinedCount: 0, keepCount: 0, clipCount: 2 });
    const w = unsentSignOutWarning(counts);
    expect(w).not.toBeNull();
    expect(w!.title).toBe('2 videos are only on this phone');
    expect(w!.message).toBe(
      'Signing out deletes Culprit’s copy of them, and signing back in won’t bring them back. Your Photos are untouched.',
    );
  });

  it('a count that fails errs toward the warning', async () => {
    mockCountClips.mockRejectedValue(new Error('locked'));
    const counts = await flushForSignOut();
    expect(counts.clipCount).toBe(1);
    expect(unsentSignOutWarning(counts)).not.toBeNull();
  });

  it('one clip is singular, and never offers a later retry', () => {
    const w = unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 0, clipCount: 1 })!;
    expect(w.title).toBe('1 video is only on this phone');
    expect(w.message).toContain('copy of it, and signing back in won’t bring it back');
    expect(w.message).not.toMatch(/try again|anytime|!/i);
  });

  it('with entries unsent too, the clip loss is said, and no later retry is offered for it', () => {
    const w = unsentSignOutWarning({ pendingCount: 1, quarantinedCount: 0, clipCount: 3 })!;
    expect(w.title).toBe('Some entries are still on this phone');
    expect(w.message).toBe(
      "1 entry hasn't reached your records yet. Signing out clears this phone, so they would be lost. " +
      '3 videos are only on this phone too, and signing back in won’t bring them back. ' +
      'Your Photos are untouched. You can stay signed in to keep everything here.',
    );
  });

  it('the decision: a deletion, or a chosen sign-out past the count, purges; any other holds', () => {
    const d = (deliberateSignOut: boolean, justDeletedAccount: boolean, clipLossConfirmed: boolean, userId: string | null) =>
      clipWipeForSignOut({ deliberateSignOut, justDeletedAccount, clipLossConfirmed, userId });
    expect(d(true, false, true, 'u')).toEqual({ kind: 'purge' });
    expect(d(false, true, false, 'u')).toEqual({ kind: 'purge' });
    expect(d(true, true, false, null)).toEqual({ kind: 'purge' });
    // The confirm screen's account switch: deliberate, but no count was shown.
    expect(d(true, false, false, 'u')).toEqual({ kind: 'hold', userId: 'u' });
    // A refresh failure, an eviction: never chosen.
    expect(d(false, false, false, 'u')).toEqual({ kind: 'hold', userId: 'u' });
    expect(d(false, false, true, 'u')).toEqual({ kind: 'hold', userId: 'u' });
    expect(d(false, false, false, null)).toEqual({ kind: 'hold', userId: null });
  });

  it('the confirmation is read once and never carries to a later sign-out', () => {
    expect(consumeClipLossConfirmation()).toBe(false);
    confirmClipLossForNextSignOut();
    expect(consumeClipLossConfirmation()).toBe(true);
    expect(consumeClipLossConfirmation()).toBe(false);
    confirmClipLossForNextSignOut();
    withdrawClipLossConfirmation();
    expect(consumeClipLossConfirmation()).toBe(false);
  });

  it('with a report copy waiting too, both are named', () => {
    const w = unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 0, keepCount: 1, clipCount: 2 })!;
    expect(w.title).toBe('2 videos are only on this phone');
    expect(w.message).toContain('A copy of a vet report you sent');
  });

  it('no clips, nothing queued: still silent', () => {
    expect(unsentSignOutWarning({ pendingCount: 0, quarantinedCount: 0, keepCount: 0, clipCount: 0 })).toBeNull();
  });
});

// CUL-1255: every Zustand store is classified against the wipe. The list of stores comes
// from the DIRECTORY, never from the registry below (C-38), so a new store reds this test
// until someone decides whether it holds account state. WIPED means `lib/session.ts`
// names the hook in code; RIDES means another store's reset clears it, and the file is
// checked for that wiring; EXEMPT carries the reason it holds nothing of an account's.
//
// THE BLIND SPOT, stated (C-38): WIPED checks that the wipe NAMES the hook, not which
// fields it clears. The per-store behaviour is asserted by the tests above; a field added
// to a wiped store later is a review question this registry does not answer. And it
// scans `store/` only: a Zustand store declared elsewhere (`lib/betaFeatures.ts`'s
// opt-in store, cleared by `clearBetaOptIns`) is invisible to it.
describe('every store is classified against the sign-out wipe (CUL-1255)', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs');
  const path = jest.requireActual<typeof import('path')>('path');
  const STORE_DIR = path.join(__dirname, '..', 'store');

  const WIPED: Record<string, string> = {
    aiConsentState: 'useAiConsentStore',
    askStore: 'useAskStore',
    eventStore: 'useEventStore',
    historyListStore: 'useHistoryListStore',
    mealScreenFlagStore: 'useMealScreenFlagStore',
    momentStore: 'useMomentStore',
    onboardingDraftStore: 'useOnboardingDraftStore',
    petStore: 'usePetStore',
    photoMarkStore: 'usePhotoMarkStore',
    recordReadingStore: 'useRecordReadingStore',
    recordSummaryStore: 'useRecordSummaryStore',
    snackbarStore: 'useSnackbarStore',
    syncStore: 'useSyncStore',
    uiStore: 'useUiStore',
    visitSummaryStore: 'useVisitSummaryStore',
  };
  const RIDES: Record<string, { on: string; wiring: string }> = {
    // Follows the active pet; the pet store's reset() above clears it.
    historyScopeStore: { on: 'petStore', wiring: 'usePetStore.subscribe(' },
  };
  const EXEMPT: Record<string, string> = {
    aiConsentStore: 'declares no store: its reads and writes fill aiConsentState\'s, which is wiped ' +
      '(CUL-1174 split the state out so Home imports no consent writer)',
    authStore: 'the session itself, nulled by the SIGNED_OUT handler; its recovery state ' +
      'must SURVIVE this wipe, which the reset handler calls mid-attempt (spec §6.3, FR-12)',
    crashStore: 'one boolean, whether the app has failed (CUL-1841); holds nothing of the account',
    foodLibraryStore: 'a version counter that tells screens to re-read; holds no rows',
    keepLossStore: 'how many report copies a forced wipe took, and whose account (CUL-2573): it ' +
      'reports on the wipe, so it must survive it; said once, to nobody signed in or that account, ' +
      'and dropped unsaid when another account is signed in. Holds no report, pet or time',
    keepMissNoticeStore: 'one boolean, whether the keep-miss notice is up (CUL-3281); holds nothing ' +
      'of the account, and its host closes the notice when the session goes (CUL-2576)',
    openingStore: 'the opening\'s switch, its setting and one local date (CUL-3360): about this phone, ' +
      'none names a pet or an account; the next account writes its own switch. The two pet ids Home ' +
      'reports are held only while the cover is up and never written',
    recordChangeStore: 'a version counter a removal raises so screens re-read; holds no rows (CUL-1665)',
    recordWarningStore: 'one pet id, whether Record\'s warnings are known (CUL-3333); holds no finding. The ' +
      'wipe empties the kept Signal it is judged from, which sets it to unknown on the spot',
    reducedMotionStore: 'the OS Reduce Motion setting, a device fact (C-43)',
  };

  const stores = fs.readdirSync(STORE_DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => f.replace(/\.ts$/, ''));
  // Code only: a hook named in a comment is not a wipe.
  const sessionCode = fs.readFileSync(path.join(__dirname, 'session.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

  it('reads a real directory (non-vacuity floor)', () => {
    expect(stores.length).toBeGreaterThanOrEqual(13);
    expect(stores).toContain('eventStore');
  });

  it('classifies every store exactly once', () => {
    for (const store of stores) {
      const homes = [store in WIPED, store in RIDES, store in EXEMPT].filter(Boolean).length;
      expect([store, homes]).toEqual([store, 1]);
    }
  });

  it('names no store that no longer exists', () => {
    for (const store of [...Object.keys(WIPED), ...Object.keys(RIDES), ...Object.keys(EXEMPT)]) {
      expect(stores).toContain(store);
    }
  });

  it('every WIPED store is named in the wipe, in code', () => {
    for (const [store, hook] of Object.entries(WIPED)) {
      expect([store, sessionCode.includes(`${hook}.`)]).toEqual([store, true]);
    }
  });

  it('every RIDES store is wired to a store the wipe clears', () => {
    for (const [store, { on, wiring }] of Object.entries(RIDES)) {
      expect(WIPED).toHaveProperty(on);
      const src = fs.readFileSync(path.join(STORE_DIR, `${store}.ts`), 'utf8');
      expect([store, src.includes(wiring)]).toEqual([store, true]);
    }
  });
});
