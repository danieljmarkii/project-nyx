import { create } from 'zustand';
import type { Answer, Drawn } from '../lib/recordSummary';
import { usePhotoMarkStore } from './photoMarkStore';

// The last written summary this phone read, for one pet (CUL-3339; docs/nyx-record-requirements.md
// §6, §7). The summary, the chapters' names and the chart's notes sit apart on the page and all
// draw from here, so they can only come and go together.
//
// IN MEMORY ONLY. The words are an account of a pet's health: nothing writes them to the phone, so
// no deletion has a saved copy to find. A phone opened with no signal shows the plain page.
//
// `drawn` is what may be drawn. `answer` is kept beside it so a re-check needs no connection. A
// removed pet (`hooks/useRecordSummary.ts`), a sign out and a no each empty all of it.

export interface SummarySlot {
  petId: string;
  answer: Answer;
  asOfMs: number;
  /** The zone its days were counted in. */
  tz: string;
  /** The Signal it was read beside (`generatedAt`): beside another one nothing is drawn. */
  signalAt: string;
  /** The entries it answers for, as they stood when the server last gave it (`vouchedOf`). */
  vouched: ReadonlySet<string>;
  /** Null while it may not be shown. */
  drawn: Drawn | null;
}

interface RecordSummaryState {
  slot: SummarySlot | null;
  /** The entries have been scrolled, so the summary is out of the way (§1). */
  tucked: boolean;
  /** Keeps none while details the owner marked on a photo are not known to be saved (`photoMarkStore`). */
  put: (slot: SummarySlot) => void;
  clear: () => void;
  setTucked: (tucked: boolean) => void;
  /** A chart note is open, and wants the room the summary has. */
  noted: boolean;
  setNoted: (noted: boolean) => void;
  /** Counts the owner's own looks: more of the words brought onto the page, or a pull for what is new.
   *  A no given on another phone reaches this one only when it asks, so the keeper
   *  (`useKeepSummary`) reads again at each (CUL-3586). */
  looks: number;
  look: () => void;
  /** The entries' own height while nothing of this stands above them, or null before it is known. */
  room: number | null;
  /** The entries were laid out this tall. */
  roomFor: (height: number) => void;
  /** How tall what stands above the chart is now. */
  above: number;
  setAbove: (above: number) => void;
  /** What is too tall to stand above the chart, by name: it heads the entries instead. */
  below: string | null;
  setBelow: (below: string | null) => void;
  /** A yes was just given, so the first summary's wait is said (`WrittenSummary`). */
  awaited: boolean;
  writing: boolean;
  setWriting: (writing: boolean) => void;
  /** When a new one was last asked for, by pet. */
  askedAt: Readonly<Record<string, number>>;
  noteAsked: (petId: string, at: number) => void;
  /** A yes starts over: whatever was asked for before it is no reason to wait. */
  allowed: () => void;
  reset: () => void;
}

export const useRecordSummaryStore = create<RecordSummaryState>((set) => ({
  slot: null,
  tucked: false,
  put: (slot) => set({ slot: usePhotoMarkStore.getState().unsaved.size > 0 ? null : slot }),
  clear: () => set((s) => (s.slot === null ? s : { slot: null })),
  setTucked: (tucked) => set((s) => (s.tucked === tucked ? s : { tucked })),
  noted: false,
  setNoted: (noted) => set((s) => (s.noted === noted ? s : { noted })),
  looks: 0,
  look: () => set((s) => ({ looks: s.looks + 1 })),
  room: null,
  above: 0,
  setAbove: (above) => set((s) => (s.above === above ? s : { above })),
  roomFor: (height) => set((s) => (s.room === height + s.above ? s : { room: height + s.above })),
  below: null,
  setBelow: (below) => set((s) => (s.below === below ? s : { below })),
  awaited: false,
  writing: false,
  setWriting: (writing) => set((s) => (writing ? { writing } : { writing, awaited: s.awaited && s.slot === null && !s.writing })),
  askedAt: {},
  noteAsked: (petId, at) => set((s) => ({ askedAt: { ...s.askedAt, [petId]: at } })),
  allowed: () => set({ awaited: true, askedAt: {} }),
  reset: () => set({ slot: null, tucked: false, noted: false, room: null, above: 0, below: null, awaited: false, writing: false, askedAt: {} }),
}));

// What a photo shows has moved, and these words were not told (CUL-3630).
usePhotoMarkStore.subscribe(() => useRecordSummaryStore.getState().clear());
