import { useEffect } from 'react';
import { readingAnswerOf, type ReadingAnswer } from '../lib/recordReading';
import { useAiConsentStore } from '../store/aiConsentState';
import { useAuthStore } from '../store/authStore';
import { loadRecordReading, useRecordReadingStore } from '../store/recordReadingStore';
import { useAppActive } from './useAppActive';
import { useAllowlistFlag } from './useAppConfig';

// The owner's answer to AI reading the record, as a screen draws by it (CUL-3339). Both yeses,
// since the server needs both: the app's AI permission, preloaded by the tabs layout (and asked for
// again here where that has not answered), and this one, read here only while something that uses it is on for the account. Off, there is no
// request (§9 criterion 21).
//
//   'loading'   not read yet            'unread'  the read failed
//   'boundary'  AI reading itself has no yes: `asked` says whether that was a no
//   the rest    this answer, under a standing yes to AI reading

export type RecordReading = { state: 'loading' | 'unread' | ReadingAnswer } | { state: 'boundary'; asked: boolean };

/** Reads the answer, and again each time the app comes back: it may have changed on another phone. */
export function useRecordReading(enabled: boolean): RecordReading {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const active = useAppActive();
  useEffect(() => {
    if (enabled && active && userId) void loadRecordReading(userId);
  }, [enabled, active, userId]);
  return useHeldReading(enabled);
}

/** The answer in hand, asking for nothing. */
export function useHeldReading(enabled: boolean): RecordReading {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const boundary = useAiConsentStore((s) => (userId !== null && s.userId === userId ? s.row : undefined));
  const row = useRecordReadingStore((s) => (userId !== null && s.userId === userId ? s.row : undefined));
  const boundaryUnread = useRecordReadingStore((s) => s.boundaryUnread);
  if (!enabled || row === undefined) return { state: 'loading' };
  // A no to this is a no whatever was said, or never asked, about AI reading itself.
  if (row !== 'unread' && readingAnswerOf(row) === 'declined') return { state: 'declined' };
  if (row === 'unread') return { state: 'unread' };
  if (boundary === undefined) return { state: boundaryUnread ? 'unread' : 'loading' };
  if (boundary === null || !boundary.granted) return { state: 'boundary', asked: boundary !== null };
  return { state: readingAnswerOf(row) };
}

/** Whether AI may read a note typed on an entry (`constants/eventNoteCue.ts`). Ask reads notes on
 *  the yes alone, so either feature being on is enough to ask. */
export function useNoteAiReads(): boolean | 'unsure' {
  const record = useAllowlistFlag('record_ai');
  const ask = useAllowlistFlag('ask_enabled');
  const { state } = useRecordReading(record || ask);
  // Unsure while it is still being read, too: a slow connection must not hide the line.
  return (record || ask) && (state === 'unread' || state === 'loading') ? 'unsure' : state === 'granted';
}
