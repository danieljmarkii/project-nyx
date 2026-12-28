import { useEffect, useRef, useState } from 'react';
import {
  Alert, Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet,
  TouchableOpacity, View,
} from 'react-native';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { ChevronDown } from 'lucide-react-native';
import { theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { EmptyState } from '../ui/EmptyState';
import { usePetStore } from '../../store/petStore';
import { EVENT_TYPES, EventTypeKey, hasPerIncidentRead } from '../../constants/eventTypes';
import { commitToneOf } from '../../lib/commitTone';
import { useMomentStore, type MomentTone } from '../../store/momentStore';
import { GroupedEventGrid } from './EventTypePicker';
import { SimpleEventConfirm, SHEET_HEADER_DISC } from './SimpleEventConfirm';
import { summarizeLoggedRecord, type LoggedRecord } from '../../lib/completionCard';
import { WeightConfirm } from './WeightConfirm';
import { SheetLogBeat } from './SheetLogBeat';
import { PetSwitcherPanel } from '../pet/PetSwitcherSheet';
import { PetAvatar } from '../pet/PetAvatar';
import { discardGuardCopy, type ConfirmDraft } from '../../lib/discardGuard';
import { noPetToLogForCopy } from '../../lib/logCopy';
import { savedWeightDoor } from '../../lib/historyDoors';
import type { SavedWeight } from '../../lib/weightLog';
import type { LogSheetConfirmType } from '../../store/uiStore';
import { useSheetMotion, type SheetVeil } from '../motion/sheetMotion';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { useAppActive } from '../../hooks/useAppActive';
import type { FloorAnnouncement } from '../../lib/incidentFloorPreview';
import { useAuthStore } from '../../store/authStore';
import { cachedAiConsent, loadAiConsent } from '../../store/aiConsentStore';
import { useSheetCap, useSheetMaxHeight } from '../../hooks/useLayoutClass';

// Resolved once at module scope — a literal, shared with the FAB menu (CUL-717).
const noPetCopy = noPetToLogForCopy();

// The app's one "start a log" surface, as a bottom sheet over the current screen (B-745).
// Every in-app door opens it through `store/uiStore.ts` and the one root mount in
// `components/log/LogSheetHost.tsx` (CUL-503): the FAB's More events and its Vomit /
// Loose stool quick taps, the Home nudge, Ask's empty record and the day summary. The
// full-screen /log picker remains only for the widget's log chip, which arrives as a
// deep link and so needs a route to land on.
//
// `initialType` (CUL-504) opens the sheet straight at the confirm for one type — the
// FAB's quick taps, which name the event before the sheet opens. Null opens the grid.
//
// PR 3 — the one-surface confirm. The sheet is now a three-stage flow:
//   'grid'    → the grouped picker (frame 1; the family grid of the W1 frame, with
//               Cough / Sneeze under Breathing).
//   'confirm' → a simple event (symptom / stool / Other) completes IN PLACE via
//               SimpleEventConfirm — the picker never leaves the sheet, Home never
//               leaves the screen (frames 2–3). A weight completes in place too, on
//               its own stage (WeightConfirm, CUL-3352). Meal / Medication still route
//               to their own screens (they have their own pickers).
//   'done'    → the completion beat lands in the sheet, then it closes.
// Presentation + step structure only (§1): the write goes through lib/simpleEvent,
// the same path the full-screen flow uses, so no data semantics change.
//
// Chrome matches SheetShell / PetSwitcherSheet so every sheet dims, grabs and rounds
// identically. The pet switcher lives on the grid title and renders PetSwitcherPanel
// as a LAYER INSIDE this Modal (CUL-662). It used to be a sibling <Modal>, which on
// iOS is the classic unreliable case — a second Modal presented while one is already
// up either fails to present or presents detached, leaving `switcherVisible` stuck
// true with nothing on screen and the sheet untappable until the app was killed. In
// the confirm/done stages there is no switcher — the pet is fixed at grid→confirm
// (SimpleEventConfirm names it), which IS write-time identity here since nothing can
// switch it mid-confirm (multi-pet §6).

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Open straight at the confirm for this type rather than at the grid (CUL-504). Read
   *  at MOUNT, so a host that wants it honoured mounts a fresh sheet per open (the
   *  one host, LogSheetHost, keys it per open); null or absent opens the grid. */
  initialType?: LogSheetConfirmType | null;
  /** Whose veil is on screen as this open starts (CUL-1642): `'handed'` from the fan,
   *  whose veil is this sheet's colour and is already up; `'own'` otherwise. Read when
   *  the Modal is shown. */
  veil?: SheetVeil;
  /** The tick this sheet's veil is at full; the fan drops its own here. */
  onVeilTaken?: () => void;
  /** A commit after the Modal has gone down at the end of the exit. The host mounts the
   *  next open's sheet only after this, so two Modals never share a commit (C-14). */
  onExited?: () => void;
}

type Stage = 'grid' | 'confirm' | 'done';

// Which types complete in the sheet vs. route to their own screen. Meal (food picker) and
// Medication (med picker) each need a dedicated flow; everything else completes here.
function routesOut(type: EventTypeKey): boolean {
  return type === 'meal' || type === 'medication';
}

// The title row's CONTENT — the pet's disc and the sentence naming it. One
// definition, two hosts (CUL-682): the multi-pet switch control and the single-pet
// plain View. Shared rather than duplicated so the switchable and the inert row
// cannot drift apart — the only thing that should differ between them is the
// affordance, never the identity.
//
// CUL-679 — the pet's face leads the row, as it does everywhere else the app names
// the active pet (Home header, the FAB's "Logging for" chip, every row of the
// switcher the owner just tapped).
//
// It matters HERE and not on Home because the eight tiles below are pet-independent:
// nothing else on screen moves, so without this the entire confirmation of a switch
// is four characters changing at the top of the sheet, with the finger still resting
// where the switcher row was. Two similarly-named pets and that fails a glance-check
// on the one surface where the wrong answer writes a health row.
//
// Rendered for a SINGLE-pet household too (R5-1, PM-ruled 2026-08-29). Multi-pet
// §3.1 suppresses the CHEVRON — the switch affordance — not the pet's identity, and
// the Home header already draws the disc for a one-pet account. It also keeps this
// row and the confirm's header on the same leading disc, so stage 1 → stage 2 swaps
// the disc's contents instead of sliding the title 38pt sideways.
//
// Takes the name and photo as values rather than the pet, because both callers have
// already narrowed `activePet` to non-null — the grid does not render without a pet
// (CUL-681), and re-admitting an optional pet here would re-open the "your pet"
// fallback that rendered a confident "Y" disc for a pet that was not there.
//
// CUL-1642 — the title takes the FAB chip's form: a quiet "Logging for" eyebrow over the
// pet's name on its own line, so the sheet that rises out of the fan names the pet in the
// words the chip just used (the chip and the title were "Logging for" and "Log for", a
// seam the PM read on device; this reopens CUL-682's copy split, ruled before the seam
// was examined). The NAME NEVER TRUNCATES: it is the wrong-pet safeguard, so a long one
// wraps onto a second line rather than ellipsing, exactly as the chip's does.
function TitleRowContent({ name, photoPath }: { name: string; photoPath: string | null }) {
  return (
    <>
      <PetAvatar name={name} photoPath={photoPath} size={SHEET_HEADER_DISC} />
      {/* The column's flexShrink is what lets a long name wrap inside the row instead of
          pushing the chevron off the end. */}
      <View style={styles.titleCol}>
        <ThemedText style={styles.titleEyebrow} numberOfLines={1}>Logging for</ThemedText>
        <ThemedText style={styles.title} testID="log-sheet-title-name">{name}</ThemedText>
      </View>
    </>
  );
}

export function EventTypeSheet({
  visible, onClose, initialType = null, veil = 'own', onVeilTaken, onExited,
}: Props) {
  const sheetCap = useSheetCap();
  const { pets, activePet } = usePetStore();
  const insets = useSafeAreaInsets();
  // The sheet's height cap, in POINTS (CUL-755) — see the avoider below for why it is
  // neither a percentage nor a property of the avoider. Read from the window rather
  // than hardcoded so it survives rotation and iPad multitasking. A short window (the SE,
  // the folded Duo) takes the shared short-sheet height instead (CUL-2246); both are
  // re-read on every render, so a fold re-sizes an open sheet.
  const { height: windowHeight } = useWindowDimensions();
  const sheetMaxHeight = useSheetMaxHeight(insets.top) ?? windowHeight * 0.8;
  const [switcherVisible, setSwitcherVisible] = useState(false);

  // ── ONE VEIL, ONE PHYSICS (CUL-1642) ──────────────────────────────────────
  // The Modal presents with no animation of its own, and the shared sheet motion moves
  // what is inside it: the veil holds (handed from the fan) or fades up (every other
  // door), and only the sheet rises, on the app's settle; a crossfade under Reduce
  // Motion. Every door reaches this sheet through the one host, so every door gets the
  // same rise. The window's height is the travel: far enough to start off screen.
  const appActive = useAppActive();
  const motion = useSheetMotion({
    visible, veil, travelPt: windowHeight, appActive, onVeilTaken, onExited,
  });

  // ── WHERE AN OPEN STARTS (CUL-504) ───────────────────────────────────────────
  // A quick tap names its event before the sheet opens, so the sheet starts at that
  // event's confirm instead of the grid. Decided in the state INITIALISERS, so it is
  // true of the very first render: never in an effect, which runs after the first
  // commit and would show the grid for a frame under the finger of an owner who already
  // said what happened, and never as a setState during render, which is what this was
  // first built as and what the host test caught. That shape races the reset effect
  // below: its no-op sets at mount are queued in another lane, and React replays them
  // AFTER the render-phase update, so an open through the store landed on the grid.
  //
  // So `initialType` is read at MOUNT, and the one host (LogSheetHost) mounts a fresh
  // sheet for every open by keying it per open. A close keeps the instance, so the
  // sheet still makes its exit; the next open replaces it once it has.
  //
  // The pet is captured here exactly as a grid tap captures it in handleSelect: the
  // confirm has no switcher, so this is the pet the confirm writes for. With no active
  // pet the open stays on the grid stage, which renders the no-pet copy (CUL-681)
  // rather than a confirm with no one to write for.
  const openAtConfirm = visible && !!initialType && !!activePet;
  const [stage, setStage] = useState<Stage>(openAtConfirm ? 'confirm' : 'grid');
  // The event being confirmed + the pet it writes to, captured at grid→confirm (or at
  // the open, for an `initialType` open).
  const [confirm, setConfirm] = useState<{ type: EventTypeKey; petId: string; petName: string } | null>(
    () =>
      openAtConfirm && initialType && activePet
        ? { type: initialType, petId: activePet.id, petName: activePet.name }
        : null,
  );
  const [beatTone, setBeatTone] = useState<MomentTone>('calm');
  // CUL-614 — what the beat SAYS, composed once from the record the confirm just
  // wrote. Held in state rather than recomputed on render so the sentence is fixed at
  // commit time: summarizeLoggedRecord resolves "today"/"yesterday" against a live
  // clock, and a beat that re-derived mid-dwell could change its own words at local
  // midnight. Null only before the first commit of a given open.
  const [beatSentence, setBeatSentence] = useState<string | null>(null);
  // CUL-964 — the row the beat is speaking for, so its Undo has a target the register
  // can check itself against. Held beside the sentence and reset with it: the pair
  // describes one commit, and a stale id here would point Undo at the previous log.
  const [beatEventId, setBeatEventId] = useState<string | null>(null);
  // CUL-802 — the event id to land the owner on once the beat finishes, set only
  // for a PHOTOGRAPHED vomit/stool (the logs with a per-incident read on the way).
  // Null for everything else, which keeps the shipped "beat, then the sheet closes
  // onto Home" path byte-identical. Decided at commit time rather than at onDone:
  // by then the confirm is unmounted and its photo state is gone.
  const [landOnEventId, setLandOnEventId] = useState<string | null>(null);
  // CUL-3352 — the saved weight's door, once tapped: where the beat hands the owner on.
  const [landOnDoor, setLandOnDoor] = useState<ReturnType<typeof savedWeightDoor>['href'] | null>(null);
  // The door says Record where the tab does (the `record` switch, CUL-3329).
  const recordOpen = useAllowlistFlag('record');
  // CUL-612 — what the confirm currently holds, reported up by SimpleEventConfirm.
  // It lives HERE because the gestures that destroy it are this component's: a
  // backdrop tap and the Android back button both unmount the confirm, so the
  // child cannot intercept them on its own.
  const [draft, setDraft] = useState<ConfirmDraft | null>(null);

  // Liveness: SimpleEventConfirm's write is async, so the owner can dismiss the sheet
  // (backdrop / Android back) while it's in flight. This ref lets handleLogged no-op
  // if that happened, so a write that resolves AFTER a dismiss can't flip a hidden
  // sheet to a stale 'done' beat that would then flash on the next open.
  const visibleRef = useRef(visible);
  // CUL-1835 (frame D0) — the beat offers a photo's read only to an owner who has not
  // answered, so the answer is read when the sheet opens, never at the save.
  const consentUserId = useAuthStore((st) => st.user?.id ?? null);
  useEffect(() => {
    if (visible && consentUserId && cachedAiConsent(consentUserId) === undefined) {
      void loadAiConsent(consentUserId).catch(() => undefined);
    }
  }, [visible, consentUserId]);

  // Every open starts at the grid, unless it names an `initialType` (the state
  // initialisers above). Reset when the sheet is dismissed (by any path — backdrop, the
  // completion beat's onClose, or the host) so a reopen never resurfaces a stale
  // confirm/beat.
  useEffect(() => {
    visibleRef.current = visible;
    // switcherVisible resets with the rest: every path that closes the sheet today
    // already lowers the switcher first, so this is symmetry rather than a live fix
    // — but a stray `true` surviving here would reopen the switcher over the grid on
    // the next open, and it belongs with the four resets it sits beside.
    if (!visible) {
      setStage('grid'); setConfirm(null); setBeatSentence(null); setBeatEventId(null); setDraft(null);
      // Hand the register back if this sheet left while its beat was still on screen
      // — a scrim tap during the beat closes the sheet immediately (nothing to guard
      // once the write has landed), and the payload would otherwise sit visible with
      // nothing painting it until its own timer ran out. Narrowed to OUR payload: a
      // card of any other kind belongs to a surface this sheet knows nothing about.
      const moment = useMomentStore.getState();
      if (moment.visible && moment.payload?.kind === 'sheetBeat') moment.hide();
      // Symmetry with the four above rather than a live fix — handleLogged writes
      // this field on every commit, and handleBeatDone only ever runs after one, so
      // no stale value can reach a push today. It resets with its siblings so that
      // stays true of a future path that shows the beat without re-deciding.
      setLandOnEventId(null);
      setLandOnDoor(null);
      setSwitcherVisible(false);
    }
  }, [visible]);

  // ── THE DISCARD GUARD (CUL-612, §5) ───────────────────────────────────────
  // Every dismissal that would throw away a half-filled confirm goes through
  // here. Two paths do: the backdrop tap and the Android back button. Both are
  // one gesture away from an attached photo the owner took of the thing itself,
  // and today both destroy it without a word.
  //
  // The BACK CHEVRON deliberately does not route through this. It is a labelled,
  // in-flow control whose whole purpose is "wrong type, take me back to the
  // grid" — the owner is choosing to leave, and a dialog on a deliberate choice
  // is friction, not a safety net. The guard is for the gestures that are easy
  // to hit by accident.
  //
  // Nothing to guard once the write has landed ('done'), and nothing to guard on
  // the grid — the tests pin both, because a guard that fires on a clean sheet
  // would put a dialog between the FAB and closing it.
  function requestClose() {
    // Mid-write (CUL-3352): "Discard this log?" would be asked over a row already landing.
    // The beat follows in a moment, with Undo, or the failure is said and the close works.
    if (stage === 'confirm' && draft?.saving) return;
    const copy = stage === 'confirm' && draft ? discardGuardCopy(draft) : null;
    if (!copy) { onClose(); return; }
    Alert.alert(copy.title, copy.body, [
      // "Keep editing" first and non-destructive: the accidental tap is the
      // common case, so the default-weighted answer is the one that loses
      // nothing.
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  }

  // Android back / the OS dismiss gesture. Now that the switcher is a layer inside
  // THIS Modal rather than its own, the Modal's onRequestClose is the only one there
  // is — so it has to peel the top layer first, or back would close the whole sheet
  // out from under an open switcher.
  function handleRequestClose() {
    if (switcherVisible) { setSwitcherVisible(false); return; }
    requestClose();
  }

  // No `petName` fallback here on purpose: the grid renders only WITH an active pet
  // (the stage-'grid' branch below), so a 'your pet' placeholder on this surface
  // would assert a state that can no longer reach it — CUL-681.
  const multiPet = pets.length > 1;

  function handleSelect(type: EventTypeKey) {
    if (routesOut(type)) {
      // Close the sheet, then hand off to the existing sub-flow. Write-time pet
      // identity holds: /log reads the store's active pet at write time.
      onClose();
      router.push(`/log?type=${type}`);
      return;
    }
    // A simple event — complete it in place. Capture the pet now (the confirm has no
    // switcher, so this is the pet the owner selected on the grid).
    const pet = usePetStore.getState().activePet;
    if (!pet) {
      // CUL-681. This used to call onClose(): the sheet vanished, nothing was
      // written and nothing was said — CUL-575's "a failed write is always said",
      // applied to a write that never starts. It now stays PUT, and the grid gate
      // below means there is no tile to tap without a pet in the first place, so
      // this is only the write-time re-read's answer for the instant between a
      // render and a tap. It is deliberately silent because the surface speaks for
      // itself: losing the pet re-renders the grid into the no-pet copy under the
      // owner's finger, which is the message.
      console.warn('[EventTypeSheet] tile tap with no active pet — nothing to write for');
      return;
    }
    setConfirm({ type, petId: pet.id, petName: pet.name });
    setStage('confirm');
  }

  function handleLogged(result: {
    eventId: string; occurredAtIso: string; record: LoggedRecord;
    hasAttachment: boolean; hasNote: boolean; floor: FloorAnnouncement | null;
    /** A weight only: the profile weight the save replaced, for Undo. */
    previousSnapshotKg?: number | null;
    snapshotWrittenKg?: number;
  }) {
    // If the sheet was dismissed while the write was in flight, don't resurface — the
    // event is written and will appear on Home; showing a beat on a hidden/reopened
    // sheet would be a stale flash (the reset effect already returned it to the grid).
    if (!visibleRef.current) return;
    // Tone: never a festive beat over a symptom (Principle 4 / clinical-guardrails), nor
    // over an unclassified Other (CUL-1632). commitToneOf is the one rule, shared with
    // the full-screen /log flow; stool_normal keeps 'celebrate'.
    const tone: MomentTone = commitToneOf(confirm?.type);
    setBeatTone(tone);
    // CUL-614 / §5's sentence rule — the R2 beat now speaks the record the same way
    // the R1 named card does, through the one composer (lib/completionCard →
    // lib/logCopy → describeOccurredAt). Until this, the sheet confirmed a "Found it"
    // vomit with the word "Logged": the app held the window it had just written and
    // said nothing about it, on the surface where the owner is least able to check.
    //
    // CUL-3177 — the row is already on disk when this runs, so nothing here may keep the
    // sheet on the confirm: a sheet left on 'confirm' offers "Discard this log?" over a
    // saved row, and an owner who believes it would log the episode twice. The composer
    // falls back to the type alone, which claims less than the row holds, never more.
    let sentence: string;
    try {
      sentence = summarizeLoggedRecord(result.record, result.occurredAtIso);
    } catch (e) {
      console.error('[EventTypeSheet] saved, but the beat sentence failed:', e);
      sentence = result.record.kind === 'event' ? result.record.typeLabel : 'Saved';
    }
    setBeatSentence(sentence);
    // CUL-802 — the same scope the full-screen /log flow routes on, asked with the
    // same predicate: a photo, on a type whose photo gets a read. `confirm` is the
    // type this write was for (captured at grid→confirm), never a re-read.
    //
    // Engines v3 PR-28b (PMD-14 = A, spec §6 item 2): a PHOTOLESS vomit whose read the
    // phone's own floor puts at call now lands on its record too, as a photographed one
    // does. Call today stays on the completion path, said on the beat.
    const photolessCallNow = !!result.floor && result.floor.self && result.floor.tier === 'call_now';
    const photoGetsRead = result.hasAttachment && !!confirm && hasPerIncidentRead(confirm.type);
    setLandOnEventId(photoGetsRead || photolessCallNow ? result.eventId : null);
    // CUL-964 — hand the commit to the completion register BEFORE the stage moves, so
    // the beat's first frame already has its payload. The register owns the dwell, the
    // touch pause, the staleness guard and the §5.6 commit haptic from here; what it
    // buys is the Undo, which cannot exist without it (`undo()` refuses on `!payload`,
    // and `reverseLoggedEvent` has exactly one route — C-20).
    let offerRead = false;
    try {
      // CUL-1835, frame D0: a photo whose read the record would ask about, unanswered.
      offerRead = photoGetsRead && !!consentUserId && cachedAiConsent(consentUserId) === null;
    } catch (e) {
      console.error('[EventTypeSheet] saved, but the read offer check failed:', e);
    }
    try {
      useMomentStore.getState().showSheetBeat({
        tone,
        eventId: result.eventId,
        occurredAt: result.occurredAtIso,
        hasAttachment: result.hasAttachment,
        hasNote: result.hasNote,
        floorLine: result.floor,
        offerRead,
        // Present only for a weight: absent means "nobody knows", never "none" (CUL-641).
        ...(result.previousSnapshotKg !== undefined
          ? { previousSnapshotKg: result.previousSnapshotKg, snapshotWrittenKg: result.snapshotWrittenKg, hasDoor: true }
          : {}),
      });
    } catch (e) {
      console.error('[EventTypeSheet] saved, but the beat failed to register:', e);
      // No payload means no beat: SheetLogBeat paints its floor line off the payload and
      // only arms its dismissal once the register has taken it, so a beat drawn now would
      // never say the line and never hand off. Leave at once instead, close first and push
      // second (CUL-662): a log the phone's floor spoke about lands on the read the line
      // names (`floor.eventId`, an earlier vomit when not `self`), never on a quiet check.
      // Without a floor, the landing the beat would have made (a photographed read, CUL-802).
      const target = result.floor ? result.floor.eventId : photoGetsRead ? result.eventId : null;
      onClose();
      if (target) router.push(`/event/${target}`);
      return;
    }
    setBeatEventId(result.eventId);
    setStage('done');
  }

  function handleWeightSaved(saved: SavedWeight) {
    handleLogged({
      eventId: saved.eventId,
      occurredAtIso: saved.occurredAtIso,
      record: { kind: 'weight', weightKg: saved.weightKg },
      hasAttachment: false,
      hasNote: false,
      floor: null,
      previousSnapshotKg: saved.previousSnapshotKg,
      snapshotWrittenKg: saved.snapshotWrittenKg,
    });
  }

  // The saved weight's door (CUL-3352), on the pet it was written for. It leaves the way the
  // floor line's does: the beat is dismissed, the sheet closes, and only then the push.
  function handleOpenSavedWeight() {
    if (!confirm) return;
    setLandOnDoor(savedWeightDoor(confirm.petId, recordOpen).href);
    useMomentStore.getState().hide();
  }

  // Where the beat hands the owner off. The sheet is an RN <Modal>, and a pushed
  // screen renders BEHIND one (CUL-662) — so the close comes FIRST and the push
  // second, never the other way round, or the record would be invisible under a
  // sheet the owner has to dismiss to discover it. onClose is a plain state set in
  // the host, so both land in the same commit and the modal dismiss animation plays
  // over a record that is already on the stack — the same ordering the full-screen
  // path gets for free from replace().
  // The beat's floor line opens the read it names (Engines v3 PR-28b). The sheet cannot
  // push over itself (CUL-662), so the read becomes the beat's landing and the beat is
  // dismissed: `handleBeatDone` then closes the sheet first and pushes second, the one
  // order that works, and G5's removed check still applies.
  function handleOpenRaisedRead(eventId: string) {
    setLandOnEventId(eventId);
    useMomentStore.getState().hide();
  }

  function handleBeatDone(removed: boolean) {
    // The same liveness guard `handleLogged` carries, for the same reason and with the
    // same ref. Today it is belt-and-braces: a dismissal that beats the register
    // unmounts the beat in the commit that resets this sheet, so the watcher does not
    // fire — but that rests on scheduler batching rather than on anything asserted, and
    // the cost of being wrong is a `router.push` landing after the owner has left. It
    // is deliberately NOT independently testable from here (the beat is unmounted in
    // every path that would reach it), and saying so is the point: an undocumented
    // blind spot reads as coverage.
    if (!visibleRef.current) return;
    onClose();
    // G5 (CUL-802) — a screen never shows a row that is no longer in the record. The
    // push exists to land a photographed vomit/stool on its own record for the
    // per-incident read; an owner who just reversed that log would be handed a record
    // screen describing a row they removed, with a read arriving over it. `removed`
    // travels from the beat rather than being re-read here: the register's `removed`
    // flag survives the fade but its payload may already belong to another commit.
    if (!removed && landOnEventId) router.push(`/event/${landOnEventId}`);
    else if (!removed && landOnDoor) router.push(landOnDoor);
  }

  const beat = stage === 'done' && confirm && beatSentence && beatEventId ? (
    <SheetLogBeat
      onOpenRaisedRead={handleOpenRaisedRead}
      tone={beatTone}
      title={beatSentence}
      eventId={beatEventId}
      // The pet captured at grid→confirm, NOT a re-read active pet: this names the pet the
      // row was actually written for, and the store's active pet can have moved on by now
      // (the multi-pet queue-then-switch guard the completion payloads carry for the same
      // reason).
      petName={confirm.petName}
      onDone={handleBeatDone}
      door={confirm.type === 'weight_check'
        ? { label: savedWeightDoor(confirm.petId, recordOpen).label, onOpen: handleOpenSavedWeight }
        : undefined}
    />
  ) : null;

  return (
    <Modal
      visible={motion.modalVisible}
      transparent
      // "none", never "slide" (CUL-1642): the platform's slide carries the whole window,
      // veil and all, up the screen. The rise is `motion.sheetStyle`'s.
      animationType="none"
      onShow={motion.onShow}
      onRequestClose={handleRequestClose}
    >
      {/* On its way out the sheet takes no touch: every control in it belongs to an open
          the owner has already closed. */}
      <View style={styles.backdrop} pointerEvents={motion.phase === 'exiting' ? 'none' : 'auto'}>
        {/* Drop the scrim while the switcher layer is up: the panel brings its own,
            identical and in the same place, so the dim transfers with no visible
            change — and never doubles. During the completion beat the scrim stays but
            the beat auto-closes; an early dismiss tap is harmless (already written).
            The same `colorScrim` is the fan's veil (CUL-1642, D2), which is how a
            handed veil changes owner with no visible change. */}
        {/* Hidden rather than unmounted while the switcher is up: the veil's value is
            native-driven, and a native animation must never be started on a node that
            has gone (an exit with the switcher open did exactly that). */}
        <View style={[StyleSheet.absoluteFill, switcherVisible && styles.scrimHidden]} pointerEvents="box-none">
          <Animated.View style={[styles.scrim, motion.scrimStyle]} testID="log-sheet-scrim">
            {!switcherVisible && (
              <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} accessibilityLabel="Close" />
            )}
          </Animated.View>
        </View>
        {/* ── KEYBOARD AVOIDANCE (CUL-755) ────────────────────────────────
            The note field and the summary pill — which IS the save (§0) — are the
            last two rows of the confirm, and this sheet is bottom-anchored. Without
            this the iOS keyboard covered both: ~70pt of a 406pt sheet stayed visible,
            the grabber and most of the header, so the owner typed blind with no
            visible way to commit. Worse, the only control left above the keyboard was
            the back chevron — the deliberately UNGUARDED discard (CUL-612) — so the
            natural escape was the scrim, which raises "Discard this log?". The app was
            offering a discard dialog as the route to finishing a log.

            This is the shape every other note-bearing surface already uses, including
            app/log.tsx for this exact field, so the sheet is never worse than the
            full-screen log at the one moment the owner is typing.

            THE SHEET'S 80% CAP IS A PIXEL VALUE, NOT A PERCENTAGE, and that is
            load-bearing rather than tidy. A percentage resolves against the parent's
            content box; this view is content-sized, so its height is indefinite and a
            `maxHeight: '80%'` on the sheet under here would resolve to NO CONSTRAINT
            — silently deleting the cap, in a way that looks correct in a jest tree and
            on a short confirm and only fails on the tall one.

            Moving that cap up here instead was the obvious fix and it is the WRONG
            one, because RN caps the BORDER box: the keyboard padding lands inside the
            cap, so on an 844pt screen an 80% cap leaves the sheet 675 - 336 = 339pt
            when 508 were actually free. A 406pt confirm would then have to scroll
            ~67pt to reach the summary pill — and "the pill has to be scrolled up to"
            is the exact weakness that got option B rejected. So this view caps at
            100% (all it owes is that the sheet plus the keyboard never exceed the
            screen) and the sheet carries its own cap, in points.

            The scrim and the switcher layer stay OUTSIDE: both are absoluteFill
            against the backdrop, and this view is content-sized and bottom-anchored,
            so its box is only ever about as tall as the sheet. Nested in here the dim
            would stop covering the screen ABOVE the sheet — in every state, keyboard
            or not, rather than merely behind the keyboard. Nothing in either needs to
            move with the keyboard anyway; the switcher is reachable only from the
            grid, which has no fields. */}
        <KeyboardAvoidingView
          style={[styles.avoider, sheetCap]}
          // iOS only, like every other note-bearing screen here — and on Android that
          // is a pass-through rather than a gap: RN's Modal sets SOFT_INPUT_ADJUST_RESIZE
          // on the dialog's OWN window (ReactModalHostView.kt), independent of the
          // manifest, so the window itself resizes and the cap + flexShrink chain below
          // does the rest through an ordinary relayout. Undefined behavior degrades this
          // to a plain View, which is what we want there.
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Animated.View
            testID="log-sheet"
            style={[
            styles.sheet,
            { maxHeight: sheetMaxHeight, paddingBottom: insets.bottom + theme.space2 },
            motion.sheetStyle,
          ]}
            // Assistive-tech containment for the switcher layer. As a sibling Modal the
            // switcher got this from the platform; as a layer it does not, so the sheet
            // hides itself while the switcher is up — otherwise a screen reader walks
            // the event grid behind the scrim and can log for the pet being switched
            // away from. iOS is covered by the panel's own accessibilityViewIsModal;
            // this is the Android half, which has to come from out here.
            importantForAccessibility={switcherVisible ? 'no-hide-descendants' : 'auto'}
          >
            <View style={styles.grabber} />

            {/* ── THE GRID STAGE, GATED ON THERE BEING A PET (CUL-681) ────────────
                The grid does not render without an active pet, so there is no tile
                to tap into a vanish — the ruled shape (PM, 2026-08-29) is the issue's
                "a grid that does not accept taps at all", plus its line of copy.

                One gate closes both halves of the old defect. The in-sheet half was
                handleSelect's bare onClose(); the routes-out half never reached that
                guard at all — Meal/Medication closed the sheet and pushed
                /log, whose pickers are themselves gated on activePet, so the owner
                landed on an empty screen under a "What did your pet eat?" header.

                Not a rare state, either: this sheet mounts unconditionally at the root
                (LogSheetHost) while pets hydrate from a NETWORK read (hooks/usePet.ts) that
                only runs once the session restores — so every cold start has a
                window, and on a failed double-read that hook leaves the store empty
                on purpose. The branch is reactive, so the grid replaces this copy the
                moment the rows land; no reopen. */}
            {stage === 'grid' && !activePet && (
              <EmptyState
                // Forward-looking, and true for each way an owner arrives here
                // (Principle 5 / nyx-voice P3). The wording and its clause ORDER moved
                // to lib/logCopy on CUL-717, when the FAB menu one layer up gained the
                // same state: two capture surfaces expressing one state, whose copy is
                // load-bearing enough that two independent copies would drift. The
                // rationale for the order lives with it there.
                //
                // No action button — CUL-678 keeps management rows off a capture
                // surface, and a push from inside a Modal renders BEHIND it (CUL-662),
                // so a door here would appear to do nothing.
                title={noPetCopy.title}
                body={noPetCopy.body}
                style={styles.noPet}
              />
            )}

            {stage === 'grid' && activePet && (
              <>
                {/* ── ONE ROW, TWO HOSTS (CUL-682) ──────────────────────────────
                    Multi-pet wraps the content in the switch control; single-pet
                    wraps it in a plain View. It used to be ONE TouchableOpacity with
                    `disabled={!multiPet}`, which is a different claim than it looks:
                    RN propagates `disabled` into `accessibilityState.disabled`
                    (TouchableOpacity.js) and iOS maps that to
                    UIAccessibilityTraitNotEnabled (RCTViewComponentView.mm), which
                    VoiceOver speaks as "dimmed". So a one-pet household was told a
                    control was unavailable on a row where there is no control at all
                    — and the row stayed a focusable responder while being inert.

                    The VISUAL suppression was always right (no chevron, no chrome —
                    multi-pet §3.1/§7.8 keeps multi-pet chrome away from a one-pet
                    account); only the announcement was wrong. Suppressing chrome is
                    not the same act as claiming a control exists but is off, and one
                    prop was doing both.

                    The single-pet row carries its own label rather than leaning on
                    the text: since CUL-1642 the eyebrow and the name are two Texts, so
                    without one node the reader would stop on the disc, the eyebrow and
                    the name separately (C-8: a label rejoins a split string). The name
                    wraps rather than ellipsing now, so nothing is cut either way.
                    `accessible` is what makes the View one node the label applies to;
                    without it the label is inert and the disc + text stay separate
                    stops. */}
                {multiPet ? (
                  <TouchableOpacity
                    style={styles.titleRow}
                    onPress={() => setSwitcherVisible(true)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`Logging for ${activePet.name} — switch pet`}
                  >
                    <TitleRowContent name={activePet.name} photoPath={activePet.photo_path} />
                    <ChevronDown size={18} color={theme.colorTextSecondary} strokeWidth={1.75} />
                  </TouchableOpacity>
                ) : (
                  <View
                    style={styles.titleRow}
                    // One node, one announcement: "Logging for Nyx", no role and no
                    // disabled trait. `accessible` is load-bearing — without it the
                    // label never applies and the disc, the eyebrow and the name stay
                    // three separate stops.
                    accessible
                    accessibilityLabel={`Logging for ${activePet.name}`}
                  >
                    <TitleRowContent name={activePet.name} photoPath={activePet.photo_path} />
                  </View>
                )}
                <ScrollView style={styles.gridScroll} showsVerticalScrollIndicator={false}>
                  {/* species reads the store's active pet reactively, so a switch in
                      the panel above re-filters the grid before the next tap (§3). */}
                  <GroupedEventGrid
                    onSelectType={handleSelect}
                    species={activePet.species}
                  />
                </ScrollView>
              </>
            )}

            {/* CUL-3162 — the confirm stays mounted through 'done': the pill the owner
                pressed closes into the check and the sentence stays as the receipt, and
                the beat's line lands UNDER the bar rather than replacing the sheet's
                content. One element across both stages, so its state (the frozen
                sentence, the committed row) is never remounted away.

                `beatSentence` is set in the same handler that sets 'done', so the pair
                cannot separate; gating on it keeps the beat's required title honest
                without a fallback string that would re-open the bare-"Logged" door. */}
            {(stage === 'confirm' || stage === 'done') && confirm && (
              confirm.type === 'weight_check' ? (
                // No way back to the grid, by design: the header's close is the sheet's own,
                // through the same guard as a tap outside it.
                <WeightConfirm
                  petId={confirm.petId}
                  petName={confirm.petName}
                  onClose={requestClose}
                  onSaved={handleWeightSaved}
                  onDraftChange={setDraft}
                  beat={beat}
                />
              ) : (
                <SimpleEventConfirm
                  type={confirm.type}
                  petId={confirm.petId}
                  petName={confirm.petName}
                  onBack={() => { setStage('grid'); setConfirm(null); setDraft(null); }}
                  onLogged={handleLogged}
                  onDraftChange={setDraft}
                  beat={beat}
                />
              )
            )}
          </Animated.View>
        </KeyboardAvoidingView>

        {/* The pet switcher, as the top LAYER of this Modal — never a second one.

            captureSurface (CUL-678) drops its "Add a pet" / "Archived pets" rows:
            this sheet exists to record something, and both of those leave it — the
            sheet closes, and "Add a pet" additionally makes the new pet active
            device-wide, so a mis-tap costs the log AND re-points the app. Both rows
            still live on the Home header and the Pet tab.

            onNavigateAway stays wired even though no row can now fire it. It is the
            contract for a Modal host that DOES show those rows — a pushed screen
            renders BEHIND an RN Modal, so without it the owner taps a navigating row
            and nothing appears to happen — and re-showing the rows here without
            re-adding this would bring CUL-662 back invisibly. It goes straight to
            onClose rather than requestClose: the switcher is only reachable from the
            grid title, so there is never a half-filled confirm to guard here. */}
        <PetSwitcherPanel
          visible={switcherVisible}
          animated
          captureSurface
          style={StyleSheet.absoluteFill}
          onClose={() => setSwitcherVisible(false)}
          onNavigateAway={onClose}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.colorScrim,
  },
  scrimHidden: {
    opacity: 0,
  },
  // The keyboard-avoiding host (CUL-755). Its only job is that the sheet PLUS the
  // keyboard never exceed the screen: RN caps the border box, so with behavior
  // 'padding' the keyboard's height sits inside this 100% and the sheet is squeezed
  // into whatever is left above it. The sheet's own 80% cap lives on the sheet.
  //
  // Deliberately NOT the home for that cap, tidier though it looks: 80% here is 80%
  // of the screen INCLUDING the keyboard padding, so it would hand a 406pt confirm
  // 339pt on an 844pt screen and push the save below the fold with 508pt free. The
  // percentage resolves fine here (the backdrop is flex:1) — it answers the wrong
  // question.
  avoider: {
    maxHeight: '100%',
  },
  sheet: {
    backgroundColor: theme.colorSurface,
    borderTopLeftRadius: theme.radiusLarge,
    borderTopRightRadius: theme.radiusLarge,
    paddingTop: 10,
    // maxHeight is set INLINE, in points, off the window height — a percentage here
    // would resolve against a content-sized parent and vanish (see the avoider).
    //
    // flexShrink is what lets the sheet give height up to the keyboard: RN defaults it
    // to 0 (unlike the web), so without it the sheet keeps its natural height and
    // overflows the avoider's 100% instead of being squeezed above the keyboard. Same
    // mechanism the grid's gridScroll uses one level down, and the confirm's container
    // now uses inside that.
    flexShrink: 1,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: theme.radiusFull,
    backgroundColor: theme.colorBorderStrong,
    alignSelf: 'center',
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: 44,
    paddingHorizontal: theme.space3,
  },
  // With a leading disc and a trailing chevron on the row, the column has to be the
  // thing that shrinks, or a long name pushes the chevron off the end instead of
  // wrapping inside its own width.
  titleCol: {
    flexShrink: 1,
  },
  // The chip's eyebrow, verbatim in size and ink (FAB's `logForLabel`).
  titleEyebrow: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  title: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  gridScroll: {
    flexShrink: 1,
  },
  // The no-pet copy sits where the grid would (EmptyState's top-anchored 'inset'),
  // with the padding the eight tiles used to supply so the sheet does not collapse
  // to a sliver of text against its own rounded top.
  noPet: {
    // Overrides EmptyState's top-anchored 'inset' padding, which is sized to sit
    // below a screen header this sheet does not have — 64pt would leave the copy
    // floating off the grabber. The bottom pad stands in for what the eight tiles
    // used to give the sheet, so it does not collapse to a sliver of text.
    paddingTop: theme.space4,
    paddingBottom: theme.space3,
  },
});
