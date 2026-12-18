// The record's *Videos and links* section (Links PR-04, CUL-3182; spec
// docs/nyx-links-requirements.md §2.1, §3.2, §5; mock round 5 §01, §03, §04).
//
// THE GATE IS `LinksSlot`. With the `links` flag off it renders null and mounts nothing
// beneath it, so no clipboard call, no fetch, no AppState listener and no `event_links`
// read runs (criterion 8; `app/event/linksFlagOff.test.tsx` proves the zero). Every side effect
// of the feature lives under `LinksSection`, never in the screen that holds the slot.
//
// WHAT IT DOES
//   • Reads the log's live items through `lib/liveClips.ts`, the one predicate (GAP-18).
//   • The doors: *Choose a video* as the dashed first row and *or paste a link* quiet under it
//     (PR-14; iOS only, team call on CUL-3223); on a meal, one quiet row, *Add a video or
//     link*, that opens in place to the doors (WBC-4); *Add another* offers both. At 10 items
//     the cap line replaces the door (§2.1); past three cards, three and *All N*.
//   • A phone clip (PR-14, §3.1, §5.1, §5.2): the Photos picker, then the card in place with the
//     Tick while PR-13 copies it (⋯ *Stop*); a failure settles to *Choose again* and *Remove*.
//     The card lands with its own thumbnail, which develops once, one `commitRoutine()` tick and
//     the toast. A tap plays it in place (`ClipPlayerSheet`), from the file, offline. Where a
//     clip stands for this phone (here, gone, another phone's) is `lib/clipWhere.ts`'s.
//   • Add: the row is written `pending` at once (criterion 3), one `commitRoutine()` tick
//     (§5.3, criterion 14), the History-form toast once (D-L3; G9 holds trivially, since this
//     row ships no visit form), then the read's answer lands on the row when it comes.
//   • Remove: no confirm (C-21's one safety net is the way back). The card's slot keeps an
//     in-place Undo row until the owner leaves the record or the app goes to the background
//     (BRK-6), and VoiceOver focus moves to it. The address left the server at the tap; Undo
//     writes a NEW row (T-13). No toast carries the only Undo. A phone clip keeps its file
//     until the Undo lapses (§7.3), then PR-13 deletes it; its Undo renames the file to the
//     new row (`restoreRemovedPhoneClip`).

import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform, Pressable, StyleSheet, View, type HostInstance } from 'react-native';

import { colorRoles, textStyles, theme } from '../../constants/theme';
import { useLinksOn } from '../../hooks/useLinksOn';
import { focusAccessibility } from '../../lib/a11yFocus';
import { clipDisplayName } from '../../lib/clipName';
import { clipFilesHere, clipPlaceOf, readThisHolderId, type ClipFilesHere } from '../../lib/clipWhere';
import {
  addEventLink,
  removeEventLink,
  undoRemoveEventLink,
  updateEventLink,
  type HeldEventLink,
} from '../../lib/eventLinks';
import { commitRoutine } from '../../lib/haptics';
import {
  ADD_ANOTHER_LABEL,
  ADDED_TOAST_HISTORY,
  CHOOSE_VIDEO_LABEL,
  CLIP_FAILED_LEAD,
  CLIP_STOP_LABEL,
  CLIP_SAVING_LINE,
  CLIP_TOO_LONG_LEAD,
  LOW_SPACE_LINE,
  PASTE_DOOR_SECOND_LABEL,
  addedDayLine,
  clipCaption,
  clipElsewhereTapLine,
  numberSameNames,
  LINKS_CAP_LINE,
  LINKS_SECTION_LABEL,
  LINKS_SHOWN_BEFORE_ALL,
  MEAL_QUIET_DOOR_LABEL,
  OPEN_FAILED_LINE,
  PASTE_DOOR_LABEL,
  RICH_LINK_CARD_ON,
  SAVED_OFFLINE_LINE,
  linkCardModel,
  linkMenuModel,
  mayAddMore,
  undoRowWords,
  type LinkCardModel,
  type MenuRow,
} from '../../lib/linkCards';
import { applyLinkRead, cachedThumbnailFor, dropCachedThumbnail, type LinkRead } from '../../lib/linkPreviewRun';
import { readLiveEventLinks, type LiveEventLink } from '../../lib/liveClips';
import {
  clipSpaceIsLow,
  discardRemovedPhoneClip,
  pickPhoneClip,
  PhoneClipError,
  removePhoneClip,
  restoreRemovedPhoneClip,
  savePhoneClip,
} from '../../lib/phoneClips';
import { useAuthStore } from '../../store/authStore';
import { ANONYMOUS_PET_NAME, resolveRecordPetName, usePetStore } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import { ClipPlayerSheet } from '../clips/ClipPlayerSheet';
import { SheetPresence } from '../motion/RisingSheet';
import { QuietBand } from '../ui/QuietBand';
import { SectionLabel } from '../ui/SectionLabel';
import { SkeletonRow } from '../ui/Skeleton';
import { ThemedText } from '../ui/ThemedText';
import { CopyingClipCard, FailedClipCard } from './ClipStateCards';
import { LinkCard } from './LinkCard';
import { AddLinkSheet, LinkMenuSheet, RenameLinkSheet } from './LinkSheets';

export interface LinksSectionProps {
  eventId: string;
  /** The log's note: the display name's second rung (§5.1). */
  note: string | null;
  /** A meal: the section starts as one quiet row (WBC-4). */
  meal: boolean;
  /**
   * The record, for the player's caption (§5.2): the RECORD's pet (C-9), History's name for
   * the log and when it happened. Absent, the caption names the log only.
   */
  record?: { petId: string; logName: string; occurredAt: string };
  /**
   * The record's reveal (CUL-3243, spec §2.3 GAP-3): brings a card, and the read and call line
   * above it, clear of the Snackbar's band. Each message this section raises waits for it, so
   * none can rise over a read, a band or the vet line. Required: a host that leaves it out does
   * not compile, rather than silently raising messages over its foot.
   */
  reveal: (node: HostInstance) => Promise<boolean>;
  /**
   * Subscribes to the record's content changing size (anything above the card growing, the hero
   * photo included) and returns the unsubscribe. While a message is up, each change re-reveals.
   */
  watchRecord: (onMoved: () => void) => () => void;
}

/** The flag gate. Off: nothing below it mounts, so nothing below it runs. */
export function LinksSlot(props: LinksSectionProps) {
  const on = useLinksOn();
  if (!on) return null;
  return <LinksSection {...props} />;
}

interface UndoEntry {
  removedId: string;
  createdAt: string;
  held: HeldEventLink;
  card: LinkCardModel;
}

type Ask =
  | { kind: 'add' }
  | { kind: 'menu'; id: string }
  | { kind: 'rename'; id: string }
  | { kind: 'copying' };

interface Copying {
  /** When the owner chose it: the card's day line. */
  startedAt: string;
}

interface Playing {
  uri: string;
  name: string;
  caption: { line1: string; line2: string };
}

/**
 * A copy still running for a log, kept outside the component: the owner may leave the record
 * mid-copy (R-f) and come back to a new instance, which must show the same card in place and
 * re-read when the copy settles, never offer the door again and invite a second copy.
 */
const copiesInFlight = new Map<string, CopyInFlight>();

/** `stopped` lives on the copy, not the screen, so a Stop from the record reopened mid-copy is heard. */
interface CopyInFlight {
  startedAt: string;
  settled: Promise<unknown>;
  stopped: boolean;
}

/** For tests: forget copies from an earlier render. */
export function __resetCopiesInFlightForTests(): void {
  copiesInFlight.clear();
}

/** The video door is offered on an iPhone only (team call on CUL-3223): its copy and C3 are iPhone's. */
const VIDEO_DOOR_ON = Platform.OS === 'ios';

type Slot = { kind: 'card'; item: LiveEventLink; card: LinkCardModel } | { kind: 'undo'; entry: UndoEntry };

/** The sheet's exit before the toast rises, so the root overlay never flashes behind it. */
const TOAST_AFTER_SHEET_MS = theme.durationSlow;

const ADD_FAILED_LINE = 'That link wasn’t saved. Try again.';
const REMOVE_FAILED_LINE = 'That link wasn’t removed. Try again.';
const UNDO_FAILED_LINE = 'That link didn’t come back. Try Undo again.';
const COPY_FAILED_LINE = 'Couldn’t copy that link.';
const LOAD_FAILED_LINE = 'Couldn’t load the videos and links on this log.';
const CLIP_REMOVE_FAILED_LINE = 'That video wasn’t removed. Try again.';
const CLIP_UNDO_FAILED_LINE = 'That video didn’t come back. Try Undo again.';

/** The failed card's lead for a refusal: the over-a-minute clip says so; everything else is one line. */
function failedLeadFor(e: unknown): string {
  return e instanceof PhoneClipError && e.reason === 'too_long' ? CLIP_TOO_LONG_LEAD : CLIP_FAILED_LEAD;
}
const COPIED_LINE = 'Link copied.';

/**
 * How long a message waits for its card to be drawn (an add's card lands with the re-read that
 * follows the write) before it rises anyway: a message is never dropped (CUL-3243).
 */
const CARD_WAIT_MS = 2000;

/** How many reveals may run before a message rises, so a record that keeps growing cannot hold it. */
const CHASE_ROUNDS_BEFORE_RISE = 4;

interface Chase {
  node: HostInstance;
  payload: { message: string } | null;
  /**
   * What the bar held when this message was scheduled. Until it rises, the bar still holding
   * that means its timer is pending; any other show replaces both (the store clears its timers).
   */
  before: unknown;
  /** The bar has shown this message: from then on only the bar says whether it is still up. */
  risen: boolean;
  dirty: boolean;
  running: Promise<void> | null;
  /** Its watch on the bar, until it rises; dropped on unmount too. */
  unsubscribe?: () => void;
}

function without(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  next.delete(id);
  return next;
}

export function LinksSection({ eventId, note, meal, record, reveal, watchRecord }: LinksSectionProps) {
  const [items, setItems] = useState<LiveEventLink[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [undos, setUndos] = useState<UndoEntry[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [doorsOpen, setDoorsOpen] = useState(!meal);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reading, setReading] = useState<ReadonlySet<string>>(new Set());
  const [developing, setDeveloping] = useState<ReadonlySet<string>>(new Set());
  const [offline, setOffline] = useState<ReadonlySet<string>>(new Set());
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  // Which of each phone clip's files this phone holds, by the clip's id (lib/clipWhere.ts).
  const [files, setFiles] = useState<Record<string, ClipFilesHere>>({});
  const [holderId, setHolderId] = useState<string | null>(null);
  const [anotherOpen, setAnotherOpen] = useState(false);
  const [copying, setCopying] = useState<Copying | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [lowSpace, setLowSpace] = useState(false);
  const choosing = useRef(false);
  // True from the pick until the save settles, Stop or not: the door stays away the whole time,
  // so a tap on it can never land on a copy still in flight.
  const [saving, setSaving] = useState(false);
  // Undo taps still writing: one write per removed item, and a lapse never discards their files.
  const undoing = useRef(new Set<string>());
  const mounted = useRef(true);
  const undosRef = useRef<UndoEntry[]>([]);
  undosRef.current = undos;
  const focusUndo = useRef<string | null>(null);
  // Counts every lapse, so a Remove that was still writing when the owner left the record
  // knows its Undo lapsed too and never brings back a stale row (BRK-6).
  const lapses = useRef(0);
  const undoNodes = useRef(new Map<string, HostInstance>());
  // CUL-3243: each drawn card's node, and the messages waiting for one to be drawn.
  const cardNodes = useRef(new Map<string, HostInstance>());
  const cardWaiters = useRef(new Map<string, Array<(n: HostInstance | null) => void>>());
  // The section's own node: what is revealed when a message's card is not drawn, so the read
  // and call line above the section are still brought clear (adversarial pass 1).
  const sectionNode = useRef<HostInstance | null>(null);
  // The chase (adversarial passes 1 and 2): from the first reveal until this section's message
  // has gone, anything in the record that grows (the read landing, its call answers, an intake
  // question, a hero photo resolving above the body) moves the card, and the card is revealed
  // again. One reveal runs at a time; a move during one marks the chase dirty and it runs once
  // more when that one finishes, so a move is never spent unseen. `payload` is null until the
  // message has been raised; until then the chase belongs to the message about to rise.
  const chase = useRef<Chase | null>(null);
  const sectionTop = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await readLiveEventLinks(eventId);
      if (!mounted.current) return;
      const clipFiles: Record<string, ClipFilesHere> = {};
      for (const r of rows) if (r.source === 'device') clipFiles[r.id] = clipFilesHere(r.id);
      setFiles(clipFiles);
      setItems(rows);
      setLoadFailed(false);
      if (RICH_LINK_CARD_ON) {
        setThumbs((prev) => {
          const next = { ...prev };
          for (const r of rows) {
            if (r.source === 'link' && r.preview_status === 'ok' && !(r.id in next)) next[r.id] = cachedThumbnailFor(r.id);
          }
          return next;
        });
      }
    } catch {
      if (mounted.current) setLoadFailed(true);
    }
  }, [eventId]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      // The owner left: a message still waiting for its card rises now, from wherever they are.
      chase.current?.unsubscribe?.();
      chase.current = null;
      const waiting = [...cardWaiters.current.values()].flat();
      cardWaiters.current.clear();
      for (const done of waiting) done(null);
    };
  }, [load]);

  function cardNode(id: string): Promise<HostInstance | null> {
    const drawn = cardNodes.current.get(id);
    if (drawn) return Promise.resolve(drawn);
    if (!mounted.current) return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const done = (n: HostInstance | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const rest = (cardWaiters.current.get(id) ?? []).filter((w) => w !== done);
        if (rest.length > 0) cardWaiters.current.set(id, rest);
        else cardWaiters.current.delete(id);
        resolve(n);
      };
      const timer = setTimeout(() => done(null), CARD_WAIT_MS);
      cardWaiters.current.set(id, [...(cardWaiters.current.get(id) ?? []), done]);
    });
  }

  function onCardNode(id: string, n: HostInstance | null) {
    if (!n) {
      cardNodes.current.delete(id);
      return;
    }
    cardNodes.current.set(id, n);
    const waiting = cardWaiters.current.get(id);
    if (waiting) for (const done of [...waiting]) done(n);
  }

  /**
   * Raise a message about one card only once that card, and the read and call line above it,
   * sit clear of the Snackbar's band (CUL-3243, spec §2.3 GAP-3). `floorMs` keeps a sheet's
   * exit ahead of the message, as before. The message is never dropped: a card that is not
   * drawn, a reveal that fails or an owner who has left raises it as it always rose.
   */
  async function sayAboutCard(id: string, message: string, floorMs = 0) {
    const started = Date.now();
    // A card not drawn in time still has the section above it to clear: reveal the section.
    const node = (await cardNode(id)) ?? (mounted.current ? sectionNode.current : null);
    let c: Chase | null = null;
    if (node && mounted.current) {
      // Armed before the first reveal, so a move while it runs is caught, not spent.
      c = { node, payload: null, before: null, risen: false, dirty: true, running: null };
      chase.current = c;
      await runChase(c, CHASE_ROUNDS_BEFORE_RISE);
    }
    const left = floorMs - (Date.now() - started);
    const payload = { message };
    if (c && chase.current === c && mounted.current) {
      const chased = c;
      chased.payload = payload;
      // No clock: a move in any instant before the bar's own timer fires finds the chase ours
      // (code review at 138b215, finding 2), and `risen` hands the question to the bar.
      chased.before = useSnackbarStore.getState().payload;
      const unsubscribe = useSnackbarStore.subscribe((st) => {
        if (st.payload === payload) chased.risen = true;
        if (chased.risen || chase.current !== chased || !mounted.current) unsubscribe();
      });
      chased.unsubscribe = unsubscribe;
      useSnackbarStore.getState().show(payload, left > 0 ? { delayMs: left } : undefined);
      // Still moving when the rounds ran out: keep chasing under the message.
      if (chased.dirty) void runChase(chased);
      return;
    }
    useSnackbarStore.getState().show(payload, left > 0 ? { delayMs: left } : undefined);
  }

  /** Reveal the chase's node until nothing has moved since the last reveal began. */
  function runChase(c: Chase, maxRounds = Number.POSITIVE_INFINITY): Promise<void> {
    if (c.running) return c.running;
    c.running = (async () => {
      let rounds = 0;
      let retried = false;
      while (c.dirty && rounds < maxRounds && mounted.current && chase.current === c && stillOurs(c)) {
        c.dirty = false;
        rounds += 1;
        try {
          // A reveal that falls short (the scroll's new room not yet laid out) runs once more,
          // once: a node that can never be wholly clear (taller than the room above the band)
          // must not keep the record scrolling.
          const clear = await reveal(c.node);
          if (clear) retried = false;
          else if (!retried && mounted.current) {
            retried = true;
            c.dirty = true;
          }
        } catch {
          // A reveal that could not measure moves nothing; the message still rises.
        }
      }
    })().finally(() => { c.running = null; });
    return c.running;
  }

  /**
   * Before its message rises the chase is ours; after, while the bar still shows that message.
   * A second message from this section replaces the chase: an ordinary show replaces the first
   * message in the bar, and either card's reveal keeps everything above the section clear.
   */
  function stillOurs(c: Chase): boolean {
    if (!c.payload) return true;
    const bar = useSnackbarStore.getState();
    if (bar.payload === c.payload) return bar.visible;
    // Not in the bar: ours only while it has yet to rise and nothing else has been shown.
    return !c.risen && bar.payload === c.before;
  }

  /** Something in the record moved: if this section's message is up or about to rise, chase. */
  function recordMoved() {
    const c = chase.current;
    if (!c || !mounted.current) return;
    if (!stillOurs(c)) {
      chase.current = null;
      return;
    }
    c.dirty = true;
    // Before the message rises, the chase in `sayAboutCard` sees the mark; after, run one.
    if (c.payload && !c.running) void runChase(c);
  }

  function onSectionLayout(y: number) {
    const moved = sectionTop.current !== null && sectionTop.current !== y;
    sectionTop.current = y;
    if (moved) recordMoved();
  }

  // The record's own word that its content changed size, which also sees growth outside the
  // section's parent (a hero photo resolving above the body; adversarial pass 2).
  const recordMovedRef = useRef(recordMoved);
  recordMovedRef.current = recordMoved;
  useEffect(() => watchRecord(() => recordMovedRef.current()), [watchRecord]);

  // This install's holder id, read once and never made here: it tells a clip this phone held
  // (and lost) from another phone's (C1, C7). Free space for the video door's one line (R-g).
  useEffect(() => {
    let live = true;
    void readThisHolderId().then((id) => { if (live) setHolderId(id); });
    if (VIDEO_DOOR_ON) setLowSpace(clipSpaceIsLow());
    return () => { live = false; };
  }, []);

  // A copy this log began before the owner left and came back: the card in place until it settles.
  useEffect(() => {
    const running = copiesInFlight.get(eventId);
    if (!running || choosing.current) return;
    let live = true;
    setSaving(true);
    setCopying({ startedAt: running.startedAt });
    void running.settled.finally(() => {
      if (!live) return;
      setSaving(false);
      setCopying(null);
      void load();
    });
    return () => { live = false; };
  }, [eventId, load]);

  // The Undo lapses when the owner leaves the record (blur or unmount) or the app goes to the
  // background. A lapsed link's cached thumbnail goes with it; a phone clip's file is PR-13's.
  const lapseUndos = useCallback(() => {
    lapses.current += 1;
    const lapsing = undosRef.current;
    if (lapsing.length === 0) return;
    for (const u of lapsing) {
      // A phone clip's file goes when its Undo lapses, not at the tap (§7.3). One whose Undo is
      // already writing is the restore's to settle: discarding under it would lose the clip.
      if (undoing.current.has(u.removedId)) continue;
      if (u.held.source === 'device') discardRemovedPhoneClip(u.removedId, u.held);
      else dropCachedThumbnail(u.removedId);
    }
    undosRef.current = [];
    if (mounted.current) setUndos([]);
  }, []);

  useFocusEffect(useCallback(() => () => lapseUndos(), [lapseUndos]));
  useEffect(() => () => lapseUndos(), [lapseUndos]);

  const hasUndos = undos.length > 0;
  useEffect(() => {
    // Listen only while an Undo is held: no listener exists otherwise.
    if (!hasUndos) return;
    const sub = AppState.addEventListener('change', (s) => { if (s === 'background') lapseUndos(); });
    return () => sub.remove();
  }, [hasUndos, lapseUndos]);

  // Focus lands on the Undo row the moment it is drawn (§5.2).
  useEffect(() => {
    const id = focusUndo.current;
    if (!id) return;
    const node = undoNodes.current.get(id);
    if (node) {
      focusUndo.current = null;
      focusAccessibility(node);
    }
  }, [undos]);

  const liveCount = items?.length ?? 0;
  const now = new Date();
  const models = numberSameNames((items ?? []).map((item) => linkCardModel(
    item,
    note,
    now,
    item.source === 'device' ? clipPlaceOf(item, files[item.id] ?? { video: null, thumb: null }, holderId) : undefined,
  )));
  const cards = (items ?? []).map((item, i) => ({ item, card: models[i] }));
  const cardById = new Map(cards.map((c) => [c.card.id, c]));
  const pets = usePetStore((st) => st.pets);

  /** True when the row landed. The sheet stays up, holding the paste, until it has. */
  async function handleAdd(address: string, read: LinkRead): Promise<boolean> {
    let id: string;
    try {
      id = await addEventLink({ eventId, address });
    } catch {
      Alert.alert(ADD_FAILED_LINE);
      return false;
    }
    if (mounted.current) setAsk(null);
    commitRoutine();
    void sayAboutCard(id, ADDED_TOAST_HISTORY, TOAST_AFTER_SHEET_MS);
    // The read's answer is written whether or not the owner is still here: the row must not
    // stay `pending` because the record was left (applyLinkRead needs no component).
    const applying = applyLinkRead(id, read, { thumbnail: RICH_LINK_CARD_ON });
    if (mounted.current) {
      // A card added past the fold opens the list, so it never lands hidden behind All N.
      setExpanded(true);
      setReading((s) => new Set(s).add(id));
      setDeveloping((s) => new Set(s).add(id));
      void load();
    }
    void (async () => {
      try {
        const applied = await applying;
        if (!mounted.current || !applied) return;
        if (applied.offline) setOffline((s) => new Set(s).add(id));
        if (applied.thumbUri) setThumbs((t) => ({ ...t, [id]: applied.thumbUri }));
      } catch {
        // The row is saved; a preview that could not be written leaves the host card (criterion 3).
      } finally {
        if (mounted.current) {
          setReading((s) => without(s, id));
          void load();
        }
      }
    })();
    return true;
  }

  async function handleRemove(entry: { item: LiveEventLink; card: LinkCardModel }) {
    const lapsesAtTap = lapses.current;
    const isClip = entry.item.source === 'device';
    let held: HeldEventLink | null;
    try {
      held = isClip ? await removePhoneClip(entry.card.id) : await removeEventLink(entry.card.id);
    } catch {
      Alert.alert(isClip ? CLIP_REMOVE_FAILED_LINE : REMOVE_FAILED_LINE);
      return;
    }
    if (held && lapses.current === lapsesAtTap && mounted.current) {
      const undo: UndoEntry = { removedId: entry.card.id, createdAt: entry.item.created_at, held, card: entry.card };
      focusUndo.current = entry.card.id;
      undosRef.current = [...undosRef.current, undo];
      setUndos(undosRef.current);
    } else if (held) {
      // The owner left while it was removed: its Undo has already lapsed.
      if (held.source === 'device') discardRemovedPhoneClip(entry.card.id, held);
      else dropCachedThumbnail(entry.card.id);
    }
    if (mounted.current) await load();
  }

  async function handleUndo(entry: UndoEntry) {
    // One write per removed item: a second tap while the first is writing does nothing.
    if (undoing.current.has(entry.removedId)) return;
    // The cap holds on the way back too (§2.1): an item added after the remove may have
    // filled the log.
    if (!mayAddMore(liveCount)) {
      Alert.alert(LINKS_CAP_LINE);
      return;
    }
    const isClip = entry.held.source === 'device';
    undoing.current.add(entry.removedId);
    try {
      if (isClip) await restoreRemovedPhoneClip(entry.removedId, entry.held);
      else await undoRemoveEventLink(entry.held);
    } catch {
      // A link's row stays, still holding the link: the owner can try again. A clip's failed
      // Undo is settled by PR-13 (its file goes only when no row came back), so its Undo row
      // goes and the section re-reads whatever did land.
      Alert.alert(isClip ? CLIP_UNDO_FAILED_LINE : UNDO_FAILED_LINE);
      if (isClip) {
        undosRef.current = undosRef.current.filter((x) => x.removedId !== entry.removedId);
        if (mounted.current) {
          setUndos(undosRef.current);
          void load();
        }
      }
      return;
    } finally {
      undoing.current.delete(entry.removedId);
    }
    if (!isClip) dropCachedThumbnail(entry.removedId);
    undosRef.current = undosRef.current.filter((x) => x.removedId !== entry.removedId);
    if (!mounted.current) return;
    setUndos(undosRef.current);
    await load();
  }

  async function handleRename(id: string, label: string | null) {
    setAsk(null);
    try {
      await updateEventLink(id, { label });
    } catch {
      Alert.alert('That name wasn’t saved. Try again.');
    }
    await load();
  }

  function play(entry: { item: LiveEventLink; card: LinkCardModel }) {
    const uri = files[entry.card.id]?.video;
    if (!uri) return;
    const petName = record ? resolveRecordPetName(pets, record.petId) : null;
    setPlaying({
      uri,
      name: entry.card.name,
      caption: clipCaption({
        petName: petName === ANONYMOUS_PET_NAME ? null : petName,
        logName: record?.logName ?? 'Log',
        occurredAt: record?.occurredAt ?? '',
        name: entry.card.name,
        createdAt: entry.item.created_at,
      }),
    });
  }

  function open(card: LinkCardModel) {
    const entry = cardById.get(card.id);
    if (card.kind === 'clip_here' && entry) {
      play(entry);
      return;
    }
    if (card.kind === 'clip_elsewhere') {
      // A marker plays nothing here: a tap says where it is, in one line (T-11).
      void sayAboutCard(card.id, clipElsewhereTapLine(card.whereLine));
      return;
    }
    if (card.kind !== 'link' || !card.address) {
      setAsk({ kind: 'menu', id: card.id });
      return;
    }
    Linking.openURL(card.address).catch(() => Alert.alert(OPEN_FAILED_LINE));
  }

  /** *Choose a video*: the picker, the copy with the card in place, then the card (§3.1). */
  async function handleChoose() {
    if (choosing.current) return;
    choosing.current = true;
    setFailed(null);
    setAnotherOpen(false);
    try {
      let picked;
      try {
        picked = await pickPhoneClip();
      } catch (e) {
        if (mounted.current) setFailed(failedLeadFor(e));
        return;
      }
      if (!picked) return;
      const userId = useAuthStore.getState().session?.user?.id;
      if (!userId) {
        if (mounted.current) setFailed(CLIP_FAILED_LEAD);
        return;
      }
      if (mounted.current) {
        setSaving(true);
        setCopying({ startedAt: new Date().toISOString() });
      }
      let id: string;
      const save = savePhoneClip({ eventId, userId, clip: picked });
      const settled = save.then(() => undefined, () => undefined);
      // Stop on the copying card: the copy cannot be cut mid-file, so the clip goes the moment it lands.
      const copy: CopyInFlight = { startedAt: new Date().toISOString(), settled, stopped: false };
      copiesInFlight.set(eventId, copy);
      void settled.then(() => { if (copiesInFlight.get(eventId) === copy) copiesInFlight.delete(eventId); });
      try {
        id = await save;
      } catch (e) {
        if (mounted.current) {
          setCopying(null);
          // The owner already said Stop: a copy that then failed needs no line of its own.
          if (!copy.stopped) setFailed(failedLeadFor(e));
        }
        return;
      }
      if (copy.stopped) {
        // Stopped while copying: it never becomes a card, so it gets no Undo row either.
        try {
          const held = await removePhoneClip(id);
          discardRemovedPhoneClip(id, held ?? undefined);
        } catch {
          if (mounted.current) Alert.alert(CLIP_REMOVE_FAILED_LINE);
        }
        if (mounted.current) {
          setCopying(null);
          void load();
        }
        return;
      }
      // The tick is the card landing under the owner's thumb (§5.3), so it fires only while the
      // record is on screen; the toast still says where the clip will be from wherever they are.
      if (mounted.current) commitRoutine();
      void sayAboutCard(id, ADDED_TOAST_HISTORY);
      if (mounted.current) {
        setCopying(null);
        setExpanded(true);
        setDeveloping((st) => new Set(st).add(id));
        void load();
      }
    } finally {
      choosing.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function stopCopy() {
    const copy = copiesInFlight.get(eventId);
    if (copy) copy.stopped = true;
    setAsk(null);
    setCopying(null);
  }

  function act(id: string, key: MenuRow['key']) {
    const entry = cardById.get(id);
    setAsk(key === 'rename' ? { kind: 'rename', id } : null);
    if (!entry) return;
    if (key === 'play') play(entry);
    else if (key === 'open') open(entry.card);
    else if (key === 'copy' && entry.card.address) {
      Clipboard.setStringAsync(entry.card.address)
        .then(() => { void sayAboutCard(id, COPIED_LINE, TOAST_AFTER_SHEET_MS); })
        .catch(() => Alert.alert(COPY_FAILED_LINE));
    } else if (key === 'remove') void handleRemove(entry);
  }

  const removing = new Set(undos.map((u) => u.removedId));
  const slots: Slot[] = [
    // A removed card's slot is its Undo row, never both, even for the frame before the re-read.
    ...cards.filter((c) => !removing.has(c.card.id)).map((c): Slot => ({ kind: 'card', ...c })),
    ...undos.map((entry): Slot => ({ kind: 'undo', entry })),
  ].sort((a, b) => {
    const at = a.kind === 'card' ? a.item.created_at : a.entry.createdAt;
    const bt = b.kind === 'card' ? b.item.created_at : b.entry.createdAt;
    return Date.parse(at) - Date.parse(bt);
  });
  // The fold counts items, as All N does; an Undo row is shown wherever it falls.
  const folded = !expanded && liveCount > LINKS_SHOWN_BEFORE_ALL;
  const shown = folded ? slots.slice(0, LINKS_SHOWN_BEFORE_ALL) : slots;

  const liveAddresses = (items ?? []).filter((i) => i.source === 'link' && i.url).map((i) => i.url as string);
  const askedEntry = ask && (ask.kind === 'menu' || ask.kind === 'rename') ? cardById.get(ask.id) : undefined;

  function renderDoors() {
    if (!VIDEO_DOOR_ON) {
      return (
        <Pressable style={styles.door} onPress={() => setAsk({ kind: 'add' })} accessibilityRole="button" testID="links-paste-door">
          <ThemedText style={styles.doorText}>{PASTE_DOOR_LABEL}</ThemedText>
        </Pressable>
      );
    }
    return (
      <View testID="links-doors">
        {lowSpace ? (
          // R-g: no control exists for a video here, so no `disabled` claim (C-7): one sentence.
          <View style={styles.videoDoorOff} accessible testID="links-low-space">
            <ThemedText style={styles.videoDoorOffText}>{CHOOSE_VIDEO_LABEL}</ThemedText>
            <ThemedText style={styles.quietText}>{LOW_SPACE_LINE}</ThemedText>
          </View>
        ) : (
          <Pressable
            style={styles.videoDoor}
            onPress={() => { void handleChoose(); }}
            accessibilityRole="button"
            testID="links-video-door"
          >
            <ThemedText style={styles.doorText}>{CHOOSE_VIDEO_LABEL}</ThemedText>
          </Pressable>
        )}
        <Pressable style={styles.door} onPress={() => setAsk({ kind: 'add' })} accessibilityRole="button" testID="links-paste-door">
          <ThemedText style={lowSpace ? styles.doorText : styles.quietDoorText}>
            {lowSpace ? PASTE_DOOR_LABEL : PASTE_DOOR_SECOND_LABEL}
          </ThemedText>
        </Pressable>
      </View>
    );
  }

  function renderDoor() {
    if (items === null) return null;
    // One copy at a time: the door returns once the save has settled, Stop or not.
    if (copying || saving) return null;
    if (!mayAddMore(liveCount)) {
      return <ThemedText style={styles.capLine} testID="links-cap">{LINKS_CAP_LINE}</ThemedText>;
    }
    if (slots.length > 0 || failed) {
      if (anotherOpen) return renderDoors();
      return (
        <Pressable
          style={styles.door}
          onPress={() => (VIDEO_DOOR_ON ? setAnotherOpen(true) : setAsk({ kind: 'add' }))}
          accessibilityRole="button"
          testID="links-add-another"
        >
          <ThemedText style={styles.doorText}>{`+ ${ADD_ANOTHER_LABEL}`}</ThemedText>
        </Pressable>
      );
    }
    if (!doorsOpen) {
      return (
        <Pressable style={styles.door} onPress={() => setDoorsOpen(true)} accessibilityRole="button" testID="links-meal-door">
          <ThemedText style={styles.quietDoorText}>{MEAL_QUIET_DOOR_LABEL}</ThemedText>
        </Pressable>
      );
    }
    return renderDoors();
  }

  const copyingName = clipDisplayName({ source: 'device', label: null, note, title: null, address: null, kind: 'video' }).text;

  return (
    <View
      style={styles.section}
      testID="links-section"
      collapsable={false}
      ref={(n) => { sectionNode.current = n; }}
      onLayout={(e) => onSectionLayout(e.nativeEvent.layout.y)}
    >
      <SectionLabel label={LINKS_SECTION_LABEL} header style={styles.label} />
      {items === null && !loadFailed ? <SkeletonRow /> : null}
      {loadFailed ? (
        <QuietBand grouped={false} testID="links-load-failed">
          <ThemedText style={styles.quietText}>{LOAD_FAILED_LINE}</ThemedText>
          <Pressable style={styles.door} onPress={() => { void load(); }} accessibilityRole="button">
            <ThemedText style={styles.doorText}>Try again</ThemedText>
          </Pressable>
        </QuietBand>
      ) : null}
      {shown.map((slot) => {
        if (slot.kind === 'undo') {
          const words = undoRowWords(slot.entry.card);
          return (
            <View
              key={`undo-${slot.entry.removedId}`}
              style={styles.undo}
              testID={`links-undo-${slot.entry.removedId}`}
            >
              <View
                style={styles.undoWords}
                accessible
                ref={(n) => {
                  if (n) undoNodes.current.set(slot.entry.removedId, n);
                  else undoNodes.current.delete(slot.entry.removedId);
                }}
              >
                <ThemedText style={styles.undoLead}>{words.lead}</ThemedText>
                {words.detail ? <ThemedText style={styles.quietText}>{words.detail}</ThemedText> : null}
              </View>
              <Pressable
                style={styles.undoButton}
                onPress={() => { void handleUndo(slot.entry); }}
                accessibilityRole="button"
                accessibilityLabel={`Undo. ${words.lead}`}
                testID={`links-undo-button-${slot.entry.removedId}`}
              >
                <ThemedText style={styles.doorText}>Undo</ThemedText>
              </Pressable>
            </View>
          );
        }
        const { card } = slot;
        return (
          <View key={card.id} collapsable={false} ref={(n) => onCardNode(card.id, n)} testID={`links-card-${card.id}`}>
            {offline.has(card.id) ? (
              <QuietBand style={styles.offline} testID={`links-offline-${card.id}`}>
                <ThemedText style={styles.quietText}>{SAVED_OFFLINE_LINE}</ThemedText>
              </QuietBand>
            ) : null}
            <LinkCard
              card={card}
              thumbUri={
                card.kind === 'clip_here'
                  ? (files[card.id]?.thumb ?? null)
                  : card.kind === 'link' && RICH_LINK_CARD_ON ? (thumbs[card.id] ?? null) : null
              }
              develop={developing.has(card.id)}
              reading={reading.has(card.id)}
              menuRows={linkMenuModel(card).rows}
              onPress={() => open(card)}
              onMenu={() => setAsk({ kind: 'menu', id: card.id })}
              onMenuAction={(key) => act(card.id, key)}
              onNameIt={() => setAsk({ kind: 'rename', id: card.id })}
            />
          </View>
        );
      })}
      {copying ? (
        <CopyingClipCard
          name={copyingName}
          addedLine={addedDayLine(copying.startedAt)}
          onMenu={() => setAsk({ kind: 'copying' })}
        />
      ) : null}
      {failed ? (
        <FailedClipCard
          lead={failed}
          onChooseAgain={() => { void handleChoose(); }}
          onRemove={() => setFailed(null)}
        />
      ) : null}
      {folded ? (
        <Pressable style={styles.door} onPress={() => setExpanded(true)} accessibilityRole="button" testID="links-all">
          <ThemedText style={styles.doorText}>{`All ${liveCount}`}</ThemedText>
        </Pressable>
      ) : null}
      {renderDoor()}

      <SheetPresence>
        {ask?.kind === 'add' ? (
          <AddLinkSheet
            key="add"
            liveAddresses={liveAddresses}
            note={note}
            onCancel={() => setAsk(null)}
            onAdd={handleAdd}
          />
        ) : ask?.kind === 'menu' && askedEntry ? (
          <LinkMenuSheet
            key={`menu-${ask.id}`}
            menu={linkMenuModel(askedEntry.card)}
            onCancel={() => setAsk(null)}
            onAction={(key) => act(ask.id, key)}
          />
        ) : ask?.kind === 'copying' && copying ? (
          <LinkMenuSheet
            key="copying"
            menu={{
              title: copyingName,
              subtitle: CLIP_SAVING_LINE,
              address: null,
              message: 'Stop leaves it off this log. Your Photos are untouched.',
              rows: [{ key: 'stop', label: CLIP_STOP_LABEL, destructive: true }],
            }}
            onCancel={() => setAsk(null)}
            onAction={(key) => { if (key === 'stop') stopCopy(); }}
          />
        ) : ask?.kind === 'rename' && askedEntry ? (
          <RenameLinkSheet
            key={`rename-${ask.id}`}
            hostName={askedEntry.card.hostName}
            named={askedEntry.card.named}
            onCancel={() => setAsk(null)}
            onSave={(label) => { void handleRename(ask.id, label); }}
          />
        ) : null}
      </SheetPresence>
      {playing ? (
        <ClipPlayerSheet uri={playing.uri} name={playing.name} caption={playing.caption} onClose={() => setPlaying(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: theme.space3,
  },
  label: {
    marginBottom: theme.space1,
  },
  door: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  doorText: {
    ...textStyles.bodyStrong,
    color: colorRoles.action.onLight,
  },
  quietDoorText: {
    ...textStyles.body,
    color: theme.colorTextSecondary,
  },
  videoDoor: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colorBorderStrong,
    borderRadius: theme.radiusMedium,
    paddingHorizontal: theme.space2,
    marginBottom: theme.space0_5,
  },
  videoDoorOff: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    paddingHorizontal: theme.space2,
    paddingVertical: theme.space1_5,
    marginBottom: theme.space0_5,
  },
  videoDoorOffText: {
    ...textStyles.bodyStrong,
    color: theme.colorTextTertiary,
  },
  capLine: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
    marginTop: theme.space1,
  },
  quietText: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
  },
  offline: {
    marginBottom: theme.space1,
  },
  undo: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colorBorderStrong,
    borderRadius: theme.radiusMedium,
    backgroundColor: theme.colorSurfaceSubtle,
    paddingLeft: theme.space2,
    marginBottom: theme.space1,
  },
  undoWords: {
    flex: 1,
    paddingVertical: theme.space1_5,
  },
  undoLead: {
    ...textStyles.bodyStrong,
    color: theme.colorTextPrimary,
  },
  undoButton: {
    minWidth: theme.hitTarget + theme.space2,
    minHeight: theme.hitTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space2,
  },
});
