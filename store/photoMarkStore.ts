import { create } from 'zustand';

// Whose photo details have just moved, for Record's written summary (CUL-3630). The phone keeps no copy of
// those details, so nothing on it can tell what was marked, or which field matters. It is told only that they
// moved, and `recordSummaryStore` takes the words down.
//
// Split out of that store so the save (`lib/analysis.ts`, in Home's import closure) reaches none of the
// summary's own code (`guards/homeWrites.test.ts`), as `aiConsentState` is. Imports nothing of ours.

/** One press of Save. Two on one photo can overlap: the owner leaves, comes back and marks it again. */
export interface PhotoSave { readonly eventId: string }

interface PhotoMarkState {
  /** Saves of a vomit's or stool's details the server has not said it holds, oldest first. The entry's id alone, in
   *  memory, never what was marked. While there is one, no summary is drawn: a failed or offline save is still
   *  something the owner saw. A NEW set each time any details move, so an answer asked for before then is known by it. */
  unsaved: ReadonlySet<PhotoSave>;
  /** Save was pressed on a photo's details. */
  marked: (eventId: string) => PhotoSave;
  /** That one landed. It writes every field, so it answers for the entry's earlier ones too, never for a later one. */
  saved: (save: PhotoSave) => void;
  /** AI's read of a photo landed, which writes the same details. */
  read: () => void;
  reset: () => void;
}

const NONE: readonly PhotoSave[] = [];

export const usePhotoMarkStore = create<PhotoMarkState>((set) => ({
  unsaved: new Set(NONE),
  marked: (eventId) => {
    const save = { eventId };
    set((s) => ({ unsaved: new Set([...s.unsaved, save]) }));
    return save;
  },
  saved: (save) => set((s) => {
    const all = [...s.unsaved];
    const upTo = all.indexOf(save);
    return { unsaved: new Set(all.filter((x, i) => x.eventId !== save.eventId || i > upTo)) };
  }),
  read: () => set((s) => ({ unsaved: new Set(s.unsaved) })),
  reset: () => set({ unsaved: new Set(NONE) }),
}));
