import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useSignal, useCrossPetSafetyBanner } from './useSignal';
import { usePetStore } from '../store/petStore';
import { useSyncStore } from '../store/syncStore';
import {
  readSignalCache,
  readSignalCacheOrLast,
  isSignalCacheStale,
  regenerateSignal,
  readSignalsAndRefresh,
  landedReadRebuildKey,
  regenerateForLandedRead,
} from '../lib/signal';
import type { CachedFinding } from '../lib/signal';
import * as signalCopy from '../lib/signalCopy';

// CUL-2680: one instant per file, so two fixtures built a millisecond apart stay equal.
const ATE_WELL_2H_AGO = new Date(Date.now() - 2 * 3_600_000).toISOString();

// Multi-pet safety regression (code-reviewed on B-284 PR N2): a naive "read
// petId from one store, findings from another hook's state" pairing can, on a
// pet SWITCH, momentarily pair the NEW pet's id with the PREVIOUS pet's still-
// cached findings. useSignal's render-time reset (a ref-compared setState call in
// the render body, not an effect) is what closes that window; this pins that
// `findings` is ALREADY cleared in the very render that observes the new petId,
// before any async re-fetch has had a chance to run.
//
// The concrete leak it was written for — the wrong pet's finding signature landing
// in the wrong pet's `seenSignatures` entry — is gone with the CulpritMark pulse
// (CUL-600 / D4), along with that store. What is pinned below is the INVARIANT that
// outlives it: the id and the findings this hook returns always describe the same
// pet, by construction rather than by every consumer remembering to check.

// useFocusEffect needs a real navigation context this bare renderHook doesn't
// provide; mirror its actual contract (run the effect while "focused", re-run
// when the memoized callback identity changes) with a plain useEffect. The
// hook already wraps its callback in useCallback keyed on [petId, signalTick],
// so this preserves the real re-run timing relative to the render-time reset.
jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => require('react').useEffect(cb, [cb]),
}));

// Per-pet local rows so the B-734 localCtx-reset test can give pet A a mature record
// and pet B a fresh one. Defaults to the empty record every pre-existing test assumed.
type LocalRow = { total: number; earliest: string | null; latest: string | null; latestLook: string | null };
let mockLocalRowsByPet: Record<string, LocalRow> = {};
jest.mock('../lib/db', () => ({
  getDb: () => ({
    // Keyed on whichever parameter names a seeded pet, so the read's parameter order is
    // free to change (the look type is bound four times).
    getAllSync: (_sql: string, params: unknown[]) => [
      mockLocalRowsByPet[params.map(String).find((p) => p in mockLocalRowsByPet) ?? ''] ??
        { total: 0, earliest: null, latest: null, latestLook: null },
    ],
  }),
}));

jest.mock('../lib/supabase', () => ({ supabase: {} }));
jest.mock('../lib/signal', () => ({
  readSignalCache: jest.fn(),
  readSignalCacheOrLast: jest.fn(),
  isSignalCacheStale: jest.fn(),
  regenerateSignal: jest.fn(),
  readSignalsAndRefresh: jest.fn(),
  landedReadRebuildKey: jest.fn(),
  regenerateForLandedRead: jest.fn(),
  signalThatCounts: jest.requireActual('../lib/signal').signalThatCounts,
  lastAnsweredSignal: (petId: string) => mockKept.get(petId),
  onSignalAnswered: (heard: () => void) => {
    mockHeard.add(heard);
    return () => mockHeard.delete(heard);
  },
}));

// The rows every screen shares, as `lib/signal.ts` keeps them: the banner draws from these, so a
// refresh here lands its rows in them. The real map's rules run in useSignal.sharedRow.test.ts.
const mockKept = new Map<string, { row: { findings: CachedFinding[] }; lastWord: boolean }>();
const mockHeard = new Set<() => void>();
function refreshLands(findingsOf: (petId: string) => CachedFinding[]) {
  mockedRefresh.mockImplementation(async (ids: string[]) => {
    for (const id of ids) mockKept.set(id, { row: { findings: findingsOf(id) }, lastWord: true });
    mockHeard.forEach((heard) => heard());
    return new Map(ids.map((id) => [id, findingsOf(id)]));
  });
}

const mockedReadCache = readSignalCache as jest.Mock;
const mockedReadOrLast = readSignalCacheOrLast as jest.Mock;
const mockedIsStale = isSignalCacheStale as jest.Mock;
const mockedRegenerate = regenerateSignal as jest.Mock;
const mockedRefresh = readSignalsAndRefresh as jest.Mock;
const mockedRebuildKey = landedReadRebuildKey as jest.Mock;
const mockedRegenForRead = regenerateForLandedRead as jest.Mock;

const finding: CachedFinding = {
  rank: 0,
  text: 'placeholder',
  finding: {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    daysBelowBaseline: 2,
    refusedFoodLabel: null,
    ratedMealsConsidered: 9,
    // CUL-2680: ate well 2 h ago, so only a card's own trigger can raise the floor.
    lastGoodMealIso: ATE_WELL_2H_AGO,
  },
};

const PET_A = { id: 'pet-a', name: 'Nyx' } as any;
const PET_B = { id: 'pet-b', name: 'Mochi' } as any;

beforeEach(() => {
  jest.clearAllMocks();
  mockLocalRowsByPet = {};
  mockKept.clear();
  mockedReadOrLast.mockImplementation(async (petId: string) => ({ row: await mockedReadCache(petId), lastWord: true, fromLast: false }));
  mockedIsStale.mockReturnValue(false);
  mockedRegenerate.mockResolvedValue({ error: null });
  mockedRebuildKey.mockResolvedValue(null);
  mockedRegenForRead.mockResolvedValue({ error: null });
  usePetStore.setState({ pets: [PET_A, PET_B], activePet: PET_A });
});

describe('useSignal — pet-switch multi-pet safety', () => {
  it('clears findings in the SAME render that observes the new petId, before the async re-fetch resolves', async () => {
    mockedReadCache.mockImplementation(
      async (petId: string) =>
        petId === PET_A.id
          ? { signalText: null, isBuilding: false, findings: [finding], coverage: [], generatedAt: '2026-09-03T12:00:00.000Z', expiresAt: '2999-01-01' }
          : null, // pet B's fetch simply hasn't resolved yet in this test
    );

    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.findings).toEqual([finding]));
    expect(result.current.findings).toHaveLength(1);

    act(() => {
      usePetStore.setState({ activePet: PET_B });
    });

    // Synchronous, in the same act() — no `await` — pet A's findings must
    // already be gone, not lingering alongside pet B's new id.
    expect(result.current.findings).toEqual([]);

    // Let pet B's in-flight (resolves-to-null) fetch settle before the test ends.
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it("a pet switch never commits a frame pairing the new pet's name with the previous pet's counts (B-734)", async () => {
    // CUL-72's second seam: the reset cleared findings but not localCtx, so the quiet line
    // could briefly read pet A's record ("Nothing logged since Tue") under pet B's name.
    // localCtx now resets in the same render-body block.
    mockLocalRowsByPet[PET_A.id] = {
      total: 212,
      earliest: new Date(Date.now() - 33 * 86400000).toISOString(),
      latest: new Date(Date.now() - 3_600_000).toISOString(),
      latestLook: null,
    };
    mockLocalRowsByPet[PET_B.id] = { total: 0, earliest: null, latest: null, latestLook: null };
    mockedReadCache.mockResolvedValue(null);

    // Record every COMMITTED frame (an effect with no deps runs once per commit, with
    // that commit's values in closure) — discarded adjust-while-rendering passes and the
    // in-flight state are invisible here, which is the point: what the owner can SEE.
    const frames: Array<{ petName: string; eventCount: number }> = [];
    const { result } = renderHook(() => {
      const s = useSignal();
      require('react').useEffect(() => {
        frames.push({ petName: s.petName, eventCount: s.eventCount });
      });
      return s;
    });
    await waitFor(() => expect(result.current.eventCount).toBe(212));

    act(() => {
      usePetStore.setState({ activePet: PET_B });
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // No committed frame ever paired pet B's name with pet A's counts.
    expect(frames.some((f) => f.petName === PET_B.name && f.eventCount === 212)).toBe(false);
    // And pet B settles on its own (fresh) local context.
    expect(result.current.eventCount).toBe(0);
    expect(result.current.lastLoggedAt).toBeNull();
  });
});

describe('useSignal — acknowledgment (SR-3 §5.3)', () => {
  // Reset BEFORE each test (not after): an afterEach store write lands while the just-
  // rendered hook is still mounted (RNTL cleanup runs after), re-rendering it outside act.
  beforeEach(() => {
    useSyncStore.setState({ signalAcknowledging: {} });
  });

  it("reflects the ACTIVE pet's ack flag — a background pet's ack never shows on this zone", async () => {
    useSyncStore.setState({ signalAcknowledging: { 'pet-a': true, 'pet-b': true } });
    mockedReadCache.mockResolvedValue(null);
    const { result } = renderHook(() => useSignal());
    // Active is PET_A; PET_B's flag is irrelevant to this pet's zone.
    await waitFor(() => expect(result.current.acknowledging).toBe(true));
    // Drain the focus effect fully so no state update lands after the test.
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('is false when the active pet has nothing in flight', async () => {
    useSyncStore.setState({ signalAcknowledging: { 'pet-b': true } });
    mockedReadCache.mockResolvedValue(null);
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.acknowledging).toBe(false);
  });
  // The ack's lifecycle (raise / clear-on-settle / generation guard / fail-quiet ceiling)
  // is owned by triggerSignalRegenDebounced and tested in lib/signal.test.ts — the hook
  // only READS the flag, which the two tests above cover.
});

describe('useCrossPetSafetyBanner — switch-settle self-banner (B-151)', () => {
  // #203 adversarial-review gap (a): tapping the banner switches the active pet while
  // STAYING on Home (no blur/refocus), so whether the newly-active pet's banner-about-
  // itself clears rests entirely on useFocusEffect re-running when the callback identity
  // changes on the still-focused screen. The hook keys its useCallback on
  // [activePetId, otherPetsKey, signalTick], so a switch mints a new callback → the
  // effect re-runs → `others` is recomputed WITHOUT the now-active pet → no self-banner.
  //
  // The expo-router mock at the top of this file models that exact contract (run while
  // focused, re-run when the memoized callback changes) with useEffect(cb, [cb]); these
  // tests therefore pin the load-bearing part the review flagged — the hook's dep-keying.
  // Drop `activePetId` from the deps and both tests fail (the self-banner would persist).
  beforeEach(() => {
    // readSignalsAndRefresh is a bare jest.fn() (see the ../lib/signal mock); give it a
    // per-pet cache so the real selectCrossPetSafetyFinding/bannerCopy path runs.
    mockedRefresh.mockReset();
  });

  it("clears the banner when you tap it to switch to that pet — its finding belongs in its own Signal, never a self-banner", async () => {
    // Active pet A; only pet B has a safety finding → A's Home shows a banner ABOUT B.
    refreshLands((id) => (id === PET_B.id ? [finding] : []));

    const { result } = renderHook(() => useCrossPetSafetyBanner());
    await waitFor(() => expect(result.current?.petId).toBe(PET_B.id));

    // The banner's onPress calls selectPet(banner.petId); model that same active-pet
    // transition. B is now the active pet, so its finding is its OWN Signal's concern.
    act(() => {
      usePetStore.getState().selectPet(PET_B.id);
    });
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('re-runs the selection on the still-focused screen — a switch surfaces the now-non-active pet, proving the effect fired on the activePetId dep', async () => {
    // Both pets have a safety finding. Active A → the ONE banner is about B (A's own
    // finding stays in A's Signal). Switch to B → the effect must re-run and re-select
    // A, not merely blank out B. This is the "on-focused-dep behavior" gap (a) names:
    // if the effect did NOT re-run on the switch, the banner would stay stuck on B.
    refreshLands(() => [finding]);

    const { result } = renderHook(() => useCrossPetSafetyBanner());
    await waitFor(() => expect(result.current?.petId).toBe(PET_B.id));

    act(() => {
      usePetStore.getState().selectPet(PET_B.id);
    });
    await waitFor(() => expect(result.current?.petId).toBe(PET_A.id));
  });
});

describe("useCrossPetSafetyBanner — the screen reads the template, never the owner's words", () => {
  // The banner fails safe to silence on a screen hit, and the screens' vocabulary is everyday
  // English, so screening the owner's words silenced real safety findings: a dog called Trigger
  // ("trigger" is causal vocabulary), a food called "Healthy Weight" (reassurance).
  const TRIGGER = { id: 'pet-t', name: 'Trigger' } as any;
  const refused: CachedFinding = {
    ...finding,
    finding: {
      ...finding.finding,
      trigger: 'refused_normal_food',
      refusedFoodLabel: "Hill's Science Diet Healthy Weight",
    } as CachedFinding['finding'],
  };

  beforeEach(() => {
    mockedRefresh.mockReset();
    usePetStore.setState({ pets: [PET_A, TRIGGER], activePet: PET_A });
    refreshLands((id) => (id === TRIGGER.id ? [refused] : []));
  });

  afterEach(() => jest.restoreAllMocks());

  it('a dog called Trigger who turned down "Healthy Weight" still gets the banner, in the owner\'s words', async () => {
    const { result } = renderHook(() => useCrossPetSafetyBanner());
    await waitFor(() => expect(result.current?.petId).toBe(TRIGGER.id));
    expect(result.current?.text).toBe(
      "Trigger turned down Hill's Science Diet Healthy Weight, which they usually finish — worth a look.",
    );
  });

  it('hands the screen the template, and a screen hit still fails safe to silence', async () => {
    const screen = jest.spyOn(signalCopy, 'validateBannerPhrasing').mockReturnValue(false);
    const { result } = renderHook(() => useCrossPetSafetyBanner());
    await waitFor(() => expect(screen).toHaveBeenCalled());
    expect(screen).toHaveBeenCalledWith(signalCopy.bannerCopy(refused.finding as signalCopy.BannerSafetyFinding, 'Trigger').screened);
    expect(screen.mock.calls[0][0]).not.toMatch(/Trigger|Healthy/);
    expect(result.current).toBeNull();
  });
});

// ── CUL-784 — `answered`: the gate the Signal fold's reconcile stands on ─────────
//
// `reconcileFolds` deletes any fold whose finding is absent from the set, so it must
// only ever run against a set that was actually READ. `answered` is what tells "the cache
// read resolved with nothing" apart from "the cache read has not answered" (in flight, or
// threw) — C-12: a read that hasn't answered is never an empty record. Pinned against the
// REAL hook, not the mocked one the zone tests drive.
describe('useSignal — `answered` (CUL-784, C-12)', () => {
  it('is false while the read is in flight and true once it RESOLVES — with rows', async () => {
    let release: (v: unknown) => void = () => {};
    mockedReadCache.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = renderHook(() => useSignal());
    expect(result.current.answered).toBe(false);
    expect(result.current.isLoading).toBe(true);
    await act(async () => {
      release({ signalText: null, isBuilding: false, findings: [finding], coverage: [], generatedAt: '2026-09-03T12:00:00.000Z', expiresAt: '2999-01-01' });
    });
    await waitFor(() => expect(result.current.answered).toBe(true));
    expect(result.current.findings).toEqual([finding]);
  });

  it('is true when the read resolves with NO row — an empty answer is still an answer', async () => {
    mockedReadCache.mockResolvedValue(null);
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.answered).toBe(true);
    expect(result.current.findings).toEqual([]);
  });

  it('stays FALSE when the read THROWS — findings are empty, but nothing was read', async () => {
    mockedReadCache.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.findings).toEqual([]);
    expect(result.current.answered).toBe(false);
  });

  it('a later throw does not revoke an earlier answer for the same pet (the last resolved read stands)', async () => {
    mockedReadCache.mockResolvedValueOnce({
      signalText: null, isBuilding: false, findings: [finding], coverage: [], generatedAt: '2026-09-03T12:00:00.000Z', expiresAt: '2999-01-01',
    });
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.answered).toBe(true));
    // The next focus/tick read fails (offline). The hook keeps the last state; `answered`
    // keeps describing it.
    mockedReadCache.mockRejectedValue(new Error('offline'));
    act(() => {
      useSyncStore.getState().bumpSignalTick();
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.findings).toEqual([finding]);
    expect(result.current.answered).toBe(true);
  });

  it('a server with no row keeps the last one on screen AND still asks for a rebuild (CUL-3333)', async () => {
    const row = { signalText: null, isBuilding: false, findings: [finding], coverage: [], generatedAt: '2026-09-03T12:00:00.000Z', expiresAt: '2999-01-01' };
    mockedReadOrLast.mockResolvedValue({ row, lastWord: false, fromLast: false, serverEmpty: true });
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.findings).toEqual([finding]));
    await waitFor(() => expect(mockedRegenerate).toHaveBeenCalledTimes(1));
  });

  it('an answer from the last row asks for no rebuild: there is no server to ask', async () => {
    const row = { signalText: null, isBuilding: false, findings: [finding], coverage: [], generatedAt: '2026-09-03T12:00:00.000Z', expiresAt: '2000-01-01' };
    mockedIsStale.mockReturnValue(true);
    mockedReadOrLast.mockResolvedValue({ row, lastWord: false, fromLast: true });
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.answered).toBe(true));
    expect(result.current.findings).toEqual([finding]);
    expect(mockedRegenerate).not.toHaveBeenCalled();
  });

  it('resets to FALSE in the same render that observes a pet switch, before the new pet’s read lands', async () => {
    mockedReadCache.mockImplementation(async (petId: string) =>
      petId === PET_A.id
        ? { signalText: null, isBuilding: false, findings: [finding], coverage: [], generatedAt: '2026-09-03T12:00:00.000Z', expiresAt: '2999-01-01' }
        : null,
    );
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.answered).toBe(true));

    act(() => {
      usePetStore.setState({ activePet: PET_B });
    });
    // Synchronous, no await: pet A's "read landed" must not license a reconcile against
    // pet B's not-yet-read (empty) set.
    expect(result.current.answered).toBe(false);
    expect(result.current.findings).toEqual([]);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.answered).toBe(true);
  });
});

// CUL-1105: the owner logged at 2am and locked the phone; the read came in on the next
// sync, after the Signal was built. Inside its expiry, Home still rebuilds it, as a log.
describe('useSignal — a read that landed after the Signal was built (CUL-1105)', () => {
  const BUILT = '2026-11-11T02:00:05.000Z';
  const fresh = { signalText: null, isBuilding: false, findings: [], coverage: [], generatedAt: BUILT, expiresAt: '2999-01-01' };
  const withFlag = { ...fresh, generatedAt: '2026-11-11T08:00:00.000Z', findings: [finding] };

  it('rebuilds a fresh row that missed a read, for the active pet, and draws the rebuilt row', async () => {
    mockedReadCache.mockResolvedValueOnce(fresh).mockResolvedValue(withFlag);
    mockedRebuildKey.mockResolvedValue('row|pet-a|key');
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.findings).toEqual([finding]));
    expect(mockedRebuildKey).toHaveBeenCalledWith(PET_A.id, fresh);
    expect(mockedRegenForRead).toHaveBeenCalledWith(PET_A.id, 'row|pet-a|key');
    expect(mockedRegenerate).not.toHaveBeenCalled();
  });

  it('a sign-out while the copy is read arms nothing (CUL-642’s class)', async () => {
    mockedReadCache.mockResolvedValue(fresh);
    mockedRebuildKey.mockImplementation(async () => {
      require('../lib/signOutEpoch').notifySignedOut();
      return 'row|pet-a|key';
    });
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.answered).toBe(true));
    await waitFor(() => expect(mockedRebuildKey).toHaveBeenCalled());
    expect(mockedRegenForRead).not.toHaveBeenCalled();
  });

  it('a fresh row no read has passed rebuilds nothing', async () => {
    mockedReadCache.mockResolvedValue(fresh);
    const { result } = renderHook(() => useSignal());
    await waitFor(() => expect(result.current.answered).toBe(true));
    await waitFor(() => expect(mockedRebuildKey).toHaveBeenCalled());
    expect(mockedRegenForRead).not.toHaveBeenCalled();
    expect(mockedRegenerate).not.toHaveBeenCalled();
  });

  it('an expired row with nothing moved takes the expiry’s refresh', async () => {
    mockedReadCache.mockResolvedValue(fresh);
    mockedIsStale.mockReturnValue(true);
    mockedRebuildKey.mockResolvedValue(null);
    renderHook(() => useSignal());
    await waitFor(() => expect(mockedRegenerate).toHaveBeenCalledWith(PET_A.id));
    expect(mockedRegenForRead).not.toHaveBeenCalled();
  });

  // CUL-2842 pass 2 (B1): the expiry's refresh can be turned away by the cap, so a visit
  // corrected to a call on an expired row rebuilds as a log, under its key.
  it('an expired row over a moved visit rebuilds as a log, never the refresh the cap can refuse', async () => {
    mockedReadCache.mockResolvedValue(fresh);
    mockedIsStale.mockReturnValue(true);
    mockedRebuildKey.mockResolvedValue('row|pet-a|key');
    renderHook(() => useSignal());
    await waitFor(() => expect(mockedRegenForRead).toHaveBeenCalledWith(PET_A.id, 'row|pet-a|key'));
    expect(mockedRegenerate).not.toHaveBeenCalled();
  });
});
