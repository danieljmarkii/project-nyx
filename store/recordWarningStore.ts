import { create } from 'zustand';

// Whether Record's warnings are known, said by the strip that reads them and asked by the
// written summary's slot (CUL-3333; docs/nyx-record-requirements.md §4: AI never appears on a
// page whose warnings are unknown). The two sit apart on the page, and one read answers both,
// so they can never disagree.
//
// UNKNOWN IS THE DEFAULT. Nothing here says yes until a strip that has read the Signal says so
// for that pet; the strip leaving the page takes it back.

interface RecordWarningState {
  /** The one pet whose warnings are known, or null. */
  knownFor: string | null;
  setKnown: (petId: string, known: boolean) => void;
}

export const useRecordWarningStore = create<RecordWarningState>((set) => ({
  knownFor: null,
  setKnown: (petId, known) =>
    set((s) => (known ? { knownFor: petId } : s.knownFor === petId ? { knownFor: null } : s)),
}));
