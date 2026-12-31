import { create } from 'zustand';

// Whose photo details have just moved, for Record's written summary (CUL-3630). The phone keeps no copy of
// those details, so nothing on it can tell what was marked, or which field matters. It is told only that they
// moved, and `recordSummaryStore` takes the words down.
//
// Split out of that store so the save (`lib/analysis.ts`, in Home's import closure) reaches none of the
// summary's own code (`guards/homeWrites.test.ts`), as `aiConsentState` is. Imports nothing of ours.

interface PhotoMarkState {
  /** Vomits and stools whose details the owner has saved here and the server has not said it holds. The entry's
   *  id alone, in memory, never what was marked. While there is one, no summary is drawn: a failed or offline
   *  save is still something the owner saw. A NEW set each time any details move, so an answer asked for before
   *  then is known by it. */
  unsaved: ReadonlySet<string>;
  /** Save was pressed on a photo's details. */
  marked: (eventId: string) => void;
  /** That save landed. */
  saved: (eventId: string) => void;
  /** AI's read of a photo landed, which writes the same details. */
  read: () => void;
  reset: () => void;
}

export const usePhotoMarkStore = create<PhotoMarkState>((set) => ({
  unsaved: new Set<string>(),
  marked: (eventId) => set((s) => ({ unsaved: new Set([...s.unsaved, eventId]) })),
  saved: (eventId) => set((s) => ({ unsaved: new Set([...s.unsaved].filter((id) => id !== eventId)) })),
  read: () => set((s) => ({ unsaved: new Set(s.unsaved) })),
  reset: () => set({ unsaved: new Set<string>() }),
}));
