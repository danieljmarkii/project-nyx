// Record's one state (CUL-3327; docs/nyx-record-requirements.md §2.3, §7, §8): the record it
// read, the view on screen, and the stretch of days the list holds.
//
// ── ONE COMMIT FOR ONE ANSWER ────────────────────────────────────────────────────
// The record and the rows behind it land together, so the list never draws a day the chart
// does not have. A read that a newer one overtook is dropped. A re-read that fails keeps what
// is on screen; a first read that fails is the failed state, never an empty record (C-12).
//
// ── THE STRETCH ──────────────────────────────────────────────────────────────────
// `open` starts the list at a day and is a new list (`gen` keys it). `older` and `newer` grow it
// at either end. A re-read keeps it, so coming back from an entry finds the same days there.
//
// ── TWO READS AT ONCE ─────────────────────────────────────────────────────────────
// A re-read and a growth can be out together, and whichever lands second was read over what the
// first replaced: older days laid over a deleted entry would bring it back, and a re-read would
// drop the days just added. `rev` counts what the list holds, so each sees that the other landed
// and reads again from there.
//
// ── A PHOTO'S CALL IS NEVER TAKEN DOWN BY AN OLDER LOOK ───────────────────────────
// Every look at the photo reads takes a ticket when it asks, and its answer is kept the moment it
// comes back (`known`), entry by entry: the newest question wins whichever answer is last. What
// is drawn is always what is known, so a call outlives a list that was emptied and a view that
// holds no entries, and a look that fails takes none down (CUL-3439). A failed look is tried once
// more before anything is drawn over it. And each time the rows on screen change they are looked
// at once more (the effect below), which catches a read that landed while the list was out.
//
// ── A SEARCH, A FILTER OR A DATE RANGE (CUL-3331) ─────────────────────────────────
// `wanted` is what was asked for, until a view is picked. Every read that opens or re-reads the
// list resolves it over the record it holds, so what was found is as fresh as the days under it.
// Until it answers the list waits: rows from the last ask are never under the new one's words.
//
// ── WHOSE RECORD ─────────────────────────────────────────────────────────────────
// The page mounts this per pet (its key), so a switch starts from nothing and a late answer
// has no state to land in.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useNavigation } from 'expo-router';
import { REFRESH_NOT_REACHED } from '../constants/refreshCopy';
import { analysisChainOutstanding, awaitAnalysisChain, watchAnalysisRow } from '../lib/analysis';
import { chapterBreaksOf } from '../lib/recordChapters';
import {
  chunkEndOf,
  recordSectionsOf,
  sectionIndexOn,
  stretchIn,
  stretchOf,
  type ListStretch,
  type RecordSection,
} from '../lib/recordList';
import {
  NO_KNOWN_READS,
  NO_RECORD_ROWS,
  keepPhotoAnswer,
  readPhotoAnswer,
  readLooksOpen,
  readRecordPage,
  readRecordRows,
  samePhotoReads,
  withPhotoReads,
  type KnownReads,
  type RecordPageData,
  type RecordRows,
} from '../lib/recordPageReads';
import { readFoundView } from '../lib/recordFound';
import { pendingView, type FindAsk, type RecordView } from '../lib/recordViews';
import type { Pet } from '../store/petStore';
import { useBehindWarnings } from './useBehindWarnings';
import { mayCarryRead } from '../lib/spineNode';
import { readAnalysisRows } from '../lib/spineReads';
import { pullToRefresh } from '../lib/sync';
import { toLocalDayKey } from '../lib/utils';
import { useEventStore } from '../store/eventStore';
import { useRecordSummaryStore } from '../store/recordSummaryStore';
import { snackbarEpoch, useSnackbarStore } from '../store/snackbarStore';
import { useSyncStore } from '../store/syncStore';

export interface RecordListState {
  /** A new list each time it opens somewhere else. */
  gen: number;
  /** It opened at a day in the past, so it can grow upward. */
  anchored: boolean;
  sections: readonly RecordSection[];
  /** Nothing newer, or nothing older, is left to read. */
  atNewest: boolean;
  atOldest: boolean;
  rows: RecordRows;
}

interface Page {
  data: RecordPageData;
  view: RecordView;
  /** Null while this view's rows have not answered: the list waits, the chart does not. */
  list: (RecordListState & { stretch: ListStretch }) | null;
}

export interface RecordPage {
  status: 'loading' | 'failed' | 'ready';
  data: RecordPageData | null;
  view: RecordView | null;
  list: RecordListState | null;
  /** The list's rows could not be read. */
  listFailed: boolean;
  /** Growing the list failed at this end. */
  growFailed: 'older' | 'newer' | null;
  refreshing: boolean;
  /** The calm looks may be drawn (`readLooksOpen`). */
  looksOpen: boolean;
  /** The last re-read failed, so what is on screen may be missing something. */
  behind: boolean;
  /** What a live warning counts that this phone does not hold, in words: empty when nothing. */
  short: readonly string[];
  /** Rows whose photo is being read right now. */
  working: ReadonlySet<string>;
  /** Show a view, keeping the place in time when `day` is given. */
  pickView: (key: string, day: string | null) => void;
  /** Show what a search, a filter or a date range leaves, from its newest day. */
  find: (ask: FindAsk) => void;
  /** Start the list at a day; null is today. */
  open: (day: string | null) => void;
  older: () => void;
  newer: () => void;
  retry: () => void;
  refresh: () => Promise<boolean>;
}

const marked = (view: RecordView): RecordView => ({ ...view, behind: true });

const NO_IDS: ReadonlySet<string> = new Set();

function sectionsOf(data: RecordPageData, view: RecordView): RecordSection[] {
  return recordSectionsOf({
    facts: data.facts,
    view,
    breaks: chapterBreaksOf(data.chapters, view),
    itemDays: new Set(data.items.keys()),
    today: data.today,
  });
}

/** Where a list that opens on a day starts, and how much of it is read first. */
function placeOn(data: RecordPageData, view: RecordView, all: readonly RecordSection[], day: string | null): { start: number; end: number } {
  const start = day === null || day >= data.today ? 0 : Math.max(0, sectionIndexOn(all, day));
  return { start, end: chunkEndOf(data.facts, view, all, start, 1) };
}

export function useRecordPage(pet: Pet): RecordPage {
  const petId = pet.id;
  const whose = useRef(pet);
  whose.current = pet;
  const [page, setPage] = useState<Page | null>(null);
  const [failed, setFailed] = useState(false);
  const [listFailed, setListFailed] = useState(false);
  const [growFailed, setGrowFailed] = useState<'older' | 'newer' | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // What the next read starts from: the page as last committed, or as an action just set it.
  const current = useRef<Page | null>(null);
  const commit = useCallback((next: Page) => {
    current.current = next;
    setPage(next);
  }, []);
  const change = useCallback(
    (next: Page) => {
      rev.current += 1;
      commit(next);
    },
    [commit],
  );
  /** Bumped by every read that replaces the list: an older one's answer is dropped. */
  const seq = useRef(0);
  const gen = useRef(0);
  /** Bumped by every commit that changes the record or the days the list holds. */
  const rev = useRef(0);
  const photoAsked = useRef(0);
  /** Every photo read this page has been told. Only `lookAtPhotos` writes it. */
  const known = useRef<KnownReads>(NO_KNOWN_READS);
  /** The list that is growing now. */
  const growing = useRef<number | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const live = (id: number): boolean => alive.current && seq.current === id;

  /** Look at what the phone holds for these rows' photos, twice if the first look fails. False
   *  when both did. */
  const lookAtPhotos = useCallback(async (rows: RecordRows): Promise<boolean> => {
    for (let tries = 0; tries < 2; tries++) {
      const ticket = ++photoAsked.current;
      const answer = await readPhotoAnswer(rows);
      known.current = keepPhotoAnswer(known.current, answer, ticket);
      if (answer.failed.size === 0) return true;
    }
    return false;
  }, []);

  /** Where the list was asked to open and has not yet: a retry, or a re-read that overtakes the
   *  jump, opens there. Undefined once it has. */
  const asked = useRef<string | null | undefined>(undefined);
  /** A re-read of the record is owed. A tap that overtakes one must not leave the record as it
   *  was before the write that asked for it. */
  const owed = useRef(false);
  /** What was asked for, or null while a view with an icon is on screen. */
  const wanted = useRef<FindAsk | null>(null);
  /** The view to read rows for: the ask's, over this record, or the one given. */
  const viewOver = useCallback(async (data: RecordPageData, given: RecordView): Promise<RecordView> => {
    const ask = wanted.current;
    if (ask === null) return given;
    const same = given.found?.ask === ask && !given.found.pending && current.current?.data === data;
    return same ? given : readFoundView(whose.current, data, ask);
  }, []);
  const reloadRef = useRef<() => Promise<boolean>>(async () => true);

  const openAt = useCallback(
    async (data: RecordPageData, given: RecordView, day: string | null, have: RecordRows): Promise<void> => {
      const id = ++seq.current;
      asked.current = day;
      setListFailed(false);
      setGrowFailed(null);
      try {
        const view = await viewOver(data, given);
        if (!live(id)) return;
        const all = sectionsOf(data, view);
        const { start: at, end } = placeOn(data, view, all, day);
        const sections = all.slice(at, end);
        const read = await readRecordRows(petId, view, sections, have);
        await lookAtPhotos(read);
        if (!live(id)) return;
        const rows = withPhotoReads(read, known.current);
        asked.current = undefined;
        gen.current += 1;
        change({
          data,
          view,
          list: { gen: gen.current, anchored: at > 0, sections, atNewest: at === 0, atOldest: end >= all.length, rows, stretch: stretchOf(all, at, end) },
        });
        if (owed.current) void reloadRef.current();
      } catch (e) {
        console.error('[record] rows failed:', e);
        if (!live(id)) return;
        // The entries that were up are not the ones asked for: they go, and the failure is said.
        // So does what an earlier search found: the chart goes back to everything, which is true.
        change({ data, view: given.found ? data.views[0] : given, list: null });
        setListFailed(true);
      }
    },
    [petId, change, viewOver, lookAtPhotos],
  );

  // ── Whether the pet is eating (CUL-3608) ──
  // Asked with every read of the record and kept apart from it: it lands even when that read
  // fails or a tap overtakes it, so a refusal always takes the calm looks down. The newest ask
  // wins. The page is keyed by the pet, so no other pet's answer has this state to land in.
  const [looksOpen, setLooksOpen] = useState(false);
  const eatingAsked = useRef(0);
  const eatingKnown = useRef(0);
  const askEating = useCallback(async (): Promise<void> => {
    const ticket = ++eatingAsked.current;
    const open = await readLooksOpen(whose.current);
    if (!alive.current || ticket < eatingKnown.current) return;
    eatingKnown.current = ticket;
    setLooksOpen(open);
  }, []);

  /** Read the record again. The stretch stays, unless the list never opened. */
  const reload = useCallback(async (): Promise<boolean> => {
    const id = ++seq.current;
    owed.current = true;
    const today = toLocalDayKey(new Date());
    const eating = askEating();
    try {
      const data = await readRecordPage(petId, today);
      // Known before the first draw, so a pet that eats never sees its calm looks held.
      await eating;
      if (!live(id)) return true;
      for (;;) {
        const was = current.current;
        const from = rev.current;
        const view = await viewOver(data, data.views.find((v) => v.key === was?.view.key) ?? data.views[0]);
        if (!live(id)) return true;
        const all = sectionsOf(data, view);
        const list = was?.list ?? null;
        const jump = asked.current;
        const kept = list !== null && jump === undefined && view.key === was?.view.key ? stretchIn(all, list.stretch) : null;
        // A stretch the re-read emptied (its one day was removed) opens at what is there now.
        const keep = kept !== null && kept.end > kept.start;
        const place = keep ? kept : placeOn(data, view, all, jump ?? null);
        const sections = all.slice(place.start, place.end);
        const read = await readRecordRows(petId, view, sections, NO_RECORD_ROWS);
        await lookAtPhotos(read);
        if (!live(id)) return true;
        // The list grew while these were read: read again for all it holds now.
        if (rev.current !== from) continue;
        const rows = withPhotoReads(read, known.current);
        if (!keep) gen.current += 1;
        owed.current = false;
        asked.current = undefined;
        change({
          data,
          view,
          list: {
            gen: gen.current,
            anchored: keep && list ? list.anchored : place.start > 0,
            sections,
            atNewest: place.start === 0,
            atOldest: place.end >= all.length,
            rows,
            stretch: stretchOf(all, place.start, place.end),
          },
        });
        setFailed(false);
        setListFailed(false);
        setGrowFailed(null);
        return true;
      }
    } catch (e) {
      console.error('[record] load failed:', e);
      if (live(id)) {
        setFailed(true);
        // A view or a jump this overtook is still owed: open it over the record already here, or
        // say it cannot be. Left waiting it would wait for ever, or move the list much later.
        const was = current.current;
        if (was !== null && asked.current !== undefined) void openAt(was.data, was.view, asked.current, was.list?.rows ?? NO_RECORD_ROWS);
      }
      return false;
    }
  }, [petId, change, openAt, viewOver, lookAtPhotos, askEating]);
  reloadRef.current = reload;

  useEffect(() => {
    void reload();
  }, [reload]);

  // ── What makes it read again ────────────────────────────────────────────────────
  const navigation = useNavigation();
  const focused = useRef<() => boolean>(() => true);
  focused.current = () => navigation.isFocused();

  // Mounted in view, the first focus is the mount and its read is the effect above. A pet switch
  // on another tab mounts the page out of view: there the first focus is a return, and whatever
  // was logged since is read then.
  const [mountedInView] = useState(() => navigation.isFocused());
  const focusedOnce = useRef(!mountedInView);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) void reload();
      focusedOnce.current = true;
    }, [reload]),
  );

  // A log from the + button, an Undo, or another phone's rows, while the page is in view.
  // Off screen the return's read covers them.
  const hydrationTick = useSyncStore((s) => s.hydrationTick);
  const todayEvents = useEventStore((s) => s.todayEvents);
  const firstWrite = useRef(true);
  useEffect(() => {
    if (firstWrite.current) {
      firstWrite.current = false;
      return;
    }
    if (focused.current()) void reload();
  }, [hydrationTick, todayEvents, reload]);

  // Midnight, and coming back to the app on another day.
  const readToday = page?.data.today ?? null;
  useEffect(() => {
    if (readToday === null) return undefined;
    const ifNewDay = (): void => {
      if (toLocalDayKey(new Date()) !== readToday) void reload();
    };
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const timer = setTimeout(ifNewDay, midnight - now.getTime() + 1_000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') ifNewDay();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [readToday, reload]);

  // ── The photo reads in flight (C-30), as History's list watches them ────────────
  const rows = page?.list?.rows ?? null;
  const readable = useMemo(() => {
    const ids: string[] = [];
    if (rows) for (const day of rows.days.values()) for (const r of day) if (mayCarryRead(r.event_type)) ids.push(r.id);
    return ids.sort().join('|');
  }, [rows]);
  const pending = useMemo(
    () => (rows ? [...rows.analysis.values()].filter((r) => r.status === 'pending').map((r) => r.event_id).sort().join('|') : ''),
    [rows],
  );
  /** Look again at the photos on screen. False when the look failed: whoever asked still owes one. */
  const refreshReads = useCallback(async (): Promise<boolean> => {
    const was = current.current;
    if (!was?.list) return true;
    const looked = await lookAtPhotos(was.list.rows);
    const now = current.current;
    if (!alive.current || !now?.list) return looked;
    // Over the rows on screen now, which may not be the ones it asked about.
    const next = withPhotoReads(now.list.rows, known.current);
    if (!samePhotoReads(next, now.list.rows)) commit({ ...now, list: { ...now.list, rows: next } });
    return looked;
  }, [commit, lookAtPhotos]);
  const [working, setWorking] = useState<ReadonlySet<string>>(NO_IDS);
  useEffect(() => {
    const outstanding = readable ? readable.split('|').filter((id) => analysisChainOutstanding(id)) : [];
    setWorking(outstanding.length > 0 ? new Set(outstanding) : NO_IDS);
    let cancelled = false;
    // A read can land after these rows were looked at and before this watch began: it is no
    // longer in flight, so nothing would tell. Looked at once from here, none is missed.
    if (readable) void refreshReads();
    for (const id of outstanding) {
      void awaitAnalysisChain(id).then(async () => {
        if (cancelled) return;
        // The read first, then the working mark: dropped first, the row would say "No read
        // yet" for a frame and the call would arrive unannounced (C-30).
        await refreshReads();
        if (cancelled) return;
        setWorking((prev) => new Set([...prev].filter((x) => x !== id)));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [readable, hydrationTick, refreshReads]);
  useEffect(() => {
    if (!pending) return undefined;
    const stops = pending.split('|').map((id) =>
      watchAnalysisRow(
        id,
        async () => {
          const row = (await readAnalysisRows([id])).get(id);
          if (!row || row.status === 'pending') return false;
          // Landed, but not drawn until a look answers: until then the watch goes on.
          return refreshReads();
        },
        () => {},
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [pending, refreshReads]);

  // ── What the owner does ─────────────────────────────────────────────────────────
  const pickView = useCallback(
    (key: string, day: string | null) => {
      const was = current.current;
      const view = was?.data.views.find((v) => v.key === key);
      if (!was || !view) return;
      // On screen already, unless a search is on its way over it. Its entries may still be on
      // their way, or have failed: then they open where this asks.
      if (view.key === was.view.key && wanted.current === null) {
        if (was.list === null) void openAt(was.data, view, day, NO_RECORD_ROWS);
        return;
      }
      wanted.current = null;
      const have = was.list?.rows ?? NO_RECORD_ROWS;
      // The icons and the chart change on the tap. The list waits for its own rows, never
      // showing one view's under another's name.
      change({ data: was.data, view, list: null });
      void openAt(was.data, view, day, have);
    },
    [change, openAt],
  );
  const find = useCallback(
    (ask: FindAsk) => {
      const was = current.current;
      if (!was || wanted.current === ask) return;
      wanted.current = ask;
      change({ ...was, view: pendingView(was.view), list: null });
      void openAt(was.data, was.view, null, was.list?.rows ?? NO_RECORD_ROWS);
    },
    [change, openAt],
  );
  const open = useCallback(
    (day: string | null) => {
      const was = current.current;
      if (was) void openAt(was.data, was.view, day, was.list?.rows ?? NO_RECORD_ROWS);
    },
    [openAt],
  );

  const grow = useCallback(
    async (step: 1 | -1) => {
      const first = current.current?.list ?? null;
      if (first === null || growing.current === first.gen || (step === 1 ? first.atOldest : first.atNewest)) return;
      growing.current = first.gen;
      setGrowFailed(null);
      try {
        for (;;) {
          const was = current.current;
          // Another list, or none: this growth was for one that is gone.
          if (!alive.current || !was?.list || was.list.gen !== first.gen) return;
          const { data, view, list } = was;
          const from = rev.current;
          const all = sectionsOf(data, view);
          const at = stretchIn(all, list.stretch);
          const start = step === 1 ? at.start : chunkEndOf(data.facts, view, all, at.start - 1, -1) + 1;
          const end = step === 1 ? chunkEndOf(data.facts, view, all, at.end, 1) : at.end;
          const sections = all.slice(start, end);
          const read = await readRecordRows(petId, view, sections, list.rows);
          await lookAtPhotos(read);
          const now = current.current;
          // The record was read again meanwhile: these rows are from before it.
          if (rev.current !== from || !now?.list) continue;
          change({
            ...now,
            list: {
              ...now.list,
              sections,
              atNewest: start === 0,
              atOldest: end >= all.length,
              rows: withPhotoReads(read, known.current),
              stretch: stretchOf(all, start, end),
            },
          });
          return;
        }
      } catch (e) {
        console.error('[record] more rows failed:', e);
        if (alive.current && current.current?.list?.gen === first.gen) setGrowFailed(step === 1 ? 'older' : 'newer');
      } finally {
        if (growing.current === first.gen) growing.current = null;
      }
    },
    [petId, change, lookAtPhotos],
  );
  const older = useCallback(() => void grow(1), [grow]);
  const newer = useCallback(() => void grow(-1), [grow]);

  const retry = useCallback(() => {
    const was = current.current;
    if (was && !was.list) void openAt(was.data, was.view, asked.current ?? null, NO_RECORD_ROWS);
    else {
      setFailed(false);
      void reload();
    }
  }, [openAt, reload]);

  const refresh = useCallback(async (): Promise<boolean> => {
    setRefreshing(true);
    const epoch = snackbarEpoch();
    let reached = false;
    try {
      reached = await pullToRefresh();
    } catch (e) {
      console.warn('[record] manual sync failed:', e);
    }
    const ok = await reload();
    useRecordSummaryStore.getState().look();
    if (alive.current) setRefreshing(false);
    // The phone's own copy reads fine with no signal, so `ok` says nothing about the server
    // (CUL-3437). Said once, as Home and History say it: the `behind` line's *Try again*
    // re-reads only this phone, and would take the words down without asking.
    if (ok && !reached) useSnackbarStore.getState().show({ message: REFRESH_NOT_REACHED }, { polite: true, epoch });
    return ok;
  }, [reload]);

  // Everything drawn is told at once, the chart's caption included. Reads go on over the page as it is.
  const { behind: behindWarning, lines: short } = useBehindWarnings(petId, page?.data.facts ?? null);
  const read = page?.data ?? null;
  const on = page?.view ?? null;
  const drawn = useMemo(() => (read !== null && behindWarning ? { ...read, views: read.views.map(marked) } : read), [read, behindWarning]);
  const drawnView = useMemo(() => (on !== null && behindWarning ? marked(on) : on), [on, behindWarning]);

  return {
    status: page ? 'ready' : failed ? 'failed' : 'loading',
    data: drawn,
    view: drawnView,
    short,
    list: page?.list ?? null,
    listFailed,
    growFailed,
    refreshing,
    looksOpen,
    behind: failed && page !== null,
    working,
    pickView,
    find,
    open,
    older,
    newer,
    retry,
    refresh,
  };
}
