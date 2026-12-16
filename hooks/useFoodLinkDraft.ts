import { useCallback, useRef, useState } from 'react';
import { readLinkPreview } from '../lib/linkPreview';
import {
  draftFromSaved,
  newFoodLink,
  previewLanded,
  putLink,
  removeLink,
  serverLinkMoved,
  undoLink,
  type FoodLink,
  type FoodLinkDraft,
} from '../lib/foodLink';

export interface FoodLinkDraftHandle {
  draft: FoodLinkDraft;
  /** The food loaded: the stored link becomes the baseline and the draft. */
  load: (stored: FoodLink | null) => void;
  /** The server's row moved while the food is open (realtime). */
  serverMoved: (stored: FoodLink | null) => void;
  /** Put a checked address on the food, and read its preview once on this phone. */
  add: (address: string) => void;
  remove: () => void;
  undo: () => void;
  /**
   * The draft once every preview read already in flight has answered (the reader
   * gives up at 5 seconds itself), so Save writes the title in its one write.
   */
  settled: () => Promise<FoodLinkDraft>;
}

/**
 * The food link's draft for the food screen (P2 A: saved by the form's Save).
 * Makes no request and no clipboard call of its own: the only request is the
 * preview read `add` starts, and only the flag-gated section can call `add`.
 */
export function useFoodLinkDraft(): FoodLinkDraftHandle {
  const [draft, setDraftState] = useState<FoodLinkDraft>(() => draftFromSaved(null));
  const current = useRef<FoodLinkDraft>(draft);
  const inFlight = useRef<Set<Promise<void>>>(new Set());

  const setDraft = useCallback((next: (d: FoodLinkDraft) => FoodLinkDraft) => {
    current.current = next(current.current);
    setDraftState(current.current);
  }, []);

  const load = useCallback((stored: FoodLink | null) => setDraft(() => draftFromSaved(stored)), [setDraft]);
  const serverMoved = useCallback((stored: FoodLink | null) => setDraft((d) => serverLinkMoved(d, stored)), [setDraft]);

  const add = useCallback((address: string) => {
    const link = newFoodLink(address, null, new Date());
    if (!link) return;
    setDraft((d) => putLink(d, link));
    if (link.previewStatus !== 'pending') return;
    const read: Promise<void> = readLinkPreview(address)
      .then(({ preview }) => setDraft((d) => previewLanded(d, link.addedAt, preview)))
      .catch(() => setDraft((d) => previewLanded(d, link.addedAt, { status: 'none', title: null, imageUrl: null, kind: 'unknown' })))
      .finally(() => { inFlight.current.delete(read); });
    inFlight.current.add(read);
  }, [setDraft]);

  const remove = useCallback(() => setDraft(removeLink), [setDraft]);
  const undo = useCallback(() => setDraft(undoLink), [setDraft]);

  const settled = useCallback(async () => {
    await Promise.all([...inFlight.current]);
    return current.current;
  }, []);

  return { draft, load, serverMoved, add, remove, undo, settled };
}
