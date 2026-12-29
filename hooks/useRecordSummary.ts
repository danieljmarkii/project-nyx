import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect, useNavigation } from 'expo-router';
import { readRecordGaps } from '../lib/ask';
import { getDeviceTimezone } from '../lib/profile';
import type { RecordChapter } from '../lib/recordChapters';
import { drawnOf, enoughToWrite, namedChapters, NO_WRITE_AFTER, readSummary, writeSummary, type Drawn } from '../lib/recordSummary';
import { readSummaryEntries } from '../lib/recordSummaryReads';
import { lastAnsweredSignal, onSignalAnswered } from '../lib/signal';
import { toLocalDayKey } from '../lib/utils';
import { useEventStore } from '../store/eventStore';
import { usePetStore } from '../store/petStore';
import { useRecordSummaryStore, type SummarySlot } from '../store/recordSummaryStore';
import { useRecordWarningStore } from '../store/recordWarningStore';
import { useSyncStore } from '../store/syncStore';
import { useAllowlistFlag } from './useAppConfig';
import { useHeldReading } from './useRecordReading';

// Record's written summary, read and drawn (CUL-3339; docs/nyx-record-requirements.md §6).

// A pet that is gone takes its summary with it, whichever screen removed it.
usePetStore.subscribe(({ pets }) => {
  const { slot, clear } = useRecordSummaryStore.getState();
  if (slot !== null && !pets.some((p) => p.id === slot.petId)) clear();
});

/** The Signal this phone last read for the pet, by when it was built. */
function useSignalAt(petId: string): string | null {
  return useSyncExternalStore(onSignalAnswered, () => lastAnsweredSignal(petId)?.generatedAt ?? null);
}

/**
 * What AI wrote about this pet, or null for the plain page. The one gate the summary, the
 * chapters' names and the chart's notes all pass, asked again at every render: the flag, the yes,
 * warnings that are known (§9 criterion 15), and the very Signal it was read beside. A new
 * warning therefore takes the words down before anything is asked of the server.
 */
export function useWrittenByAi(petId: string): Drawn | null {
  const on = useAllowlistFlag('record_ai');
  // With the flag off this is never 'granted', whatever is on file.
  const { state } = useHeldReading(on);
  const known = useRecordWarningStore((s) => s.knownFor === petId);
  const signalAt = useSignalAt(petId);
  const slot = useRecordSummaryStore((s) => (s.slot?.petId === petId ? s.slot : null));
  return state === 'granted' && known && slot !== null && slot.signalAt === signalAt ? slot.drawn : null;
}

/** The page's chapters, under AI's names where it gave them. */
export function useNamedChapters(petId: string, chapters: readonly RecordChapter[]): readonly RecordChapter[] {
  const drawn = useWrittenByAi(petId);
  return useMemo(() => namedChapters(chapters, drawn), [chapters, drawn]);
}

/** One request for a new summary per pet in this long: the server's own limit is three a day. */
const WRITE_EVERY_MS = 3_600_000;
const DAY_MS = 86_400_000;
const askedToWrite = new Map<string, number>();

/** For tests: the module outlives each of them. */
export function resetSummaryWrites(): void {
  askedToWrite.clear();
}

/**
 * Keeps the store's summary true while the page is open. Mounted only with the flag on and beside
 * known warnings. Reads again when the page is opened, when this phone's entries change and when
 * the Signal is rebuilt, and each time checks what it holds against this phone's record first.
 *
 * `enough`: the record holds enough to write about, which the ask waits for too. `writing`: a new
 * one is being written, which can take two minutes.
 */
export function useKeepSummary(petId: string, granted: boolean): { enough: boolean; writing: boolean } {
  const [enough, setEnough] = useState(false);
  const [writing, setWriting] = useState(false);
  const signalAt = useSignalAt(petId);
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  const todayEvents = useEventStore((s) => s.todayEvents);
  const [again, setAgain] = useState(0);
  const navigation = useNavigation();
  const inView = useRef<() => boolean>(() => true);
  inView.current = () => navigation.isFocused();
  // A change made while another tab was open is read on the way back.
  const owed = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (owed.current) setAgain((n) => n + 1);
      owed.current = false;
      return () => {
        owed.current = true;
      };
    }, []),
  );

  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    const live = () => mine === seq.current;
    if (!inView.current()) {
      owed.current = true;
      return;
    }
    void keep({ petId, granted, signalAt, live, setEnough, setWriting, again: () => setAgain((n) => n + 1) }).catch((e: unknown) => {
      // The phone's own record could not be read, so nothing it holds can be checked.
      console.error('[record] the summary could not be checked:', e);
      if (live()) useRecordSummaryStore.getState().clear();
    });
    return () => {
      seq.current += 1;
    };
  }, [petId, granted, signalAt, hydrationTick, todayEvents, again]);
  return { enough, writing };
}

interface Keep {
  petId: string;
  granted: boolean;
  signalAt: string | null;
  live: () => boolean;
  setEnough: (enough: boolean) => void;
  setWriting: (writing: boolean) => void;
  again: () => void;
}

async function keep({ petId, granted, signalAt, live, setEnough, setWriting, again }: Keep): Promise<void> {
  const tz = getDeviceTimezone();
  const [entries, { unsentRows }] = await Promise.all([readSummaryEntries(petId), readRecordGaps()]);
  if (!live()) return;
  const store = useRecordSummaryStore.getState();
  const nowMs = Date.now();
  setEnough(tz !== null && enoughToWrite(entries, nowMs, tz));
  if (!granted || signalAt === null) return;

  const drawFrom = (s: Omit<SummarySlot, 'drawn'>): Drawn | null =>
    drawnOf(s.answer, s.asOfMs, entries, { nowMs, tz: s.tz, today: toLocalDayKey(new Date(nowMs)) });
  const held = store.slot;
  if (held !== null && held.petId === petId) {
    // An edit can change a fact the answer never cited (a meal marked refused in a record that had
    // none), which only the server can find. So words an unsent change took down stay down until it
    // has answered.
    const drawn = unsentRows || held.drawn === null ? null : drawFrom(held);
    if (drawn === null && !unsentRows && held.drawn !== null) store.clear();
    else store.put({ ...held, drawn });
  }
  // The server's copy is short, and what is missing may be the symptom.
  if (unsentRows) return;

  const read = await readSummary(petId);
  if (!live() || read.kind === 'unreached') return;
  if (read.kind === 'answer') {
    const slot = { petId, answer: read.answer, asOfMs: read.asOfMs, tz: read.tz, signalAt };
    const drawn = drawFrom(slot);
    if (drawn === null) store.clear();
    else store.put({ ...slot, drawn });
  } else {
    store.clear();
    if (NO_WRITE_AFTER.has(read.reason)) return;
  }

  // One is due at most once a day, so a newer answer needs no asking.
  if (read.kind === 'answer' && Date.now() - read.asOfMs < DAY_MS) return;
  const last = askedToWrite.get(petId) ?? 0;
  if (Date.now() - last < WRITE_EVERY_MS) return;
  askedToWrite.set(petId, Date.now());
  // It can take two minutes and answers no words: when one was written, this reads it. Not tied
  // to `live`, since an entry logged meanwhile starts a new pass that would then find nothing.
  setWriting(true);
  try {
    if (await writeSummary(petId)) again();
  } finally {
    setWriting(false);
  }
}
