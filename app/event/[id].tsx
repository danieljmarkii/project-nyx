import { useState, useCallback, useEffect, useRef } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { frameAbove, isWhollyInView, revealFrameFor, scrollDeltaToReveal, snackbarBandInset } from '../../lib/revealInScroll';
import { useSnackbarStore } from '../../store/snackbarStore';
import { useMomentStore } from '../../store/momentStore';
import { useKeepMissNoticeStore } from '../../store/keepMissNoticeStore';
import { measureNodeInWindow } from '../../lib/measureNode';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { type ViewInstance, type ScrollViewInstance, View, StyleSheet, TouchableOpacity, ScrollView, Image, Alert, PixelRatio } from 'react-native';
import { useTransientSeat } from '../../components/ui/transientSeat';
import { TAB_HEIGHT } from '../../components/nav/NyxTabBar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { ChevronRight, Camera } from 'lucide-react-native';
import { Tick } from '../../components/surfaces/waits/Tick';
import { EventSilhouette } from '../../components/surfaces/waits/EventSilhouette';
import * as ImagePicker from 'expo-image-picker';
import { colorRoles, textStyles, theme } from '../../constants/theme';
import { EVENT_TYPES, EventTypeKey } from '../../constants/eventTypes';
import {
  getDb,
  getEventById,
  getEventAttachment,
  getEventAttachments,
  getEventSource,
  getMealForEvent,
  getDoseForEvent,
  getDoubleDoseFlag,
  TimelineRow,
} from '../../lib/db';
import { triggerSignalRegenDebounced } from '../../lib/signal';
import { uploadPhoto, getSignedUrl, compressForUpload, persistCapture, MAX_EDGE_PX } from '../../lib/storage';
import { detachEventAttachment, detachOtherEventAttachments } from '../../lib/attachments';
import { countSavedReportsWithPhoto, savedReportsLine } from '../../lib/savedReportsWithPhoto';
import { resolveEventPhotoDisplay, addPhotoHeroCopy, EVENT_HERO_HEIGHT, eventHeroHeightFor } from '../../lib/eventPhoto';
import { useColumnWidth, useLayoutClass, useWindowFrame } from '../../hooks/useLayoutClass';
import { localFileExists } from '../../lib/localFile';
import { foodFormatTag } from '../../lib/food';
import { kgToLbs } from '../../lib/weight';
import { supabase } from '../../lib/supabase';
import { rateDoseAdherence, recordDoseHowGiven } from '../../lib/medicationDose';
import { rateMealIntake } from '../../lib/meals';
import { reverseLoggedEvent } from '../../lib/undoLog';
import { removeConfirmCopy, type RemovableLinkCounts } from '../../lib/completionCard';
import { readRemovableLinkCounts } from '../../lib/removeLinkCounts';
import { triggerVomitAnalysis, triggerStoolAnalysis, claimAnalysisChain, awaitAnalysisChain } from '../../lib/analysis';
import { useEventStore } from '../../store/eventStore';
import { usePetStore, resolveRecordPetName } from '../../store/petStore';
import { describeLook, isLookRow } from '../../lib/lookDisplay';
import { LookRecordSection } from '../../components/event/LookRecordSection';
import { bowlFoodType, loadMealBowls, type AppBowl } from '../../lib/mealBowls';
import { TrialHeadsUpLine } from '../../components/event/TrialHeadsUpLine';
import { bowlDetailLine } from '../../lib/mixDetail';
import { uuid, formatExifAttribution, describeOccurredAt } from '../../lib/utils';
import { IntakeChipRow, IntakeRating } from '../../components/log/IntakeChipRow';
import { AdherenceChipRow, DoseAdherence } from '../../components/log/AdherenceChipRow';
import { VehicleChipRow } from '../../components/log/VehicleChipRow';
import {
  doubleDoseNote, DoubleDoseResult, asDoseVehicle,
  isComboDoseInDoubt, isAnyPairedDoseInDoubt, doseInDoubtNote, DOSE_IN_DOUBT_TAG,
  pairedVehicleLinkLabel, pairedDoseLinkLabel, type DoseVehicle,
} from '../../lib/medications';
import { VomitAnalysisSection } from '../../components/event/VomitAnalysisSection';
import { StoolAnalysisSection } from '../../components/event/StoolAnalysisSection';
import { CallAnswers } from '../../components/event/CallAnswers';
import { IntakeQuestion } from '../../components/event/IntakeQuestion';
import { destructiveConfirm } from '../../lib/haptics';
import { Badge, EmptyState, Header, PhotoViewer, SectionLabel } from '../../components/ui';
import { ThemedText } from '../../components/ui/ThemedText';
import { AroundIt } from '../../components/record/AroundIt';
import { EntryPager, pagerPins } from '../../components/record/EntryPager';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { LinksSlot } from '../../components/links/LinksSection';
import { visitClipLogName } from '../../lib/visitClips';
import { showsLinksSection } from '../../lib/linkCards';
import { isStoolEvent, hasPerIncidentRead } from '../../constants/eventTypes';

const HERO_HEIGHT = EVENT_HERO_HEIGHT;
const SIGNED_URL_TTL_SEC = 60 * 60;
// The hero and the full-screen viewer render the SAME resolved URI, so serving a
// screen-sized transform (imgproxy — Pro) instead of the multi-MB original means
// the hero downloads a ~few-hundred-KB image and the tap reuses that cache — the
// full-screen open is instant (was 5–10s on legacy uncompressed photos, B-207).
// 1600px longest edge matches the app's own client-compression bar and stays
// sharp for a contain fit on any phone.
const EVENT_PHOTO_TRANSFORM = { width: MAX_EDGE_PX, height: MAX_EDGE_PX, resize: 'contain' as const };

interface Attachment {
  id: string;
  local_uri: string;
  storage_path: string;
}

function formatRelative(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.round(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 7) return `${diffDay} day${diffDay === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// The record block's date and the lightbox caption's (§5.4, and P2 of the event detail
// round, CUL-1912): the weekday is what a vet asks for first ("when was this?"), so the
// month abbreviates rather than the weekday, and the date shares one line with the time.
function formatCaptionDate(iso: string): string {
  return new Date(iso).toLocaleDateString([], {
    weekday: 'long', month: 'short', day: 'numeric',
  });
}

// The caption's third token. Only the two confidences the record actually STORES speak;
// a window's time already says "found"/"between", and an unclassified legacy row says
// nothing rather than inheriting "witnessed" it never claimed (C-10).
function confidenceWord(confidence: string | null | undefined): string | null {
  if (confidence === 'witnessed') return 'witnessed';
  if (confidence === 'estimated') return 'estimated';
  return null;
}

// P2's "how long ago". Past a week `formatRelative` falls back to a date, which the line
// above already prints, so the clause drops rather than say the date twice.
function relativeAgo(iso: string): string | null {
  const rel = formatRelative(iso);
  return /ago$|^just now$/.test(rel) ? rel : null;
}

// P2's second line names how the time was known. A found or estimated time says it was not
// witnessed, plainly (B-010: the report never presents a found time as an exact one); the
// window itself prints on the line above through `describeOccurredAt`. A legacy row with
// no confidence says nothing rather than claim "witnessed" (C-10).
function timeHowKnown(tag: string | null, confidence: string | null | undefined): string | null {
  if (tag === 'estimated') return 'estimated, not witnessed';
  if (tag === 'approximate') return 'found, not witnessed';
  return confidenceWord(confidence);
}

// P1's Remove row names what it removes, in the confirm's own noun.
function removeRowLabel(record: TimelineRow, typeLabel: string): string {
  return isLookRow(record) ? 'Remove what you noticed' : `Remove this ${typeLabel.toLowerCase()}`;
}

// B-156 PR B4 — the combo cross-link on the detail screen, the larger sibling of
// EventRow's ComboCrossLink. A combo is two independent, cross-linked events (the G2
// model — never merged): each one's detail screen shows a tappable link to the other so
// the "one act" stays legible exactly where the owner lands to edit it. Renders nothing
// when there is nothing to point at (a null label OR no target) — which is how the
// soft-delete drop works: removing the other side nulls the label/target and the link
// vanishes, never dangling at an event gone from History.
//
// CUL-382 — `inDoubt` adds the History row's calm "Unconfirmed" pill, so a meal whose
// dose may never have gone down says so where the owner reviews the meal, not only on
// the dose's own screen. The pill is part of the link's spoken label too: the label
// replaces the children for a screen reader, so a pill left out of it is unheard.
function ComboLinkRow({
  label,
  targetEventId,
  inDoubt = false,
}: {
  label: string | null;
  targetEventId: string | null | undefined;
  inDoubt?: boolean;
}) {
  if (!label || !targetEventId) return null;
  return (
    <TouchableOpacity
      style={styles.comboLink}
      onPress={() => router.push({ pathname: '/event/[id]', params: { id: targetEventId } })}
      activeOpacity={0.7}
      accessibilityRole="link"
      accessibilityLabel={inDoubt ? `${label}, ${DOSE_IN_DOUBT_TAG}` : label}
    >
      <ThemedText style={styles.comboLinkText} numberOfLines={1}>{label}</ThemedText>
      {inDoubt ? (
        <View style={styles.inDoubtTag}>
          <Badge label={DOSE_IN_DOUBT_TAG} variant="symptom" />
        </View>
      ) : null}
      <ChevronRight size={16} color={colorRoles.action.onLight} strokeWidth={2} />
    </TouchableOpacity>
  );
}

// CUL-2088 — the room left under the trial heads-up line when it is scrolled into view,
// and how long a scroll takes to settle before the line is measured again.
const REVEAL_MARGIN = theme.space2;
const REVEAL_SETTLE_MS = 400;
// P1's header Edit grows with Dynamic Type only this far (CUL-1912): the header's side slot is
// a fixed width, and an uncapped word runs into the title at AX5.
const HEADER_ACTION_MAX_SCALE = 1.5;

export default function EventDetailScreen() {
  const { id, view } = useLocalSearchParams<{ id: string; view?: string | string[] }>();
  const windowHeight = useWindowFrame().height;
  // Record (CUL-3332): Earlier / Later and Around it. Off, neither is mounted and neither reads.
  const recordOn = useAllowlistFlag('record');
  // A rating or a dose's state saved here: Around it reads again.
  const [saves, setSaves] = useState(0);
  // The pager's bar, under the scroll frame. The Snackbar's band is measured from the window's
  // foot, so the part of it over the bar is not over the frame. Counted only while the bar is
  // pinned there: a height kept after it went would leave a heads-up under a message, spent.
  const [pagerHeight, setPagerHeight] = useState(0);
  const pagerPinned = recordOn && pagerPins(windowHeight, PixelRatio.getFontScale());
  const { removeFromToday } = useEventStore();
  const { pets } = usePetStore();
  // The hero keeps the phone's crop at regular (CUL-2238); exactly HERO_HEIGHT on a phone.
  const heroHeight = eventHeroHeightFor(useLayoutClass().width, useColumnWidth(), windowHeight);
  const heroStyle = heroHeight === HERO_HEIGHT ? styles.hero : [styles.hero, { height: heroHeight }];

  const [event, setEvent] = useState<TimelineRow | null>(null);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  // PR-23b (CUL-2454): how many saved reports still hold this photo, read when it is on screen so
  // the remove confirm opens at once. Null until answered or when the read fails: the confirm then
  // says what it always said, and the delete is the same either way (sent copies stay frozen).
  const [savedCopiesWithPhoto, setSavedCopiesWithPhoto] = useState<number | null>(null);
  const attachmentId = attachment?.id ?? null;
  const attachmentPath = attachment?.storage_path ?? null;
  const eventPetId = event?.pet_id ?? null;
  useEffect(() => {
    setSavedCopiesWithPhoto(null);
    if (!attachmentId || !eventPetId) return undefined;
    let cancelled = false;
    countSavedReportsWithPhoto(eventPetId, { id: attachmentId, storage_path: attachmentPath }).then((n) => {
      if (!cancelled) setSavedCopiesWithPhoto(n);
    });
    return () => {
      cancelled = true;
    };
  }, [attachmentId, attachmentPath, eventPetId]);
  // The id `loadAll` last ran for, so a refocus can be told from a navigation (CUL-302).
  const loadedEventIdRef = useRef<string | null>(null);
  // The storage_path the signed URLs in state are a handle ON. Holding a URL across a
  // refocus is only sound while the photo behind it is the same photo (CUL-302 review).
  const signedForPathRef = useRef<string | null>(null);
  // True while Remove is asking the record for a photo, before its confirm is up (CUL-1125
  // review): a second tap in that gap would raise a second confirm, and two confirmed
  // Removes would pop the stack twice.
  const removeAskingRef = useRef(false);
  const [remoteUrl, setRemoteUrl] = useState<string | null>(null);
  // Raw (non-transformed) signed URL, resolved in parallel as a fallback for when
  // the transformed URL can't load (image transformations unavailable). B-207.
  const [remoteUrlFull, setRemoteUrlFull] = useState<string | null>(null);
  const [transformFailed, setTransformFailed] = useState(false);
  const [occurredAtSource, setOccurredAtSource] = useState<'manual' | 'exif' | 'now'>('manual');
  const [foodLabel, setFoodLabel] = useState<
    { brand: string | null; product: string | null; format: string | null } | null
  >(null);
  // B-325 — the food's usage class (meal | treat | other). Gates the retroactive
  // "add a med given with this" entry to real vehicles (meal/treat), mirroring the
  // completion card's own showIntake gate; 'other'/unclassified foods never show it.
  const [foodType, setFoodType] = useState<string | null>(null);
  // Mixed meals row 5 — the meal's bowl when it is a mix (null for a plain meal).
  const [bowl, setBowl] = useState<AppBowl | null>(null);
  // CUL-2088 — the foods this meal holds, from this load's own read (null until it answers),
  // so a trial heads-up waiting for this screen is shown only for a food still in the meal.
  const [mealFoodIds, setMealFoodIds] = useState<string[] | null>(null);
  // CUL-2088 — the scroll the heads-up line asks to be brought into view in, so it is
  // spent only once it is on screen (adversarial pass 1).
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollFrameRef = useRef<ViewInstance>(null);
  const scrollYRef = useRef(0);
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = e.nativeEvent.contentOffset.y;
  }, []);
  // `bottomInset` (CUL-3243): how much of the frame's foot something floats over, so the node
  // is brought clear of it. Zero is the whole frame.
  // `headsUp` (the trial heads-up's rule): a node too tall to clear the band is judged against
  // the whole frame instead, and is seen only if no bottom message or completion card was up at
  // any moment from the first measure through the settle (CUL-3271). A node that fits above the
  // band is seen only if no completion card was in its berth over that span (CUL-3278): a card
  // rises at the Snackbar's seat and is taller than its band. Off, a node that cannot clear the
  // band is never seen, and one that clears it is seen whatever is in the berth.
  const revealInScroll = useCallback(async (node: ViewInstance, bottomInset = 0, headsUp = false) => {
    // Through the shared helper: a node the platform will not measure is null, never a hang.
    const rectOf = (n: ViewInstance | null) => new Promise<{ top: number; bottom: number } | null>((done) =>
      measureNodeInWindow(n, (r) => done(r && r.height > 0 ? { top: r.y, bottom: r.y + r.height } : null)));
    const measure = async () => {
      const [frame, line] = await Promise.all([rectOf(scrollFrameRef.current), rectOf(node)]);
      if (!frame || !line) return null;
      const pick = headsUp
        ? revealFrameFor(line, frame, bottomInset, REVEAL_MARGIN)
        : { frame: frameAbove(frame, bottomInset), clearOfBand: true };
      return { line, ...pick };
    };
    const m = await measure();
    if (!m) return false;
    // Anything floating over the foot, watched from the first measure, so one that rises and
    // falls inside the settle still counts as having covered it. A Snackbar message, or a
    // completion card in its berth (shown or about to be; the Snackbar's own `cardInBerth`):
    // a card is taller than the band, and while it is up the Snackbar yields and reads as
    // down (adversarial pass 1, B1). Any card counts, whatever its kind (the loud way).
    // The keep-miss notice (CUL-3281) is a root Modal whose card sits at the foot over a scrim:
    // it covers a line that fits above the band as surely as a card in the berth does, so it
    // counts on both paths.
    const berthCovered = () => {
      const moment = useMomentStore.getState();
      return moment.visible || moment.incoming !== null || useKeepMissNoticeStore.getState().up;
    };
    const footCovered = () => useSnackbarStore.getState().visible || berthCovered();
    // One watch, two marks: the berth alone also decides the fit path (CUL-3278).
    let messageUp = footCovered();
    let cardUp = berthCovered();
    const mark = () => {
      if (footCovered()) messageUp = true;
      if (berthCovered()) cardUp = true;
    };
    const unwatchBar = useSnackbarStore.subscribe(mark);
    const unwatchCard = useMomentStore.subscribe(mark);
    const unwatchNotice = useKeepMissNoticeStore.subscribe(mark);
    try {
      const dy = scrollDeltaToReveal(m.line, m.frame, REVEAL_MARGIN);
      if (dy !== 0) {
        scrollRef.current?.scrollTo({ y: Math.max(0, scrollYRef.current + dy), animated: !reducedMotionNow() });
      }
      // Measure again after a beat, even when no scroll was needed (adversarial pass 2):
      // only a line still wholly in view after it has had time to be read is seen.
      await new Promise((r) => setTimeout(r, REVEAL_SETTLE_MS));
      const after = await measure();
      if (after === null || !isWhollyInView(after.line, after.frame)) return false;
      // Clear of the band: the Snackbar cannot cover it, but a card in its berth (or the
      // keep-miss notice) can, so the heads-up is seen only if the berth stayed empty (CUL-3278,
      // CUL-3281, the loud way).
      if (after.clearOfBand) return !headsUp || !(cardUp || berthCovered());
      // Judged against the whole frame: its foot is under the band, so seen only if nothing
      // floated there the whole time (the loud way: a message up leaves it unspent).
      return !(messageUp || footCovered());
    } finally {
      unwatchBar();
      unwatchCard();
      unwatchNotice();
    }
  }, []);
  // CUL-3243 — the links section's add and Copy link messages rise in the root Snackbar, which
  // floats over the foot of the window. Before one rises, the section hands its card here and
  // the record brings it (and the read and call line above it) clear of the Snackbar's band.
  // A card at the very foot has no scroll left to rise by, so the record first gains room
  // under its last row. The room stays until the record is left: taking it away as the
  // message fades would drop the content under the owner's thumb (team call on CUL-3243).
  const snackSeat = useTransientSeat(false);
  const bandInset = Math.max(0, snackbarBandInset({ seat: snackSeat, tabHeight: TAB_HEIGHT, fontScale: PixelRatio.getFontScale() }) - (pagerPinned ? pagerHeight : 0));
  const [footRoom, setFootRoom] = useState(0);
  const footRoomRef = useRef(0);
  const gainFootRoom = useCallback(async () => {
    if (footRoomRef.current < bandInset) {
      footRoomRef.current = bandInset;
      setFootRoom(bandInset);
      // One laid-out frame, so the scroll has the room before it is asked to use it.
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    }
  }, [bandInset]);
  const revealAboveBand = useCallback(async (node: ViewInstance) => {
    await gainFootRoom();
    return revealInScroll(node, bandInset);
  }, [bandInset, gainFootRoom, revealInScroll]);
  // The trial heads-up's reveal (CUL-3271): clear of the band like the links' cards when the line
  // fits above it (CUL-3266), and then spent only while no completion card is in its berth
  // (CUL-3278). A line taller than that room (a small phone at large text) can never clear it,
  // so it is judged against the whole frame and spent only while no message or card is up.
  const revealHeadsUp = useCallback(async (node: ViewInstance) => {
    await gainFootRoom();
    return revealInScroll(node, bandInset, true);
  }, [bandInset, gainFootRoom, revealInScroll]);
  // Anything in the record that changes the content's size (a hero photo resolving, the read
  // landing, its call answers) is told to the links section, whose message may then need its
  // card revealed again (CUL-3243, adversarial pass 2). A set of listeners, not state: the
  // screen does not re-render for it.
  const recordWatchers = useRef(new Set<() => void>());
  const watchRecord = useCallback((onMoved: () => void) => {
    recordWatchers.current.add(onMoved);
    return () => { recordWatchers.current.delete(onMoved); };
  }, []);
  const onContentSizeChange = useCallback(() => {
    for (const w of [...recordWatchers.current]) w();
  }, []);
  const [intakeRating, setIntakeRating] = useState<IntakeRating | null>(null);
  // Medication (dose) detail — B-117 PR 8. `dose` carries the drug-library display
  // fields; `adherence` is the mutable rating (the intakeRating analog); `doubleDose`
  // is the §6.4 same-drug-too-close check, recomputed after a retroactive edit.
  const [dose, setDose] = useState<{
    genericName: string | null;
    brandName: string | null;
    strength: string | null;
    medicationItemId: string | null;
  } | null>(null);
  const [adherence, setAdherence] = useState<DoseAdherence | null>(null);
  // B-156 Slice B — the dose vehicle (how_given), editable here (the descriptive
  // twin of adherence). Optional/nullable; seeded from the dose row on load.
  const [howGiven, setHowGiven] = useState<DoseVehicle | null>(null);
  const [doubleDose, setDoubleDose] = useState<DoubleDoseResult | null>(null);
  const [photoViewerVisible, setPhotoViewerVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // The name of the pet this EVENT belongs to, not whichever pet is active
  // (CUL-574). This screen is reached BY ID — the multi-pet day-summary spine
  // pushes /event/[id] for every pet's rows, and a notification or a deep link
  // does the same — so the active pet is simply not an answer to "whose vomit is
  // this?". Tapping Juniper's row while Pixel is active used to caption Juniper's
  // AI read with Pixel's name, on the highest-stakes copy in the app.
  // `resolveRecordPetName` carries the no-activePet-rung rule; see its comment.
  const eventPetName = resolveRecordPetName(pets, event?.pet_id);

  const loadAll = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    // Reset per-event state up-front so navigating from event A → event B
    // doesn't briefly flash A's food label / rating until B's queries return.
    setFoodLabel(null);
    setFoodType(null);
    setBowl(null);
    setMealFoodIds(null);
    setIntakeRating(null);
    setDose(null);
    setAdherence(null);
    setHowGiven(null);
    setDoubleDose(null);
    // CUL-302 — the signed URLs are reset only when the EVENT actually changes.
    //
    // `loadAll` runs on every `useFocusEffect` refire, not only on a new id, so
    // returning to this same record (back from Edit is the common one) used to null
    // both URLs and leave a remote-only photo — one with no local file on this
    // device — as a blank hero until two `getSignedUrl` round-trips came back. The
    // reset above it is still unconditional and still right: those fields are A's
    // food label and rating, and flashing them over B is the defect they prevent.
    // A signed URL is different in kind. It is not a fact about the event that can
    // be wrong on refocus; it is a handle on the same photo, and it is replaced
    // below on every load anyway, so holding the previous one costs nothing and
    // spares the blank.
    //
    // `attachment` deliberately stays out of this reset entirely (B-207): adding it
    // reopens the mid-fallback flash of the add-photo target over an existing photo.
    // `transformFailed` stays unconditional too — it is per-PHOTO, not per-event, so
    // a same-event refocus is the one moment a replaced photo gets its transform
    // retried rather than inheriting the previous photo's failure.
    //
    // The event id is the FIRST of two gates, not the whole test. It answers "is this a
    // different record", which is what makes the up-front clear necessary; whether the
    // held URL is still a handle on the same PHOTO cannot be known until the attachment
    // is read, and is settled below.
    const isSameEvent = loadedEventIdRef.current === id;
    loadedEventIdRef.current = id;
    if (!isSameEvent) {
      setRemoteUrl(null);
      setRemoteUrlFull(null);
      signedForPathRef.current = null;
    }
    setTransformFailed(false);
    try {
      const row = await getEventById(id);
      setEvent(row);
      if (!row) return;

      const att = await getEventAttachment(id);
      if (att) {
        // Blank a stale local path (cache evicted) so it's indistinguishable
        // from a hydrated '' row — both route to the signed-URL fallback below.
        const usableLocalUri =
          att.local_uri.length > 0 && localFileExists(att.local_uri) ? att.local_uri : '';
        setAttachment({ id: att.id, local_uri: usableLocalUri, storage_path: att.storage_path });
        // The second CUL-302 gate. The attachment can change underneath a screen that
        // never unmounted — `app/edit-event.tsx` has its own replace flow that writes a
        // new `storage_path` and detaches the prior — and it can change from ANOTHER
        // device, where nothing lands a local file here. In that case `localUri` is null,
        // `resolveEventPhotoDisplay` falls through to the held remote URL, and the screen
        // renders a photo that is no longer attached to this record: G5, on the one
        // surface whose stated job is "show it to a vet". Held only while the path is
        // unchanged, so the comment above states an invariant the code actually enforces.
        if (att.storage_path !== signedForPathRef.current) {
          setRemoteUrl(null);
          setRemoteUrlFull(null);
          signedForPathRef.current = att.storage_path;
        }
        // Fall back to a signed URL when the local file isn't on this device.
        // Resolve a screen-sized transform (fast) AND the raw URL in parallel; the
        // hero prefers the transform and swaps to raw if it can't load — so image
        // transformations being unavailable degrades to today's behaviour, never a
        // blank photo (B-207). Only the chosen URL is ever downloaded.
        getSignedUrl('nyx-event-attachments', att.storage_path, SIGNED_URL_TTL_SEC, EVENT_PHOTO_TRANSFORM).then(setRemoteUrl).catch(() => {});
        getSignedUrl('nyx-event-attachments', att.storage_path, SIGNED_URL_TTL_SEC).then(setRemoteUrlFull).catch(() => {});
      } else {
        setAttachment(null);
        setRemoteUrl(null);
        setRemoteUrlFull(null);
        signedForPathRef.current = null;
      }

      if (EVENT_TYPES[row.event_type as EventTypeKey]?.hasFood) {
        const meal = await getMealForEvent(id);
        if (meal) {
          setFoodLabel({
            brand: meal.food_brand,
            product: meal.food_product_name,
            format: meal.food_format,
          });
          setFoodType(meal.food_type);
          // A mix names no food on its own row (T2): its foods are its components. A
          // failed bowl read leaves the section out rather than calling the meal plain.
          if (!meal.food_item_id) {
            try {
              const b = (await loadMealBowls([id])).get(id) ?? null;
              setBowl(b);
              if (b) setFoodType(bowlFoodType(b.components.map((c) => c.food?.foodType)));
              // A failed read leaves the ids unanswered, so a waiting heads-up waits too.
              setMealFoodIds(
                (b?.components ?? []).map((c) => c.foodItemId).filter((f): f is string => f !== null),
              );
            } catch (e) {
              console.warn('[event] bowl read failed:', e);
            }
          } else {
            setMealFoodIds([meal.food_item_id]);
          }
          const rating = meal.intake_rating;
          setIntakeRating(
            rating === 'refused' || rating === 'picked' || rating === 'some'
              || rating === 'most' || rating === 'all' ? rating : null,
          );
        }
      }

      if (row.event_type === 'medication') {
        const d = await getDoseForEvent(id);
        if (d) {
          setDose({
            genericName: d.drug_generic_name,
            brandName: d.drug_brand_name,
            strength: d.drug_strength,
            medicationItemId: d.medication_item_id,
          });
          const a = d.adherence;
          const adh: DoseAdherence | null =
            a === 'given' || a === 'partial' || a === 'missed' || a === 'refused' ? a : null;
          setAdherence(adh);
          // Coerce the loose TEXT how_given to the closed vehicle union via the
          // single shared narrower; an unrecognized/legacy value reads as null
          // (renders clean), never a raw token.
          setHowGiven(asDoseVehicle(d.how_given));
          // B-135 (§6.4) — surface a calm check if this given dose sits too close to
          // another given dose of the same drug. Computed from per-dose occurred_at.
          // Own try/catch so a check failure doesn't abort the dose load or mislabel
          // as a generic load error — the note simply won't show.
          try {
            setDoubleDose(await getDoubleDoseFlag({
              eventId: id,
              petId: row.pet_id,
              medicationItemId: d.medication_item_id,
              occurredAt: row.occurred_at,
              adherence: adh,
            }));
          } catch (e) {
            console.warn('[event-detail] double-dose check failed:', e);
          }
        }
      }

      getEventSource(id).then(setOccurredAtSource).catch(() => {});
    } catch (e) {
      console.error('[event-detail] load failed:', e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { loadAll(); }, [loadAll]));

  async function handleIntakeChange(next: IntakeRating | null) {
    if (!event) return;
    const prev = intakeRating;
    // Optimistic update — keep the screen responsive while the write happens.
    setIntakeRating(next);
    try {
      // The shared write path, which also refreshes the Signal (CUL-1087).
      await rateMealIntake(event.id, next);
      setSaves((n) => n + 1);
    } catch (e) {
      console.error('[event-detail] failed to update intake rating:', e);
      setIntakeRating(prev);
      Alert.alert('Could not save', 'Try again in a moment.');
    }
  }

  // Retroactive adherence edit (B-117 PR 8) — the dose twin of handleIntakeChange.
  // Single-select with no clear-to-null (a logged dose always has a state), so a tap
  // on the active chip is a no-op. After persisting, re-run the double-dose check:
  // downgrading away from 'given' clears it; changing back to 'given' can re-surface
  // it (§6.4 must track the live adherence, never go stale on an edit).
  async function handleAdherenceChange(next: DoseAdherence) {
    if (!event || !dose) return;
    const prev = adherence;
    if (next === prev) return;
    setAdherence(next);
    try {
      await rateDoseAdherence(event.id, next);
      setSaves((n) => n + 1);
    } catch (e) {
      console.error('[event-detail] failed to update adherence:', e);
      setAdherence(prev);
      Alert.alert('Could not save', 'Try again in a moment.');
      return;
    }
    // The write succeeded — recompute the §6.4 check INDEPENDENTLY. A failure here is
    // a display miss (a possibly-stale note), never data loss, so it must not revert
    // the persisted adherence; eat it rather than rolling back a good write.
    getDoubleDoseFlag({
      eventId: event.id,
      petId: event.pet_id,
      medicationItemId: dose.medicationItemId,
      occurredAt: event.occurred_at,
      adherence: next,
    }).then(setDoubleDose).catch((e) => console.warn('[event-detail] double-dose recheck failed:', e));
  }

  // Retroactive vehicle edit (B-156 Slice B) — the descriptive twin of
  // handleAdherenceChange. Optional + clearable (tapping the active chip passes
  // null), no double-dose recompute (the vehicle has no timing/safety meaning).
  async function handleVehicleChange(next: DoseVehicle | null) {
    if (!event || !dose) return;
    const prev = howGiven;
    if (next === prev) return;
    setHowGiven(next);
    try {
      await recordDoseHowGiven(event.id, next);
      setSaves((n) => n + 1);
    } catch (e) {
      console.error('[event-detail] failed to update vehicle:', e);
      setHowGiven(prev);
      Alert.alert('Could not save', 'Try again in a moment.');
    }
  }

  // B-325 — the retroactive combo entry: add a med to THIS already-logged meal/treat.
  // Mirrors MealCompletionCard.handleAddMed exactly (same route + params) so the two entry
  // points converge on one pre-bound picker → linked-dose write path — plus comboSource
  // 'detail', which tells /log to skip the completion card and return here instead (and, if
  // this treat wasn't finished, to run the confirm sheet). The dose binds to THIS event's
  // pet (never a possibly-switched active pet), making the paired_event_id link same-pet by
  // construction; the food type seeds the inferred vehicle. Never mints a phantom vehicle —
  // it links to this real, owner-logged event.
  function handleAddMed() {
    if (!event) return;
    const foodName = bowl
      ? bowlDetailLine(bowl)
      : [foodLabel?.brand, foodLabel?.product].filter(Boolean).join(' ').trim();
    router.push({
      pathname: '/log',
      params: {
        type: 'medication',
        pairedEventId: event.id,
        pairedPetId: event.pet_id,
        pairedFoodType: foodType ?? '',
        pairedFoodName: foodName,
        comboSource: 'detail',
      },
    });
  }

  // Mixed meals row 5 (§7.1) — the after-the-fact mix, twin of the retroactive med line:
  // the mix route bound to THIS meal and its pet; this screen re-reads on its return.
  function handleMix() {
    if (!event) return;
    router.push({ pathname: '/mix', params: { event: event.id, pet: event.pet_id, from: 'detail' } });
  }

  function handleEdit() {
    if (!event) return;
    router.push({
      pathname: '/edit-event',
      params: {
        id: event.id,
        type: event.event_type,
        occurredAt: event.occurred_at,
        notes: event.notes ?? '',
      },
    });
  }

  async function handleDelete() {
    if (!event) return;
    // CUL-825 — name the photo when the record carries one (CUL-645 parity). The
    // completion card's Undo already delivers this fact; this confirm is the same
    // destructive action against the same unrecreatable photo and used to say
    // nothing about it. That is a COMPREHENSION gap, not a mistouch one: an owner
    // reversing a mis-logged event has no way to know the photo of the thing goes
    // with it. Same sentence as the card (components/ui/NamedCompletionCard.tsx)
    // so the two doors out of a record read as one voice, and the same predicate
    // — `!!attachment`, which is what the hero and the moment payload already
    // switch on. Silent when there is no photo: never warn about one that is not
    // there.
    //
    // The predicate ASKS THE RECORD rather than trusting `attachment` alone, which
    // is a C-12 ambiguity this confirm cannot afford: `attachment === null` means
    // both "no photo" and "the read has not answered yet". `loadAll` sets `event`
    // and only THEN awaits `getEventAttachment`, while the screen's gate is
    // `loading && !event` — so the footer is live during that gap, and a Remove tap
    // inside it would read null on a genuinely photographed record. Every other
    // consumer of this state degrades harmlessly (a hero that fills in a moment
    // later); this one would silently destroy the photo it exists to warn about, so
    // it is the one place the ambiguity has to be resolved rather than tolerated.
    //
    // The read only runs when the state cannot already answer YES, so a record whose
    // attachment has hydrated pays nothing. On a read failure we fall back to the
    // state — no false claim about a photo we cannot see, and a local SQLite failure
    // here means the delete below is about to fail too and say so.
    //
    // One confirm per Remove: a tap that lands while the read is out is dropped. The
    // flag clears before the confirm is raised, in the same synchronous run, so the
    // next tap after it can only land on the confirm (which is modal) or after it.
    if (removeAskingRef.current) return;
    removeAskingRef.current = true;
    let hasPhoto = attachment !== null;
    // CUL-3244 (spec §5.2): the videos and links that go with the log, asked of the record
    // at the tap like the photo. null on a failed read: the confirm then says any go.
    let linkCounts: RemovableLinkCounts | null = null;
    try {
      if (!hasPhoto) hasPhoto = (await getEventAttachment(event.id)) !== null;
    } catch (e) {
      console.warn('[event-detail] attachment re-check before delete failed:', e);
    }
    try {
      linkCounts = await readRemovableLinkCounts(event.id);
    } catch (e) {
      console.warn('[event-detail] link count before delete failed:', e);
    } finally {
      removeAskingRef.current = false;
    }
    // The NOTE, and the sentence around both facts, come from the one composer every
    // removal confirm shares (`removeConfirmCopy`, lib/completionCard.ts; CUL-1125).
    // It names an event's own note as well as a look's (CUL-869 named only the look's),
    // and it needs no re-check here, unlike the photo above: both note columns arrive
    // ON the event row, joined in the same SELECT (lib/db.ts), so by the time there is
    // an `event` to remove there is a definite answer about its note.
    const copy = removeConfirmCopy(event, { hasAttachment: hasPhoto, linkCounts });
    Alert.alert(
      copy.title,
      copy.body,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            // CUL-604 §5.6 — rigid, on the CONFIRM. Never on the button that opens this
            // alert: a haptic beside a live Cancel would say something was destroyed
            // while the owner can still back out.
            destructiveConfirm();
            try {
              // CUL-641 — the shared reversal (see History's Remove and
              // lib/undoLog.ts): tombstone + the side-effects removal implies,
              // so this path cannot drift from the other two.
              await reverseLoggedEvent(event.id);
              removeFromToday(event.id);
              router.back();
            } catch (e) {
              console.error('[event-detail] delete failed:', e);
              Alert.alert('Could not remove', 'Try again.');
            }
          },
        },
      ],
    );
  }

  async function handleAddPhoto() {
    Alert.alert('Add photo', 'Choose a source', [
      {
        text: 'Take photo',
        onPress: async () => {
          const { status } = await ImagePicker.requestCameraPermissionsAsync();
          if (status !== 'granted') { Alert.alert('Camera access needed'); return; }
          launchPicker('camera');
        },
      },
      { text: 'Choose from library', onPress: () => launchPicker('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function handleRemovePhoto() {
    if (!attachment) return;
    const alsoIn = savedReportsLine(savedCopiesWithPhoto);
    Alert.alert(
      'Remove photo?',
      alsoIn ? `The photo will be detached from this event. ${alsoIn}` : 'The photo will be detached from this event.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            destructiveConfirm();
            const att = attachment;
            // Optimistic UI: clear immediately, restore on failure
            setAttachment(null);
            setRemoteUrl(null);
            setRemoteUrlFull(null);
            setTransformFailed(false);
            setPhotoViewerVisible(false);
            try {
              // Local row + file, then best-effort Storage + remote row. Shared
              // with the replace path so "detach a photo" has one implementation
              // (B-105) — the replace used to skip this cleanup entirely.
              await detachEventAttachment(att);
              // CUL-1219 (BRK-44): the photo was part of what the Signal read.
              if (event) triggerSignalRegenDebounced(event.pet_id);
            } catch (e) {
              console.error('[event-detail] remove photo failed:', e);
              setAttachment(att);
              // Re-resolve the signed URLs the optimistic remove cleared, so a
              // remote-only photo reappears (not just the local-file case). B-207.
              setTransformFailed(false);
              getSignedUrl('nyx-event-attachments', att.storage_path, SIGNED_URL_TTL_SEC, EVENT_PHOTO_TRANSFORM).then(setRemoteUrl).catch(() => {});
              getSignedUrl('nyx-event-attachments', att.storage_path, SIGNED_URL_TTL_SEC).then(setRemoteUrlFull).catch(() => {});
              Alert.alert('Could not remove', 'Try again.');
            }
          },
        },
      ],
    );
  }

  async function launchPicker(source: 'camera' | 'library') {
    if (!event) return;
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.85,
      exif: false,
    };
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);
    if (result.canceled || !result.assets[0]) return;

    const asset = result.assets[0];
    const captureUri = asset.uri;
    const attId = uuid();
    const storagePath = `${event.pet_id}/${event.id}/${attId}.jpg`;
    const now = new Date().toISOString();
    setUploadingPhoto(true);
    try {
      // B-104 — copy the capture off the OS cache directory (reclaimed under
      // storage pressure) into the app-owned document directory, and store THAT
      // as local_uri so the on-device copy survives. Compression/upload still
      // read the original capture; both point at identical bytes.
      const localUri = persistCapture(captureUri, `${attId}.jpg`);
      const db = getDb();
      // B-105 — read the rows this capture is about to supersede BEFORE writing
      // the new one. This screen is single-photo, so anything already here is
      // being replaced; the list (rather than just the loaded `attachment`) also
      // sweeps up duplicates left by the old behaviour.
      const priors = await getEventAttachments(event.id);
      await db.runAsync(
        `INSERT OR REPLACE INTO event_attachments
           (id, event_id, pet_id, local_uri, storage_path, mime_type, synced, created_at)
         VALUES (?, ?, ?, ?, ?, 'image/jpeg', 0, ?)`,
        [attId, event.id, event.pet_id, localUri, storagePath, now],
      );
      setAttachment({ id: attId, local_uri: localUri, storage_path: storagePath });
      // Compress before upload (≤1600px, q75) so the file stays under Claude's
      // 5 MB cap — also the recovery path for a historic event whose original
      // full-size photo is too large to analyze. The picker's dimensions are
      // passed so the cap lands on the photo's true longest edge (B-352).
      const uploadUri = await compressForUpload(captureUri, asset.width, asset.height);
      // CUL-801 — same claim the log path takes: this chain owns the event's next
      // read, so a section that re-mounts mid-upload (navigate away and back)
      // awaits it instead of firing a second invoke against the same photo.
      const isReadable = hasPerIncidentRead(event.event_type);
      const readClaim = isReadable ? claimAnalysisChain(event.id) : null;
      let readInvoked = false;
      let landed = false;
      // Fire-and-forget upload; sync retries on reconnect if it fails
      uploadPhoto('nyx-event-attachments', storagePath, uploadUri)
        .then(async () => {
          const { error } = await supabase.from('event_attachments').upsert(
            { id: attId, event_id: event.id, pet_id: event.pet_id, storage_path: storagePath, mime_type: 'image/jpeg' },
            { onConflict: 'id' },
          );
          // supabase-js returns the error rather than throwing — only flag
          // synced when the row truly landed, else leave it for the retry queue.
          if (error) { console.warn('[event-detail] attachment upsert failed:', error.message); return; }
          await db.runAsync('UPDATE event_attachments SET synced = 1 WHERE id = ?', [attId]);
          landed = true;
          // Re-analyze a vomit / stool event whose photo just changed (e.g. adding a
          // photo to a photoless event, or replacing an oversized historic photo
          // with a compressed one) — the per-incident section triggers on mount, but
          // a photo added after mount needs this nudge to get its first read.
          if (isReadable) {
            // A null claim means another chain already owns this event's read —
            // typically the section's own mount trigger on the photoless incident
            // this photo is being added to. WAIT for it, then read anyway: unlike
            // the sections, this call site exists because the PHOTO CHANGED, and a
            // read of the previous state does not answer the new one. Waiting is
            // what removes the concurrency (the two calls serialize, so the photo
            // read lands last and wins); skipping would silently drop the very
            // re-read this path exists for.
            if (readClaim === null) await awaitAnalysisChain(event.id);
            // CUL-1835: the owner just added or replaced this photo, so the read is theirs to
            // ask for: a tap, under whatever answer is on file now (a no still declines). Without
            // it, a photo added under the yes to a record logged before it is held behind the old
            // read, unseen (adversarial pass 2, finding 1).
            const { error: readErr } = event.event_type === 'vomit'
              ? await triggerVomitAnalysis(event.id, { ownerTap: true })
              : await triggerStoolAnalysis(event.id, { ownerTap: true });
            if (readErr) console.warn('[event-detail] per-incident read trigger failed:', readErr);
            readInvoked = !readErr;
          }
        })
        .catch(console.error)
        // Settles on every exit — the upsert early-return and a rejected upload
        // included. A chain that died before its read settles FALSE, so a waiting
        // section triggers its own instead of watching for a row nothing writes.
        .finally(() => {
          readClaim?.settle(readInvoked);
          // CUL-1219 (BRK-44): a new or replaced photo (and its read) changes what the
          // Signal counted, so it refreshes once the read has had its turn. Only when the
          // photo reached the server: a rebuild counts against the daily cap (CUL-1087), and
          // a failed upload changed nothing the engine reads; the retry queue's own path lands it.
          if (landed && (readInvoked || !isReadable)) triggerSignalRegenDebounced(event.pet_id);
        });
      // Detach the rows this capture replaced — after the replacement is stored
      // AND its upload is in flight. Order matters twice over: removing first
      // would turn a failed insert into an event with no photo at all, and
      // detaching before the upload starts would put a Storage round-trip in
      // front of the owner's new photo. Never throws; the deterministic read
      // already prefers the new row, so nothing on screen waits on this.
      await detachOtherEventAttachments(priors, attId);
    } catch (e) {
      console.error('[event-detail] photo save failed:', e);
      Alert.alert('Could not attach photo', 'Try again.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  if (loading && !event) {
    // D2-7 (CUL-1068; GA by CUL-1071): the local-row read is the screen's own
    // silhouette, never a spinner.
    return (
      <SafeAreaView style={styles.container}>
        <EventSilhouette />
      </SafeAreaView>
    );
  }

  if (!event) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <Header leading="back" onLeadingPress={() => router.back()} />
        <EmptyState align="fill" title="Event not found" body="It may have been removed." />
      </SafeAreaView>
    );
  }

  const config = EVENT_TYPES[event.event_type as EventTypeKey];
  const label = config?.label ?? 'Event';
  const timeDisplay = describeOccurredAt({
    confidence: event.occurred_at_confidence as 'witnessed' | 'estimated' | 'window' | null,
    occurredAt: event.occurred_at,
    earliest: event.occurred_at_earliest,
    latest: event.occurred_at_latest,
  });
  // FR-10 (B-054): a hydrated attachment row carries an empty local_uri (no
  // on-device file) — fall back to the signed Storage URL rather than handing
  // an empty string to <Image>.
  const localUri = attachment?.local_uri && attachment.local_uri.length > 0 ? attachment.local_uri : null;
  // Meals' clinical artifact is the food name, not a photo — never beg for one
  // (Dr. Chen + Jordan, on-device review). If a meal has a photo, the hero renders.
  const isMeal = event.event_type === 'meal';
  // §7 per-leaf photo affordance (CUL-675): the empty Add-photo hero renders only
  // on a leaf that carries one (EVENT_TYPES hasPhoto — meal false per the ruling
  // above; cough/sneeze false, no visual evidence). An unknown type — a future
  // wave's leaf reaching this build — degrades to the generic offer (?? true),
  // per the §8 contract.
  const offersPhoto = EVENT_TYPES[event.event_type as EventTypeKey]?.hasPhoto ?? true;
  // B-325 — show the retroactive "add a med given with this" entry only on a real vehicle:
  // a meal/treat food (never 'other'/unclassified), matching the completion card's showIntake
  // gate. A dose event's own screen never shows it — that's direction ② (held).
  const showAddMed = isMeal && (foodType === 'meal' || foodType === 'treat');
  // Mixed meals row 5 — a plain MEAL can be mixed after the fact (treats stay their own
  // logs, R1); a bowl already mixed is changed through Edit.
  const showMix = isMeal && foodType === 'meal' && !bowl && !!foodLabel;
  // Which photo the hero + viewer render, and whether to show the add-photo empty
  // state. Pure + unit-tested in lib/eventPhoto.ts (transform→raw fallback; never
  // flashes an add-photo target over an existing photo mid-fallback). B-207.
  // B-371 — the empty hero's copy. Pure + unit-tested in lib/eventPhoto.ts.
  const addPhotoCopy = addPhotoHeroCopy(event.event_type);
  const { photoUri, showEmptyHero } = resolveEventPhotoDisplay({
    localUri,
    remoteUrl,
    remoteUrlFull,
    transformFailed,
    offersPhoto,
    hasAttachment: !!attachment,
  });
  // Medication dose display (B-117 PR 8). Generic name leads (the clinical
  // identifier); brand + strength form the secondary line. Falls back to the bare
  // type label if the drug's library row hasn't hydrated on this device.
  const isMedication = event.event_type === 'medication';
  // The measured weight (CUL-223). getEventById has always selected weight_kg — the
  // History row renders it — but this screen never did, so the tap-through from the
  // weight cards would have landed on a weight check that doesn't show its weight: the
  // one number the owner opened it to check or correct. kgToLbs is the shared 0.1 lb
  // rounding rule, so this cannot print a different number than the card, the History
  // row, or the edit screen's pre-fill.
  const weightLbs = event.event_type === 'weight_check' && event.weight_kg != null
    ? `${kgToLbs(event.weight_kg)} lbs`
    : null;
  // CUL-869 — the look, resolved against the RECORD's pet. Same rung as
  // `eventPetName` above and for the same reason (C-9): this screen is reached BY ID
  // from the day spine, History and every deep link, so the active pet is not an
  // answer to "whose look is this?" — and here the pet decides which species' words
  // the keys read as, and which of *Not herself* / *Not himself* / *Not themself* the
  // opening chip prints. There is no active-pet rung: a pet missing from the store
  // resolves to an empty context, which still names every word (`describeLook` falls
  // back across both lists) and takes the neutral form of the one label that needs a
  // sex. Correct-but-anonymous over confidently wrong, on both fields.
  const lookPet = pets.find((p) => p.id === event.pet_id);
  const look = isLookRow(event) ? describeLook(event, lookPet ?? {}) : null;
  // §5.4 — the lightbox caption. This is the frame an owner turns around to show a vet
  // (D3: the photo stays the hero precisely so they can), so it has to name WHOSE and
  // WHEN as well as WHAT. The time comes off `timeDisplay`, the same `describeOccurredAt`
  // the record block, the completion card and History all render, so a found-not-witnessed
  // incident shows its WINDOW here and can never be read off as a witnessed point.
  //
  // The confidence word is taken from the stored `occurred_at_confidence`, not from
  // `timeDisplay.tag`: a legacy row with no confidence also reports `tag: null`, and
  // labelling that "witnessed" would put a claim on the photo the record does not hold
  // (C-10). A window says "found"/"between" in the time itself, so it adds no third token.
  //
  // The pet's name is the one part that can be missing (C-9: a record whose pet is not in
  // the store names nobody rather than naming the wrong animal). It must not take the
  // date and time down with it — §5.4's stated purpose is that the vet also sees WHEN,
  // and nothing else on this screen gates the date on the name.
  const viewerCaption = {
    primary: eventPetName ? `${eventPetName} · ${label}` : label,
    secondary: [
      formatCaptionDate(event.occurred_at),
      timeDisplay.primary,
      confidenceWord(event.occurred_at_confidence),
    ]
      .filter(Boolean)
      .join(' · '),
  };
  const drugPrimary = dose?.genericName ?? label;
  const drugSecondary = dose
    ? [dose.brandName, dose.strength].filter(Boolean).join(' · ') || null
    : null;

  // Along the view this entry was opened from (`view`), or its own type. Pinned at the foot, or
  // the record's last row where a pinned bar would cover the read (`pagerPins`).
  const pager = recordOn ? (
    <EntryPager
      eventId={event.id}
      petId={event.pet_id}
      eventType={event.event_type}
      occurredAt={event.occurred_at}
      view={typeof view === 'string' ? view : null}
      onHeight={pagerPinned ? setPagerHeight : undefined}
    />
  ) : null;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* P1 (CUL-1912): Edit is the header's trailing action, and the pinned footer is gone,
          which gives the read back the screen's bottom (a call's action line clears the fold
          on a 390pt phone) and leaves the completion card nothing to cover (CUL-824). Edit
          opens a form and changes nothing by itself, so it may come before the read. */}
      <Header
        leading="back"
        title={label}
        onLeadingPress={() => router.back()}
        right={
          <TouchableOpacity
            onPress={handleEdit}
            activeOpacity={0.7}
            accessibilityRole="button"
            style={styles.headerAction}
            testID="event-edit"
          >
            {/* Capped like a system bar button: past it, the word outgrows the bar's side and
                runs into the title at the largest text sizes. */}
            <ThemedText style={styles.headerActionText} maxFontSizeMultiplier={HEADER_ACTION_MAX_SCALE}>Edit</ThemedText>
          </TouchableOpacity>
        }
      />

      <View ref={scrollFrameRef} collapsable={false} style={styles.scrollFrame}>
      <ScrollView
        ref={scrollRef}
        style={styles.ground}
        // The room is computed (the Snackbar's band at this text size), so it cannot be a sheet entry.
        contentContainerStyle={[styles.scroll, footRoom > 0 ? { paddingBottom: theme.space5 + footRoom } : null]}
        onScroll={onScroll}
        onContentSizeChange={onContentSizeChange}
        scrollEventThrottle={16}
      >
        {/* Hero photo — present when a photo exists; on symptom events without
            a photo, an empty-state tap-to-add hero. Meals skip the empty hero. */}
        {photoUri ? (
          <TouchableOpacity
            testID="event-hero-photo"
            activeOpacity={0.95}
            onPress={() => setPhotoViewerVisible(true)}
            // CUL-1275 — an unlabelled touchable over an image announced as a bare
            // "button". An image has no visible text for the label to differ from (C-7),
            // so it names what the photo is of; the hint says what the tap does.
            accessibilityRole="imagebutton"
            accessibilityLabel={`${label} photo`}
            accessibilityHint="Opens the photo full screen"
          >
            <Image
              source={{ uri: photoUri }}
              style={heroStyle}
              resizeMode="cover"
              onError={() => {
                // The transformed URL failed to load (image transformations
                // likely unavailable) — latch to the raw original so the photo
                // still shows. The viewer reads the same photoUri, so it inherits
                // the fallback. B-207.
                if (photoUri === remoteUrl && !transformFailed) setTransformFailed(true);
              }}
            />
          </TouchableOpacity>
        ) : showEmptyHero ? (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleAddPhoto}
            style={styles.photoTile}
            disabled={uploadingPhoto}
            accessibilityRole="button"
            testID="event-add-photo"
          >
            {uploadingPhoto ? (
              <Tick working />
            ) : (
              <>
                {/* B-062 — Lucide Camera (was a 📷 emoji) for a consistent vector
                    glyph set across the photo-affordance empty states. */}
                <Camera size={32} color={theme.colorTextTertiary} strokeWidth={1.5} />
                <ThemedText style={styles.heroEmptyText}>{addPhotoCopy.action}</ThemedText>
                {/* B-371 — on an event whose photo feeds a read, teach what the
                    photo is for. Null (bare action label) on every other type. */}
                {addPhotoCopy.hint ? (
                  <ThemedText style={styles.heroEmptyHint}>{addPhotoCopy.hint}</ThemedText>
                ) : null}
              </>
            )}
          </TouchableOpacity>
        ) : null}

        {/* Body */}
        <View style={styles.body}>
          {/* P2 (CUL-1912): one date-and-time line, then what it was, how the time was
              known, how long ago and whose record it is. A found time prints its window
              here, through `describeOccurredAt`, never a point. */}
          <ThemedText style={styles.when}>
            {`${formatCaptionDate(event.occurred_at)} · ${timeDisplay.primary}`}
          </ThemedText>
          {/* CUL-660 — a record screen SAYS whose record it is, from the RECORD's pet id,
              never the active one (C-9); a blank resolves to nothing and the clause drops:
              correct-but-anonymous beats confidently wrong. */}
          <ThemedText style={styles.recordLine} testID="event-record-line">
            {[
              label,
              timeHowKnown(timeDisplay.tag, event.occurred_at_confidence),
              timeDisplay.isExact ? relativeAgo(event.occurred_at) : null,
              eventPetName ? `${eventPetName}'s record` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
          {/* EXIF attribution only when the time is exact: a found event's photo
              is stamped at discovery, not occurrence, so the window/estimate
              already carries the meaning here. */}
          {occurredAtSource === 'exif' && timeDisplay.isExact ? (
            <ThemedText style={styles.exifAttribution}>
              {formatExifAttribution(event.occurred_at)}
            </ThemedText>
          ) : null}
          {/* The measured weight. NO section label: the record line above already
              names it a weight, and the value IS the event — there is no badge to pair it
              with, so it states itself the way the date does rather than sitting under
              a second copy of its own name.

              Nothing beside it, by rule: no delta against the previous reading, no
              arrow, no colour. A weight trend never reassures (weight LOSS is the
              danger signal and a rising line can be fluid/edema), and a per-reading
              verdict is a different feature with a mandatory adversarial pass —
              migration 024's guardrail, which the cards and the history list keep too. */}
          {weightLbs ? (
            <ThemedText style={styles.weightValue}>{weightLbs}</ThemedText>
          ) : null}

          {/* CUL-869 — the look's words and its note. No section label above the
              words for the same reason the weight has none: the record line already
              names it, and the words ARE the record. */}
          {look ? (
            <LookRecordSection
              eventId={event.id}
              look={look}
              // Keep the row this screen holds in step with the write that just
              // landed, rather than re-reading: the note is the only field the
              // section can change, and `event` is what the Remove confirm below
              // reads to decide whether to name it.
              onNoteChange={(note) =>
                setEvent((prev) => (prev ? { ...prev, look_note: note } : prev))
              }
            />
          ) : null}

          {event.event_type === 'vomit' ? (
            <VomitAnalysisSection
              eventId={event.id}
              petId={event.pet_id}
              petName={eventPetName}
              hasPhoto={!!attachment}
            />
          ) : null}

          {/* Engines v3 PR-30q (CUL-1724): EN-5's question, "Has she eaten since …?", under the
              vomit's read and never in it; no time limit, never announced. Dark behind
              engines_v3_en5. */}
          {event.event_type === 'vomit' ? (
            <IntakeQuestion
              eventId={event.id}
              petId={event.pet_id}
              occurredAt={event.occurred_at}
              petName={eventPetName}
            />
          ) : null}

          {isStoolEvent(event.event_type) ? (
            <StoolAnalysisSection
              eventId={event.id}
              petId={event.pet_id}
              petName={eventPetName}
              hasPhoto={!!attachment}
            />
          ) : null}

          {/* Engines v3 PR-36 (CUL-1419): "I've called · Not yet" below a call-tier read, and
              the call's line once one covers it. Below the read, never in it: the read's ask is
              drawn above word for word, before and after a call. Dark behind engines_v3_en14,
              and absent on any read that does not ask for a call. */}
          {event.event_type === 'vomit' || isStoolEvent(event.event_type) ? (
            <CallAnswers eventId={event.id} petName={eventPetName} />
          ) : null}

          {foodLabel && (foodLabel.brand || foodLabel.product) ? (
            <View style={styles.section}>
              <SectionLabel label="FOOD" header style={styles.sectionLabel} />
              {foodLabel.product ? <ThemedText style={styles.foodProduct}>{foodLabel.product}</ThemedText> : null}
              {/* B-568 — BRAND · FORMAT, the same meta shape the Foods tab and the
                  picker tile use, so the detail screen names a food the way the library
                  does. Without the format this section could not distinguish two rows
                  of one prescription line stocked in both wet and dry. */}
              {foodLabel.brand || foodLabel.format ? (
                <ThemedText style={styles.foodBrand}>
                  {[foodLabel.brand, foodFormatTag(foodLabel.format)].filter(Boolean).join(' · ')}
                </ThemedText>
              ) : null}
            </View>
          ) : null}

          {/* Mixed meals row 5 (§11) — a mixed bowl's foods, as measured or as History
              names them. To change a food or take one out, Edit (spec §7.1). */}
          {bowl ? (
            <View style={styles.section} accessible accessibilityLabel={`Mixed bowl. ${bowlDetailLine(bowl)}`}>
              <SectionLabel label="MIXED BOWL" header style={styles.sectionLabel} />
              <ThemedText style={styles.foodProduct}>{bowlDetailLine(bowl)}</ThemedText>
            </View>
          ) : null}

          {/* CUL-2088 — a trial heads-up for a food put in after the fact (Change on the
              edit screen, a mix from here, a bowl-editor save): the card's line, under the
              food, spent only once it shows. */}
          {EVENT_TYPES[event.event_type as EventTypeKey]?.hasFood ? (
            <TrialHeadsUpLine
              key={event.id}
              eventId={event.id}
              petId={event.pet_id}
              petName={eventPetName}
              mealFoodIds={mealFoodIds}
              // Clear of the Snackbar's band, always (CUL-3266): a message raised elsewhere
              // can still be in its dwell when the record opens, or rise during the settle,
              // and a line under it is not seen. The ledger spends only on a line wholly
              // above the band with no completion card in its berth (CUL-3278), or (CUL-3271)
              // on one too tall to clear it, wholly in the frame while no message was up.
              reveal={revealHeadsUp}
              // A remote photo still resolving would land above the line and push it
              // down after it was measured (adversarial pass 2); the viewer covers it.
              revealReady={(!attachment || photoUri !== null) && !photoViewerVisible}
            />
          ) : null}

          {isMeal ? (
            <View style={styles.section}>
              <SectionLabel label="INTAKE" header style={styles.sectionLabel} />
              <IntakeChipRow
                value={intakeRating}
                onChange={handleIntakeChange}
                label={null}
              />
            </View>
          ) : null}

          {/* B-156 PR B4 — vehicle → dose cross-link. On a meal/treat that carried a
              co-logged dose, a tap opens that dose (where its adherence is edited). The
              two events are edited independently (G2); this keeps the combo legible
              without merging them. Drops cleanly if the only paired dose is removed. */}
          {isMeal ? (
            <ComboLinkRow
              label={pairedDoseLinkLabel({
                count: event.paired_dose_count ?? 0,
                drugName: event.paired_dose_drug_name,
              })}
              targetEventId={event.paired_dose_event_id}
              inDoubt={isAnyPairedDoseInDoubt({
                vehicleIntake: intakeRating,
                unratedDoseCount: event.paired_dose_unrated_count ?? 0,
              })}
            />
          ) : null}

          {/* B-325 — the retroactive combo entry (Option A: a quiet inline line under intake,
              the exact twin of the completion card's forward "+ Add a med given with this").
              Adds a med to THIS already-logged meal/treat via the same pre-bound picker; runs
              the same intake→adherence safety coupling. Sits below any existing paired-dose
              cross-link, so it reads as "and here's how to add one (more)". */}
          {showAddMed ? (
            <TouchableOpacity
              style={styles.addMedRow}
              onPress={handleAddMed}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Add a medication given with this ${foodType === 'treat' ? 'treat' : 'meal'}`}
            >
              <ThemedText style={styles.addMedText}>+ Add a med given with this</ThemedText>
            </TouchableOpacity>
          ) : null}

          {showMix ? (
            <TouchableOpacity
              style={styles.addMedRow}
              onPress={handleMix}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Mixed with another food. Add the other food in ${eventPetName}’s bowl`}
            >
              <ThemedText style={styles.addMedText}>+ Mixed with another food</ThemedText>
            </TouchableOpacity>
          ) : null}

          {isMedication && dose ? (
            <>
              <View style={styles.section}>
                <SectionLabel label="MEDICATION" header style={styles.sectionLabel} />
                {/* The drug name/strength links to the drug-library screen where a
                    correction (fixing a mis-extracted strength) fixes every dose of
                    that drug at once — the only path to that edit from History. Only
                    a library-backed dose has a target; a free-text dose (null
                    medication_item_id) renders the same text, non-tappable. */}
                {dose.medicationItemId ? (
                  <TouchableOpacity
                    style={styles.drugLibraryLink}
                    onPress={() => router.push(`/medication/${dose.medicationItemId}`)}
                    activeOpacity={0.7}
                    accessibilityRole="link"
                    accessibilityLabel={`View drug details for ${drugPrimary}`}
                  >
                    <View style={{ flex: 1 }}>
                      <ThemedText style={styles.foodProduct}>{drugPrimary}</ThemedText>
                      {drugSecondary ? <ThemedText style={styles.foodBrand}>{drugSecondary}</ThemedText> : null}
                    </View>
                    <ChevronRight size={18} color={colorRoles.action.onLight} strokeWidth={2} />
                  </TouchableOpacity>
                ) : (
                  <>
                    <ThemedText style={styles.foodProduct}>{drugPrimary}</ThemedText>
                    {drugSecondary ? <ThemedText style={styles.foodBrand}>{drugSecondary}</ThemedText> : null}
                  </>
                )}
                {/* B-156 PR B4 — dose → vehicle cross-link. On a dose given inside a
                    meal/treat, a tap opens that vehicle (where its intake is edited).
                    Drops cleanly if the vehicle is soft-deleted (paired_food_name nulls). */}
                <ComboLinkRow
                  label={pairedVehicleLinkLabel(event.paired_food_name)}
                  targetEventId={event.paired_event_id}
                />
              </View>
              <View style={styles.section}>
                <SectionLabel label="ADHERENCE" header style={styles.sectionLabel} />
                <AdherenceChipRow
                  value={adherence}
                  onChange={handleAdherenceChange}
                  label={null}
                />
                {/* B-156 PR B3 — the calm resurface note for an in-doubt combo dose:
                    the vehicle was marked not-finished (refused/picked) and the dose is
                    still unconfirmed (null adherence). Sits directly under the chips so
                    "confirm above" points at them. Derived live from the event's paired
                    vehicle + the current adherence, so tapping a chip clears it at once.
                    Never reassures, never softens to "fussy" (clinical-guardrails). */}
                {isComboDoseInDoubt({
                  isCombo: !!event.paired_event_id,
                  vehicleIntake: event.paired_vehicle_intake,
                  adherence,
                }) ? (
                  <View style={styles.inDoubtNote}>
                    <ThemedText style={styles.inDoubtNoteText}>
                      {doseInDoubtNote({
                        petName: eventPetName,
                        foodName: event.paired_food_name,
                      })}
                    </ThemedText>
                  </View>
                ) : null}
              </View>
              {/* B-156 Slice B — the dose vehicle, editable retroactively. Optional:
                  the chips start empty when nothing was recorded, and the owner can
                  set or clear it any time. Descriptive, never a safety verdict. */}
              <View style={styles.section}>
                <SectionLabel label="HOW GIVEN" header style={styles.sectionLabel} />
                <VehicleChipRow
                  value={howGiven}
                  onChange={handleVehicleChange}
                  label={null}
                />
              </View>
              {/* B-135 (§6.4) — a calm, non-alarming double-dose check. Never an
                  alarm: it points the owner to look, and the Edit/Remove actions
                  below are how they fix a mistaken log. */}
              {doubleDose?.conflict ? (
                <View style={styles.doubleDoseNote}>
                  <ThemedText style={styles.doubleDoseText}>
                    {doubleDoseNote({ drugName: dose.genericName, gapMinutes: doubleDose.gapMinutes ?? 0 })}
                  </ThemedText>
                </View>
              ) : null}
            </>
          ) : null}

          {/* Links PR-04 (CUL-3182, spec §2.1): Videos and links, under the read and its answers
              and above Notes on a symptom or Other; between Intake and Notes on a meal. On for
              every account since go-live (CUL-3265). */}
          {showsLinksSection(event.event_type) ? (
            <LinksSlot
              eventId={event.id}
              // CUL-3243: each message waits for its card to be clear of the Snackbar's band.
              reveal={revealAboveBand}
              watchRecord={watchRecord}
              note={event.notes ?? null}
              meal={isMeal}
              // PR-14 (CUL-3223): the player's caption names this record's pet, log and time.
              record={{
                petId: event.pet_id,
                logName: visitClipLogName({ event_type: event.event_type, food_type: foodType }),
                occurredAt: event.occurred_at,
              }}
            />
          ) : null}

          {event.notes ? (
            <View style={styles.section}>
              <SectionLabel label="NOTES" header style={styles.sectionLabel} />
              <ThemedText style={styles.notes}>{event.notes}</ThemedText>
            </View>
          ) : null}

          {/* What else was logged within four hours, the same day: times, never a cause. */}
          {recordOn ? (
            <AroundIt
              eventId={event.id}
              petId={event.pet_id}
              eventType={event.event_type}
              occurredAt={event.occurred_at}
              revision={saves}
              species={lookPet?.species}
              sex={lookPet?.sex}
            />
          ) : null}

          {/* P1: Remove is the record's last row, one confirm away and furthest from the
              thumb, which suits a destructive action. The box carries the 44pt floor. */}
          <TouchableOpacity
            onPress={() => { void handleDelete(); }}
            activeOpacity={0.7}
            accessibilityRole="button"
            style={styles.removeRow}
            testID="event-remove"
          >
            <ThemedText style={styles.removeRowText}>{removeRowLabel(event, label)}</ThemedText>
          </TouchableOpacity>
        </View>
        {recordOn && !pagerPinned ? pager : null}
      </ScrollView>
      </View>

      {pagerPinned ? pager : null}

      {/* Fullscreen photo viewer */}
      <PhotoViewer
        visible={photoViewerVisible}
        uris={[photoUri ?? null]}
        onClose={() => setPhotoViewerVisible(false)}
        onReplace={() => { setPhotoViewerVisible(false); handleAddPhoto(); }}
        onRemove={handleRemovePhoto}
        mediaCaption={viewerCaption}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorSurface,
  },
  scrollFrame: {
    flex: 1,
  },
  // P11: Home's ground below the hero, so the read's soft-shadow card reads at all. The
  // record stays in daylight; the only dark ground is still the photo viewer.
  ground: {
    backgroundColor: theme.colorNeutralLight,
  },
  scroll: {
    paddingBottom: theme.space5,
  },
  // The 44pt floor both ways: the word alone is about 30pt wide (C-5). Nothing faces it.
  headerAction: {
    minHeight: theme.hitTarget,
    minWidth: theme.hitTarget,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  headerActionText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  hero: {
    width: '100%',
    height: HERO_HEIGHT,
    backgroundColor: theme.colorNeutralLight,
  },
  // P10: a record with no photo has nothing to show a vet, so the offer is a dashed tile in
  // the gutter rather than a 320pt hero, and the record and notes come above the fold.
  photoTile: {
    marginHorizontal: theme.space1,
    marginTop: theme.space2,
    paddingVertical: theme.space3,
    paddingHorizontal: theme.space2,
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colorBorderStrong,
    borderRadius: theme.radiusMedium,
    alignItems: 'center',
    gap: theme.space1,
  },
  heroEmptyText: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    fontWeight: theme.fontWeightMedium,
  },
  heroEmptyHint: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextTertiary,
    textAlign: 'center',
    paddingHorizontal: theme.space4,
  },
  body: {
    paddingHorizontal: theme.space3,
    paddingTop: theme.space3,
  },
  when: {
    ...textStyles.heading,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  recordLine: {
    ...textStyles.caption,
    color: theme.colorTextSecondary,
    marginTop: theme.space0_5,
  },
  // The measured value, sized as the event's own fact — under the date, above
  // everything derived. Primary ink, no tint: a weight reading carries no verdict, so
  // it must not borrow a colour that reads as one.
  weightValue: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    marginTop: theme.space2,
  },
  exifAttribution: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    marginTop: theme.spaceMicro,
  },
  section: {
    marginTop: theme.space3,
  },
  sectionLabel: {
    marginBottom: theme.space1,
  },
  foodProduct: {
    fontSize: theme.textLG,
    fontWeight: theme.fontWeightMedium,
    color: theme.colorTextPrimary,
  },
  foodBrand: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    marginTop: theme.spaceMicro,
  },
  // The drug-name row as a link to the drug-library screen. Row layout so the
  // chevron sits at the trailing edge; minHeight clears the 44pt tap-target floor
  // without padding overshoot over the two-line name/strength block.
  drugLibraryLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: theme.hitTarget,
  },
  // The combo cross-link (B-156 PR B4). Accent text + chevron so it reads as a
  // navigation affordance to the paired event. alignSelf flex-start so the tap target
  // hugs the label; minHeight clears the 44pt floor without padding overshoot; maxWidth
  // truncates a long food name at the body edge rather than overflowing.
  comboLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spaceMicro,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginTop: theme.space1,
    minHeight: theme.hitTarget,
  },
  comboLinkText: {
    fontSize: theme.textMD,
    color: colorRoles.action.onLight,
    fontWeight: theme.fontWeightMedium,
    flexShrink: 1,
  },
  // CUL-382 — the in-doubt pill, on the shared Badge's symptom variant since CUL-1912 (it
  // carries the rose INK on the light rose, C-1). It never shrinks; the drug name in the
  // label yields first.
  inDoubtTag: {
    flexShrink: 0,
  },
  // The retroactive combo entry (B-325). Accent text, ≥44pt tap target (the 3am-test
  // floor) via minHeight; a top hairline so it reads as a distinct, optional add-on beneath
  // the intake/cross-link block, never a peer of the logged act. The quietest actionable
  // line on the screen (Principle 1 — the no-med majority reads past it).
  addMedRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorder,
    marginTop: theme.space2,
    paddingTop: theme.space2,
    minHeight: theme.hitTarget,
    justifyContent: 'center',
  },
  addMedText: {
    fontSize: theme.textMD,
    color: colorRoles.action.onLight,
    fontWeight: theme.fontWeightMedium,
  },
  notes: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    lineHeight: theme.lineHeightBody,
  },
  // Calm informational box for the §6.4 double-dose check — matches the
  // read-only banner treatment (neutral surface, secondary text), deliberately
  // NOT the rose symptom tint: a gentle heads-up, never an alarm (Principle 4).
  doubleDoseNote: {
    marginTop: theme.space3,
    // White on Home's ground (P11): the shipped neutral fill IS the ground now.
    backgroundColor: theme.colorSurface,
    borderRadius: theme.radiusSmall,
    padding: theme.space2,
  },
  doubleDoseText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
  },
  // The in-doubt resurface note (B-156 PR B3). A soft-rose box — the same calm concern
  // register as the History "Unconfirmed" tag and the adherence chips' downgrade colour,
  // so the two surfaces agree — but never an alarm (no icon, no exclamation; Principle 4).
  inDoubtNote: {
    marginTop: theme.space2,
    backgroundColor: theme.colorEventSymptomLight,
    borderRadius: theme.radiusSmall,
    padding: theme.space2,
  },
  inDoubtNoteText: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    lineHeight: theme.lineHeightBody,
  },
  removeRow: {
    marginTop: theme.space4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorder,
    minHeight: theme.hitTarget,
    justifyContent: 'center',
  },
  removeRowText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.destructive.onLight,
  },
  loadingState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: theme.space1,
  },
});
