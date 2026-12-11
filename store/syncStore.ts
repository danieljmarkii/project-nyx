import { create } from 'zustand';

interface SyncState {
  pendingCount: number;
  oldestPendingAt: string | null;
  // B-398 — rows the push queue has GIVEN UP on: still on this device, still
  // honestly synced = 0, but they will not move without an owner edit. Held apart
  // from pendingCount because the two need different copy — "waiting for a
  // connection" is true of one and a lie about the other.
  quarantinedCount: number;
  setPendingStatus: (count: number, oldestAt: string | null, quarantined?: number) => void;

  // CUL-2940 — pets with a booking whose change on THIS phone was not kept: another device
  // moved, removed or logged the booking first, the server's row won, and the unsent change
  // here was dropped on purpose. Held for the session so the banner can say so; in memory
  // only, and cleared at sign-out (it names another account's pets).
  bookingChangesNotKept: string[];
  noteBookingChangesNotKept: (petIds: readonly string[]) => void;
  clearBookingChangesNotKept: () => void;

  // CUL-2826 — the same for a VISIT: another device deleted it, its tombstone won, and a
  // change on this phone that had not reached the server was dropped. In memory, cleared at
  // sign-out like the booking notice.
  visitChangesNotKept: string[];
  noteVisitChangesNotKept: (petIds: readonly string[]) => void;
  clearVisitChangesNotKept: () => void;

  // B-054 §6 — block-only-when-empty cold start. True while the FIRST sync after
  // a session is established is hydrating an empty local store (new device /
  // reinstall / post-wipe account switch). Drives the full-screen "Catching up…"
  // overlay. Never set on foreground/reconnect re-syncs — local is already
  // populated by then, so those reconcile silently (the §6 synthesis).
  coldStartHydrating: boolean;
  setColdStartHydrating: (v: boolean) => void;

  // D2-7 (CUL-1068) — THE COLD-START HANDOFF. Bumped exactly once, by the Design v2
  // cold-start silhouette, at the instant the silhouette begins its crossfade into
  // Home (i.e. `coldStartHydrating` true → false, on a device that showed the
  // silhouette). It is the FACT a first-frame draw-in must arm on (C-30): Home's
  // chart mounts BEHIND the silhouette, so "first render" would play the draw
  // unseen and then `hydrationTick` would re-arm it — the double play the issue
  // forbids. D2-4's Home passes this as the draw-in's `identity` and arms on its
  // change, never on mount, so the record fills the shape once and after it.
  // Zero means no handoff has happened this session (a returning device never
  // cold-starts; its chart draws on its own first mount as the fold's rules allow).
  coldStartHandoff: number;
  bumpColdStartHandoff: () => void;

  // B-054 §6 — reactive refresh-after-hydrate. Bumped at the end of every
  // completed sync cycle so screens reading local SQLite (Home, Trend, History)
  // re-read and surface rows another device just pushed, without a manual
  // pull-to-refresh or reload. A monotonic counter so an effect can depend on it.
  hydrationTick: number;
  bumpHydrationTick: () => void;

  // B-150 — reactive refresh-after-regen for the Signal surfaces. Bumped when a
  // generate-signal regen SUCCEEDS (for any pet), so the Home Signal and the
  // cross-pet safety banner re-read the fresh cache without waiting for a screen
  // re-focus. A non-active pet's finding can RESOLVE while its owner sits on
  // another pet's home; without this tick the banner showed the stale (resolved)
  // finding until the next Home re-focus. A monotonic counter so an effect deps on it.
  signalTick: number;
  bumpSignalTick: () => void;

  // CUL-1947 — the record moved on THIS device. Bumped the moment a local write that can
  // move a pet's vomit gaps has landed (a log, a time edit, a removal), never on the
  // server's answer: the gap warning is read from local rows, so it must re-read even when
  // the regen behind `signalTick` fails, hangs or never runs (offline is exactly when the
  // phone's own read is the only one that can speak). A monotonic counter, as above.
  recordTick: number;
  bumpRecordTick: () => void;

  // B-721 SR-3 (§5.3) — the post-log acknowledgment flag, per pet. Raised the moment a
  // fresh log schedules a debounced Signal regen (triggerSignalRegenDebounced) and
  // cleared when THAT regen settles (success OR failure — fail-quiet). The Home Signal
  // reads it (via useSignal) to show the quiet "Noted — updating {pet}'s picture…" line
  // above the still-readable findings. Owned by the regen lifecycle, not the render:
  // so a regen that lands while the owner is still on the log screen clears the flag
  // before they ever see it (no false "updating" on return). A pure render cue — the
  // flag-off Signal surface never reads it, so raising it is invisible there (FR-FLAG-2).
  signalAcknowledging: Record<string, boolean>;
  setSignalAcknowledging: (petId: string, value: boolean) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  pendingCount: 0,
  oldestPendingAt: null,
  quarantinedCount: 0,
  setPendingStatus: (count, oldestAt, quarantined = 0) =>
    set({ pendingCount: count, oldestPendingAt: oldestAt, quarantinedCount: quarantined }),

  bookingChangesNotKept: [],
  noteBookingChangesNotKept: (petIds) =>
    set((s) => {
      const added = [...new Set(petIds)].filter((p) => p && !s.bookingChangesNotKept.includes(p));
      return added.length === 0 ? s : { bookingChangesNotKept: [...s.bookingChangesNotKept, ...added] };
    }),
  clearBookingChangesNotKept: () => set({ bookingChangesNotKept: [] }),

  visitChangesNotKept: [],
  noteVisitChangesNotKept: (petIds) =>
    set((s) => {
      const added = [...new Set(petIds)].filter((p) => p && !s.visitChangesNotKept.includes(p));
      return added.length === 0 ? s : { visitChangesNotKept: [...s.visitChangesNotKept, ...added] };
    }),
  clearVisitChangesNotKept: () => set({ visitChangesNotKept: [] }),

  coldStartHydrating: false,
  setColdStartHydrating: (coldStartHydrating) => set({ coldStartHydrating }),

  coldStartHandoff: 0,
  bumpColdStartHandoff: () => set((s) => ({ coldStartHandoff: s.coldStartHandoff + 1 })),

  hydrationTick: 0,
  bumpHydrationTick: () => set((s) => ({ hydrationTick: s.hydrationTick + 1 })),

  signalTick: 0,
  bumpSignalTick: () => set((s) => ({ signalTick: s.signalTick + 1 })),

  recordTick: 0,
  bumpRecordTick: () => set((s) => ({ recordTick: s.recordTick + 1 })),

  signalAcknowledging: {},
  setSignalAcknowledging: (petId, value) =>
    set((s) => {
      // No-op if already at the target — avoids a pointless store write (and the
      // re-render it would trigger) when a burst of logs re-raises an already-set flag.
      if ((s.signalAcknowledging[petId] ?? false) === value) return s;
      return { signalAcknowledging: { ...s.signalAcknowledging, [petId]: value } };
    }),
}));
