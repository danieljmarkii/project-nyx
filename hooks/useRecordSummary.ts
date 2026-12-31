import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFocusEffect, useNavigation } from 'expo-router';
import { readRecordGaps } from '../lib/ask';
import { getDeviceTimezone } from '../lib/profile';
import type { RecordChapter } from '../lib/recordChapters';
import { drawnOf, eatingWarned, enoughToWrite, namedChapters, NO_WRITE_AFTER, ranOut, readSummary, stillVouched, vouchedOf, writeSummary, type Drawn } from '../lib/recordSummary';
import { agedOut, type RecordContext } from '../lib/recordSummaryEntries';
import { readSummaryContext, readSummaryEntries } from '../lib/recordSummaryReads';
import { lastAnsweredSignal, onSignalAnswered, type SignalInHand } from '../lib/signal';
import { toLocalDayKey } from '../lib/utils';
import { useAiConsentStore } from '../store/aiConsentState';
import { rereadAnswers } from '../store/recordReadingStore';
import { useEventStore } from '../store/eventStore';
import { usePetStore } from '../store/petStore';
import { usePhotoMarkStore } from '../store/photoMarkStore';
import { useRecordSummaryStore, type SummarySlot } from '../store/recordSummaryStore';
import { useRecordWarningStore } from '../store/recordWarningStore';
import { useSyncStore } from '../store/syncStore';
import { useAllowlistFlag } from './useAppConfig';
import { useAppActive } from './useAppActive';
import { useMinuteNow } from './useIncidentFloorFacts';
import { useHeldReading } from './useRecordReading';

// Record's written summary, read and drawn (CUL-3339; docs/nyx-record-requirements.md §6).

// A pet that is gone takes its summary with it, whichever screen removed it.
usePetStore.subscribe(({ pets }) => {
  const { slot, clear } = useRecordSummaryStore.getState();
  if (slot !== null && !pets.some((p) => p.id === slot.petId)) clear();
});

// So does a no to AI reading, which is only ever given in Settings, over an unfocused Record: the
// server has deleted its copy, and a later yes must not show this one.
useAiConsentStore.subscribe(({ row }) => {
  if (row?.granted === false) useRecordSummaryStore.getState().clear();
});

/** The time now, at every render: each minute, and on the return to the app, when a minute timer has
 *  been asleep. Read here rather than kept, so no render draws by an old one. */
function useNow(): number {
  useMinuteNow();
  useAppActive();
  return Date.now();
}

/** The Signal this phone last read for the pet, by when it was built, and what the clock alone has
 *  since made of its warnings: one that has risen to "call today" is another warning. Null when that
 *  Signal is not the server's last word: a summary is judged beside no other (CUL-3528). */
function useSignalAt(petId: string, nowMs: number): string | null {
  return signalKeyAt(useSyncExternalStore(onSignalAnswered, () => lastAnsweredSignal(petId)), nowMs);
}
const signalKeyAt = (inHand: SignalInHand | undefined, ms: number): string | null => {
  const row = inHand?.lastWord ? inHand.row : null;
  if (row?.generatedAt == null) return null;
  return [row.generatedAt, ...row.findings.map((f) => agedOut((f?.finding ?? {}) as unknown as Record<string, unknown>, ms))].join('|');
};
const builtMsOf = (signalAt: string): number => Date.parse(signalAt.split('|')[0]);

/** What a re-check is judged by: this moment, the warnings this phone last read, and its own visits
 *  and trials. */
const judgedBy = (petId: string, tz: string, nowMs: number, context: RecordContext) =>
  ({ context, nowMs, tz, today: toLocalDayKey(new Date(nowMs)), eatingWarned: eatingWarned(lastAnsweredSignal(petId)?.row?.findings ?? []) });

/**
 * What AI wrote about this pet, or null for the plain page. The one gate the summary, the
 * chapters' names and the chart's notes all pass, asked again at every render: the flag, the yes,
 * warnings that are known (§9 criterion 15), the very Signal it was read beside, and the clock. A
 * new warning, a last meal now owed (CUL-3489), or a visit or trial that has moved on (CUL-3504)
 * therefore takes the words down before anything is asked of the server.
 */
export function useWrittenByAi(petId: string): Drawn | null {
  const on = useAllowlistFlag('record_ai');
  // With the flag off this is never 'granted', whatever is on file.
  const { state } = useHeldReading(on);
  const known = useRecordWarningStore((s) => s.knownFor === petId);
  const nowMs = useNow();
  const signalAt = useSignalAt(petId, nowMs);
  const slot = useRecordSummaryStore((s) => (s.slot?.petId === petId ? s.slot : null));
  if (state !== 'granted' || !known || slot === null || slot.signalAt !== signalAt) return null;
  return slot.drawn !== null && !ranOut({ ...slot, drawn: slot.drawn }, nowMs) ? slot.drawn : null;
}

/** The page's chapters, under AI's names where it gave them. */
export function useNamedChapters(petId: string, chapters: readonly RecordChapter[]): readonly RecordChapter[] {
  const drawn = useWrittenByAi(petId);
  return useMemo(() => namedChapters(chapters, drawn), [chapters, drawn]);
}

/** The server's word that nothing by AI may be shown on this account: a yes taken back, or the switch off. */
const SAID_NO: ReadonlySet<string> = new Set(['consent_needed', 'no_consent', 'flag_off']);
/** How many of those this phone has heard, over every Record open: an answer asked for before the last
 *  one may be a yes from before it. */
let noes = 0;
/** A no takes the words down whichever request brings it (CUL-3586). A refused yes is also read again,
 *  which ends the open Ask conversation if the owner took it back (CUL-3677). Not after `flag_off`: the
 *  server asks for both yeses first, so that is the summary's switch alone, and they still stand. */
function hearNo(reason: string | null): void {
  if (reason === null || !SAID_NO.has(reason)) return;
  noes += 1;
  useRecordSummaryStore.getState().clear();
  if (reason !== 'flag_off') void rereadAnswers();
}

/** One request for a new summary per pet in this long: the server's own limit is three a day. */
const WRITE_EVERY_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * Keeps the store's summary true while the page is open. Mounted only with the flag on and beside
 * known warnings. Reads again when the page is opened, when this phone's entries or a photo's
 * details change, when the Signal is rebuilt, when the owner looks again (`look`) and when the clock
 * takes the words down, and each time checks what it holds against this phone's record first.
 *
 * Returns whether the record holds enough to write about: the ask waits for that too.
 */
export function useKeepSummary(petId: string, granted: boolean): boolean {
  const [enough, setEnough] = useState(false);
  const nowMs = useNow();
  const signalAt = useSignalAt(petId, nowMs);
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  const todayEvents = useEventStore((s) => s.todayEvents);
  const unsaved = usePhotoMarkStore((s) => s.unsaved);
  const looks = useRecordSummaryStore((s) => s.looks);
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

  // The words are already off the page (`useWrittenByAi`): this empties the store and lets a new
  // summary be asked for. One pass each time it turns true, since that pass leaves nothing drawn.
  const over = useRecordSummaryStore((s) => s.slot?.petId === petId && s.slot.drawn !== null && ranOut({ ...s.slot, drawn: s.slot.drawn }, nowMs));
  useEffect(() => {
    if (over) setAgain((n) => n + 1);
  }, [over]);

  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    const live = () => mine === seq.current;
    if (!inView.current()) {
      owed.current = true;
      return;
    }
    void keep({ petId, granted, signalAt, live, setEnough, again: () => setAgain((n) => n + 1) }).catch((e: unknown) => {
      // The phone's own record could not be read, so nothing it holds can be checked.
      console.error('[record] the summary could not be checked:', e);
      if (live()) useRecordSummaryStore.getState().clear();
    });
    return () => {
      seq.current += 1;
    };
  }, [petId, granted, signalAt, hydrationTick, todayEvents, unsaved, looks, again]);
  return enough;
}

/**
 * Checks the summary in memory against this phone's record again, asking nothing of the server: for
 * the entries behind a number (`SourceBar`), whose data moves without the page's own keeper.
 */
export async function recheckSummary(petId: string): Promise<void> {
  const held = useRecordSummaryStore.getState().slot;
  if (held === null || held.petId !== petId || held.drawn === null) return;
  let stands = false;
  try {
    const [entries, context] = await Promise.all([readSummaryEntries(petId), readSummaryContext(petId)]);
    const nowMs = Date.now();
    stands = stillVouched(held, entries, context) && drawnOf(held.answer, held.asOfMs, entries, judgedBy(petId, held.tz, nowMs, context)) !== null;
  } catch (e) {
    console.error('[record] the summary could not be checked:', e);
  }
  if (!stands && useRecordSummaryStore.getState().slot === held) useRecordSummaryStore.getState().clear();
}

interface Keep {
  petId: string;
  granted: boolean;
  signalAt: string | null;
  live: () => boolean;
  setEnough: (enough: boolean) => void;
  again: () => void;
}

async function keep({ petId, granted, signalAt, live, setEnough, again }: Keep): Promise<void> {
  const tz = getDeviceTimezone();
  const { unsaved } = usePhotoMarkStore.getState();
  const [entries, context, { unsentRows }] = await Promise.all([readSummaryEntries(petId), readSummaryContext(petId), readRecordGaps()]);
  if (!live()) return;
  const store = useRecordSummaryStore.getState();
  const nowMs = Date.now();
  setEnough(tz !== null && enoughToWrite(entries, nowMs, tz));
  // Not only a no to this: AI reading turned off takes the words off the phone too, so turning it
  // back on can't show ones the server has deleted.
  if (!granted) store.clear();
  if (!granted || signalAt === null) return;

  const drawFrom = (s: Omit<SummarySlot, 'drawn'>): Drawn | null =>
    drawnOf(s.answer, s.asOfMs, entries, judgedBy(petId, s.tz, nowMs, context));
  const held = store.slot;
  if (held !== null && held.petId === petId) {
    // An edit can change a fact the answer never cited (a meal marked refused in a record that had
    // none), which only the server can find. So words an unsent change took down stay down until it
    // has answered.
    const drawn = unsentRows || held.drawn === null || !stillVouched(held, entries, context) ? null : drawFrom(held);
    if (drawn === null && !unsentRows && held.drawn !== null) store.clear();
    else store.put({ ...held, drawn });
  }
  // The server's copy is short, and what is missing may be the symptom.
  if (unsentRows || unsaved.size > 0) return;

  const heard = noes;
  const read = await readSummary(petId);
  // Before `live` is asked: the owner's next touch retires this pass, and the read that replaces it may
  // find no signal. A no from before a new yes only hides words until the next read.
  if (read.kind === 'none') hearNo(read.reason);
  // A photo's details moved meanwhile, so this may be from before them. Their change asks again. (`live` says so
  // too once this hook has rendered; the set says it at once.)
  if (!live() || read.kind === 'unreached' || usePhotoMarkStore.getState().unsaved !== unsaved) return;
  if (read.kind === 'answer' && noes !== heard) return again();
  // Judged beside a Signal this phone has not read: what that one warns of is not on this page.
  // The strip's next read brings it, and this asks again.
  if (read.kind === 'answer' && read.signalAtMs !== builtMsOf(signalAt)) {
    store.clear();
    return;
  }
  // Written while a warning still said less than it says now. The server refuses that too, but by
  // its own clock, which a phone running ahead has already passed.
  if (read.kind === 'answer' && signalKeyAt(lastAnsweredSignal(petId), read.asOfMs) !== signalAt) {
    store.clear();
    return;
  }
  if (read.kind === 'answer') {
    const slot = { petId, answer: read.answer, asOfMs: read.asOfMs, tz: read.tz, signalAt, vouched: vouchedOf(entries, context, read) };
    const drawn = drawFrom(slot);
    if (drawn === null) store.clear();
    else store.put({ ...slot, drawn });
  } else {
    store.clear();
    if (NO_WRITE_AFTER.has(read.reason)) return;
  }

  // One is due at most once a day, so a newer answer needs no asking.
  if (read.kind === 'answer' && Date.now() - read.asOfMs < DAY_MS) return;
  const last = useRecordSummaryStore.getState().askedAt[petId] ?? 0;
  if (Date.now() - last < WRITE_EVERY_MS) return;
  store.noteAsked(petId, Date.now());
  // It can take two minutes and answers no words: when one was written, this reads it. Not tied
  // to `live`, since an entry logged meanwhile starts a new pass that would then find nothing.
  store.setWriting(true);
  try {
    const reply = await writeSummary(petId);
    hearNo(reply.reason);
    if (reply.written) again();
  } finally {
    store.setWriting(false);
  }
}
