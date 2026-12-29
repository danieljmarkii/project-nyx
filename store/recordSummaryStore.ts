import { create } from 'zustand';
import type { Answer, Drawn } from '../lib/recordSummary';
import { usePetStore } from './petStore';

// The last written summary this phone read, for one pet (CUL-3339; docs/nyx-record-requirements.md
// §6, §7). The summary, the chapters' names and the chart's notes sit apart on the page and all
// draw from here, so they can only come and go together.
//
// IN MEMORY ONLY. The words are an account of a pet's health: nothing writes them to the phone, so
// no deletion has a saved copy to find. A phone opened with no signal shows the plain page.
//
// `drawn` is what may be drawn. `answer` is kept beside it so a re-check needs no connection. A
// removed pet, a sign out and a no each empty all of it.

export interface SummarySlot {
  petId: string;
  answer: Answer;
  asOfMs: number;
  /** The zone its days were counted in. */
  tz: string;
  /** The Signal it was read beside (`generatedAt`): beside another one nothing is drawn. */
  signalAt: string;
  /** Null while it may not be shown. */
  drawn: Drawn | null;
}

interface RecordSummaryState {
  slot: SummarySlot | null;
  /** The entries have been scrolled, so the summary is out of the way (§1). */
  tucked: boolean;
  put: (slot: SummarySlot) => void;
  clear: () => void;
  setTucked: (tucked: boolean) => void;
  reset: () => void;
}

export const useRecordSummaryStore = create<RecordSummaryState>((set) => ({
  slot: null,
  tucked: false,
  put: (slot) => set({ slot }),
  clear: () => set((s) => (s.slot === null ? s : { slot: null })),
  setTucked: (tucked) => set((s) => (s.tucked === tucked ? s : { tucked })),
  reset: () => set({ slot: null, tucked: false }),
}));

// A pet that is gone takes its summary with it, whichever screen removed it.
usePetStore.subscribe(({ pets }) => {
  const { slot, clear } = useRecordSummaryStore.getState();
  if (slot !== null && !pets.some((p) => p.id === slot.petId)) clear();
});
