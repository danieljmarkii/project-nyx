import { create } from 'zustand';
import type { AiConsentRead, AiConsentSource } from '../lib/aiConsent';
import type { AiConsentRow } from '../lib/aiConsentTypes';
import { fetchRecordReading, writeRecordReading } from '../lib/recordReading';
import { cachedAiConsent, useAiConsentStore } from './aiConsentState';
import { loadAiConsent } from './aiConsentStore';
import { useAskStore } from './askStore';
import { useAuthStore } from './authStore';
import { useRecordSummaryStore } from './recordSummaryStore';

// The phone's copy of the owner's answer to AI reading the record (CUL-3339). Keyed by the
// account it was read for, and wiped at sign out, as `aiConsentState.ts` is and for its reasons.
// The server row is the truth, and the only one the server reads.

interface RecordReadingState {
  userId: string | null;
  /** undefined: not read yet. null: read, and no answer on file. 'unread': the read failed. */
  row: AiConsentRow | null | undefined | 'unread';
  /** AI reading's own answer could not be read either, so what this one allows is not known. */
  boundaryUnread: boolean;
  set: (userId: string, row: AiConsentRow | null | 'unread') => void;
  reset: () => void;
}

export const useRecordReadingStore = create<RecordReadingState>((set) => ({
  userId: null,
  row: undefined,
  boundaryUnread: false,
  set: (userId, row) => set({ userId, row }),
  reset: () => set({ userId: null, row: undefined, boundaryUnread: false }),
}));

/** A read that began before a write landed carries the older answer, so it is dropped. */
let writes = 0;
/** Reads in the order they were asked: an answer older than one already in hand is dropped too. */
let asked = 0;
let landed = 0;
const isCurrent = (userId: string): boolean => useAuthStore.getState().user?.id === userId;

/** What the yes let AI write goes from this phone. The open Ask conversation too (CUL-3456): a
 *  suggestion the owner tapped can quote a note, and is sent again as a question of theirs. */
function takeBack(): void {
  useRecordSummaryStore.getState().clear();
  useAskStore.getState().startNew();
}

// AI reading itself taken back, by whichever read or tap brings it (CUL-3677): the server needs both
// yeses, so it ends what this one allowed. Only a yes that becomes a no, so a no heard again ends
// nothing the owner has started since.
useAiConsentStore.subscribe((now, before) => {
  const { userId, row } = useRecordReadingStore.getState();
  const wasYes = before.userId === now.userId && before.row?.granted === true;
  if (!wasYes || now.row?.granted !== false) return;
  if (userId === now.userId && row !== 'unread' && row?.granted) takeBack();
});

/** AI reading's own answer, where nothing has read it yet. A throw there never loses this one. */
async function boundaryOf(userId: string): Promise<AiConsentRead | null> {
  if (cachedAiConsent(userId) !== undefined) return null;
  try {
    return await loadAiConsent(userId);
  } catch (e) {
    console.error('[record] AI reading could not be read:', e);
    return { status: 'error' };
  }
}

export async function loadRecordReading(userId: string): Promise<void> {
  const began = writes;
  const mine = ++asked;
  const [read, boundary] = await Promise.all([
    fetchRecordReading(userId),
    boundaryOf(userId),
  ]);
  if (isCurrent(userId)) useRecordReadingStore.setState({ boundaryUnread: boundary?.status === 'error' });
  if (!isCurrent(userId) || writes !== began) return;
  const { set, userId: held, row } = useRecordReadingStore.getState();
  if (read.status === 'ok') {
    if (mine < landed) return;
    landed = mine;
    set(userId, read.row);
    // Taken back on another phone, or never given: only the first has a conversation to end.
    if (read.row?.granted !== true) {
      if (held === userId && row !== 'unread' && row?.granted) takeBack();
      else useRecordSummaryStore.getState().clear();
    }
  } else if (held !== userId || row === undefined) {
    // An answer already in hand stands: a row is never deleted, only changed.
    set(userId, 'unread');
  }
}

/**
 * Reads both answers again, after the server refused one of them (CUL-3677). Its word alone ends no
 * conversation: it says the same when its own read failed. A yes in hand that is now a no does, where
 * each answer lands. A failed read ends nothing, and leaves the yes in hand to be refused again.
 */
export async function rereadAnswers(): Promise<void> {
  const userId = useAuthStore.getState().user?.id;
  if (userId === undefined) return;
  try {
    await Promise.all([loadAiConsent(userId), loadRecordReading(userId)]);
  } catch (e) {
    console.error('[record] the answers could not be read again:', e);
  }
}

/** True when it landed. A no takes the summary off this phone at once; the database deletes the
 *  stored one (137 §3). */
export async function saveRecordReading(userId: string, granted: boolean, source: AiConsentSource): Promise<boolean> {
  const { userId: account, row: held } = useRecordReadingStore.getState();
  const row = await writeRecordReading(userId, granted, source);
  if (row === null) return false;
  writes += 1;
  if (!isCurrent(userId)) return true;
  useRecordReadingStore.getState().set(userId, row);
  if (row.granted) useRecordSummaryStore.getState().allowed();
  // *Not now* by an owner known to have no yes takes nothing back, so their conversation stays.
  else if (account === userId && (held === null || (held !== undefined && held !== 'unread' && !held.granted))) useRecordSummaryStore.getState().clear();
  else takeBack();
  return true;
}
