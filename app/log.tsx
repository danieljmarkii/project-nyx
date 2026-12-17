import { useState, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  ScrollView, KeyboardAvoidingView, Platform, Image, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Camera } from 'lucide-react-native';
import { colorRoles, theme } from '../constants/theme';
import { ThemedText } from '../components/ui/ThemedText';
import { FoodPicker } from '../components/log/FoodPicker';
import { parseFoodScope } from '../lib/food';
import { MedicationPicker } from '../components/log/MedicationPicker';
import { ComboDoseConfirmSheet } from '../components/log/ComboDoseConfirmSheet';
import { TimeConfidenceField, TimeMode, FoundMode } from '../components/log/TimeConfidenceField';
import { resolveTimeModeChange, resolveFoundModeChange, sourceAfterPointEdit, refreshedNowPoint, DEFAULT_WINDOW_SPAN_MS, buildTimeFields as deriveTimeFields } from '../lib/eventTimeEdit';
import { insertSimpleEvent } from '../lib/simpleEvent';
import { pickPhotoSource, type PhotoSource } from '../lib/photoSource';
import { EventTypePicker } from '../components/log/EventTypePicker';
import { Header } from '../components/ui/Header';
import { SectionLabel } from '../components/ui/SectionLabel';
import { SlotRow } from '../components/ui/SlotRow';
import { QuietBand } from '../components/ui/QuietBand';
import { PrimaryButton } from '../components/ui/PrimaryButton';
import { TextField } from '../components/ui/TextField';
import { NumberField } from '../components/ui/NumberField';
import { TimeEditSheet } from '../components/ui/TimeEditSheet';
import { EVENT_TYPES, EventTypeKey, hasPerIncidentRead } from '../constants/eventTypes';
import { commitToneOf } from '../lib/commitTone';
import { usePetStore, resolveRecordPetName } from '../store/petStore';
import { useWidgetPetLink } from '../hooks/useWidgetPetLink';
import { useSubmitGuard } from '../hooks/useSubmitGuard';
import { useAppActive } from '../hooks/useAppActive';
import { useAuthStore } from '../store/authStore';
import { cachedAiConsent, loadAiConsent } from '../store/aiConsentStore';
import { useEventStore } from '../store/eventStore';
import { useMomentStore } from '../store/momentStore';
import { getActiveRegimenForDrug, getEventOccurredAt, getMealForEvent, PickerFood, PickerMedication } from '../lib/db';
import { supabase } from '../lib/supabase';
import { insertMeal } from '../lib/meals';
import { insertMedicationDose, applyLogTimeDoubleDoseCheck, optimisticDoseRow, rateDoseAdherence } from '../lib/medicationDose';
import { insertWeightCheck, getLatestWeightKg, getLatestWeighing, parseWeightLbsToKg, kgToLbs } from '../lib/weight';
import { inferDoseVehicleFromFoodType, initialComboDoseAdherence, isVehicleNotFinished, drugDisplayName, type DoseAdherence } from '../lib/medications';
// The simple-event write side-effects (event row + photo + its AI read + sync +
// regen) now live in lib/simpleEvent (imported near the eventTimeEdit import
// above), shared with the in-sheet confirm — so log.tsx no longer imports the
// storage / analysis / signal / sync-event helpers directly for this path.
import { applyMealTrialFlag } from '../lib/mealTrialFlag';
import { attachLogItNowWithin, sayLogItNowNotAdded, takeLogItNow, type LogItNowHold } from '../lib/logItNow';
import { fabMixComponents, type FabMix } from '../lib/fabRecentItems';
import { cardBowlFrom } from '../lib/mixCard';
import type { ComponentInput } from '../lib/mealComposition';
import { exifDateToISO, trustedPastExifIso, formatExifAttribution, formatTime, OccurredConfidence } from '../lib/utils';
import type { FloorAnnouncement } from '../lib/incidentFloorPreview';

type Step = 'type' | 'food' | 'medication' | 'simple' | 'weight';

// The attached photo's thumbnail: a 40pt square inside the 44pt row (F7, off the scale's
// own steps rather than typed).
const PHOTO_THUMB = theme.space4 + theme.space1;

// "Oct 2", or "Oct 2, 2025" outside this year: a date stamps its year when it is not
// the current one, since a weighing can be months old (P9's caption).
function shortDate(d: Date, now: Date = new Date()): string {
  return d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

// The `?type=` param is untrusted (a deep link, the widget's door), so it opens a step
// only for a type this screen can log. Own keys only, never `in`: an inherited key
// (`toString`, `__proto__`) passed as an event type with no label and crashed the simple
// step on `.toLowerCase()` (History's same param, B-378). And never `check_in`: a look's
// only door is the Noticed card (E-6), and this screen would write a bare `check_in` row
// with no `looks` child. Anything else falls back to the type picker.
function isLoggableTypeParam(value: string): value is Exclude<EventTypeKey, 'check_in'> {
  return Object.prototype.hasOwnProperty.call(EVENT_TYPES, value) && value !== 'check_in';
}

// B-010 — the time fields a logged event carries. occurred_at is always a
// single derived point; confidence + window bounds describe its certainty.
type TimeFields = {
  confidence: OccurredConfidence;
  occurredAt: Date;
  earliest: Date | null;
  latest: Date | null;
  source: 'manual' | 'exif' | 'now';
};

export default function LogModal() {
  const { activePet, pets } = usePetStore();
  const { user } = useAuthStore();
  const { prependEvent } = useEventStore();
  const showNamedMoment = useMomentStore((s) => s.showNamed);
  const showMealMoment = useMomentStore((s) => s.showMeal);
  const showMedicationMoment = useMomentStore((s) => s.showMedication);
  // B-156 PR B2b — combo params. When pairedEventId is set, this medication log is a
  // dose given WITH a just-logged meal/treat (entered from its completion card): the
  // dose binds to the meal's pet (pairedPetId) and links to the meal event, and
  // how_given is inferred from pairedFoodType. Absent on every standalone log path.
  const {
    type: typeParam,
    pet: petParam,
    scope: scopeParam,
    pairedEventId,
    pairedPetId,
    pairedFoodType,
    pairedFoodName,
    comboSource,
  } = useLocalSearchParams<{
    type?: string;
    pet?: string;
    scope?: string;
    pairedEventId?: string;
    pairedPetId?: string;
    pairedFoodType?: string;
    pairedFoodName?: string;
    comboSource?: string;
  }>();
  // B-406 — a treat door deep-links `log?type=meal&scope=treat`; validate the
  // untrusted param down to a known FoodScope (or undefined) so the food picker
  // opens pre-scoped. A bad value falls back to the picker's 'all' default.
  const initialFoodScope = parseFoodScope(scopeParam);
  // W5 — the widget's "Something else…" app door names its bound pet, so this
  // screen opens on that pet rather than whichever one the app last showed. Once per
  // open (CUL-1119): the widget's log links carry no `ts`, so a switch made here sticks.
  useWidgetPetLink(petParam);
  // CUL-3247 — *Log it now*: a copied link the *Add to which log?* sheet handed over, to go on
  // the log this open writes. Taken once, in a ref on the first render (a useState initialiser
  // can run twice under StrictMode and the second take finds it gone). Consumed by the write
  // below; still here when the screen leaves, it was not added, and that is said.
  const logItNowTaken = useRef(false);
  const logItNowRef = useRef<LogItNowHold | 'stale' | null>(null);
  // Whether this open wrote a log, so the leave line waits out the card that log raised.
  const logWroteRef = useRef(false);
  if (!logItNowTaken.current) {
    logItNowTaken.current = true;
    logItNowRef.current = takeLogItNow();
  }
  const logMountedRef = useRef(false);
  useEffect(() => {
    logMountedRef.current = true;
    return () => {
      logMountedRef.current = false;
      // A tick later, so StrictMode's dev-only unmount and remount is not read as a leave.
      setTimeout(() => {
        if (logMountedRef.current || !logItNowRef.current) return;
        logItNowRef.current = null;
        // A log this screen wrote raised its card; a dose or a weight step may have raised
        // its own (they write outside the shared path below). The line waits those out.
        sayLogItNowNotAdded(
          logWroteRef.current || logStepRef.current === 'medication' || logStepRef.current === 'weight',
        );
      }, 0);
    };
  }, []);
  const isComboMode = !!pairedEventId;
  // B-325 — a RETROACTIVE combo: the med is being added to an ALREADY-logged meal/treat
  // from that event's detail screen (comboSource='detail'), not from the in-the-moment
  // completion card (the B-156 PR B2b forward path). The two differ only in what happens
  // AFTER the dose is written: the forward path plays the completion card over Home; the
  // retroactive path suppresses that card and returns to the treat detail screen — and,
  // when the vehicle wasn't finished, first shows the deliberate confirm sheet in place of
  // the card's sharpened prompt. Everything up to and including the dose write is shared.
  const isRetroactiveCombo = isComboMode && comboSource === 'detail';
  // CUL-1908 P1 — a step a door opened (the + button, the sheet, the widget, a deep link,
  // the meal card) leads with a close that leaves the form, because every in-app door
  // opens a step directly and Back used to land on a type grid the owner never saw. The
  // grid stays only as the fallback for a link that names no type, and a step reached
  // FROM that grid still steps back to it.
  const openedByDoor =
    typeParam === 'meal' || typeParam === 'medication' || typeParam === 'weight_check' ||
    (!!typeParam && isLoggableTypeParam(typeParam));
  const stepLeading = openedByDoor ? 'close' : 'back';

  const [step, setStep] = useState<Step>('type');
  // CUL-3247 — read by the unmount above, which cannot see state.
  const logStepRef = useRef<Step>('type');
  logStepRef.current = step;
  const [selectedType, setSelectedType] = useState<EventTypeKey | null>(null);

  // Photo attachment
  const [attachmentUri, setAttachmentUri] = useState<string | null>(null);
  const [attachmentTakenAt, setAttachmentTakenAt] = useState<string | null>(null);
  // Source pixel dimensions from the picker asset, kept only so the pre-upload
  // resize can cap the photo's true longest edge (B-352). Null on the FAB
  // pending-attachment path, which carries no dimensions — compressForUpload
  // falls back to measuring the image itself there.
  const [attachmentDims, setAttachmentDims] = useState<{ width: number; height: number } | null>(null);

  // Food state (set by the picker; used by handleConfirm)
  const [selectedFoodId, setSelectedFoodId] = useState<string | null>(null);
  const [selectedFoodBrand, setSelectedFoodBrand] = useState<string | null>(null);
  const [selectedFoodProduct, setSelectedFoodProduct] = useState<string | null>(null);
  // B-568 — the picked food's physical form, carried alongside brand/product so the
  // optimistic row can name its variant before the next timeline read hydrates it.
  const [selectedFoodFormat, setSelectedFoodFormat] = useState<string | null>(null);

  // B-325 — the retroactive combo-confirm sheet. Set (with the just-written dose's event
  // id + the food/pet it rode in) when a retroactive combo dose lands UNCONFIRMED because
  // its vehicle wasn't finished; the sheet lets the owner resolve it before returning to
  // the treat. Null the rest of the time (finished/standalone paths never show it).
  // CUL-1908 P8 — when the meal this dose rides with happened, so the band can name it:
  // two meals of one food on one day differ only by their time. Null until read.
  const [pairedMealAt, setPairedMealAt] = useState<string | null>(null);
  useEffect(() => {
    if (!pairedEventId) return;
    let cancelled = false;
    getEventOccurredAt(pairedEventId)
      .then((at) => { if (!cancelled) setPairedMealAt(at); })
      .catch((e) => console.warn('[log] paired meal time read failed:', e));
    return () => { cancelled = true; };
  }, [pairedEventId]);

  const [comboConfirm, setComboConfirm] = useState<{
    doseEventId: string;
    petName: string;
    foodName: string | null;
  } | null>(null);

  // B-336 — the double-submit guard shared by both one-tap picker paths (food +
  // medication). A picker tile is the write, so a rapid double-tap used to run the
  // handler twice and land two events for one meal/pill. One guard for the screen
  // is correct rather than one per picker: only a single picker step is ever
  // mounted, so the two paths can never be in flight at the same time.
  const guardSubmit = useSubmitGuard();
  const appActive = useAppActive();
  // A photo trip is both the longest gap on this screen and the one thing that may
  // legitimately move the time (EXIF). The latch keeps the app-foreground effect
  // out of that decision: launchPhotoPicker settles the point itself, so the effect
  // can never race in and overwrite an EXIF stamp with the wall clock.
  const photoInFlight = useRef(false);

  // Weight state (B-186). The lbs the owner is entering — pre-filled with the
  // pet's last known weight (the pets.weight_kg snapshot, converted to lbs) so a
  // re-weigh is a small adjustment, not a from-scratch entry. Weight is the one
  // event where the value IS the entry (Principle 1's confirm-don't-enter can't
  // apply), so this field is the screen.
  const [weightLbsStr, setWeightLbsStr] = useState('');
  // CUL-1908 P9 — where the prefill came from: the last reading and the day it was taken,
  // said under the value so a number nobody re-took never reads as today's weighing.
  // Null until read, and when the pet was never weighed (then nothing is said, as before).
  const [lastWeighing, setLastWeighing] = useState<{ weightKg: number; occurredAt: string } | null>(null);
  // The prefill as seeded, so the caption is said only when it describes that number: the
  // profile weight has other writers (EditPetModal), and a caption naming a different
  // reading under it would pass off a number nobody weighed as a weighing.
  const [weightPrefill, setWeightPrefill] = useState('');

  // Shared
  const [notes, setNotes] = useState('');
  const [occurredAt, setOccurredAt] = useState(() => new Date());
  // Provenance of `occurredAt`. Flips to 'exif' when a photo with
  // DateTimeOriginal is attached; flips to 'manual' the moment the user
  // touches the time picker (sourceAfterPointEdit).
  //
  // Default is 'now' (CUL-576). It used to be 'manual' on the reasoning that the
  // owner implicitly accepts the clock by not changing it — but that reads the
  // column backwards. `occurred_at_source` records whether a time was a
  // witnessed-now log or an owner backfill (lib/eventTimeEdit, B-525); no server
  // lane reads it yet (CUL-1638 is the ruling on whether one should), so it is
  // stored truth, not a live input. 'manual' is the app asserting that a human
  // chose this timestamp. Nobody chose it: the app did, at mount. Every symptom
  // and weight logged on the default clock has been claiming otherwise.
  const [occurredAtSource, setOccurredAtSource] = useState<'manual' | 'exif' | 'now'>('now');
  const [timeSheetOpen, setTimeSheetOpen] = useState(false);

  // B-010 confidence state — used on the simple step (discovery-prone events).
  // 'saw' keeps the witnessed one-tap default; 'found' opens the window/estimate
  // path. occurredAt above doubles as the witnessed/estimated point.
  const [timeMode, setTimeMode] = useState<TimeMode>('saw');
  const [foundMode, setFoundMode] = useState<FoundMode>('before');
  const [earliest, setEarliest] = useState<Date | null>(null);
  const [foundLatest, setFoundLatest] = useState<Date>(() => new Date());
  // Estimated point is kept separate from `occurredAt` (the witnessed point)
  // so a guess entered in "Around a time" can never bleed into a witnessed log
  // if the owner toggles back to "Saw it happen".
  const [estimatedAt, setEstimatedAt] = useState<Date>(() => new Date());

  // B-745 R4 — photo-first entry retired: every log starts from the event. The FAB
  // no longer offers a photo-first door, so the mount-time consumer, the type-step
  // "photo is attached" banner, and the dashed photo tile all retired here as dead
  // code — and the `pendingAttachment` store that fed them went with CUL-501, once
  // nothing wrote to it. Photos still attach INSIDE every
  // event flow (renderPhotoAttachRow on the symptom/simple steps; the photo row on
  // PR 3's confirm) — the capability audit stayed clean, only the entry point went.

  // CUL-1835 (frame D0) — the completion card offers the photo's read only to an owner who
  // has not answered, so the answer is read here, before the save, never at it: the log
  // never waits on the network. Not known by the save = no offer (the record still asks).
  useEffect(() => {
    if (user?.id && cachedAiConsent(user.id) === undefined) void loadAiConsent(user.id).catch(() => undefined);
  }, [user?.id]);

  // Skip type selection when a type is pre-selected via route param (e.g. FAB
  // "Log food" → meal, or the Vomit / Loose stool quick taps → vomit / diarrhea)
  useEffect(() => {
    if (!typeParam) return;
    if (typeParam === 'meal') {
      setSelectedType('meal');
      setStep('food');
    } else if (typeParam === 'medication') {
      // Medication has hasFood:false but needs its own picker, not the simple
      // step — special-cased here (handleTypeSelect mirrors this).
      setSelectedType('medication');
      setStep('medication');
    } else if (typeParam === 'weight_check') {
      // Weight has hasFood:false but needs its own numeric step, not the simple
      // step — special-cased like medication (handleTypeSelect mirrors this).
      setSelectedType('weight_check');
      seedWeightPrefill();
      setStep('weight');
    } else if (isLoggableTypeParam(typeParam)) {
      const t = typeParam;
      setSelectedType(t);
      // Same D10 reset as handleTypeSelect: today this branch runs on a fresh
      // mount whose defaults already equal the reset, but the guarantee must be
      // enforced on every entry path into the simple step, not coincide with
      // mount state (code-review finding on this PR) — a later param change or
      // remount tweak must not be able to reopen the B-448 leak.
      resetTimeStateForWitnessed(t);
      setStep(EVENT_TYPES[t].hasFood ? 'food' : 'simple');
    }
  }, [typeParam]);

  // CUL-576 — re-derive the clock default when the screen is re-entered.
  //
  // The staleness this closes is the long tail of the same defect the photo trip
  // closes above: a log screen left open, backgrounded, and restored an hour later
  // still holds the point it mounted with, and that is what the time row shows and
  // what the write commits. Rising edge only, and 'inactive' counts as leaving
  // (useAppActive treats the iOS app-switcher / an incoming call as not-active),
  // which is exactly the transition a restored screen makes.
  //
  // Skipped while a photo picker is up: that path owns the point (an EXIF stamp
  // must win over the wall clock) and settles it on its own way back.
  const wasAppActive = useRef(appActive);
  useEffect(() => {
    const returned = appActive && !wasAppActive.current;
    // The edge is consumed BEFORE the guard, deliberately: a skip here means the
    // photo path owns the point on this trip, not that the re-derive is owed later.
    wasAppActive.current = appActive;
    if (!returned || photoInFlight.current) return;
    setOccurredAt((prev) => refreshedNowPoint(prev, occurredAtSource, new Date()));
  }, [appActive, occurredAtSource]);

  // D10 — a witnessed-by-construction leaf (cough/sneeze) renders no Saw it /
  // Found it, so its write must derive from a clean witnessed state. handleBack
  // already resets these on every path back to the grid; calling this on BOTH
  // entry paths into a step (the grid tap and the ?type= route param) is the
  // structural guarantee that no stale "Found it" state can ever reach a leaf
  // whose record cannot hold a window (the B-448 leak class, closed at the
  // selection seam). No-op for artifact leaves.
  function resetTimeStateForWitnessed(type: EventTypeKey) {
    if (EVENT_TYPES[type].confidenceModel !== 'witnessed') return;
    setTimeMode('saw');
    setFoundMode('before');
    setEarliest(null);
  }

  function handleTypeSelect(type: EventTypeKey) {
    setSelectedType(type);
    const config = EVENT_TYPES[type];
    resetTimeStateForWitnessed(type);
    if (config.hasFood) setStep('food');
    else if (type === 'medication') setStep('medication');
    else if (type === 'weight_check') { seedWeightPrefill(); setStep('weight'); }
    // Stool needs no branch: the grid's split tile emits stool_normal / diarrhea
    // directly from its Normal / Loose segments (B-745 PR 2), so both go to 'simple'.
    else setStep('simple');
  }

  // Pre-fill the weight field with the pet's last known weight (the snapshot),
  // converted to lbs — so a re-weigh is an adjustment, not a fresh entry. Blank
  // when no weight is on file yet (first-ever check).
  function seedWeightPrefill() {
    const pet = usePetStore.getState().activePet;
    const lastKg = pet?.weight_kg ?? null;
    const seeded = lastKg != null ? kgToLbs(lastKg) : '';
    setWeightLbsStr(seeded);
    setWeightPrefill(seeded);
    setLastWeighing(null);
    if (!pet) return;
    // A local read; a failure only costs the caption, never the log.
    getLatestWeighing(pet.id)
      .then((w) => {
        if (usePetStore.getState().activePet?.id === pet.id) setLastWeighing(w);
      })
      .catch((e) => console.warn('[log] last weighing read failed:', e));
  }

  // Chooser first, then only the chosen source's permission (CUL-577, lib/photoSource).
  // The old order gated everything behind the media-library grant, so a
  // library-denied owner could never take a camera photo of the thing they were
  // logging — and here that photo is what fires the vomit/stool AI read.
  async function handlePickPhoto() {
    // Wrapped because this is a floating promise at the call site (onPress cannot
    // await it), so a rejecting picker would otherwise surface as an unhandled
    // rejection and a photo row that just does nothing. The log itself is
    // unaffected — a photo is an enrichment, never the event (lib/simpleEvent draws
    // the same line), so this reports and returns rather than failing the flow.
    try {
      const source = await pickPhotoSource('Attach photo');
      if (!source) return;
      await launchPhotoPicker(source);
    } catch (e) {
      console.error('[log] photo attach failed:', e);
      Alert.alert("Couldn't open that", 'Try again in a moment.');
    }
  }

  async function launchPhotoPicker(source: PhotoSource) {
    photoInFlight.current = true;
    try {
      await runPhotoPicker(source);
    } finally {
      photoInFlight.current = false;
    }
  }

  async function runPhotoPicker(source: PhotoSource) {
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.85,
      exif: true,
    };
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);

    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setAttachmentUri(asset.uri);
    setAttachmentDims({ width: asset.width, height: asset.height });

    const exifRaw = (asset.exif as Record<string, unknown> | undefined);
    const dateRaw = exifRaw?.DateTimeOriginal ?? exifRaw?.DateTime;
    const iso = typeof dateRaw === 'string' ? trustedPastExifIso(exifDateToISO(dateRaw)) : null;
    // A stamp belongs to the photo it came from, so it is replaced WITH the photo:
    // null when this one has none. Set only inside the branch below, a replacement
    // with no usable stamp (a screenshot, a stripped file, a future camera clock)
    // kept the first photo's and wrote it as this one's taken_at (CUL-956). The
    // in-sheet confirm has always replaced the pair together (SimpleEventConfirm).
    setAttachmentTakenAt(iso);
    if (iso) {
      setOccurredAt(new Date(iso));
      setOccurredAtSource('exif');
      return;
    }
    // No usable stamp, so the clock default still stands — and it has been
    // standing since mount, through however long the owner spent hunting for the
    // shot. Re-derive it here rather than at save (CUL-576, refreshedNowPoint):
    // the value is on screen in the time row, so the row and the write have to
    // agree. An owner-set or EXIF point returns from refreshedNowPoint untouched.
    setOccurredAt((prev) => refreshedNowPoint(prev, occurredAtSource, new Date()));
  }

  // Meals are inherently witnessed — you see yourself put the bowl down.
  // The B-010 found path does not apply (you don't "discover" a meal).
  function mealTimeFields(): TimeFields {
    const usingExif = occurredAtSource === 'exif';
    return {
      confidence: 'witnessed',
      occurredAt: usingExif ? occurredAt : new Date(),
      earliest: null,
      latest: null,
      source: usingExif ? 'exif' : 'now',
    };
  }

  // CUL-2090 (mixed meals spec §7.4) — a recent mix tapped on the rotation shelf: the
  // FAB's MIX pill, from the picker. It writes the latest bowl of those foods exactly as it
  // was entered, in ONE transaction with the event (insertMeal's components), so it can
  // never land as its first food alone; the card comes back as the mix, stepper and all,
  // and the trial heads-up evaluates every food in it (§5.2). Guarded like a food tile.
  async function handlePickMix(mix: FabMix): Promise<boolean> {
    const bowl = fabMixComponents(mix);
    const result = await handleConfirm({
      foodId: bowl[0].foodItemId,
      foodBrand: '',
      foodProduct: '',
      foodType: 'meal',
      timeFields: mealTimeFields(),
      components: bowl,
    });
    if (!result) return false;
    try {
      showMealMoment(
        {
          eventId: result.eventId,
          petId: result.petId,
          occurredAt: result.occurredAt,
          foodType: 'meal',
          foodBrand: null,
          foodProductName: null,
          foodFormat: null,
          intakeRating: null,
          bowl: cardBowlFrom(bowl, Object.fromEntries(mix.foods.map((f) => [f.food.id, f.rowName]))),
        },
        { delayMs: 450 },
      );
      void applyMealTrialFlag({
        eventId: result.eventId,
        petId: result.petId,
        foodId: null,
        occurredAt: result.occurredAt,
        components: bowl.map((c) => ({ foodId: c.foodItemId, foodLabel: c.foodLabel })),
      });
    } catch (e) {
      console.error('[log] mixed bowl saved, but its completion card failed:', e);
    }
    return true;
  }

  // One-tap log path from the new picker — bypasses state so it works
  // even before `selectedFoodId` has propagated through React. Provenance
  // is forced to 'now' (with a fresh new Date()) because the user never
  // saw the time picker on this path; the meal completion card offers the
  // "Change time" escape hatch. Exception: if a photo with EXIF was
  // attached before reaching the picker, preserve that provenance and
  // the EXIF-derived time — Dr. Chen relies on EXIF-stamped meals for
  // clinical trust, and clobbering it here would silently drop that.
  // Returns whether an event was COMMITTED — the double-submit guard's contract
  // (B-336). A null result means handleConfirm wrote nothing and already alerted,
  // so the tiles must stay live for the retry.
  async function handlePickFood(food: PickerFood): Promise<boolean> {
    setSelectedFoodId(food.id);
    setSelectedFoodBrand(food.brand);
    setSelectedFoodProduct(food.product_name);
    setSelectedFoodFormat(food.format);
    const result = await handleConfirm({
      foodId: food.id,
      foodBrand: food.brand,
      foodProduct: food.product_name,
      foodFormat: food.format,
      foodType: food.food_type ?? null,
      timeFields: mealTimeFields(),
    });
    // B-336 — settle the double-submit guard's answer HERE, on the write itself,
    // and make sure nothing below can change it. Everything past this point is
    // presentation (the completion card, a fire-and-forget trial flag); the meal is
    // already on disk. If presentation threw, the guard would release and a second
    // tap would write a SECOND meal for the same bowl — a broken card is cosmetic,
    // a duplicate meal corrupts the record the vet report reads.
    if (!result) return false;
    try {
      // Defer the meal card past the modal dismiss so it appears at the root layer
      // (not occluded by the still-presented modal on iOS) where the user can see
      // and act on it. Meals fire the meal presentation of the completion moment —
      // a single warmed bottom card (gold beat + "Logged {brand}") that ALSO
      // carries the intake follow-up + "Change time" (B-064 unified what used to be
      // a separate post-log toast). They deliberately skip the full-screen beat;
      // firing both would double the surface. The WSAVA intake chip row renders for
      // food_type 'meal' and 'treat' (B-014; treats added 2026-05-23). NOTE: every
      // meal-entry path must route through showMeal — if a non-picker meal flow is
      // ever added (e.g. a manual quick-add), it must fire showMeal too, or the
      // intake capture surface vanishes for that path.
      const foodType = food.food_type === 'meal' || food.food_type === 'treat' || food.food_type === 'other'
        ? food.food_type
        : null;
      showMealMoment(
        {
          eventId: result.eventId,
          petId: result.petId,
          occurredAt: result.occurredAt,
          foodType,
          foodBrand: food.brand,
          foodProductName: food.product_name,
          foodFormat: food.format,
          intakeRating: null,
        },
        { delayMs: 450 },
      );
      // B-351 slice 4 / B-693 — the log-time trial heads-up, resolved
      // fire-and-forget so neither the log nor the card ever waits on it
      // (Principle 1: the log stays one tap, the meal is already saved). The card
      // above reveals behind delayMs to clear the dismissing /log modal on iOS;
      // applyMealTrialFlag (lib/mealTrialFlag.ts — the ONE orchestration both meal
      // doors share, CUL-354) waits for THAT reveal before patching rather than racing
      // ahead of it — the evaluation is a fast local read now, so without the wait the
      // patch landed on a not-yet-visible card and the warning was dropped (B-710). The
      // one-per-trial budget is still spent only once the heads-up is genuinely on
      // screen, so a card that never shows can't burn it.
      void applyMealTrialFlag({
        eventId: result.eventId, petId: result.petId, foodId: food.id, occurredAt: result.occurredAt,
      });
    } catch (e) {
      console.error('[log] meal saved, but its completion card failed:', e);
    }
    return true;
  }

  // Dose log from the medication picker — the medication twin of handlePickFood
  // (B-117 PR 3). insertMedicationDose owns the event + dose-child write and the sync
  // push; here we mirror the meal path's caller concerns: the optimistic store update
  // (prependEvent) and the completion card. Serves TWO entry points: a STANDALONE dose
  // (the FAB/medication step), and a COMBO dose (B-156 PR B2b) entered from a meal/treat
  // completion card — which binds the dose to the meal's pet + event (paired_event_id)
  // and infers the vehicle from the food. The only difference is which pet/link/vehicle
  // the write carries; everything downstream (regimen link, sync, card) is shared.
  // Returns whether a dose was COMMITTED — the double-submit guard's contract (B-336).
  // The two early exits (no pet to write for; the dose write threw) wrote nothing and
  // return false so the tile works again; every path past the successful insert returns
  // true, including the retroactive-combo path that stays mounted behind the confirm
  // sheet — the dose IS on disk there, so a second tap must not write another one.
  async function handlePickMedication(med: PickerMedication): Promise<boolean> {
    // The pet this dose is written for. STANDALONE: the active pet, read at write time
    // (the queue-then-switch edge, multi-pet spec §6). COMBO (B-156 PR B2b): the MEAL's
    // pet (pairedPetId) — a dose given with a meal must land on the same pet as that
    // meal, and binding to the meal's pet (never a possibly-switched active pet) makes
    // the paired_event_id link same-pet BY CONSTRUCTION; the migration-023 trigger is
    // the server-side backstop, not the primary guard.
    const writePetId = isComboMode
      ? (pairedPetId ?? null)
      : (usePetStore.getState().activePet?.id ?? null);
    if (!writePetId) return false;
    // COMBO: infer the vehicle from the food it rode in (meal → in_food, treat →
    // in_treat). A best-guess seed, pre-selected on the card for the owner to confirm
    // or change; descriptive only, no adherence/safety meaning of its own.
    const howGiven = isComboMode ? inferDoseVehicleFromFoodType(pairedFoodType) : null;

    // B-156 PR B3 — the intake → adherence SAFETY coupling. For a combo dose, the
    // linked vehicle's intake decides the dose's STARTING adherence: a not-finished
    // vehicle (refused/picked) starts the dose UNCONFIRMED (null), never an auto
    // 'given' — so if the completion card auto-dismisses unanswered, the dose is
    // recorded unconfirmed, never a false compliant record (clinical-guardrails
    // Pattern 2: no path to a reassuring verdict by construction; the medication
    // analog of analyze-vomit's escalation floor). A standalone dose, or a combo
    // whose vehicle was finished/unrated, keeps the affirmative 'given'. The vehicle
    // intake is read from the just-logged meal; on a read failure we fall back to
    // null (unconfirmed) rather than 'given' — under uncertainty we never assert the
    // drug got in, and the read-time resurface join self-corrects either way.
    let vehicleIntake: string | null = null;
    let adherence: DoseAdherence | null = 'given';
    if (isComboMode && pairedEventId) {
      try {
        const meal = await getMealForEvent(pairedEventId);
        vehicleIntake = meal?.intake_rating ?? null;
        adherence = initialComboDoseAdherence(vehicleIntake);
      } catch (e) {
        console.warn('[log] combo vehicle-intake read failed; logging the dose UNCONFIRMED (never auto-given):', e);
        vehicleIntake = null;
        adherence = null;
      }
    }

    // B-153: link this dose to the drug's active regimen (if any) so a configured
    // regimen accumulates doses and the dose inherits its dose_amount — confirm-don't-
    // enter (spec §5.1). Reads the locally-hydrated regimens, so it works offline. No
    // regimen → an honest ad-hoc dose; a lookup failure degrades to the same ad-hoc dose
    // rather than blocking the log (logging is never gated on an optional enrichment).
    // Orthogonal to the combo link — a dose can be both regimen-linked and food-paired.
    let link: Awaited<ReturnType<typeof getActiveRegimenForDrug>> = null;
    try {
      link = await getActiveRegimenForDrug(writePetId, med.id);
    } catch (e) {
      console.warn('[log] active-regimen lookup failed; logging an ad-hoc dose:', e);
    }
    let result: Awaited<ReturnType<typeof insertMedicationDose>>;
    try {
      result = await insertMedicationDose({
        petId: writePetId,
        medicationItemId: med.id,
        medicationId: link?.id ?? null,        // the active regimen, if one exists
        adherence,                             // standalone/finished: 'given'; not-finished combo: null (B-156 PR B3)
        doseAmount: link?.dose_amount ?? null, // inherit the regimen's dose; else honest-null
        howGiven,                              // combo: inferred vehicle; standalone: null
        pairedEventId: pairedEventId ?? null,  // combo: the co-logged meal/treat event; else null
        occurredAt: new Date(),
      });
    } catch (e) {
      console.error('[log] medication dose write failed:', e);
      Alert.alert("Couldn't save that", 'Something went wrong. Please try again.');
      return false;
    }
    // B-336 — the dose is ON DISK from here down. Everything below is presentation:
    // the optimistic timeline row, the completion card, the retroactive confirm sheet,
    // the navigation. None of it may release the double-submit guard, because a released
    // guard means a second tap writes a SECOND dose for the same pill — the exact
    // clinical artifact this guard exists to prevent, and one that would reach the vet
    // report as a real double-dose. A failed card is cosmetic and self-corrects (History
    // and the dose detail read ground truth); it must never cost a duplicate record.
    try {
      // Optimistic timeline insert (B-117 PR 8) — only when the dose's pet is the one on
      // screen. In the rare combo queue-then-switch edge (writePetId is the meal's pet and
      // the active pet has since changed) the dose is still written + synced correctly for
      // the meal's pet; skipping the prepend just avoids briefly showing it under the wrong
      // pet — it appears when that pet's timeline next loads. A later adherence edit on the
      // completion card / detail screen re-reads ground truth on focus.
      if (writePetId === (usePetStore.getState().activePet?.id ?? null)) {
        // The same facts the write carried, the stored pair and the vehicle included
        // (`optimisticDoseRow`, History v2 HV-6: the shared day row draws them).
        prependEvent(
          optimisticDoseRow(
            { petId: writePetId, adherence, howGiven, pairedEventId, pairedVehicleIntake: vehicleIntake, drug: med },
            result,
          ),
        );
      }
      // B-325 — RETROACTIVE combo (added from the treat's detail screen). No completion card
      // here (that card is the moment-of-logging warmth for a FRESH log on Home; a retroactive
      // add is a reflective edit). Instead we return to the treat detail screen, whose
      // focus-refetch renders the paired-dose cross-link — the pairing lives there, persistent
      // and editable-later on the dose's own screen (the G2 model; PM steer). When the vehicle
      // was NOT finished, first present the deliberate confirm sheet (the discoverable home for
      // PR B3's "still get it?" prompt): the dose is already written UNCONFIRMED, so the sheet
      // only RESOLVES it — a dismiss leaves it unconfirmed (never a false 'given'), resurfaced
      // calmly by History + the dose detail. Gate on the vehicle actually being not-finished
      // (isVehicleNotFinished), NOT on adherence===null: a vehicle-read FAILURE also yields a
      // null adherence, but there we have no evidence the food went unfinished, so we must not
      // claim it did — skip the sheet and let the calm resurface handle it.
      if (isRetroactiveCombo) {
        if (isVehicleNotFinished(vehicleIntake)) {
          // Keep /log mounted so the sheet renders over the picker; the sheet's handlers own
          // the router.back() to the treat once the owner answers or dismisses.
          // The MEAL's pet, through the one shared lookup (CUL-574 / CUL-711). A
          // retroactive combo is always against a meal that has a pet, so a missing
          // or unmatched id means we do not know it — never that it is the current
          // selection. The active-pet rung this used to carry could only fire when
          // the paired pet was NOT in `pets`, i.e. exactly when it was not the
          // active pet either; the anonymous form is the honest answer on a miss.
          const comboPetName = resolveRecordPetName(pets, pairedPetId);
          setComboConfirm({
            doseEventId: result.eventId,
            petName: comboPetName,
            foodName: pairedFoodName?.trim() || null,
          });
        } else {
          // Finished / unrated vehicle → the dose is cleanly 'given'; just return to the treat.
          router.back();
        }
        return true;
      }

      // Dismiss the picker, then play the dose completion card at the root layer (delayMs
      // clears the dismissing modal so the card isn't briefly occluded on iOS). A combo
      // dose frames the card as "Logged together · {drug} · with {food}" (the link made
      // legible) and pre-selects the inferred vehicle; a standalone dose is the normal
      // "Logged · {drug}". A standalone/finished-vehicle combo pre-lights 'given' (§5.1);
      // a NOT-finished-vehicle combo lands UNCONFIRMED (adherence null) and the card
      // sharpens its prompt to "Did {pet} still get it?" (B-156 PR B3) — vehicleIntake
      // lets the card derive that in-doubt state and never pre-light a false 'given'.
      router.back();
      showMedicationMoment(
        {
          eventId: result.eventId,
          petId: writePetId,
          medicationItemId: med.id,
          occurredAt: result.occurredAtIso,
          // B-171 — name the drug the way the owner does (brand when present), so the
          // card confirms with the word on the tile they just tapped. generic_name is
          // NOT NULL on the catalog, so the fallback is belt-and-braces for a blank one.
          drugName: drugDisplayName(med.generic_name, med.brand_name) ?? med.generic_name,
          adherence, // standalone/finished: 'given'; not-finished combo: null (B-156 PR B3)
          howGiven, // combo: inferred vehicle (pre-set); standalone: null (chips can set it)
          // combo: names the food on the card; else null. Reuse the SAME empty-name
          // fallback as the log-screen banner (comboFoodLabel below) so a vehicle food
          // with no brand AND no product name still yields a non-empty label ("meal"/
          // "treat"). This keeps the card's `isCombo = !!pairedFoodName` check reliable
          // — an empty string would read as a STANDALONE dose and (a) drop the "Logged
          // together" framing and (b) surface the standalone-only "Change time" button
          // on a genuine combo dose.
          pairedFoodName: isComboMode
            ? (pairedFoodName?.trim() || (pairedFoodType === 'treat' ? 'treat' : 'meal'))
            : null,
          vehicleIntake, // combo: the linked vehicle's intake → drives the in-doubt prompt; else null
        },
        { delayMs: 450 },
      );
      // B-157 (CUL-284) — the log-time double-dose check, fired fire-and-forget for the
      // same reason the meal path's trial heads-up is (Principle 1: the log stays one
      // tap, the dose is already saved). It waits for THIS card's deferred reveal before
      // patching, so it can't race ahead of the 450ms above and drop the note.
      //
      // Passing the adherence we just WROTE, not a re-read: a not-finished-vehicle combo
      // is UNCONFIRMED (null) here. Since CUL-572 an unconfirmed dose counts as one that
      // may have gone in, so a conflict can come back for it and the card shows the note
      // beside its in-doubt question.
      void applyLogTimeDoubleDoseCheck({
        eventId: result.eventId,
        petId: writePetId,
        medicationItemId: med.id,
        occurredAt: result.occurredAtIso,
        adherence,
      });
    } catch (e) {
      console.error('[log] dose saved, but its post-write presentation failed:', e);
    }
    return true;
  }

  // B-325 — resolve a retroactive in-doubt combo dose from the confirm sheet, then return
  // to the treat. The owner's explicit tap is authoritative (never an inference): persist
  // it, sync, and dismiss. A write failure keeps the dose UNCONFIRMED (the safe direction —
  // it never lands a false 'given') and still returns the owner to the treat, where the
  // dose detail's chips can resolve it later. The read-time resurface join self-corrects
  // either way.
  async function handleComboConfirmAnswer(next: DoseAdherence) {
    const target = comboConfirm;
    setComboConfirm(null);
    if (target) {
      try {
        await rateDoseAdherence(target.doseEventId, next);
      } catch (e) {
        console.error('[log] combo dose confirm failed; dose stays unconfirmed:', e);
        // Tell the owner it didn't save (matching the sibling adherence-write sites) and,
        // crucially, that the dose is UNCONFIRMED — never let a failed save read as done.
        // The dose is safely null and resolvable from its detail screen.
        Alert.alert('Could not save', "That didn't save — the dose is marked unconfirmed. Set it from the dose's detail screen.");
      }
    }
    router.back();
  }

  // "Not sure yet" / backdrop dismiss — leave the dose UNCONFIRMED (never coerced to
  // 'given') and return to the treat; the History tag + dose-detail note resurface it.
  function handleComboConfirmDismiss() {
    setComboConfirm(null);
    router.back();
  }

  // Weight log from the numeric step — the weight twin of handlePickFood /
  // handlePickMedication (B-186). insertWeightCheck owns the event + weight_checks
  // child write and the sync push; here we mirror the other paths' caller concerns:
  // the optimistic store update (prependEvent), the pets.weight_kg snapshot refresh,
  // and the completion card. Witnessed by construction (you read the scale), with a
  // "Change time" escape hatch for a back-dated reading.
  // Returns whether a reading was COMMITTED — the double-submit guard's contract
  // (B-336, extended to this path by CUL-251). `false` means nothing was written
  // (no active pet, an unparseable value, or a failed write the owner was alerted
  // about), so the button must go live again for the retry they are looking at.
  async function handleConfirmWeight(): Promise<boolean> {
    // Write-time pet identity (multi-pet spec §6): read the store at the moment of
    // write, never the render-time closure, so the reading lands on the pet that's
    // active when the log is confirmed (the queue-then-switch edge).
    const pet = usePetStore.getState().activePet;
    if (!pet) return false;
    // CUL-641 — the snapshot this write is about to displace, read BEFORE the
    // re-point below, so the card's Undo can put it back. Captured into its own
    // const rather than read off `pet` at the end: `pet` is a write-time snapshot
    // object and `updatePet` replaces the store's pet rather than mutating this
    // one, so reading it later happens to still work — and that is exactly the
    // kind of "happens to" a later refactor turns into the wrong number.
    const displacedSnapshotKg = pet.weight_kg;
    const weightKg = parseWeightLbsToKg(weightLbsStr);
    // The Log button is disabled on an invalid value, so this is a belt-and-braces
    // guard — never store a 0/NaN that would corrupt a trend line.
    if (weightKg == null) return false;

    let result: Awaited<ReturnType<typeof insertWeightCheck>>;
    try {
      result = await insertWeightCheck({
        petId: pet.id,
        weightKg,
        occurredAt,
        occurredAtSource,
        notes: notes.trim() || null,
      });
    } catch (e) {
      console.error('[log] weight check write failed:', e);
      Alert.alert("Couldn't save that", 'Something went wrong. Please try again.');
      return false;
    }

    // CUL-3197 — the reading is ON DISK from here down; each presentation step runs in
    // its own try so no throw can release the submit guard and let a second tap write a
    // second reading (which would also re-point pets.weight_kg). See handleConfirm.
    // Optimistic timeline insert. The weight value rides along so a future History/
    // Today renderer (PR 4) can show it without a re-query; today the row renders as
    // a plain "Weight" entry like any other event.
    try {
      prependEvent({
        id: result.eventId,
        pet_id: pet.id,
        event_type: 'weight_check',
        occurred_at: result.occurredAtIso,
        occurred_at_confidence: 'witnessed',
        severity: null,
        notes: notes.trim() || null,
        source: 'manual',
        deleted_at: null,
        created_at: result.now,
        updated_at: result.now,
        weight_kg: weightKg,
      });
    } catch (e) {
      console.error('[log] weight saved, but its optimistic row failed:', e);
    }

    // Keep the pets.weight_kg snapshot pointed at the LATEST reading (by
    // occurred_at, not insertion order — a back-dated entry must not overwrite a
    // newer reading's snapshot). getLatestWeightKg reads the local mirror that the
    // insert above just wrote, so the just-logged value wins when it's the most
    // recent. Best-effort: a snapshot-sync failure never blocks the log — the
    // weight_check row is the source of truth; the snapshot is a denormalized
    // convenience (it's what the profile header + EditPetModal pre-fill read).
    try {
      const latestKg = await getLatestWeightKg(pet.id);
      if (latestKg != null && latestKg !== pet.weight_kg) {
        const { error } = await supabase.from('pets').update({ weight_kg: latestKg }).eq('id', pet.id);
        if (error) {
          console.warn('[log] pets.weight_kg snapshot update failed:', error.message);
        } else if (usePetStore.getState().activePet?.id === pet.id) {
          // Only patch the store if this pet is still active (updatePet patches the
          // active pet); if it was switched away, the next load reads the synced row.
          usePetStore.getState().updatePet({ weight_kg: latestKg });
        }
      }
    } catch (e) {
      console.warn('[log] weight snapshot refresh failed:', e);
    }

    // Dismiss the modal, then land the named card at the root layer. A weight
    // check is neutral clinical data, never a celebration of the number — and the
    // never-reassure guardrail forbids any "looking good" verdict — so it gets the
    // calm tone, no gold. delayMs clears the dismissing modal so the card isn't
    // briefly occluded on iOS.
    //
    // CUL-606: the card names the VALUE ("Weight · 12.4 lbs"). The retired
    // white takeover never echoed the number back at all — the one path where the
    // owner had typed something and the confirmation showed no trace of it, which
    // is the one place a fat-fingered entry could have been caught.
    try {
      router.back();
    } catch (e) {
      console.error('[log] weight saved, but leaving the log failed:', e);
    }
    try {
      showNamedMoment(
        {
          tone: 'calm',
          eventId: result.eventId,
          petId: pet.id,
          occurredAt: result.occurredAtIso,
          record: { kind: 'weight', weightKg },
          // CUL-641 — what this write displaced, so Undo restores it rather than
          // leaving a mis-typed 124 lbs as the profile weight and the next
          // weigh-in's pre-fill. Always passed (never conditionally), so the
          // key's PRESENCE means "the log site knew" and its value may be null.
          previousSnapshotKg: displacedSnapshotKg,
          // CUL-2197 — the note this form wrote is not recreatable, so Undo confirms and
          // names it (C-21), as every other door to this record does.
          hasNote: !!notes.trim(),
        },
        { delayMs: 300 },
      );
    } catch (e) {
      console.error('[log] weight saved, but its named card failed:', e);
    }
    return true;
  }

  async function handleConfirm(override?: {
    foodId: string;
    foodBrand: string;
    foodProduct: string;
    foodFormat?: string | null;
    foodType?: string | null;
    timeFields?: TimeFields;
    /** A mixed bowl (CUL-2090): its foods, written with the event in one transaction. */
    components?: ComponentInput[];
  }): Promise<{ eventId: string; occurredAt: string; petId: string } | null> {
    // Write-time pet identity (multi-pet spec §6): read the store at the moment
    // of write, never the render-time closure, so an event always lands on the
    // pet that's active when the log is confirmed (the queue-then-switch edge).
    const pet = usePetStore.getState().activePet;
    if (!pet) return null;
    const foodId = override?.foodId ?? selectedFoodId;
    const foodBrand = override?.foodBrand ?? selectedFoodBrand;
    const foodProduct = override?.foodProduct ?? selectedFoodProduct;
    const foodFormat = override?.foodFormat ?? selectedFoodFormat;
    if (selectedType === 'meal' && !foodId) return null;
    // Meals pass their own witnessed time fields; the simple step derives from
    // the confidence affordance.
    const tf = override?.timeFields ?? buildTimeFields();
    const effectiveOccurredAt = tf.occurredAt;
    const effectiveSource = tf.source;
    const isMeal = selectedType === 'meal' && !!foodId;
    let eventId: string;
    let now: string;
    // Engines v3 PR-28b — the read this log raised to a call on the phone's own floor.
    let floor: FloorAnnouncement | null = null;
    // The write can throw (insertMeal now wraps the meal DB writes, and the
    // non-meal branch hits SQLite directly). Surface a failure instead of
    // silently freezing on the current step — without this the touch handler
    // swallows the throw and nothing advances or explains why.
    try {
      if (isMeal) {
        // insertMeal owns the meal event+meal write, the food-recency touch, the
        // sync push, and the AI-Signal regen (B-059). Meals are always witnessed,
        // so the confidence/window it writes matches the witnessed timeFields this
        // path passes in (handlePickFood) — no B-010 information is lost.
        const res = await insertMeal({
          petId: pet.id,
          foodId: foodId!,
          occurredAt: effectiveOccurredAt,
          occurredAtSource: effectiveSource,
          ...(override?.components ? { components: override.components } : {}),
        });
        eventId = res.eventId;
        now = res.now;
      } else {
        // The simple (symptom / stool / Other) write — shared with the in-sheet
        // confirm (components/log/SimpleEventConfirm) via lib/simpleEvent so the two
        // entry points can't drift to different rows. insertSimpleEvent owns the
        // event row, the optional photo attachment + its per-incident AI read
        // (vomit/stool), the sync push and the Signal regen; prependEvent + the
        // completion beat stay here (per-surface UI concerns).
        const res = await insertSimpleEvent({
          petId: pet.id,
          eventType: selectedType!,
          confidence: tf.confidence,
          occurredAt: effectiveOccurredAt,
          earliest: tf.earliest,
          latest: tf.latest,
          source: effectiveSource,
          notes: notes.trim() || null,
          attachment: attachmentUri
            ? { uri: attachmentUri, takenAt: attachmentTakenAt, width: attachmentDims?.width, height: attachmentDims?.height }
            : null,
        });
        eventId = res.eventId;
        now = res.now;
        floor = res.floor;
      }
    } catch (e) {
      console.error('[log] event write failed:', e);
      Alert.alert("Couldn't save that", 'Something went wrong. Please try again.');
      return null;
    }
    // CUL-3197 — the event is ON DISK from here down. Every step below is presentation
    // (the optimistic row, the leave, the named card) and each runs in its own try: a
    // throw that escaped would reach useSubmitGuard as an uncommitted write, release it,
    // and the next tap would write the same episode a second time, double-counted in
    // every count, the engine and the vet report. A broken card is cosmetic and History
    // reads ground truth; a duplicate is not. The CUL-3177 pattern (SimpleEventConfirm).
    // For a meal, tf.confidence is guaranteed 'witnessed' (handlePickFood always
    // passes that override) — matching what insertMeal wrote to the DB row.
    try {
      prependEvent({
        id: eventId,
        pet_id: pet.id,
        event_type: selectedType!,
        occurred_at: effectiveOccurredAt.toISOString(),
        occurred_at_confidence: tf.confidence,
        occurred_at_earliest: tf.earliest ? tf.earliest.toISOString() : null,
        occurred_at_latest: tf.latest ? tf.latest.toISOString() : null,
        severity: null,
        notes: notes.trim() || null,
        source: 'manual',
        deleted_at: null,
        created_at: now,
        updated_at: now,
        // A mix names no food on its row (T2); the bowl is read back from its components.
        food_item_id: override?.components ? null : foodId,
        food_brand: override?.components ? null : foodBrand,
        food_product_name: override?.components ? null : foodProduct,
        food_format: override?.components ? null : foodFormat,
        food_type: override?.foodType ?? null,
        quantity: foodId ? 'unknown' : null,
      });
    } catch (e) {
      console.error('[log] event saved, but its optimistic row failed:', e);
    }

    // CUL-3247 — *Log it now*: the link the sheet handed over goes on THIS log, now that it is
    // on disk and before leaving, so a record opened next already holds it. Never throws;
    // a different pet or a type without the section is refused and said inside.
    // CUL-3252 — waited on for a short bound only: a stalled local write finishes in the
    // background and never holds the leave or the card (which can carry a call-today line).
    logWroteRef.current = true;
    const logItNow = logItNowRef.current;
    // A stale hold stays in the ref: nothing is attached, and the leave says so.
    if (logItNow && logItNow !== 'stale') {
      logItNowRef.current = null;
      // Its answer is not read: past the bound it is 'pending', and the write says its own line.
      await attachLogItNowWithin(logItNow, { eventId, petId: pet.id, eventType: selectedType! });
    }

    // The photo attachment + its per-incident AI read now live in
    // insertSimpleEvent (non-meal path). Meals never carry a photo — the food step
    // has no attach affordance — so nothing photo-related belongs on the meal path.

    // ── LEAVING THE MODAL (CUL-802) ──────────────────────────────────────────
    // Dismiss the modal, then land the earned completion card at the root layer.
    // Meals are the exception: their confirmation is the meal completion card
    // (handlePickFood) — the warmed bottom-card presentation that carries the
    // intake follow-up. Firing both would double the surface (B-064 unifies meals
    // into a single warm surface).
    //
    // A PHOTOGRAPHED vomit or stool goes somewhere else: onto its own record. That
    // log is the only kind with a per-incident AI read on the way (the same
    // `hasPerIncidentRead` question insertSimpleEvent just answered when it claimed
    // the analysis chain), and until now the read was reachable only through
    // History → row → scroll, so the owner who took the photo never saw it (the PM
    // dogfood that opened CUL-800). Principle 1 survives by SCOPE, not by a
    // tie-break: a log with nothing to show never gains a screen to leave, so every
    // other type — and a photoless vomit — keeps the shipped router.back() exactly.
    //
    // REPLACE, not back-then-push. The modal must be gone from the stack so Back
    // from the record is one tap to Home. expo-router's REPLACE swaps the route at
    // the current index for a NEW route object (react-navigation/routers/
    // StackRouter.js:154) rather than re-presenting the live one, so nothing tries
    // to mutate a presented screen's stackPresentation — the failure mode that
    // makes modal transitions glitch. react-native-screens then re-partitions by
    // presentation (RNSScreenStack.mm updateContainer): the record is PUSHED behind
    // the still-presented modal first, and the modal is dismissed animated second,
    // so it slides down onto a record that is already there. The alternative —
    // back() then push() — would push INTO a dismissing modal, which is the racier
    // half of the fork the spec left open (§3.1).
    //
    // Engines v3 PR-28b (PMD-14 = A, spec §6 item 2): a PHOTOLESS vomit whose own read the
    // phone's floor puts at call now goes to its record too, the same REPLACE. Call today
    // stays on router.back(), said on the named card.
    const photolessCallNow = !!floor && floor.self && floor.tier === 'call_now';
    try {
      if (!isMeal && ((attachmentUri && hasPerIncidentRead(selectedType)) || photolessCallNow)) {
        router.replace(`/event/${eventId}`);
      } else {
        router.back();
      }
    } catch (e) {
      console.error('[log] event saved, but leaving the log failed:', e);
    }
    // Non-meal events land the named card here; the sync push + Signal regen
    // that used to live here now belong to insertSimpleEvent (so the in-sheet
    // confirm gets them too), and insertMeal already owns both for the meal branch.
    if (!isMeal) {
      // Tone-aware: a symptom, or an unclassified Other (CUL-1632), gets a calm confirm
      // (never a festive gold beat over a worrying event); routine logs get the warm-gold
      // celebrate moment. commitToneOf is the one rule the log sheet asks too.
      // CUL-606 — the card is handed the RECORD, not a sentence, and derives what
      // it says from the SAME confidence fields the row was just written with
      // (tf.*, above). So a "found it" vomit's card reads "found by 5:33 PM",
      // exactly as its History row will: the card can neither invent a lower
      // bound nor flatten the window to a point it never held.
      // delayMs clears the dismissing modal so the card isn't briefly occluded
      // on iOS (same reason the meal card's reveal is deferred).
      try {
        const tone = commitToneOf(selectedType);
        showNamedMoment(
          {
            tone,
            eventId,
            petId: pet.id,
            occurredAt: effectiveOccurredAt.toISOString(),
            record: {
              kind: 'event',
              typeLabel: EVENT_TYPES[selectedType!].label,
              confidence: tf.confidence,
              earliest: tf.earliest ? tf.earliest.toISOString() : null,
              latest: tf.latest ? tf.latest.toISOString() : null,
            },
            // CUL-645 — this is the ONLY log path in the app where a photo and an
            // Undo coexist, so it is the only one that passes this. The card gates
            // its Undo behind a confirm when it is true: the event is re-loggable
            // from what the owner still knows, but the photo is of the thing itself
            // and cannot be taken again. Same line the discard guard draws one step
            // earlier in this very flow — guard what cannot be recreated.
            hasAttachment: !!attachmentUri,
            // CUL-2197 — the note's sibling: for an Other it is the whole record. Without
            // it a note-only log's Undo stayed one tap and took the sentence with it.
            hasNote: !!notes.trim(),
            floorLine: floor,
            // CUL-1835, frame D0: only for a photo whose read the record would ask about.
            offerRead:
              !!attachmentUri && hasPerIncidentRead(selectedType) && !!user?.id && cachedAiConsent(user.id) === null,
          },
          { delayMs: 300 },
        );
      } catch (e) {
        console.error('[log] event saved, but its named card failed:', e);
      }
    }
    // petId is the pet the event was actually written for (read at write time) —
    // the meal card carries it so its "+ gave a med with this" combo can bind the
    // linked dose to the same pet (B-156 PR B2b multi-pet guard).
    return { eventId, occurredAt: effectiveOccurredAt.toISOString(), petId: pet.id };
  }

  function handleBack() {
    if (step === 'type') { router.back(); return; }
    // P1: a step a door opened has no grid behind it to return to; it leaves the form.
    if (openedByDoor) { router.back(); return; }
    // Combo mode (B-156 PR B2b) opened straight into the medication picker from the
    // meal card, so there's no type-grid to step back to — back closes the modal.
    if (isComboMode && step === 'medication') { router.back(); return; }
    if (step === 'food' || step === 'medication' || step === 'simple' || step === 'weight') {
      setSelectedType(null);
      setWeightLbsStr('');
      // CUL-505 — the photo and the note are per-event state too. Left standing, a
      // photo attached on a Vomit log rode into the next Lethargy log after Back:
      // the wrong picture on the wrong symptom, in History and on the vet report,
      // where the photo is what carries the clinical weight. (The meal step cannot
      // leak one — its write never threads the attachment — so this is the
      // non-meal → non-meal seam on the full-screen flow.)
      setAttachmentUri(null);
      setAttachmentTakenAt(null);
      setAttachmentDims(null);
      setNotes('');
      // Reset B-010 confidence state so the next event starts witnessed.
      setTimeMode('saw');
      setFoundMode('before');
      setEarliest(null);
      setStep('type');
      return;
    }
  }

  const petName = activePet?.name ?? 'your pet';

  // ── Shared sub-components ───────────────────────────────────────────────────

  // P10 (CUL-2189): the photo row is the kit's SlotRow, the camera ahead of the label
  // and the chevron behind it; once a photo is attached, its thumbnail takes the chevron's
  // place, as food capture's slots do.
  function renderPhotoAttachRow() {
    if (attachmentUri) {
      return (
        <SlotRow
          title="Photo attached · tap to replace"
          onPress={handlePickPhoto}
          trailing={<Image source={{ uri: attachmentUri }} style={styles.photoThumb} resizeMode="cover" />}
        />
      );
    }
    return (
      <SlotRow
        title="Attach photo"
        onPress={handlePickPhoto}
        leading={<Camera size={theme.space2 + theme.space0_5} color={theme.colorTextSecondary} strokeWidth={1.75} />}
      />
    );
  }

  // Any value change makes the provenance 'manual' (B-525), whatever it was;
  // peeking at the picker without changing the value keeps the stored source, so
  // it never silently drops an EXIF attribution. Shares the rule with
  // edit-event.tsx via sourceAfterPointEdit. (This used to note that a fresh
  // symptom log is never 'now' and so the 'now' arm was defense-in-depth. Since
  // CUL-576 it is the DEFAULT arm: an untouched log is 'now', and this handler is
  // the one thing that turns it into the owner's own claim.)
  function handleTimePickerChange(date?: Date) {
    if (!date) return;
    setOccurredAtSource(sourceAfterPointEdit(occurredAtSource, date.getTime() !== occurredAt.getTime()));
    setOccurredAt(date);
  }

  // Shared with app/edit-event.tsx via lib/eventTimeEdit — same control, same
  // transitions, and the same no-op-re-tap bug lived in both copies (B-448).
  // Here it cost less than on the edit screen (no stored classification to
  // destroy) but it was still real: re-tapping the already-selected "Found it"
  // mid-entry reset the sub-mode to 'before' and the latest edge to now,
  // discarding a "between" window the owner had just dialled in.
  function handleTimeModeChange(m: TimeMode) {
    const t = resolveTimeModeChange(timeMode, m, occurredAtSource === 'exif');
    if (t.noOp) return;
    if (t.seedFoundMode) setFoundMode(t.seedFoundMode);
    // A photo of discovered evidence is EXIF-stamped at discovery — the
    // window's latest edge — so seed from it; otherwise default to now.
    if (t.seedLatestFrom) setFoundLatest(t.seedLatestFrom === 'point' ? occurredAt : new Date());
    setTimeMode(m);
  }

  function handleFoundModeChange(m: FoundMode) {
    const t = resolveFoundModeChange(foundMode, m, earliest != null);
    if (t.noOp) return;
    // Seed the estimate from when they found it, as a starting point to adjust.
    if (t.seedEstimatedFromLatest) setEstimatedAt(foundLatest);
    // Seed a sane lower bound the first time the owner opens a window.
    if (t.seedEarliest) setEarliest(new Date(foundLatest.getTime() - DEFAULT_WINDOW_SPAN_MS));
    setFoundMode(m);
  }

  // Clamp earliest <= latest so a windowed event never violates the
  // chk_occurred_window_order DB constraint (B-010 migration 012).
  function handleLatestChange(d: Date) {
    setFoundLatest(d);
    if (earliest && earliest.getTime() > d.getTime()) setEarliest(d);
  }

  // Derive the stored time fields from the affordance the owner touched.
  // occurred_at is always a single point so every existing reader keeps
  // working; confidence + window bounds carry the uncertainty (B-010). The
  // reduction itself lives in lib/eventTimeEdit (deriveTimeFields) so this screen
  // and the in-sheet confirm (B-745 PR 3) can't derive a different row from the
  // same control state.
  function buildTimeFields(): TimeFields {
    return deriveTimeFields({
      timeMode, foundMode, point: occurredAt, pointSource: occurredAtSource,
      estimatedAt, earliest, latest: foundLatest,
    });
  }

  // The witnessed time section — the plain "date · time / Change time" row plus the kit's
  // one time sheet (CUL-1908 F3; the inline DateTimePicker it replaces is retired). ONE
  // implementation for the two steps that render it (weight, and the witnessed-by-
  // construction simple branch). The sheet mounts only while open, which is what pins
  // its maximum to the moment it opened (TimeEditSheet's contract).
  function renderTimeRowWithPicker(sheetTitle: string) {
    return (
      <>
        {renderTimeRow()}
        {timeSheetOpen && (
          <TimeEditSheet
            // Keyed on the point: a foreground return can re-derive an untouched 'now'
            // point while the sheet is open (CUL-576), and the sheet seeds its draft once,
            // so a stale draft saved unchanged would read as an owner edit at the old time.
            key={occurredAt.getTime()}
            value={occurredAt}
            title={sheetTitle}
            onCancel={() => setTimeSheetOpen(false)}
            onSave={(date) => {
              setTimeSheetOpen(false);
              handleTimePickerChange(date);
            }}
          />
        )}
      </>
    );
  }

  function renderTimeRow() {
    return (
      <View style={styles.timeRow}>
        <ThemedText style={styles.timeLabel}>
          {occurredAt.toLocaleDateString([], { month: 'short', day: 'numeric' })}
          {' · '}
          {formatTime(occurredAt)}
          {/* geist-ok: Deliberately a raw <Text>, not a nested ThemedText (CUL-609; the same rule
              CUL-607 hit in FreeFeedingStrip, now a CLAUDE.md convention). Every ThemedText
              injects an explicit fontFamily, and an explicit family on a child is exactly what
              breaks RN's native text-style cascade. This EXIF span differs from its parent only
              in size and colour, so inheriting the parent's resolved Geist regular is the
              intended render. Swapping it mechanically ships a face change mid-sentence — which
              no test catches and no diff shows. */}
          {occurredAtSource === 'exif' && (
            <Text style={styles.exifAttribution}>
              {'  ·  '}{formatExifAttribution(occurredAt.toISOString())}
            </Text>
          )}
        </ThemedText>
        <TouchableOpacity
          onPress={() => setTimeSheetOpen(true)}
          style={styles.changeTimeBtn}
          accessibilityRole="button"
        >
          <ThemedText style={styles.changeTimeText}>Change time</ThemedText>
        </TouchableOpacity>
      </View>
    );
  }

  // `label` set: the note leads the step and asks its question (P10, Other only).
  function renderNotesInput(label?: string) {
    return (
      <TextField
        multiline
        label={label}
        placeholder={label ? 'A sentence is plenty' : 'Add a note (optional)'}
        accessibilityLabel={label ?? 'Note'}
        value={notes}
        onChangeText={setNotes}
        maxLength={300}
      />
    );
  }

  // ── Type selection ──────────────────────────────────────────────────────────

  if (step === 'type') {
    return (
      <SafeAreaView style={styles.container}>
        <Header
          title={`Log for ${petName}`}
          leading="close"
          onLeadingPress={() => router.back()}
        />
        <EventTypePicker
          species={activePet?.species}
          onSelectType={handleTypeSelect}
        />
      </SafeAreaView>
    );
  }

  // ── Food picker (Recent / Library / + Add new) ─────────────────────────────

  if (step === 'food') {
    return (
      <SafeAreaView style={styles.container}>
        <Header title={`What did ${petName} eat?`} leading={stepLeading} onLeadingPress={handleBack} />
        {/* P2 — a tile is the write (Principle 1), so the screen says so once, before
            the first tap, rather than leaving it to a hint VoiceOver may not read. */}
        <ThemedText style={styles.stepHint}>Tap a food to log it now.</ThemedText>
        {activePet && (
          <FoodPicker
            petId={activePet.id}
            petName={activePet.name}
            // B-406 — a treat door lands the picker pre-scoped to treats; undefined
            // on every other entry point, leaving the picker's 'all' default.
            initialScope={initialFoodScope}
            // Guarded (B-336): the first tap latches, so a rapid double-tap on a
            // tile can't write two meals.
            onPickFood={(food) => { void guardSubmit(() => handlePickFood(food)); }}
            onPickMix={(mix) => { void guardSubmit(() => handlePickMix(mix)); }}
            // Photo-first food capture (Step 5). On confirm, food-capture
            // logs the meal itself and routes back home — log.tsx is bypassed.
            onAddNew={() => router.push('/food-capture?fromLog=1')}
            // Long-press on a tile opens the editable detail screen. The
            // one-tap log path is preserved on regular tap.
            onOpenDetail={(food) => router.push(`/food/${food.id}`)}
          />
        )}
      </SafeAreaView>
    );
  }

  // ── Medication picker (Recent / Library / + Add medication) ────────────────

  if (step === 'medication') {
    // Combo context (B-156 PR B2b): resolve the MEAL's pet by pairedPetId (NOT the
    // possibly-switched active pet) + the food, so the banner + header name exactly the
    // pet and meal this dose is being added to — the multi-pet wrong-pet guard, made
    // visible. Fall back to a neutral 'your pet' (NOT the active pet's name — which may
    // be a different pet than the meal's, the whole reason we key off pairedPetId) on
    // the unreachable-in-practice case where pets haven't hydrated.
    // The MEAL's pet, through the one shared lookup (C-9): an unmatched id reads as
    // "your pet", never as the active pet, which may be a different one.
    const comboPetName = resolveRecordPetName(pets, pairedPetId);
    const comboKind = pairedFoodType === 'treat' ? 'treat' : 'meal';
    const comboFoodName = pairedFoodName?.trim() || null;
    // A meal from an earlier day (a retroactive add from its record) names its day too.
    const pairedMealDate = pairedMealAt ? new Date(pairedMealAt) : null;
    const comboWhen = pairedMealDate
      ? ` · ${pairedMealDate.toDateString() === new Date().toDateString() ? '' : `${shortDate(pairedMealDate)}, `}${formatTime(pairedMealDate)}`
      : '';
    const headerPetName = isComboMode ? comboPetName : petName;
    // The Recent shelf is pet-scoped, so it should show the MEAL's pet's drugs in
    // combo mode; the Library is global so it's identical either way.
    const pickerPetId = isComboMode && pairedPetId ? pairedPetId : activePet?.id;
    return (
      <SafeAreaView style={styles.container}>
        <Header title={`What did ${headerPetName} take?`} leading={stepLeading} onLeadingPress={handleBack} />
        {isComboMode && (
          // P8 — the band names the meal, its time and its pet before the owner picks: with
          // two pets this step writes to the meal's pet, and the time tells two meals apart.
          <QuietBand style={styles.comboBanner}>
            <SectionLabel label="Given with" />
            <ThemedText style={styles.comboBannerTitle}>
              {comboPetName}'s {comboKind}{comboWhen}
            </ThemedText>
            {comboFoodName ? <ThemedText style={styles.comboBannerText}>{comboFoodName}</ThemedText> : null}
          </QuietBand>
        )}
        {/* Gate on pickerPetId alone, NOT activePet: in combo mode the picker must
            mount for the MEAL's pet (pairedPetId) even if the active pet is null/mid-
            hydration or has since been switched — gating on activePet here would
            contradict the whole "bind to the meal's pet" rationale. In standalone mode
            pickerPetId IS activePet?.id, so this is identical to the old activePet gate. */}
        {pickerPetId && (
          <MedicationPicker
            petId={pickerPetId}
            petName={headerPetName}
            // Guarded (B-336): the first tap latches, so a rapid double-tap on a
            // tile can't write two doses — and on the retroactive combo path can't
            // overwrite the first dose's pending confirm sheet.
            onPickMedication={(med) => { void guardSubmit(() => handlePickMedication(med)); }}
            onAddNew={() => router.push('/medication-capture?fromLog=1')}
            // Long-press a tile opens the editable detail screen (B-117 PR 6).
            // One-tap dose-log stays on regular tap.
            onOpenDetail={(med) => router.push(`/medication/${med.id}`)}
          />
        )}
        {/* B-325 — the retroactive combo-confirm sheet, over the picker. Only mounts when a
            retroactive combo dose landed unconfirmed (vehicle not finished); its handlers own
            the return to the treat. */}
        <ComboDoseConfirmSheet
          visible={!!comboConfirm}
          petName={comboConfirm?.petName ?? 'your pet'}
          foodName={comboConfirm?.foodName ?? null}
          onAnswer={handleComboConfirmAnswer}
          onNotSure={handleComboConfirmDismiss}
        />
      </SafeAreaView>
    );
  }

  // ── Weight (numeric, the value IS the entry) ───────────────────────────────

  if (step === 'weight') {
    // Weight is the one event where confirm-don't-enter can't apply — there's no
    // value to confirm, so we minimise friction instead: a pre-filled numeric pad
    // and a single Log button (Principle 1 / Jordan). The button only enables on a
    // real positive number (parseWeightLbsToKg), never a 0/NaN that would corrupt a
    // trend line.
    const parsedWeightKg = parseWeightLbsToKg(weightLbsStr);
    const canConfirmWeight = parsedWeightKg != null;
    const lastWeighedCaption = lastWeighing && kgToLbs(lastWeighing.weightKg) === weightPrefill
      ? `Last weighed ${shortDate(new Date(lastWeighing.occurredAt))}: ${kgToLbs(lastWeighing.weightKg)} lbs`
      : null;
    return (
      <SafeAreaView style={styles.container}>
        <Header title={`What does ${petName} weigh?`} leading={stepLeading} onLeadingPress={handleBack} />
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.simpleScroll} keyboardShouldPersistTaps="handled">
            <NumberField
              value={weightLbsStr}
              onChangeText={setWeightLbsStr}
              unit="lbs"
              accessibilityLabel="Weight in pounds"
              placeholder="e.g. 12.5"
              autoFocus
              caption={lastWeighedCaption}
            />
            {renderNotesInput()}
            {renderTimeRowWithPicker('When was this weight taken?')}
          </ScrollView>
          <View style={styles.bottomAction}>
            {/* Disabled says why in its own words (C-7): VoiceOver reads "dimmed" over
                the label, so the label is the reason. */}
            <PrimaryButton
              // P9 — the button says the number it writes (Principle 8).
              // Formatted from the parsed value, so it is the number the write carries.
              label={parsedWeightKg != null ? `Log ${kgToLbs(parsedWeightKg)} lbs` : 'Enter a weight to log'}
              onPress={() => { void guardSubmit(handleConfirmWeight); }}
              disabled={!canConfirmWeight}
            />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ── Simple events (stool, other) ────────────────────────────────────────────

  if (step === 'simple') {
    const eventLabel = selectedType ? EVENT_TYPES[selectedType].label : '';
    // Per-leaf capture contract (taxonomy §6/§7, D10 — CUL-675): a leaf without
    // visual evidence never renders a photo zone, and a witnessed-by-construction
    // leaf (cough/sneeze) drops the Saw it / Found it affordance entirely — it
    // gets the plain witnessed time row, whose "Change" covers late logging.
    // Every pre-W1 simple type keeps both affordances (their fields describe the
    // surfaces they shipped with), so W1 changed nothing about how they log.
    const simpleConfig = selectedType ? EVENT_TYPES[selectedType] : null;
    const witnessedOnly = simpleConfig?.confidenceModel === 'witnessed';
    const offersPhoto = simpleConfig ? simpleConfig.hasPhoto : true;
    // P10 — for Other the note IS the record (an Other with nothing in it says nothing to
    // a vet), so it leads, labelled, and the commit names the pet it writes to. Never
    // disabled for an empty note: a log is never blocked. The symptom steps keep their
    // order (the round redrew only Other).
    const isOther = selectedType === 'other';
    return (
      <SafeAreaView style={styles.container}>
        <Header title={eventLabel} leading={stepLeading} onLeadingPress={handleBack} />
        <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.simpleScroll} keyboardShouldPersistTaps="handled">
            {isOther ? (
              <>
                {renderNotesInput('What did you notice?')}
                {offersPhoto && renderPhotoAttachRow()}
              </>
            ) : (
              <>
                {offersPhoto && renderPhotoAttachRow()}
                {renderNotesInput()}
              </>
            )}
            {witnessedOnly ? (
              renderTimeRowWithPicker('When did this happen?')
            ) : (
              <TimeConfidenceField
                mode={timeMode}
                onModeChange={handleTimeModeChange}
                point={occurredAt}
                pointSource={occurredAtSource}
                onPointChange={handleTimePickerChange}
                foundMode={foundMode}
                onFoundModeChange={handleFoundModeChange}
                estimatedAt={estimatedAt}
                onEstimatedChange={setEstimatedAt}
                earliest={earliest}
                latest={foundLatest}
                onEarliestChange={setEarliest}
                onLatestChange={handleLatestChange}
              />
            )}
          </ScrollView>
          <View style={styles.bottomAction}>
            <PrimaryButton
              label={isOther ? `Log for ${petName}` : `Log ${eventLabel.toLowerCase()}`}
              onPress={() => { void guardSubmit(async () => (await handleConfirm()) !== null); }}
            />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorSurface,
  },
  fill: {
    flex: 1,
  },
  stepHint: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightSM,
    color: theme.colorTextSecondary,
    paddingHorizontal: theme.space2,
    paddingTop: theme.space1,
  },

  // The log's five step headers now use the shared Header (B-075); their
  // hand-rolled bar + the flat type grid moved out (to Header + EventTypePicker),
  // so those styles retired with B-745 PR 1.

  // ── Time row ──
  // Wraps at the largest text sizes, so "Change time" drops under the date rather than
  // running off the screen (the AX5 capture); the row gap is the link's own 44pt box.
  timeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: theme.space2,
    minHeight: theme.hitTarget,
  },
  timeLabel: {
    flexShrink: 1,
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  // The link owns the row's height, so it reaches the 44pt floor with no slop.
  changeTimeBtn: {
    minHeight: theme.hitTarget,
    justifyContent: 'center',
  },
  // A control speaks the action colour; the teal is a good fact, never a link (F5).
  changeTimeText: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  exifAttribution: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
  },

  // ── Simple events ──
  simpleScroll: {
    padding: theme.space3,
    gap: theme.space2,
  },

  // ── Bottom action bar ──
  bottomAction: {
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    padding: theme.space2,
  },

  // ── Photo attachment ──
  // The rows themselves are SlotRow, which holds the 44pt floor (F9, C-5); this is the
  // attached photo's thumbnail in its trailing slot.
  photoThumb: {
    width: PHOTO_THUMB,
    height: PHOTO_THUMB,
    borderRadius: theme.radiusSmall,
  },
  // ── Combo context banner (B-156 PR B2b) ──
  // The band above the medication picker naming the pet + food this dose is being
  // logged together with. It is context, not a good fact, so it sits on the kit's quiet
  // band rather than the teal wash (F8; on QuietBand since CUL-2189). It sits on the
  // picker's own gutter (space2), so the two edges line up. QuietBand's gap is for a
  // sentence and a link, so the label, title and food keep the tighter one.
  comboBanner: {
    gap: theme.space0_5,
    marginHorizontal: theme.space2,
    marginTop: theme.space2,
  },
  comboBannerTitle: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  comboBannerText: {
    // On the type scale (textSM + its leading token) rather than the raw 14/20 the
    // sibling attachmentBanner carries (pre-existing, tracked B-066) — a new style
    // shouldn't add a second off-scale value. lineHeightSM is the token designed for
    // exactly this secondary-banner body.
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightSM,
  },
});
