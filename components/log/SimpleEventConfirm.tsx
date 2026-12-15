import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  View, StyleSheet, TouchableOpacity, TextInput, Image, Alert, Platform, ScrollView, Animated, Keyboard,
} from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance } from 'react-native';
import type { Insets } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as ImagePicker from 'expo-image-picker';
import { ChevronLeft, Clock, Camera, Pencil } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { ThemedText } from '../ui/ThemedText';
import { EventIcon } from '../event/EventIcon';
import { WhorlSpinner } from '../brand/WhorlSpinner';
import { EVENT_TYPES, EventTypeKey, SYMPTOM_TYPES, hasPerIncidentRead } from '../../constants/eventTypes';
import {
  buildTimeFields, resolveTimeModeChange, resolveFoundModeChange,
  sourceAfterPointEdit, refreshedNowPoint, DEFAULT_WINDOW_SPAN_MS,
} from '../../lib/eventTimeEdit';
import type { TimeMode, FoundMode } from './TimeConfidenceField';
import { summarizeSimpleEvent, confirmTimeRowLabel } from '../../lib/logCopy';
import { summarizeLoggedRecord, type LoggedRecord } from '../../lib/completionCard';
import { insertSimpleEvent } from '../../lib/simpleEvent';
import { pickPhotoSource, type PhotoSource } from '../../lib/photoSource';
import { useSubmitGuard } from '../../hooks/useSubmitGuard';
import { useAppActive } from '../../hooks/useAppActive';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useChoiceTravel, useLineCrossfade } from '../motion/choiceMotion';
import { LOG_IT_MOTION, useLogItMorph } from '../motion/completionMotion';
import { PressSettle } from '../ui/PressSettle';
import { CompletionMark } from '../ui/CompletionMark';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { commitToneOf } from '../../lib/commitTone';
import { useMomentStore } from '../../store/momentStore';
import { reducedMotionNow } from '../../store/reducedMotionStore';
import { selectChip } from '../../lib/haptics';
import { useEventStore } from '../../store/eventStore';
import type { ConfirmDraft } from '../../lib/discardGuard';
import { formatTime, exifDateToISO, trustedPastExifIso, formatExifAttribution } from '../../lib/utils';
import type { FloorAnnouncement } from '../../lib/incidentFloorPreview';

// The one-surface confirm (B-745 PR 3, round-4 mock frames 2–3). A simple event
// (symptom / stool / Other) completes here IN PLACE of the picker grid: the app can
// already fully describe the row it's about to write, so this is a CONFIRMATION, not
// a form (the B-614 line) — it wears the shipped teal confirm register, and the live
// summary pill IS the save. No data semantics change (§1): the time model is B-010
// (buildTimeFields), the photo still triggers the per-incident AI read, and the
// write goes through the shared lib/simpleEvent so the full-screen /log flow and this
// can't drift.
//
// Host-agnostic: it owns the confirm inputs (time / photo / note) and does the
// write + optimistic prepend, then calls onLogged so the host plays the completion
// beat where it belongs (in the sheet, in place). onBack returns to the grid.

interface Props {
  type: EventTypeKey;
  // The pet this event is written for — captured by the host when it entered the
  // confirm (the sheet has no switcher here, so the pet is fixed at grid→confirm and
  // this IS write-time identity; multi-pet §6). Named in the header so the owner sees
  // exactly which pet the record lands on.
  petId: string;
  petName: string;
  onBack: () => void;
  // CUL-614 — the result carries the RECORD, not a display string, so the host's
  // completion beat derives its sentence through lib/completionCard exactly as the
  // named card does (§5's sentence rule). Structured on purpose: there is nowhere
  // here to put a pre-composed "Logged", which is what makes the rule hold by shape
  // rather than by review (the CUL-606 argument, applied to the R2 register).
  //
  // `hasAttachment` rides along for CUL-802: the host decides where the owner lands
  // after the beat, and a photographed vomit/stool lands on its record. Only this
  // component knows whether a photo was attached, and the record shape deliberately
  // cannot carry it (it describes the TIME claim, nothing else) — so it is its own
  // field rather than a widening of `record`.
  //
  // `hasNote` rides along for the same reason one field over (CUL-645 widened by
  // CUL-869, applied here by CUL-964): the beat's Undo confirms before it removes
  // anything the owner cannot make again, and this confirm is the ONE path that can
  // produce both — it offers a photo and a note on the same screen. Re-logging the
  // event is easy; re-writing the sentence she typed at 2am about what she saw is not,
  // and no surface in the app exposes a soft-deleted one.
  onLogged: (result: {
    eventId: string;
    occurredAtIso: string;
    record: LoggedRecord;
    hasAttachment: boolean;
    hasNote: boolean;
    /** Engines v3 PR-28b: the read this log raised to a call on the phone's own floor. */
    floor: FloorAnnouncement | null;
  }) => void;
  /** CUL-612 — what the owner has put into this confirm so far, so the HOST can
   *  guard its own dismissal paths (a backdrop tap destroys this component, and a
   *  component cannot guard the gesture that unmounts it). Reported on change
   *  rather than pulled through a ref: the host renders the alert, so the host
   *  needs the draft in render scope, not at call time. */
  onDraftChange?: (draft: ConfirmDraft) => void;
  /** CUL-3162 — the completion beat's line, rendered UNDER the bar once the write has
   *  committed. The host owns it (the register's presentation, `SheetLogBeat`); this
   *  component only gives it a place, so the confirm the owner pressed stays on screen
   *  as the receipt instead of being swapped for the beat. */
  beat?: ReactNode;
}

type OpenPicker = 'point' | 'latest' | 'earliest' | null;

// Header glyph tint — the symptom family reads rose (identity, never a verdict —
// §2), everything else neutral. DERIVED from SYMPTOM_TYPES ∪ {stool_normal} rather
// than kept as a third hand-list (§6's pairing rule allows exactly two tint/haptic
// predicates — the picker's CATEGORY_TINT and SYMPTOM_TYPES — and this is the
// picker's rose set by definition: stool_normal is the one documented divergence,
// rose-tinted but never symptom-haptic'd). A new symptom leaf joins here for free.
function isRoseType(type: EventTypeKey): boolean {
  return SYMPTOM_TYPES.has(type) || type === 'stool_normal';
}

// The leading disc on this sheet's header, shared with the GRID stage's title row
// (CUL-679) so stage 1 → stage 2 is a disc swapping its contents in place rather
// than a header that jumps sideways. Exported rather than restated: the two rows
// already share their gap, height and gutters, and a second literal 30 is one
// tuning pass away from disagreeing with this one silently.
export const SHEET_HEADER_DISC = 30;

// The gap between "Vomit —" and the pet's name when they share a line (CUL-726).
// Sized to the space it REPLACES: splitting one string into two Texts drops the
// literal space between the dash and the name, and Geist SemiBold's space is 4.0px
// at textLG — so 4 restores the undivided string's spacing exactly rather than
// approximating it. It stays fixed while the text scales, which is deliberate: by
// the size where 4px would read tight, the two halves are on separate lines anyway.
const HEADER_SPAN_GAP = 4;

export function SimpleEventConfirm({ type, petId, petName, onBack, onLogged, onDraftChange, beat }: Props) {
  const prependEvent = useEventStore((s) => s.prependEvent);
  // The summary pill IS the write, so it needs the SAME hardened ref-latch guard the
  // picker tiles use (B-336) — a `useState` flag only disables after React commits,
  // so a fast double-tap in the async gap would run the write (and the AI read) twice.
  // The ref latches synchronously on the first tap.
  const guardSubmit = useSubmitGuard();
  const appActive = useAppActive();
  const reducedMotion = useReducedMotion();
  // The photo trip is the longest gap on this sheet and the one thing that may
  // legitimately move the time (EXIF). The latch keeps the foreground effect out of
  // that decision — runPicker settles the point on its own way back, so the effect
  // can never race in and overwrite an EXIF stamp with the wall clock.
  const photoInFlight = useRef(false);

  const typeLabel = EVENT_TYPES[type].label;
  const rose = isRoseType(type);
  // The photo sub-line only PROMISES a read for the types that actually get one —
  // for lethargy / itch / Other the photo is just an attachment, so claiming "I can
  // read it for signs" there would promise a read that never happens
  // (clinical-guardrails: never assert a capability the record won't deliver).
  //
  // Asked through the shared predicate rather than a local set (CUL-802). This was a
  // hand-listed `PHOTO_READ_TYPES` whose membership happened to match — exactly the
  // "second list that agrees today" hasPerIncidentRead's docstring names as the
  // failure mode. It now cannot disagree with what insertSimpleEvent actually fires,
  // or with where this very confirm sends the owner afterwards: one leaf added in
  // one place would otherwise promise a read on a screen that never shows one.
  const readsPhoto = hasPerIncidentRead(type);
  // Per-leaf capture contract (taxonomy §6/§7, D10 — CUL-675). A witnessed-by-
  // construction leaf (cough/sneeze) renders NO Saw it / Found it pair — there is
  // nothing to "find", so a window claim is unwritable by construction (the B-448
  // leak class); timeMode stays 'saw' and the row's "Change time" covers late
  // logging. A leaf without visual evidence (hasPhoto false) renders no photo row
  // at all. Every pre-W1 simple type keeps both affordances, so the sheet's
  // existing confirms are byte-identical.
  const witnessedOnly = EVENT_TYPES[type].confidenceModel === 'witnessed';
  const offersPhoto = EVENT_TYPES[type].hasPhoto;

  // B-010 time state — the same machine app/log.tsx holds inline, reduced to the
  // two confidences AC-FOUND scopes this surface to: witnessed ('saw') and window
  // ('found' → open-ended or bounded). "Around a time" (estimated) is deliberately
  // not offered here (round-4 mock; AC-FOUND names witnessed/window only).
  const [occurredAt, setOccurredAt] = useState(() => new Date());
  // 'now', not 'manual' (CUL-576) — the sheet's opening time is the app's own
  // clock assumption, and `occurred_at_source` is the record of that, kept so a
  // reader can tell it apart from an owner-backfilled one. No server lane reads
  // it yet (the report and the engine read only the confidence; CUL-1638 is the
  // ruling on whether one should), so the column is stored truth, not a live
  // input. Claiming 'manual'
  // over a value nobody chose is the B-525 mislabel from the other side. The
  // full-screen path (app/log.tsx) carries the same default and the same reason.
  const [occurredAtSource, setOccurredAtSource] = useState<'manual' | 'exif' | 'now'>('now');
  const [timeMode, setTimeMode] = useState<TimeMode>('saw');
  const [foundMode, setFoundMode] = useState<FoundMode>('before');
  const [earliest, setEarliest] = useState<Date | null>(null);
  const [foundLatest, setFoundLatest] = useState<Date>(() => new Date());
  const [openPicker, setOpenPicker] = useState<OpenPicker>(null);
  // The window editor is collapsed by default (mock frame 3: "Adjust window") — a
  // fresh "Found it" is honest in one tap (open-ended, latest = now) and refines
  // only if the owner opens it.
  const [windowOpen, setWindowOpen] = useState(false);

  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<{ uri: string; takenAt: string | null; width?: number; height?: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // ── THE COMMIT GATE (CUL-3162) ──────────────────────────────────────────────
  // The row this confirm WROTE, set only after `insertSimpleEvent` resolves. The
  // closed circle, the check and the gold render off this and nothing else, so no
  // check is ever drawn for a log that did not save: a pending write shows the
  // spinner, a failed one returns the pill to Log it with today's alert. Never set
  // on the tap.
  const [committedId, setCommittedId] = useState<string | null>(null);
  const committed = committedId !== null;
  // The sentence the write carried, frozen at the commit. The pill's sentence is the
  // receipt from here on, and a live clock re-rendering it ("today" turning into
  // "yesterday" at midnight) would move the one thing that must stay put.
  const [committedText, setCommittedText] = useState<string | null>(null);
  // Undo removed the row: the check comes off the pill, because a check beside the
  // word "Removed" is two contradictory signals (the beat's own rule).
  const removed = useMomentStore(
    (s) => committedId !== null && s.removed &&
      s.payload?.kind === 'sheetBeat' && s.payload.eventId === committedId,
  );
  // The tone the commit lands with: the one rule both commit paths ask (CUL-1632).
  // The gold is a celebrate beat's alone; a symptom or an Other is the plain check.
  const celebrate = commitToneOf(type) === 'celebrate';
  const [pillWidth, setPillWidth] = useState(0);
  const morph = useLogItMorph({
    committed,
    reduced: reducedMotion,
    celebrate,
    pillWidth,
  });
  const scrollRef = useRef<ScrollViewInstance>(null);
  // The touch pause (§5's dwell rule), over the WHOLE receipt once committed: the beat
  // used to be the sheet's content, so a finger resting anywhere on it held the dwell.
  // The beat's own line stops its touches from reaching here (its dialog owns release).
  const pauseDwell = useMomentStore((s) => s.pauseDwell);
  const resumeDwell = useMomentStore((s) => s.resumeDwell);

  // CUL-576 — re-derive the clock assumption when the sheet is re-entered.
  //
  // The photo branch in runPicker covers the common gap; this covers the long tail,
  // a half-filled confirm left open while the phone is put down and picked back up.
  // Rising edge only, and 'inactive' counts as leaving (useAppActive reads the iOS
  // app-switcher and an incoming call as not-active), which is the transition a
  // restored sheet actually makes. `timeShape` deliberately does not see this move:
  // the app re-deriving its own assumption is not the owner's work, so the discard
  // guard stays quiet (see the baseline note below).
  const wasAppActive = useRef(appActive);
  useEffect(() => {
    const returned = appActive && !wasAppActive.current;
    // The edge is consumed BEFORE the guard, deliberately: a skip here means the
    // photo path owns the point on this trip, not that the re-derive is owed later.
    wasAppActive.current = appActive;
    if (!returned || photoInFlight.current) return;
    // Tapped or written (CUL-3162): the write took its time at the tap, and the rows
    // are the receipt of that row, so a re-derived point would show a time the record
    // does not hold. A failed write clears `submitting`, and the next return re-derives.
    if (committedId !== null || submitting) return;
    setOccurredAt((prev) => refreshedNowPoint(prev, occurredAtSource, new Date()));
  }, [appActive, occurredAtSource, committedId, submitting]);

  // The single derivation (shared with the full-screen path via lib/eventTimeEdit):
  // occurred_at + confidence + bounds. The row label and the summary pill both read
  // from THIS, so what the pill says is exactly what gets written.
  const tf = buildTimeFields({
    timeMode, foundMode, point: occurredAt, pointSource: occurredAtSource,
    estimatedAt: occurredAt, earliest, latest: foundLatest,
  });
  const rowLabel = confirmTimeRowLabel({
    confidence: tf.confidence, occurredAt: tf.occurredAt, earliest: tf.earliest, latest: tf.latest,
  });
  const rowSub = timeMode === 'saw' ? 'Change time' : 'Adjust window';
  // The choice travels (CUL-3160): the Saw it / Found it fill moves to the tapped chip,
  // and the time line crossfades in the same beat, so the words and the fill land as one.
  const chipTravel = useChoiceTravel<TimeMode>(timeMode, reducedMotion, appActive);
  const timeLine = useLineCrossfade(timeMode, { label: rowLabel, sub: rowSub }, reducedMotion, appActive);
  const pillText = summarizeSimpleEvent({
    typeLabel, confidence: tf.confidence, occurredAt: tf.occurredAt, earliest: tf.earliest, latest: tf.latest,
  });

  // ── THE DISCARD GUARD'S INPUT (CUL-612) ───────────────────────────────────
  // `timeTouched` asks one question: WOULD THIS WRITE A DIFFERENT ROW than it
  // would have when the sheet opened? So it compares `tf` — the single derivation
  // that feeds both the pill and the insert — against the same derivation captured
  // at mount, rather than being set by hand at each of the six sites that can move
  // the time.
  //
  // Two reasons, and the second is the one that found a bug. (1) Six setters is six
  // chances to miss one, and the seventh picker someone adds next year would ship
  // un-guarded and silently discard the window it edits; comparing the OUTPUT covers
  // any future control for free. (2) Comparing raw inputs over-fires: switching to
  // "Found it" and back to "Saw it" seeds `foundLatest` on the way through, so the
  // inputs no longer match even though the row is byte-identical — the owner would
  // get a discard dialog for changing their mind and changing it back.
  //
  // The baseline is the OPENING state, captured once (useRef keeps the first
  // render's value), so an unattended sheet does not become dirty as the clock
  // moves. `windowOpen` is deliberately not consulted: opening a disclosure is not
  // an edit.
  //
  // That "as the clock moves" clause used to be free, because the clock DIDN'T
  // move — the point was frozen at mount. CUL-576 makes it move (the sheet
  // re-derives its own assumption on re-entry), so the exemption has to be stated
  // instead of inherited: while the point is still 'now' it is the app's standing
  // assumption, not the owner's work, so it is not in the draft at all. The moment
  // the owner touches the picker, sourceAfterPointEdit flips it to 'manual', the
  // real timestamp enters the shape, and the guard sees the edit. Comparing the
  // SOURCE rather than diffing timestamps is what keeps "re-derived by the app"
  // and "chosen by a human" from looking identical here.
  const pointShape = tf.source === 'now' ? 'now' : String(tf.occurredAt.getTime());
  const timeShape = `${tf.confidence}|${pointShape}|${tf.earliest?.getTime() ?? ''}|${tf.latest?.getTime() ?? ''}`;
  const baseline = useRef(timeShape);
  const draft: ConfirmDraft = {
    hasPhoto: photo !== null,
    timeTouched: timeShape !== baseline.current,
    hasNote: notes.trim().length > 0,
  };
  const { hasPhoto, timeTouched, hasNote } = draft;
  useEffect(() => {
    onDraftChange?.({ hasPhoto, timeTouched, hasNote });
    // Depends on the three BOOLEANS, not the object — `draft` is rebuilt every
    // render, so an object dependency would re-fire this on every keystroke.
  }, [hasPhoto, timeTouched, hasNote, onDraftChange]);

  const pickerDisplay = Platform.OS === 'ios' ? 'inline' : 'default';

  function handleModeChange(m: TimeMode) {
    const t = resolveTimeModeChange(timeMode, m, occurredAtSource === 'exif');
    if (t.noOp) return;
    // The selection tick (CUL-3160): a real change of classifier only, never the re-tap
    // the no-op above already swallowed.
    selectChip();
    if (t.seedFoundMode) setFoundMode(t.seedFoundMode);
    if (t.seedLatestFrom) setFoundLatest(t.seedLatestFrom === 'point' ? occurredAt : new Date());
    setOpenPicker(null);
    // Entering "Found it" leaves the editor collapsed (open-ended default is honest);
    // returning to "Saw it" hides it.
    setWindowOpen(false);
    setTimeMode(m);
  }

  function handleFoundModeChange(m: FoundMode) {
    const t = resolveFoundModeChange(foundMode, m, earliest != null);
    if (t.noOp) return;
    if (t.seedEarliest) setEarliest(new Date(foundLatest.getTime() - DEFAULT_WINDOW_SPAN_MS));
    setFoundMode(m);
  }

  function handlePointChange(d?: Date) {
    if (!d) return;
    setOccurredAtSource(sourceAfterPointEdit(occurredAtSource, d.getTime() !== occurredAt.getTime()));
    setOccurredAt(d);
  }

  // Clamp earliest <= latest so a window never violates chk_occurred_window_order.
  function handleLatestChange(d: Date) {
    setFoundLatest(d);
    if (earliest && earliest.getTime() > d.getTime()) setEarliest(d);
  }

  // Tap on the time row's affordance: "Saw it" toggles the point picker; "Found it"
  // toggles the window editor (AC-FOUND: adjust the window without leaving the sheet).
  function toggleTimeEditor() {
    if (timeMode === 'saw') {
      setOpenPicker(openPicker === 'point' ? null : 'point');
    } else {
      setWindowOpen((v) => !v);
    }
  }

  // Chooser first, then only the chosen source's permission (CUL-577, lib/photoSource).
  // The old order gated everything behind the media-library grant, so a
  // library-denied owner could never take a camera photo — and on a vomit or stool
  // confirm that photo is the payload the per-incident AI read runs on
  // (lib/simpleEvent), so the denial cost the clinical half of the log.
  async function pickPhoto() {
    // Wrapped because onPress cannot await this: an unwrapped rejection would be an
    // unhandled promise and a photo row that silently does nothing. The confirm is
    // unaffected — the photo is an enrichment, and the event still logs without it.
    try {
      const source = await pickPhotoSource('Add a photo');
      if (!source) return;
      await launchPicker(source);
    } catch (e) {
      console.error('[SimpleEventConfirm] photo attach failed:', e);
      Alert.alert("Couldn't open that", 'Try again in a moment.');
    }
  }

  async function launchPicker(source: PhotoSource) {
    photoInFlight.current = true;
    try {
      await runPicker(source);
    } finally {
      photoInFlight.current = false;
    }
  }

  async function runPicker(source: PhotoSource) {
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'], allowsEditing: false, quality: 0.85, exif: true,
    };
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const exifRaw = asset.exif as Record<string, unknown> | undefined;
    const dateRaw = exifRaw?.DateTimeOriginal ?? exifRaw?.DateTime;
    const takenAt = typeof dateRaw === 'string' ? trustedPastExifIso(exifDateToISO(dateRaw)) : null;
    if (takenAt) {
      // A photo of the event is stamped when it happened — seed the time from EXIF
      // and mark the provenance so Dr. Chen's report keeps the attribution (B-525).
      setOccurredAt(new Date(takenAt));
      setOccurredAtSource('exif');
    } else {
      // No usable stamp, so the sheet's clock assumption still stands — and it has
      // been standing since the sheet opened, through however long the trip took.
      // Re-derive it here rather than at save (CUL-576): the summary pill shows this
      // value and §0 of the picker spec makes that pill the save, so the pill and
      // the write have to be the same number. An owner-set or EXIF point is returned
      // untouched by refreshedNowPoint.
      setOccurredAt((prev) => refreshedNowPoint(prev, occurredAtSource, new Date()));
    }
    setPhoto({ uri: asset.uri, takenAt, width: asset.width, height: asset.height });
  }

  // Returns whether an event was COMMITTED — the useSubmitGuard contract (B-336):
  // true keeps the guard latched (the sheet is transitioning to the beat, so no later
  // tap may write again); false releases it (the write failed, the owner is still on
  // the confirm looking at the alert, so the pill must work again).
  //
  // CUL-3177 — the try is split AT THE WRITE. `insertSimpleEvent` rejects only when its
  // row did not commit (everything after its INSERT is caught inside it), so only that
  // rejection says "Couldn't save that" and releases the guard.
  // Once the write resolves the row is on disk: a throw in anything after it (the
  // optimistic row, the receipt, the host's beat) is logged and the commit stands.
  // Said as a failure, the owner would tap Log it again and write one episode twice,
  // which every count, the engine and the vet report would read as two.
  async function handleLogIt(): Promise<boolean> {
    setSubmitting(true);
    const trimmedNotes = notes.trim() || null;
    // The pill's sentence at the tap: the receipt's fallback if its composer throws, so
    // the committed pill is still frozen, never back on the live clock.
    const tapSentence = pillText;
    let res: Awaited<ReturnType<typeof insertSimpleEvent>>;
    try {
      res = await insertSimpleEvent({
        petId,
        eventType: type,
        confidence: tf.confidence,
        occurredAt: tf.occurredAt,
        earliest: tf.earliest,
        latest: tf.latest,
        source: tf.source,
        notes: trimmedNotes,
        attachment: photo
          ? { uri: photo.uri, takenAt: photo.takenAt, width: photo.width, height: photo.height }
          : null,
      });
    } catch (e) {
      console.error('[SimpleEventConfirm] log failed:', e);
      Alert.alert("Couldn't save that", 'Something went wrong. Please try again.');
      setSubmitting(false); // keep the confirm live for a retry
      return false;
    }

    // ── THE ROW IS ON DISK FROM HERE DOWN ──────────────────────────────────────
    // Nothing below may alert, clear `submitting` or return false.
    // Built from `tf`, the SAME derivation the pill reads and the write above used.
    const record: LoggedRecord = {
      kind: 'event',
      typeLabel,
      confidence: tf.confidence,
      earliest: tf.earliest ? tf.earliest.toISOString() : null,
      latest: tf.latest ? tf.latest.toISOString() : null,
    };
    try {
      // Optimistic timeline row so the event appears the instant the sheet closes
      // (the pet named in the header is the active pet — the sheet has no switcher
      // here — so this always applies). A miss self-corrects on the next read.
      prependEvent({
        id: res.eventId,
        pet_id: petId,
        event_type: type,
        occurred_at: res.occurredAtIso,
        occurred_at_confidence: tf.confidence,
        occurred_at_earliest: record.earliest,
        occurred_at_latest: record.latest,
        severity: null,
        notes: trimmedNotes,
        source: 'manual',
        deleted_at: null,
        created_at: res.now,
        updated_at: res.now,
      });
    } catch (e) {
      console.error('[SimpleEventConfirm] saved, but the timeline row failed:', e);
    }
    // The receipt is the RECORD's sentence, through the composer the beat and History
    // use (§5's sentence rule), so it can never claim more than the row holds. If the
    // composer throws, the pill keeps the sentence it showed at the tap, still frozen.
    let receipt: string = tapSentence;
    try {
      receipt = summarizeLoggedRecord(record, res.occurredAtIso);
    } catch (e) {
      console.error('[SimpleEventConfirm] saved, but the receipt failed:', e);
    }
    // The write resolved: the check may be drawn (the commit gate above), and it is
    // drawn even if the host's beat below throws, because the row exists.
    setCommittedText(receipt);
    setCommittedId(res.eventId);
    // A note being typed when Log it was tapped: the field no longer feeds the row, so
    // the keyboard goes with it (it used to go when the confirm unmounted).
    Keyboard.dismiss();
    try {
      onLogged({
        eventId: res.eventId,
        occurredAtIso: res.occurredAtIso,
        // The photo the write above actually carried, not the live `photo` state —
        // same reason the record is built from `tf`: what the host acts on must be
        // what landed in the row.
        hasAttachment: !!photo,
        floor: res.floor,
        // The note the write above actually carried — `notes.trim()`, the same
        // expression passed to insertSimpleEvent, not the raw field: whitespace is not
        // a note, and a gate that named one the row does not hold would teach the owner
        // to distrust what the dialog says.
        hasNote: trimmedNotes !== null,
        // Built from `tf` — the SAME buildTimeFields derivation the summary pill reads
        // and the write above used, so the beat cannot say something the row does not
        // hold. Passing the pill's own string instead would have been shorter and
        // wrong: the pill is composed against a live clock, and by the time the beat
        // renders, "today at 11:59 PM" can already be yesterday.
        record,
      });
    } catch (e) {
      console.error('[SimpleEventConfirm] saved, but the host beat failed:', e);
    }
    return true;
  }

  return (
    <View
      style={styles.container}
      testID="confirm-container"
      onTouchStart={committed ? pauseDwell : undefined}
      onTouchEnd={committed ? resumeDwell : undefined}
      onTouchCancel={committed ? resumeDwell : undefined}
    >
      {/* Header — the glyph names the subject, "Type — Pet" names the record, and the
          back chevron returns to the grid (the sheet stays open; the grabber/backdrop
          close it). Placement follows the round-4 design-locked frame, as amended by
          mock round 6 (CUL-726, R6-1 = P1).

          ── WHY THE STRING IS SPLIT (CUL-726) ───────────────────────────────
          It used to be one `numberOfLines={1}` Text, which put the ellipsis on the
          TAIL — so the half that got cut was always the pet's name, never the event
          type. That is backwards here: the type is stated three times on this surface
          (this glyph, this header, and the summary pill that IS the save), and the pet
          exactly once. The sheet has no switcher past the grid, so the name in this
          header IS the write-time identity for the row about to be written — it is the
          one string that cannot afford to be the one that yields.

          And it is not an exotic long-name case. Nothing here sets
          `allowFontScaling={false}` (deliberately — only the tab bar does), so at
          xxLarge, a comfort setting rather than an accessibility one, an ordinary
          11-character name on the longest label ("Itch/Scratch") already overran the
          268px this column gets on a 390pt phone.

          The shape is AC-CHIP's, one row below: the row WRAPS and the half that must
          survive is `flexShrink: 0`, so it drops to its own line whole instead of
          squeezing. Deliberately not `numberOfLines={2}` on the original single Text —
          that wraps, but it cannot also make the type yield first, because wrapping
          needs ONE paragraph and shrink-ordering needs TWO flex children (nested Text
          spans are inline and cannot carry flexShrink). Splitting buys both.

          The order it gives way in: both fit → one line · together too wide → the name
          takes its own line, whole · the type alone too wide (AX3) → the type ellipses,
          the name still whole · the name alone too wide → the name ellipses, but
          against the FULL column rather than the remainder after the type. */}
      <View style={styles.header}>
        {/* One accessibility node, not three. Splitting the string above into two Texts
            would otherwise fragment the announcement into "Itch/Scratch —" and
            "Bartholomew" as separate stops — so the label restores the single sentence
            the undivided Text used to hand over for free.

            Note this is NOT the fix CUL-726 originally asked for, and the distinction
            matters: a truncated Text already announces its FULL string on both
            platforms (§ Code Conventions), so a label added to "rescue" the ellipsed
            name would have been inert. This label exists to pay for the split, and the
            test pins it to exactly what is on screen so it cannot drift into a second,
            disagreeing copy of the same sentence. */}
        <View
          style={styles.headerTitle}
          testID="confirm-header-title"
          accessible
          accessibilityLabel={`${typeLabel} — ${petName}`}
        >
          <View style={[styles.headerCircle, rose ? styles.circleRose : styles.circleNeutral]}>
            <EventIcon type={type} size={16} color={rose ? theme.colorEventSymptom : theme.colorTextSecondary} />
          </View>
          <View style={styles.headerStack} testID="confirm-header-stack">
            {/* The dash rides with the type (R6-1 = P1) so the name is never left
                orphaned behind a separator when the row wraps. */}
            <ThemedText style={[styles.headerText, styles.headerType]} numberOfLines={1} testID="confirm-header-type">
              {typeLabel} —
            </ThemedText>
            <ThemedText style={[styles.headerText, styles.headerPet]} numberOfLines={1} testID="confirm-header-pet">
              {petName}
            </ThemedText>
          </View>
        </View>
        {/* Once committed the way back to the grid is gone, not dimmed (C-7): the row is
            written, and the beat's Undo is the one way back. Kept in layout (opacity 0)
            so the header does not shift under the receipt. */}
        <View
          pointerEvents={committed ? 'none' : 'auto'}
          style={committed ? styles.committedHidden : null}
          accessibilityElementsHidden={committed}
          importantForAccessibility={committed ? 'no-hide-descendants' : 'auto'}
        >
          <TouchableOpacity onPress={onBack} hitSlop={12} accessibilityRole="button" accessibilityLabel="Back to event types">
            <ChevronLeft size={20} color={theme.colorTextSecondary} strokeWidth={1.75} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.bodyScroll}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        testID="confirm-scroll"
        // The beat's line lands under the bar: keep it in view on a tall confirm.
        onContentSizeChange={() => {
          if (committed) scrollRef.current?.scrollToEnd({ animated: !reducedMotionNow() });
        }}
      >
        {/* The inputs, inert once the row is written (CUL-3162). They stay on screen,
            unchanged, as the record of what was said; nothing in them can edit a row that
            already landed, and they leave the accessibility tree so the beat's Undo is
            the first control a screen reader reaches. */}
        <View
          style={styles.rows}
          testID="confirm-rows"
          // Inert from the tap, not only from the commit: the write snapshots these at
          // the tap, so an edit made while it is in flight would sit on the receipt
          // unsaved. A failed write clears `submitting` and hands them back.
          pointerEvents={committed || submitting ? 'none' : 'auto'}
          accessibilityElementsHidden={committed}
          importantForAccessibility={committed ? 'no-hide-descendants' : 'auto'}
        >
        {/* Time pill row — the label + Saw it/Found it chips. AC-CHIP, all three
            states: a chip never squeezes or truncates (flexShrink:0 + numberOfLines=1);
            on a narrow row the pair drops below the label as a whole (flexWrap here);
            and once the pair alone overruns THAT line — AX2+ at a 320pt-class width —
            the chips stack one per row rather than clipping off the sheet (flexWrap on
            chipPair, CUL-756). */}
        <View style={styles.timeRow} testID="confirm-time-row">
          <TouchableOpacity style={styles.timeMain} onPress={toggleTimeEditor} activeOpacity={0.7} testID="confirm-time-main">

            <View style={[styles.rowCircle, styles.circleNeutral]}>
              <Clock size={15} color={theme.colorTextSecondary} strokeWidth={1.75} />
            </View>
            <View style={styles.timeLabels}>
              <Animated.View style={{ opacity: timeLine.incoming }} testID="confirm-time-line">
                <ThemedText style={styles.rowLabel} numberOfLines={2}>{rowLabel}</ThemedText>
                <ThemedText style={styles.rowSub}>{rowSub}</ThemedText>
                {occurredAtSource === 'exif' && timeMode === 'saw' && (
                  <ThemedText style={styles.exif}>{formatExifAttribution(occurredAt.toISOString())}</ThemedText>
                )}
              </Animated.View>
              {/* The words leaving, held only while they cross (hidden from assistive
                  tech: the line above is the one that is true). */}
              {timeLine.outgoing && (
                <Animated.View
                  pointerEvents="none"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  style={[styles.timeLineOutgoing, { opacity: timeLine.outgoingOpacity }]}
                  testID="confirm-time-line-outgoing"
                >
                  <ThemedText style={styles.rowLabel} numberOfLines={2}>{timeLine.outgoing.label}</ThemedText>
                  <ThemedText style={styles.rowSub}>{timeLine.outgoing.sub}</ThemedText>
                </Animated.View>
              )}
            </View>
          </TouchableOpacity>
          {/* D10 — witnessed-by-construction leaves render no chip pair at all:
              withholding the affordance is cheap; a lying one is not. */}
          {!witnessedOnly && (
            <View style={styles.chipPair} testID="confirm-chip-pair">
              {chipTravel.fill && (
                <Animated.View
                  pointerEvents="none"
                  testID="chip-fill"
                  style={[
                    styles.chipFill,
                    { width: chipTravel.fill.width, height: chipTravel.fill.height, transform: chipTravel.fill.transform },
                  ]}
                />
              )}
              <SawFoundChip testID="chip-saw" label="Saw it" hitSlop={HITSLOP_CHIP_LEFT} active={timeMode === 'saw'} painted={chipTravel.paints('saw')} onLayout={chipTravel.onOptionLayout('saw')} onPress={() => handleModeChange('saw')} />
              <SawFoundChip testID="chip-found" label="Found it" hitSlop={HITSLOP_CHIP_RIGHT} active={timeMode === 'found'} painted={chipTravel.paints('found')} onLayout={chipTravel.onOptionLayout('found')} onPress={() => handleModeChange('found')} />
            </View>
          )}
        </View>

        {/* Inline point picker (Saw it → Change time). */}
        {timeMode === 'saw' && openPicker === 'point' && (
          <DateTimePicker
            value={occurredAt}
            mode="datetime"
            display={pickerDisplay}
            maximumDate={new Date()}
            themeVariant="light"
            accentColor={colorRoles.action.onLight}
            onChange={(_e, d) => {
              if (Platform.OS === 'android') setOpenPicker(null);
              handlePointChange(d);
            }}
          />
        )}

        {/* Inline window editor (Found it → Adjust window) — AC-FOUND: open-ended and
            bounded, edited without leaving the sheet. occurred_at_confidence lands as
            'window' either way. */}
        {timeMode === 'found' && windowOpen && (
          <View style={styles.windowPanel}>
            {/* These two rows carry NO hitSlop, deliberately (CUL-688). They used to
                be minHeight 40 + hitSlop 8, so the slop was carrying the 44pt floor —
                but it carried it sideways too, 8pt from each row into the 4pt gap the
                panel puts between them, leaving a 12pt band where a tap resolved by
                z-order rather than by intent. `radioRow` is minHeight 44 now, so the
                floor is true by construction and there is nothing left to claim.
                Asserting the absence in the test, because the instinct on reading
                "44pt floor" is to add the slop back. */}
            <TouchableOpacity style={styles.radioRow} onPress={() => handleFoundModeChange('before')} accessibilityRole="radio" accessibilityState={{ selected: foundMode === 'before' }}>
              <View style={[styles.radio, foundMode === 'before' && styles.radioOn]}>
                {foundMode === 'before' && <View style={styles.radioDot} />}
              </View>
              <ThemedText style={styles.radioLabel}>Sometime before</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity style={styles.radioRow} onPress={() => handleFoundModeChange('between')} accessibilityRole="radio" accessibilityState={{ selected: foundMode === 'between' }}>
              <View style={[styles.radio, foundMode === 'between' && styles.radioOn]}>
                {foundMode === 'between' && <View style={styles.radioDot} />}
              </View>
              <ThemedText style={styles.radioLabel}>Between two times</ThemedText>
            </TouchableOpacity>

            {foundMode === 'before' && (
              <>
                <TouchableOpacity
                  style={styles.field}
                  onPress={() => setOpenPicker(openPicker === 'latest' ? null : 'latest')}
                  accessibilityRole="button"
                  accessibilityLabel={`Found it by ${formatTime(foundLatest)} — change`}
                >
                  <ThemedText style={styles.fieldLabel}>Found it by</ThemedText>
                  <ThemedText style={styles.fieldValue}>{formatTime(foundLatest)}</ThemedText>
                </TouchableOpacity>
                {openPicker === 'latest' && (
                  <DateTimePicker
                    value={foundLatest} mode="datetime" display={pickerDisplay} maximumDate={new Date()}
                    themeVariant="light" accentColor={colorRoles.action.onLight}
                    onChange={(_e, d) => { if (Platform.OS === 'android') setOpenPicker(null); if (d) handleLatestChange(d); }}
                  />
                )}
              </>
            )}

            {foundMode === 'between' && (
              <>
                <TouchableOpacity
                  style={styles.field}
                  onPress={() => setOpenPicker(openPicker === 'earliest' ? null : 'earliest')}
                  accessibilityRole="button"
                  accessibilityLabel={`From ${earliest ? formatTime(earliest) : 'set time'} — change`}
                >
                  <ThemedText style={styles.fieldLabel}>From</ThemedText>
                  <ThemedText style={styles.fieldValue}>{earliest ? formatTime(earliest) : 'Set time'}</ThemedText>
                </TouchableOpacity>
                {openPicker === 'earliest' && (
                  <DateTimePicker
                    value={earliest ?? foundLatest} mode="datetime" display={pickerDisplay} maximumDate={foundLatest}
                    themeVariant="light" accentColor={colorRoles.action.onLight}
                    onChange={(_e, d) => { if (Platform.OS === 'android') setOpenPicker(null); if (d) setEarliest(d); }}
                  />
                )}
                <TouchableOpacity
                  style={styles.field}
                  onPress={() => setOpenPicker(openPicker === 'latest' ? null : 'latest')}
                  accessibilityRole="button"
                  accessibilityLabel={`To ${formatTime(foundLatest)} — change`}
                >
                  <ThemedText style={styles.fieldLabel}>To</ThemedText>
                  <ThemedText style={styles.fieldValue}>{formatTime(foundLatest)}</ThemedText>
                </TouchableOpacity>
                {openPicker === 'latest' && (
                  <DateTimePicker
                    value={foundLatest} mode="datetime" display={pickerDisplay} maximumDate={new Date()}
                    themeVariant="light" accentColor={colorRoles.action.onLight}
                    onChange={(_e, d) => { if (Platform.OS === 'android') setOpenPicker(null); if (d) handleLatestChange(d); }}
                  />
                )}
              </>
            )}
          </View>
        )}

        {/* Photo row (dashed = the additive treatment) — only for leaves with visual
            evidence (§6 hasPhoto: a sneeze confirm never renders a photo zone). The
            sub-line promises a READ, never reassurance (clinical-guardrails /
            nyx-voice Pattern 8): "I can read it for signs". Attaching a vomit/stool
            photo triggers the AI read, unchanged. */}
        {offersPhoto && (photo ? (
          <TouchableOpacity style={styles.rowPill} onPress={pickPhoto} activeOpacity={0.8}>
            <Image source={{ uri: photo.uri }} style={styles.photoThumb} resizeMode="cover" />
            <ThemedText style={styles.rowLabel}>Photo attached · tap to replace</ThemedText>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={[styles.rowPill, styles.rowPillDashed]} onPress={pickPhoto} activeOpacity={0.8}>
            <View style={[styles.rowCircle, styles.circleNeutral]}>
              <Camera size={15} color={theme.colorTextSecondary} strokeWidth={1.75} />
            </View>
            <View style={styles.timeLabels}>
              <ThemedText style={styles.rowLabel}>Add a photo</ThemedText>
              {/* The "read it for signs" promise only appears for the types whose photo
                  actually gets an AI read (vomit / stool). Everywhere else the photo is
                  just an attachment, so the sub-line stays a plain "Optional". */}
              <ThemedText style={styles.rowSub}>{readsPhoto ? 'Optional — I can read it for signs' : 'Optional'}</ThemedText>
            </View>
          </TouchableOpacity>
        ))}

        {/* Note row — a quiet optional field in the same pill register. */}
        <View style={styles.rowPill}>
          <View style={[styles.rowCircle, styles.circleNeutral]}>
            <Pencil size={15} color={theme.colorTextSecondary} strokeWidth={1.75} />
          </View>
          <TextInput
            style={styles.noteInput}
            placeholder="Add a note (optional)"
            placeholderTextColor={theme.colorTextTertiary}
            value={notes}
            onChangeText={setNotes}
            editable={!committed && !submitting}
            multiline
            maxLength={300}
          />
        </View>

        </View>

        {/* Summary pill — the save. A live sentence in the confirm register; the one
            dark mark on the surface (the FAB's echo) is the commit. What it reads is
            exactly what gets written.

            CUL-3162: it settles under the finger (PressSettle, PR-01), and once the write
            has COMMITTED the dark Log it closes into a teal circle and the check writes
            itself. The sentence stays where it is. Committed, the pill leaves the
            accessibility tree: the beat under it announces the sentence and the pet as
            one node, and Undo is the first control. */}
        <PressSettle
          style={[styles.summaryPill, removed && styles.summaryRemoved]}
          onPress={() => void guardSubmit(handleLogIt)}
          activeOpacity={0.85}
          disabled={submitting || committed}
          settle={!committed}
          accessibilityRole="button"
          accessibilityLabel={`Log it — ${pillText}`}
          accessibilityElementsHidden={committed}
          importantForAccessibility={committed ? 'no-hide-descendants' : 'auto'}
          testID="confirm-log-it"
        >
          <ThemedText style={styles.summaryText} numberOfLines={2}>{committedText ?? pillText}</ThemedText>
          <View
            style={[styles.logItPill, committed && styles.logItPillCommitted]}
            onLayout={(e: LayoutChangeEvent) => {
              // The width the close starts from: measured, never typed. Frozen once the
              // close has begun, so the in-flow label hidden under the morph cannot move it.
              // Only the resting label's width: the spinner can lay the slot out narrower
              // mid-write, and the close draws over the label's slot, not the spinner's.
              if (!committed && !submitting) setPillWidth(e.nativeEvent.layout.width);
            }}
          >
            {committed ? (
              // The hook decides the gold (none under Reduce Motion, read at the commit).
              <LogItCheck morph={morph} celebrate={celebrate} removed={removed} />
            ) : null}
            {submitting && !committed ? (
              <WhorlSpinner size="sm" ground="day" tint={theme.colorTextOnDark} />
            ) : (
              // Committed, the label stays in flow at opacity 0 so the slot keeps its
              // width and the sentence beside it never re-wraps.
              <ThemedText style={[styles.logItText, committed && styles.committedHidden]}>Log it</ThemedText>
            )}
          </View>
        </PressSettle>
        {committed && beat ? beat : null}
      </ScrollView>
    </View>
  );
}

// ── The Log it pill's check (CUL-3162, Delight PR-03) ──
//
// Drawn only while the confirm is COMMITTED (the caller's gate), so every layer here is a
// presentation of a write that already landed. Three layers, back to front: the gold
// (celebrate only, never under Reduce Motion), the closing fill (the dark pill becoming a
// teal circle), and the circle that carries `CompletionMark`, the cards' own check and pen.
// The mark's disc is the same teal as the circle, so the check is what appears.

const LOG_IT_GLOW_SIZE = 68;

// The pill's footprint as three shapes the native driver can move (completionMotion's
// note): the left cap slides onto the right one while the bar between their centres
// scales away against it.
function LogItShapes({ morph, fill }: { morph: ReturnType<typeof useLogItMorph>; fill: object }) {
  const bar = morph.width - morph.circle;
  return (
    <>
      <View style={[styles.logItCap, styles.logItCapRight, fill]} />
      <Animated.View
        style={[styles.logItBar, fill, { width: bar, transform: [{ translateX: morph.barTranslateX }, { scaleX: morph.barScaleX }] }]}
      />
      <Animated.View style={[styles.logItCap, fill, { transform: [{ translateX: morph.capTranslateX }] }]} />
    </>
  );
}
// The gold starts after a 2pt gap of the pill's ground beyond the circle (r 22 of 34),
// the cards' halo rule (`CompletionMark`): the gold never touches the disc.
const LOG_IT_GLOW_GAP = (LOG_IT_MOTION.circlePt / 2 + 2) / (LOG_IT_GLOW_SIZE / 2);
const LOG_IT_GLOW_ID = 'culprit-log-it-glow';

function LogItCheck({ morph, celebrate, removed }: {
  morph: ReturnType<typeof useLogItMorph>;
  celebrate: boolean;
  removed: boolean;
}) {
  // Removed: the check comes off. A check beside the word "Removed" is two signals.
  if (removed) return null;
  return (
    <View style={styles.logItLayers} pointerEvents="none" testID="log-it-check">
      {celebrate && morph.glowOpacity ? (
        <Animated.View style={[styles.logItGlow, { opacity: morph.glowOpacity }]} testID="log-it-glow">
          <Svg width={LOG_IT_GLOW_SIZE} height={LOG_IT_GLOW_SIZE}>
            <Defs>
              <RadialGradient id={LOG_IT_GLOW_ID} cx="50%" cy="50%" r="50%">
                <Stop offset={0} stopColor={theme.colorMomentGlow} stopOpacity={0} />
                <Stop offset={LOG_IT_GLOW_GAP} stopColor={theme.colorMomentGlow} stopOpacity={0} />
                <Stop offset={LOG_IT_GLOW_GAP + 0.01} stopColor={theme.colorMomentGlow} stopOpacity={0.34} />
                <Stop offset={1} stopColor={theme.colorMomentGlow} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={LOG_IT_GLOW_SIZE / 2} cy={LOG_IT_GLOW_SIZE / 2} r={LOG_IT_GLOW_SIZE / 2} fill={`url(#${LOG_IT_GLOW_ID})`} />
          </Svg>
        </Animated.View>
      ) : null}
      {/* The close: the dark shapes, and the teal copy fading in over them. */}
      <Animated.View style={[styles.logItShapes, { width: morph.width, opacity: morph.darkOpacity }]} testID="log-it-close">
        <LogItShapes morph={morph} fill={styles.logItDark} />
      </Animated.View>
      <Animated.View style={[styles.logItShapes, { width: morph.width, opacity: morph.tealOpacity }]}>
        <LogItShapes morph={morph} fill={styles.logItTeal} />
      </Animated.View>
      <Animated.View style={[styles.logItCircle, { opacity: morph.circleOpacity }]}>
        <CompletionMark halo={false} motion={morph.mark} />
      </Animated.View>
    </View>
  );
}

// ── The Saw it / Found it chips' hit geometry (CUL-688) ──
//
// Both chips used to carry a flat hitSlop 8, which put 8pt of reach from each of
// them into the pair's 4pt gap: a 12pt band down the middle of the top-level
// witnessed-vs-discovered classifier, resolved by z-order. Same arithmetic as the
// radio rows above, but NOT the same fix, because the geometry is not the same
// (CUL-579 — pick the tool by the geometry, not by habit).
//
// The chip is a 32pt pill, the design-locked FilterChip register the round-4 mock
// fixed. So its VERTICAL slop is load-bearing: it is what carries the 44pt floor
// (32 + 8 + 8), deleting it drops the control under the floor, and growing the box
// to 44 would change the register. That leaves asymmetry — each chip keeps its
// vertical and outward reach and yields only the edge that faces a neighbour.
//
// Facing: half the pair's gap each, so the two meet at the midpoint and never
// cross. Derived from the one gap constant rather than restated, so the arithmetic
// cannot drift apart from the layout it describes.
//
// The VERTICAL reach is derived for the same reason, and it is bounded on BOTH
// sides — which is why it is computed rather than chosen. It must be at least 6,
// or the 32pt pill stops clearing the 44pt floor; and at most `timeRow`'s rowGap,
// because in the wrapped AC-CHIP state (the pair drops to its own line) that gap
// is the whole of what separates these chips from the Change-time control above
// them. Written as two independent 8s those bounds held by coincidence, and a
// later narrowing of the row's gap would have reopened this very defect in the
// wrapped state alone, silently. Both bounds are now guarded, so a token change
// that makes them incompatible fails the build instead of quietly picking a side.
//
// The LEFT chip's outward edge is the part that is easy to get wrong: it looks
// free, and it is not. `timeMain` is flexGrow:1, so it consumes the row's slack and
// `chipPair`'s `marginLeft: 'auto'` resolves to zero — the two ABUT. Its neighbour
// there is the Change-time control, which carries no slop of its own to yield back,
// so a flush boundary gets no reach at all: 8pt of a control that opens the time
// picker was resolving to a control that reclassifies the event.
// A THIRD adjacency arrives with CUL-756's fix. AC-CHIP's wrap only ever dropped
// the pair to its own line as a UNIT; at large accessibility text sizes the pair is
// wider than the line it drops onto (389pt against 256pt at AX5), so the chips now
// wrap one-per-line inside `chipPair` too. That stacks them, and two stacked chips
// face each other vertically across `chipPair`'s rowGap with their full CHIP_REACH
// each — so reusing timeRow's 8pt there would have put 8pt of each chip's reach into
// the other's, re-opening THIS VERY DEFECT rotated 90°, on the same classifier, as a
// side effect of fixing the layout. The separation is therefore derived from the
// reach rather than chosen to look right: twice the reach, so the two meet at the
// midpoint and never cross, exactly as the facing edges do horizontally.
const CHIP_PAIR_GAP = theme.space0_5;
const CHIP_ROW_GAP = theme.space1;      // timeRow's rowGap — the wrapped-state separation
const CHIP_REACH = CHIP_ROW_GAP;        // the tighter of the two vertical bounds
const CHIP_GAP_HALF = CHIP_PAIR_GAP / 2;
const CHIP_STACK_GAP = CHIP_REACH * 2;  // stacked-state separation — never less than both reaches

/** The LEFT chip — Saw it. Flush with Change time, so it yields its left edge whole. */
const HITSLOP_CHIP_LEFT = {
  top: CHIP_REACH, bottom: CHIP_REACH, left: 0, right: CHIP_GAP_HALF,
} as const;

/** The RIGHT chip — Found it. Yields only the edge facing its sibling. */
const HITSLOP_CHIP_RIGHT = {
  top: CHIP_REACH, bottom: CHIP_REACH, left: CHIP_GAP_HALF, right: CHIP_REACH,
} as const;

// The Saw it / Found it chip — the shipped FilterChip 'default' register (teal
// outline + tinted fill when active) with the AC-CHIP contract made explicit: the
// label is single-line and the chip never shrinks, so it can only ever drop to its
// own row, never squeeze or truncate. That drop is now handled at BOTH levels, and
// the distinction is the whole of CUL-756: `timeRow`'s flexWrap drops the PAIR below
// the label, and `chipPair`'s drops each CHIP below its sibling once the pair alone
// overruns that line. This comment used to credit "the parent's flexWrap" for both,
// which was the gap the defect lived in — the chip's parent carried none. Built
// inline rather than reusing FilterChip because that component doesn't expose
// numberOfLines/flexShrink, which AC-CHIP requires.
//
// `active` is the record's state (the label's ink, the accessibility state); `painted` is
// whether the chip draws its own selected fill this frame, false while the travelling fill
// carries it between the two (CUL-3160). At rest the two agree.
function SawFoundChip({ label, active, painted, onPress, onLayout, hitSlop, testID }: {
  label: string; active: boolean; painted: boolean; onPress: () => void;
  onLayout: (e: LayoutChangeEvent) => void; hitSlop: Insets; testID?: string;
}) {
  return (
    <TouchableOpacity
      testID={testID}
      style={[styles.chip, painted && styles.chipActive]}
      onPress={onPress}
      onLayout={onLayout}
      hitSlop={hitSlop}
      activeOpacity={0.7}
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
    >
      <ThemedText style={[styles.chipLabel, active && styles.chipLabelActive]} numberOfLines={1}>
        {label}
      </ThemedText>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    // The confirm replaces the grid inside the sheet; the host caps the sheet height.
    //
    // CUL-755 — that sentence was true of the host and false of this view. RN defaults
    // flexShrink to 0, so the cap had nothing to bite on here and a confirm taller
    // than the clamp simply overflowed it, carrying the summary pill (the save) below
    // the sheet's box where nothing could scroll to it. Reachable today via "Found
    // it" → Adjust window → "Between two times" with two inline DateTimePickers open,
    // and at large text sizes; reachable on every confirm once the keyboard is up,
    // because the avoider's cap tightens to the space above it.
    //
    // The asymmetry was the tell: the grid's sibling ScrollView was given flexShrink
    // on purpose (gridScroll) and this one never was.
    flexShrink: 1,
    paddingBottom: theme.space1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space2,
    paddingHorizontal: theme.space3,
    minHeight: 44,
    marginBottom: theme.space1,
  },
  headerTitle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
  },
  // The wrapping row the two halves live in. `flexShrink: 1` is what gives them
  // somewhere to shrink to; without it the row would push the back chevron off the
  // end rather than yielding (the same note EventTypeSheet's `title` carries).
  headerStack: {
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',           // the name drops to its own line instead of squeezing
    alignItems: 'center',
    columnGap: HEADER_SPAN_GAP,
    rowGap: 2,
  },
  // The shared face for both halves. Composed onto each span rather than folded into
  // headerType/headerPet so the split stays visibly a LAYOUT change: the two spans are
  // one piece of typography that yields differently, not two styles free to drift.
  headerText: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextPrimary,
    letterSpacing: theme.trackingTight,
  },
  // The type is the ONLY shrinkable half — it is the one this surface repeats.
  headerType: { flexShrink: 1 },
  // The pet never shrinks, so a tight row wraps rather than cutting it. `maxWidth`
  // is the floor under that: `flexShrink: 0` alone OVERFLOWS the sheet when the name
  // by itself overruns its line, and 100% turns that last resort back into an
  // ellipsis — against the whole column, which is the most room it can be given.
  headerPet: { flexShrink: 0, maxWidth: '100%' },
  headerCircle: {
    width: SHEET_HEADER_DISC, height: SHEET_HEADER_DISC, borderRadius: theme.radiusFull,
    alignItems: 'center', justifyContent: 'center',
  },
  circleRose: { backgroundColor: theme.colorEventSymptomLight },
  circleNeutral: { backgroundColor: theme.colorSurfaceSubtle },

  // Shrinking has to be declared at BOTH levels or it stops at the first one that
  // refuses: the container above shrinks into the sheet's clamp, and this is what
  // lets the scroll view give up height inside the shrunken container rather than
  // overflowing it with the header held at its natural size. The content itself
  // (`body`) is the contentContainer and is unaffected — it stays its natural height
  // and scrolls, which is the point.
  bodyScroll: {
    flexShrink: 1,
  },
  body: {
    paddingHorizontal: theme.space3,
    paddingBottom: theme.space2,
    gap: theme.space1,
  },

  // ── The pill rows ──
  rowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    backgroundColor: theme.colorSurface,
    paddingHorizontal: theme.space1,
    paddingVertical: theme.space1,
    minHeight: 56,
  },
  rowPillDashed: {
    borderStyle: 'dashed',
    borderColor: theme.colorBorderStrong,
  },
  rowCircle: {
    width: 30, height: 30, borderRadius: theme.radiusFull,
    alignItems: 'center', justifyContent: 'center',
  },
  rowLabel: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
  },
  rowSub: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: 1,
  },
  exif: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: 1,
  },

  // ── Time row (label + chips, AC-CHIP wrap) ──
  timeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',           // the chip pair drops to its own line when tight
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    backgroundColor: theme.colorSurface,
    paddingHorizontal: theme.space1,
    paddingVertical: theme.space1,
    minHeight: 56,
    // The chips' vertical hitSlop is derived from this (CUL-688) — it is the only
    // thing between them and the Change-time control once the pair wraps.
    rowGap: CHIP_ROW_GAP,
  },
  timeMain: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    // A readability floor: the label may wrap to two lines, but it never shrinks so
    // far that the chips squeeze in beside it — instead the chips drop below.
    minWidth: 150,
  },
  timeLabels: {
    flexShrink: 1,
  },
  timeLineOutgoing: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  chipPair: {
    flexShrink: 0,             // never squeeze — drop to the next line instead
    flexDirection: 'row',
    // AC-CHIP's third state (CUL-756). The pair dropping to its own line is not the
    // end of the ladder: at AX2+ on a 320pt-class width, and AX4+ at 390pt, the pair
    // is wider than the line it just dropped onto, and with nothing under it able to
    // shrink the overflow left the sheet — `Found it` clipped at the right edge, on
    // the control that decides how much certainty the record claims. Wrapping here
    // honours AC-CHIP verbatim rather than amending it: each chip stays whole,
    // single-line and unsqueezed, and drops to its own row instead. A single chip
    // always fits (214pt worst case against a 256pt line), so this terminates.
    flexWrap: 'wrap',
    // Split into columnGap/rowGap deliberately — a single `gap` would set both, and
    // these two are different quantities with different guards: the facing reach fits
    // inside the column gap, while the vertical reach is shared between wrapped LINES
    // (the AdherenceChipRow shape). The chips' hitSlop is derived from both (CUL-688 +
    // CUL-756) — narrowing either narrows their reach with it, instead of silently
    // opening a shared band down the middle of the classifier.
    columnGap: CHIP_PAIR_GAP,
    rowGap: CHIP_STACK_GAP,
    // Right-alignment that survives the wrap. This replaces a `marginLeft: 'auto'`
    // that read as the thing aligning the pair and was inert in every state:
    // `timeMain` is flexGrow:1, so it absorbs the row's free space and the auto
    // margin has nothing left to resolve to (which is also why the left chip yields
    // no reach — CUL-688). Unwrapped, the pair is content-sized and this is a no-op;
    // wrapped, it keeps both chips' right edges on the row's right edge, where the
    // pair sits when it fits, instead of leaving them ragged under the label.
    justifyContent: 'flex-end',
  },

  // ── Saw it / Found it chips (FilterChip 'default' register) ──
  chip: {
    flexShrink: 0,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    // Clear over the row's own surface (the same white), so the travelling fill shows
    // through an unselected chip it passes under (CUL-3160).
    backgroundColor: 'transparent',
    borderRadius: theme.radiusFull,
    paddingHorizontal: theme.space2,
    paddingVertical: theme.space0_5,
    minHeight: 32,
    justifyContent: 'center',
  },
  chipActive: {
    borderColor: colorRoles.selected.edge,
    backgroundColor: colorRoles.selected.ground,
  },
  // The travelling fill: `chipActive`'s paint on the pill's own shape.
  chipFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderWidth: 1,
    borderRadius: theme.radiusFull,
    borderColor: colorRoles.selected.edge,
    backgroundColor: colorRoles.selected.ground,
  },
  chipLabel: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: theme.colorTextSecondary,
  },
  chipLabelActive: {
    color: colorRoles.selected.ink,
  },

  // ── Window editor ──
  windowPanel: {
    backgroundColor: theme.colorSurfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusMedium,
    padding: theme.space2,
    gap: theme.space0_5,
  },
  radioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    // The 44pt floor lives in the box, not in hitSlop (CUL-688) — see the rows.
    minHeight: 44,
  },
  radio: {
    width: 18, height: 18, borderRadius: theme.radiusFull,
    borderWidth: 2, borderColor: theme.colorBorderStrong,
    alignItems: 'center', justifyContent: 'center',
  },
  radioOn: { borderColor: colorRoles.selected.edge },
  radioDot: { width: 8, height: 8, borderRadius: theme.radiusFull, backgroundColor: colorRoles.selected.ink },
  radioLabel: { fontSize: theme.textMD, color: theme.colorTextPrimary },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    paddingHorizontal: theme.space2,
  },
  fieldLabel: { fontSize: theme.textSM, color: theme.colorTextSecondary },
  fieldValue: { fontSize: theme.textMD, color: theme.colorTextPrimary },

  // ── Photo + note ──
  photoThumb: {
    width: 30, height: 30, borderRadius: theme.radiusSmall,
  },
  noteInput: {
    flex: 1,
    // A TextInput is outside ThemedText's reach (the wrapper wraps Text), so the
    // field names its face directly — otherwise a swept screen keeps SF inputs.
    fontFamily: theme.fontBody,
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    paddingVertical: theme.space0_5,
    minHeight: 30,
    maxHeight: 80,
  },

  // ── Summary pill (the save) ──
  // Solid action indigo with a white label (R5 of CUL-1279's round, CUL-2161): a
  // symptom save is an action, never the teal of a good fact.
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space1,
    backgroundColor: colorRoles.action.fill,
    borderWidth: 1,
    borderColor: colorRoles.action.fill,
    borderRadius: theme.radiusMedium,
    paddingLeft: theme.space2,
    paddingRight: theme.space0_5,
    paddingVertical: theme.space0_5,
    marginTop: theme.space1,
    minHeight: 52,
  },
  summaryText: {
    flex: 1,
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.labelOnFill,
  },
  logItPill: {
    backgroundColor: theme.colorNeutralDark,
    borderRadius: theme.radiusFull,
    paddingHorizontal: theme.space2,
    paddingVertical: theme.space1,
    minHeight: 40,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // ── CUL-3162: the pill once the write has committed ──
  // The slot keeps its laid-out width (the label stays in flow, hidden) and gives up its
  // own fill to the moving layer, so the sentence beside it never re-wraps.
  logItPillCommitted: {
    backgroundColor: 'transparent',
  },
  committedHidden: {
    opacity: 0,
  },
  // Undo removed the row: the receipt steps back behind the beat's "Removed" line.
  summaryRemoved: {
    opacity: 0.5,
  },
  rows: {
    gap: theme.space1,
  },
  logItLayers: {
    ...StyleSheet.absoluteFill,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  // The close's footprint: the pill's own box, right-aligned, the shapes inside it.
  logItShapes: {
    position: 'absolute',
    right: 0,
    height: LOG_IT_MOTION.circlePt,
  },
  logItCap: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: LOG_IT_MOTION.circlePt,
    height: LOG_IT_MOTION.circlePt,
    borderRadius: theme.radiusFull,
  },
  logItCapRight: {
    left: undefined,
    right: 0,
  },
  logItBar: {
    position: 'absolute',
    left: LOG_IT_MOTION.circlePt / 2,
    top: 0,
    height: LOG_IT_MOTION.circlePt,
  },
  logItDark: {
    backgroundColor: theme.colorNeutralDark,
  },
  logItTeal: {
    backgroundColor: colorRoles.positive.glyphOnLight,
  },
  logItCircle: {
    width: LOG_IT_MOTION.circlePt,
    height: LOG_IT_MOTION.circlePt,
    borderRadius: theme.radiusFull,
    backgroundColor: colorRoles.positive.glyphOnLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Centred on the circle at the slot's right edge; it paints past the slot, unclipped.
  logItGlow: {
    position: 'absolute',
    right: (LOG_IT_MOTION.circlePt - LOG_IT_GLOW_SIZE) / 2,
    width: LOG_IT_GLOW_SIZE,
    height: LOG_IT_GLOW_SIZE,
  },
  logItText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextOnDark,
  },
});
