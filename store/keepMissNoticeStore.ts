import { create } from 'zustand';

// Whether the keep-miss notice (`components/reportV2/PendingReportKeepsHost.tsx`) is up
// (CUL-3281). The notice is a root Modal with a scrim and a bottom-anchored card, raised from
// local state when a drain on a foreground reconnect finds a report copy that was not kept, so a
// screen that must know whether its foot is covered cannot see it without this.
//
// The one reader is the meal record's trial heads-up reveal (`app/event/[id].tsx`): a heads-up
// line is spent only if nothing covered it from its first measure through the settle, and the
// notice covers it whatever its height.
//
// THE NOTICE'S OWN, NOT A GENERAL "an overlay is up" FLAG (the reasoning `store/uiStore.ts`
// gives). The only writer is the notice's host.
interface KeepMissNoticeUpState {
  up: boolean;
  setUp: (up: boolean) => void;
}

export const useKeepMissNoticeStore = create<KeepMissNoticeUpState>((set, get) => ({
  up: false,
  setUp: (up) => {
    // No write for no change: a subscriber's mark is a read of the current state anyway.
    if (get().up !== up) set({ up });
  },
}));
