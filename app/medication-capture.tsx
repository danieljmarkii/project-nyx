// Medication capture + AI-confirm flow (B-117 PR 5). The medication twin of
// app/food-capture.tsx, reached from the medication picker's "Add a medication"
// CTA. Hero path: snap the drug label → upload to the private per-user
// nyx-medication-photos bucket → extract-medication-from-photo (Sonnet 4.6) →
// confirm name/strength/form/route → first dose logged.
//
// Three things make this NOT a copy of food-capture (spec §5.2 / §6):
//  • Single photo (the label), no ingredients/barcode slots, no EXIF meal-time —
//    a dose is witnessed-now, so insertMedicationDose stamps occurred_at = now.
//  • DOSE-CONFIRM-REQUIRED (§6.5): a strength is never silently trusted — AI-
//    extracted OR hand-typed (a transposed 5 mg → 50 mg is a 10× error whoever
//    keyed it). Save is BLOCKED (canSaveMedicationCapture) until the owner
//    deliberately ticks "matches the label", on EVERY screen that can save it.
//    Editing the strength re-closes the gate; only the tick opens it. The gate
//    logic is the pure, unit-tested initialStrengthConfirmed / canSaveMedicationCapture
//    in lib/medications.ts, so the invariant is a test, not navigation choreography.
//  • The extractor is STATELESS — it returns the extraction and writes nothing.
//    Only this screen's commit (post-gate) writes the globally-readable catalog,
//    so no AI value reaches the shared library without passing the owner's gate.
//    The label path is built ONLY via buildMedicationPhotoPath (lib/storage.ts)
//    from the authed uid — the per-user RLS prefix is never hand-rolled here.
import { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput, ScrollView,
  Animated, Image, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Check, Camera, Images } from 'lucide-react-native';
import { colorRoles, theme } from '../constants/theme';
import { ThemedText, fontFamilyForWeight } from '../components/ui/ThemedText';
import { SectionLabel } from '../components/ui/SectionLabel';
import { ChipGroup } from '../components/ui/ChipGroup';
import { Header } from '../components/ui/Header';
import { MedicationNameChips } from '../components/medication/MedicationNameChips';
import { NightMoment } from '../components/brand/NightMoment';
import { WhorlSpinner } from '../components/brand/WhorlSpinner';
import { usePetStore } from '../store/petStore';
import { useAuthStore } from '../store/authStore';
import { useEventStore } from '../store/eventStore';
import { useMomentStore } from '../store/momentStore';
import { getDb } from '../lib/db';
import { supabase } from '../lib/supabase';
import { insertMedicationDose, optimisticDoseRow } from '../lib/medicationDose';
import {
  initialStrengthConfirmed, canSaveMedicationCapture, drugDisplayName,
  MEDICATION_FORM_OPTIONS, MEDICATION_ROUTE_OPTIONS,
} from '../lib/medications';
import {
  uploadPhoto, compressForUpload, buildMedicationPhotoPath, MEDICATION_PHOTOS_BUCKET,
} from '../lib/storage';
import { uploadedPhotoPath } from '../lib/captureUploads';
import { queueMedicationLabelUpload } from '../lib/medicationLabelQueue';
import { uuid } from '../lib/utils';
import { useAppConfig } from '../hooks/useAppConfig';
import { useColumnWidth, useLayoutClass, useWindowFrame } from '../hooks/useLayoutClass';
import { frameCap, withCap } from '../lib/layoutCaps';
import { useAiConsentDoor } from '../hooks/useAiConsentDoor';
import { consentUnreadableNotice } from '../constants/aiConsentCopy';
import { AiConsentSheet } from '../components/consent/AiConsentSheet';
import { parseGateResponse } from '../lib/appConfig';
import { EARLY_ACCESS_LABEL, medicationCapCopy, careFirstLine } from '../constants/monetizationCopy';

type CaptureStep = 'intro' | 'uploading' | 'confirm' | 'edit' | 'complete';

interface CapturedPhoto {
  localUri: string;
  storagePath: string;
  width?: number;
  height?: number;
}

// Form/route option lists live in lib/medications (MEDICATION_FORM_OPTIONS /
// MEDICATION_ROUTE_OPTIONS) — one source of truth shared with the PR 6 detail
// screen, since the values must match the migration 020 DB enums exactly and the
// two screens must never drift.
const FORM_OPTIONS = MEDICATION_FORM_OPTIONS;
const ROUTE_OPTIONS = MEDICATION_ROUTE_OPTIONS;

interface MedicationExtraction {
  generic_name?: string;
  brand_name?: string | null;
  strength?: string | null;
  form?: string | null;
  route?: string | null;
  is_prescription?: boolean | null;
}

export default function MedicationCaptureScreen() {
  const { activePet } = usePetStore();
  // The modal presents outside the column, so at regular the label photo caps by height and
  // by the column and centres (CUL-2238): never taller than the screen. Null on a phone.
  const heroCap = frameCap(useLayoutClass().width, useColumnWidth(), useWindowFrame().height, 4 / 3);
  const { user } = useAuthStore();
  const { prependEvent } = useEventStore();
  // The dose completion card (CUL-613) — the same store handle the picker path
  // (app/log.tsx) and the regimen card (app/(tabs)/profile.tsx) fire.
  const showMedicationMoment = useMomentStore((st) => st.showMedication);
  const { fromLog } = useLocalSearchParams<{ fromLog?: string }>();
  // When launched from the log flow the first dose is logged on confirm
  // (add-then-log, exactly like picking an existing drug). Without it, this is a
  // library-only add (forward-compat for a future Meds tab).
  const logFirstDose = fromLog === '1';

  // B-329 flag-aware state. Render-only — the Edge Function re-checks flag + cap
  // server-side (B-252). The §6.5 strength-confirm safety gate is independent of all
  // of this and always applies.
  const config = useAppConfig();
  const consentDoor = useAiConsentDoor('label');
  const extractionEnabled = config.ai_med_extraction_enabled;

  const [step, setStep] = useState<CaptureStep>('intro');
  const [medicationItemId] = useState<string>(() => uuid());

  // Set from a typed cap_reached response (§4.5) → the calm §7.3 cap band on edit.
  const [capReached, setCapReached] = useState<{ cap: 'daily' | 'monthly' } | null>(null);

  const [labelPhoto, setLabelPhoto] = useState<CapturedPhoto | null>(null);

  // Extracted / editable fields.
  const [extracting, setExtracting] = useState(false);
  const [genericName, setGenericName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [strength, setStrength] = useState('');
  const [form, setForm] = useState<string | null>(null);
  const [route, setRoute] = useState<string | null>(null);
  // Rx vs OTC. null = unknown → defaults to prescription (the safe default and the
  // catalog column default). The owner toggles it on the PR 6 detail screen.
  const [isPrescription, setIsPrescription] = useState<boolean | null>(null);
  const [extractionFailed, setExtractionFailed] = useState(false);
  const [labelUploaded, setLabelUploaded] = useState(false);
  // Local URIs of the label photos whose upload resolved (CUL-2170). The commit
  // reads this rather than `labelUploaded`, which drives the band's sentence, so
  // the record and the band each answer their own question from one write.
  const uploadedUris = useRef<Set<string>>(new Set());

  // §6.5 dose-confirm gate. True = the owner has DELIBERATELY confirmed the
  // strength by ticking "matches the label". Seeded CLOSED (false): a present
  // strength — AI-extracted OR hand-typed — must be confirmed before save, since a
  // transposed dose (5 mg → 50 mg) is a 10× error whoever keyed it. An empty
  // strength has nothing to confirm and never blocks save (canSaveMedicationCapture).
  const [strengthConfirmed, setStrengthConfirmed] = useState(false);

  const checkScale = useRef(new Animated.Value(0.5)).current;
  const checkOpacity = useRef(new Animated.Value(0)).current;

  // Submission guard — prevents a double-tap on Save from writing two items/doses.
  const submitting = useRef(false);

  useEffect(() => {
    if (step !== 'complete') return;
    Animated.parallel([
      Animated.spring(checkScale, { toValue: 1, useNativeDriver: true, tension: 60, friction: 7 }),
      Animated.timing(checkOpacity, { toValue: 1, duration: theme.durationFast, useNativeDriver: true }),
    ]).start();
    // dismissAll() unwinds both this modal and the underlying medication picker so
    // the owner lands on Home, not on a stale picker.
    const t = setTimeout(() => router.dismissAll(), 900);
    return () => clearTimeout(t);
  }, [step]);

  // §6.2 flag-off: no camera path when med extraction is disabled — open directly on
  // the manual edit step (+ MedicationNameChips there). We fail open, so this only
  // fires on a deliberate PM flip reaching the client.
  useEffect(() => {
    if (step === 'intro' && !extractionEnabled) handleManualEntry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, extractionEnabled]);

  // Editing the strength INVALIDATES any prior confirmation — a changed value is an
  // unverified value, so the §6.5 gate re-closes and the owner must tick to confirm
  // it. Typing is not verifying: only the deliberate tick opens the gate.
  function onEditStrength(next: string) {
    setStrength(next);
    setStrengthConfirmed(false);
  }

  async function pickPhoto(presetSource?: 'camera' | 'library'): Promise<CapturedPhoto | null> {
    const authedUserId = user?.id;
    if (!authedUserId) {
      Alert.alert('Please sign in', 'You need to be signed in to add a medication.');
      return null;
    }
    const source = presetSource ?? await new Promise<'camera' | 'library' | null>((resolve) => {
      Alert.alert('Add photo', undefined, [
        { text: 'Take photo', onPress: () => resolve('camera') },
        { text: 'Choose from library', onPress: () => resolve('library') },
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      ], { cancelable: true, onDismiss: () => resolve(null) });
    });
    if (!source) return null;

    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Camera access needed',
          'Allow camera access in Settings, choose from your library, or add this medication manually.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Enter manually', onPress: () => setStep('edit') },
          ],
        );
        return null;
      }
    }
    // The library needs no grant: the system picker hands back only the chosen
    // photo (CUL-1840, App Review 5.1.1(iii)).

    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.9,
    };
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);

    if (result.canceled || !result.assets[0]) return null;
    const asset = result.assets[0];

    // Path built ONLY via the helper, from the authed uid — the {uid}/ prefix is
    // the bucket's RLS security boundary (migration 021), never hand-rolled here.
    return {
      localUri: asset.uri,
      storagePath: buildMedicationPhotoPath(authedUserId, medicationItemId, '0-label'),
      width: asset.width,
      height: asset.height,
    };
  }

  // CUL-1834 (mock frame A): the AI consent door sits before the picker, camera and
  // library alike, so no label is photographed and then held behind a question.
  // Don't allow and Not now both open the typed form.
  async function handleSnap(source: 'camera' | 'library') {
    const answer = await consentDoor.ask();
    if (answer === 'declined' || answer === 'not_now') {
      handleManualEntry();
      return;
    }
    // An answer the phone couldn't read sends nothing (CUL-1933): no photo is taken,
    // the owner stays on this step and the next tap reads again.
    if (answer === 'unreadable') {
      const notice = consentUnreadableNotice('label');
      Alert.alert(notice.title, notice.body);
      return;
    }
    const photo = await pickPhoto(source);
    if (!photo) return;
    setLabelPhoto(photo);
    await runUploadAndExtract(photo);
  }

  // Upload the label, then extract. The Edge Function is stateless — it reads the
  // caller's own label (path pinned to the authed uid) and RETURNS the fields; it
  // writes nothing. So no pending catalog row is seeded here: the row is created
  // only on commit (post-gate), which is what keeps an abandoned capture from ever
  // touching the globally-readable library. Any failure falls through to manual.
  async function runUploadAndExtract(photo: CapturedPhoto) {
    setStep('uploading');
    setExtracting(true);
    setExtractionFailed(false);
    setLabelUploaded(false);
    setCapReached(null);

    try {
      const compressedUri = await compressForUpload(photo.localUri, photo.width, photo.height);
      await uploadPhoto(MEDICATION_PHOTOS_BUCKET, photo.storagePath, compressedUri);
      uploadedUris.current.add(photo.localUri);
      setLabelUploaded(true);

      // Body carries ONLY the item id — the function builds the label path from
      // the authed uid server-side (never a body path, B-123).
      const { data, error } = await supabase.functions.invoke('extract-medication-from-photo', {
        body: { medication_item_id: medicationItemId },
      });

      // Genuine fault → the retryable failure banner (unchanged).
      if (error) {
        console.warn('[medication-capture] extraction failed:', error.message);
        setExtractionFailed(true);
        setStep('edit');
        return;
      }

      // §4.5 typed product states (HTTP 200) — branch on the body. Both route to the
      // manual edit step with the label photo saved; neither is an error. The §6.5
      // strength-confirm gate applies identically to the hand-typed values there.
      const gate = parseGateResponse(data);
      if (gate.kind === 'cap_reached') {
        setCapReached({ cap: gate.cap });
        setStep('edit');
        return;
      }
      if (gate.kind === 'feature_disabled') {
        setStep('edit');
        return;
      }

      if (!data?.extraction) {
        console.warn('[medication-capture] extraction returned no data');
        setExtractionFailed(true);
        setStep('edit');
        return;
      }

      applyExtraction(data.extraction as MedicationExtraction);
      setStep('confirm');
    } catch (err) {
      console.error('[medication-capture] upload/extract error:', err);
      setExtractionFailed(true);
      setStep('edit');
    } finally {
      setExtracting(false);
    }
  }

  function applyExtraction(ex: MedicationExtraction) {
    setGenericName(ex.generic_name ?? '');
    setBrandName(ex.brand_name ?? '');
    const s = ex.strength ?? '';
    setStrength(s);
    setForm(ex.form ?? null);
    setRoute(ex.route ?? null);
    setIsPrescription(ex.is_prescription ?? null);
    // §6.5: only a present AI strength must be confirmed. No strength → nothing to
    // mistrust → gate already open.
    setStrengthConfirmed(initialStrengthConfirmed(s));
  }

  async function commitMedication() {
    if (!canSaveMedicationCapture({ genericName, strength, strengthConfirmed })) return;
    if (submitting.current) return;
    submitting.current = true;
    try {
      await commitInner();
    } catch (err) {
      console.error('[medication-capture] commit failed:', err);
      submitting.current = false; // allow retry
      Alert.alert("Couldn't save that", 'Something went wrong. Please try again.');
    }
  }

  async function commitInner() {
    const db = getDb();
    const now = new Date().toISOString();
    // Only a label whose upload finished is recorded (CUL-2170), in the local
    // cache and the remote row alike.
    const labelPath = uploadedPhotoPath(labelPhoto, uploadedUris.current);
    const trimmedGeneric = genericName.trim();
    const trimmedBrand = brandName.trim() || null;
    const trimmedStrength = strength.trim() || null;
    // Rx unless the label was clearly OTC (is_prescription === false). null/unknown
    // → the safe prescription default, matching the catalog column default.
    const isRx = isPrescription !== false;

    // Local cache (so the drug shows in the picker immediately). ON CONFLICT DO
    // UPDATE — never REPLACE, which would null is_critical / the AI confidence the
    // server holds. is_prescription is written (not hardcoded) so an OTC label
    // isn't silently flagged prescription-only. Mirrors food-capture's cache write.
    await db.runAsync(
      `INSERT INTO medication_items_cache
         (id, generic_name, brand_name, strength, form, default_route,
          is_prescription, is_critical, photo_path, notes, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET
         generic_name    = excluded.generic_name,
         brand_name      = excluded.brand_name,
         strength        = excluded.strength,
         form            = excluded.form,
         default_route   = excluded.default_route,
         is_prescription = excluded.is_prescription,
         photo_path      = excluded.photo_path,
         cached_at       = excluded.cached_at`,
      [medicationItemId, trimmedGeneric, trimmedBrand, trimmedStrength, form, route,
       isRx ? 1 : 0, labelPath, now],
    );

    // CUL-1920: a label whose upload failed (offline) is queued, not dropped. The
    // queue uploads it on the next sync, then names it on the row and in the cache;
    // until then neither claims it. Queued before the dose below, so the push that
    // dose starts already finds it. A queue write that fails must not lose the
    // medicine, so it is logged and the save goes on.
    //
    // The queued label gets its OWN storage key, never the slot's fixed `0-label`:
    // the detail screen's "replace the label" writes that fixed key, so a queued
    // upload landing on it mid-replace would put the older photo back over the
    // owner's choice with nothing able to tell (rls-privacy-reviewer, CUL-1920).
    const labelQueued = !!labelPhoto && !labelPath;
    if (labelQueued && user?.id) {
      try {
        await queueMedicationLabelUpload(db, {
          medicationItemId,
          localUri: labelPhoto.localUri,
          storagePath: buildMedicationPhotoPath(user.id, medicationItemId, `0-label-${uuid().slice(0, 8)}`),
        }, now);
      } catch (e) {
        console.warn('[medication-capture] label queue write failed:', e);
      }
    }

    // Remote upsert with the owner-confirmed values — the ONLY writer of the
    // globally-readable catalog row (the extractor writes nothing). Fire-and-forget
    // (mirrors food-capture); the dose's presyncMedicationItems uses
    // ignoreDuplicates so it never clobbers this richer row.
    // AI actually produced data only when extraction ran and returned. A capped
    // (or flag-off) commit routes as the failure path (§6.2) — the label photo is
    // saved but extraction didn't run, so it must NOT be recorded as 'completed'.
    const aiRead = !!labelPhoto && !extractionFailed && !capReached;
    supabase.from('medication_items').upsert({
      id: medicationItemId,
      generic_name: trimmedGeneric,
      brand_name: trimmedBrand,
      strength: trimmedStrength,
      form,
      default_route: route,
      is_prescription: isRx,
      created_by_user_id: user?.id ?? null,
      // A queued label is left out entirely, so this upsert (which may land late) can
      // never overwrite the path the queue writes once its upload lands. On insert the
      // column takes its default, an empty list.
      ...(labelQueued ? {} : { photo_paths: labelPath ? [labelPath] : [] }),
      ai_extraction_status: labelPhoto ? (aiRead ? 'completed' : 'failed') : 'manual',
      ai_extraction_error: null,
    }, { onConflict: 'id' }).then(({ error }) => {
      if (error) console.warn('[medication-capture] upsert failed:', error.message);
    });

    // Write-time pet identity (multi-pet spec §6): read the store at the moment of
    // write, not the render-time closure (the queue-then-switch edge).
    const pet = usePetStore.getState().activePet;
    if (logFirstDose && pet) {
      // insertMedicationDose owns the event + dose-child write and the sync push,
      // so this path can't write one without the other. adherence='given' = the
      // affirmative "I'm logging this dose"; dose is witnessed-now.
      const result = await insertMedicationDose({
        petId: pet.id,
        medicationItemId,
        medicationId: null, // no regimen in PR 5 → an ad-hoc one-off dose (PR 7 adds regimens)
        adherence: 'given',
        doseAmount: null,   // honest-null; the drug's strength is NOT the dose
        occurredAt: new Date(),
      });
      // The same facts the write carried (`optimisticDoseRow`): the adherence and the
      // drug's names, so Home's row says *Given* and names the drug before its next read
      // (History v2 HV-6), where a bare row read as an unnamed, unrated dose.
      prependEvent(
        optimisticDoseRow(
          {
            petId: pet.id,
            adherence: 'given',
            howGiven: null,
            pairedEventId: null,
            drug: { id: medicationItemId, generic_name: trimmedGeneric, brand_name: trimmedBrand },
          },
          result,
        ),
      );

      // CUL-613 — the first-dose path ends on the REAL dose completion card, not
      // this screen's hand-rolled ✓. That beat showed the word "Logged" over a dose
      // written 'given' and then dismissed, so the affirmative was the only thing
      // this path could ever record: no adherence chips to downgrade it, no vehicle
      // row, no "Change time". Every other dose path (the picker, the regimen card)
      // has offered all three since B-117 PR 3.
      //
      // Everything below the write is presentation — the dose is on disk and queued
      // for sync. Contained so a throw cannot reach commitInner's caller and release
      // the double-submit guard: a released guard means a second tap writes a SECOND
      // dose for the same pill, which is a real double-dose in the vet report. A
      // broken card is cosmetic and self-corrects (History and the dose detail read
      // ground truth).
      //
      // NO double-dose check here, deliberately (contrast app/log.tsx, which fires
      // getDoubleDoseFlag on its dose path). This screen mints a fresh catalog row, so
      // its only possible pair is a dose of a typed-in course spelled the same (CUL-572
      // groups on matching drug names). This path shows no completion card to carry a
      // note, so that pair surfaces on the dose's detail screen, which recomputes the
      // check on every open. A note AT this door would be a new surface: Gate 8 of
      // CUL-1902.
      try {
        // dismissAll() unwinds this modal and the underlying medication picker so the
        // owner lands on Home; the card reveals behind delayMs at the root layer, so
        // it isn't occluded by the still-presented modal on iOS (the picker path's
        // shape, app/log.tsx).
        router.dismissAll();
        showMedicationMoment(
          {
            eventId: result.eventId,
            petId: pet.id,
            medicationItemId,
            occurredAt: result.occurredAtIso,
            // B-171 — name the drug the way the owner does (brand when present), so
            // the card confirms with the word they just typed or confirmed on the
            // label. The generic is the belt-and-braces fallback for a blank one.
            drugName: drugDisplayName(trimmedGeneric, trimmedBrand) ?? trimmedGeneric,
            adherence: 'given', // mirrors the write — the owner's affirmative "log dose" tap
            howGiven: null,     // the capture flow never asks; the card's chips can set it
          },
          { delayMs: 450 },
        );
      } catch (e) {
        console.error('[medication-capture] dose saved, but its completion card failed:', e);
      }
      return;
    }

    // Add-only: no dose was written, so there is no record for a completion card to
    // speak — nothing to change the time of, no adherence to state, nothing to undo.
    // The library-save beat below stays (CUL-613 Option A, PM-ruled); its copy is in
    // CUL-614's pass.
    setStep('complete');
  }

  function handleManualEntry() {
    setGenericName('');
    setBrandName('');
    setStrength('');
    setForm(null);
    setRoute(null);
    setIsPrescription(null);
    setStrengthConfirmed(false); // a hand-typed strength must be deliberately confirmed too (§6.5)
    setStep('edit');
  }

  // ── Completion (ADD-ONLY) ──
  // The first-dose path does not reach here: it hands off to the real dose completion
  // card (CUL-613), which carries the adherence chips + vehicle row + "Change time"
  // this beat never could. What is left is the catalog save, which writes no event.
  if (step === 'complete') {
    return (
      <View style={styles.completeContainer}>
        <Animated.View style={[styles.checkCircle, { transform: [{ scale: checkScale }], opacity: checkOpacity }]}>
          {/* geist-ok: Icon glyph, not copy — stays a raw <Text> so it keeps the system face.
              These stand in for vector glyphs (the B-745 GlyphSvg migration owns them), and
              Geist's cmap carries no ✓ / ✕ / ＋ at all, so forcing the body family here buys
              nothing and hands the render to OS fallback. CUL-654 reconciles this with PR 4's
              sweep; the shape rule is `is this copy?`, so the arrows below stay raw too. */}
          <Text style={styles.checkMark}>✓</Text>
        </Animated.View>
        <Animated.Text style={[styles.loggedText, { opacity: checkOpacity }]}>
          Added
        </Animated.Text>
      </View>
    );
  }

  // ── Intro ──
  if (step === 'intro') {
    return (
      <SafeAreaView style={styles.container}>
        <Header title="Add a medication" leading="close" onLeadingPress={() => router.back()} />
        <ScrollView contentContainerStyle={styles.introScroll}>
          <ThemedText style={styles.introHeading}>Snap the medication label</ThemedText>
          <ThemedText style={styles.introBody}>
            A clear photo of the label lets us read the name and strength, so you
            can confirm them instead of typing. You can also enter it by hand.
          </ThemedText>
          {/* D-M6 early-access label (§7.2) — quiet, small, no badge. Same line as
              the food surface. Retired in T3-E when the gate flips. */}
          <ThemedText style={styles.earlyAccessLabel}>{EARLY_ACCESS_LABEL}</ThemedText>
          {/* B-062 — Lucide Camera/Images (were 📷/🖼 emoji), matching the food-capture
              twin so both glyphs on the screen are vector. */}
          <TouchableOpacity style={styles.primaryBtn} onPress={() => handleSnap('camera')} activeOpacity={0.85}>
            <Camera size={20} color={theme.colorTextOnDark} strokeWidth={2} />
            <ThemedText style={styles.primaryBtnText}>Take a photo</ThemedText>
          </TouchableOpacity>
          <TouchableOpacity style={styles.outlineBtn} onPress={() => handleSnap('library')} activeOpacity={0.85}>
            <Images size={20} color={theme.colorTextPrimary} strokeWidth={2} />
            <ThemedText style={styles.outlineBtnText}>Choose from library</ThemedText>
          </TouchableOpacity>
          <TouchableOpacity style={styles.linkBtn} onPress={handleManualEntry} hitSlop={8}>
            <ThemedText style={styles.linkBtnText}>Enter manually</ThemedText>
          </TouchableOpacity>
        </ScrollView>
        <AiConsentSheet {...consentDoor.sheetProps} />
      </SafeAreaView>
    );
  }

  // ── Uploading + extracting ──
  if (step === 'uploading') {
    return (
      <SafeAreaView style={styles.container}>
        <Header title="Add a medication" />
        <View style={styles.momentBody}>
          {/* Brief upload precursor — a light in-place spinner (<2s → not the moment). */}
          {!extracting && (
            <View style={styles.loadingContainer}>
              <WhorlSpinner size="md" ground="day" />
              <ThemedText style={styles.loadingText}>Uploading…</ThemedText>
              <ThemedText style={styles.loadingHint}>This usually takes a few seconds.</ThemedText>
            </View>
          )}
          {/* The AI drug-label read is the qualifying photo-extraction wait (§6). KEPT
              MOUNTED and toggled so its min-hold runs and it crossfades in; flex body keeps Header/back. */}
          <NightMoment visible={extracting} title="Reading the label…" subtitle="A few seconds." />
        </View>
      </SafeAreaView>
    );
  }

  // ── Confirm (dose-confirm-required, §6.5) ──
  if (step === 'confirm') {
    const canSave = canSaveMedicationCapture({ genericName, strength, strengthConfirmed });
    const strengthNeedsConfirm = strength.trim().length > 0 && !strengthConfirmed;
    return (
      <SafeAreaView style={styles.container}>
        <Header title="Confirm" />
        <KeyboardAvoidingView style={styles.kav} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.confirmScroll} keyboardShouldPersistTaps="handled">
            {labelPhoto && (
              <View style={withCap(styles.confirmHero, heroCap)}>
                <Image source={{ uri: labelPhoto.localUri }} style={styles.confirmPhoto} resizeMode="cover" />
                <View style={styles.confirmOverlay}>
                  <ThemedText style={styles.confirmName} numberOfLines={2}>{genericName || 'Medication'}</ThemedText>
                  {brandName ? <ThemedText style={styles.confirmBrand} numberOfLines={1}>{brandName}</ThemedText> : null}
                </View>
              </View>
            )}
            <ThemedText style={styles.confirmCaption}>Check this against the label</ThemedText>

            <SectionLabel label="Medication name" />
            <TextInput
              style={styles.textInput}
              value={genericName}
              onChangeText={setGenericName}
              placeholder="e.g. Prednisolone"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="sentences"
            />
            {/* Name shortcuts — empty-state only, so the AI-confirm happy path (name
                pre-filled) shows none. Fills the name field via the SAME handler as
                the keyboard; never touches the strength gate (§3 / §4.3). */}
            {genericName.trim().length === 0 && (
              <MedicationNameChips species={activePet?.species} onPick={setGenericName} />
            )}

            <SectionLabel label="Strength" />
            <TextInput
              style={[styles.textInput, strengthNeedsConfirm && styles.textInputUnconfirmed]}
              value={strength}
              onChangeText={onEditStrength}
              placeholder="e.g. 5 mg, 16 mg/mL"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="none"
            />
            {/* FORMAT guidance, always shown — copy the printed value with its unit.
                Distinct from the §6.5 confirm gate below (which appears only once a
                value is present): never a value chip, never a strength suggestion. */}
            <ThemedText style={styles.strengthFormatHint}>
              Copy the strength exactly as printed — include the unit, like 5 mg or 16 mg/mL.
            </ThemedText>
            <StrengthGate
              strength={strength}
              confirmed={strengthConfirmed}
              onToggle={() => setStrengthConfirmed((v) => !v)}
            />

            <SectionLabel label="Form" />
            <ChipGroup options={FORM_OPTIONS} value={form} onChange={setForm} accessibilityLabel="Form" style={styles.chipScroll} />

            <SectionLabel label="Route" />
            <ChipGroup options={ROUTE_OPTIONS} value={route} onChange={setRoute} accessibilityLabel="Route" style={styles.chipScroll} />

            <TouchableOpacity
              style={[styles.primaryBtn, !canSave && styles.primaryBtnDisabled]}
              onPress={commitMedication}
              disabled={!canSave}
              activeOpacity={0.85}
            >
              <ThemedText style={styles.primaryBtnText}>{logFirstDose ? 'Looks right — log dose' : 'Looks right'}</ThemedText>
            </TouchableOpacity>
            {strengthNeedsConfirm && (
              <ThemedText style={styles.gateHint}>Check the strength against the label to continue.</ThemedText>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ── Edit / manual entry ──
  if (step === 'edit') {
    const canSave = canSaveMedicationCapture({ genericName, strength, strengthConfirmed });
    const strengthNeedsConfirm = strength.trim().length > 0 && !strengthConfirmed;
    return (
      <SafeAreaView style={styles.container}>
        <Header
          title="Medication details"
          // Return to Confirm only when there is AI-extracted data to show.
          leading="back"
          onLeadingPress={labelPhoto && !extractionFailed ? () => setStep('confirm') : () => router.back()}
        />
        <KeyboardAvoidingView style={styles.kav} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.formScroll} keyboardShouldPersistTaps="handled">
            {/* §6.2 cap-reached: a calm informational band (never error styling) +
                the first B-333 care-first surface (§16). Distinct from the retryable
                failure banner below. */}
            {capReached ? (
              <View style={styles.capBand}>
                <ThemedText style={styles.capBandText}>{medicationCapCopy(capReached.cap)}</ThemedText>
                <ThemedText style={styles.careLine}>{careFirstLine(activePet?.name)}</ThemedText>
              </View>
            ) : extractionFailed ? (
              <View style={styles.failedBanner}>
                {/* CUL-2164: the photo is claimed only once its upload finished. CUL-1920: a
                    label that did not upload is queued at save and uploads on the next
                    sync, so the band promises that, and nothing earlier. */}
                <ThemedText style={styles.failedBannerText}>
                  {labelUploaded
                    ? "Couldn't read the label. Fill in what you know below; the label photo is saved."
                    : "Couldn't read the label. Fill in what you know below; once you save, the label photo will upload on its own."}
                </ThemedText>
              </View>
            ) : null}
            <SectionLabel label="Medication name" />
            <TextInput
              style={styles.textInput}
              placeholder="e.g. Prednisolone, Apoquel"
              placeholderTextColor={theme.colorTextSecondary}
              value={genericName}
              onChangeText={setGenericName}
              autoCapitalize="sentences"
            />
            {/* Name shortcuts — empty-state only; the manual/empty case these are
                for. Fills the name via the SAME handler as the keyboard. */}
            {genericName.trim().length === 0 && (
              <MedicationNameChips species={activePet?.species} onPick={setGenericName} />
            )}
            <SectionLabel label="Brand (optional)" />
            <TextInput
              style={styles.textInput}
              placeholder="e.g. the brand on the label"
              placeholderTextColor={theme.colorTextSecondary}
              value={brandName}
              onChangeText={setBrandName}
              autoCapitalize="words"
            />
            <SectionLabel label="Strength (optional)" />
            <TextInput
              style={[styles.textInput, strengthNeedsConfirm && styles.textInputUnconfirmed]}
              placeholder="e.g. 5 mg, 16 mg/mL"
              placeholderTextColor={theme.colorTextSecondary}
              value={strength}
              onChangeText={onEditStrength}
              autoCapitalize="none"
            />
            {/* FORMAT guidance, always shown — copy the printed value with its unit
                (never a value chip / strength suggestion, §3). Sits alongside the
                §6.5 confirm gate below, which appears only once a value is present. */}
            <ThemedText style={styles.strengthFormatHint}>
              Copy the strength exactly as printed — include the unit, like 5 mg or 16 mg/mL.
            </ThemedText>
            {/* The gate follows the strength wherever it can be saved, so the edit
                screen can never save an unverified strength either — a hand-typed
                dose is gated exactly like an AI-extracted one (§6.5). */}
            <StrengthGate
              strength={strength}
              confirmed={strengthConfirmed}
              onToggle={() => setStrengthConfirmed((v) => !v)}
            />
            <SectionLabel label="Form" />
            <ChipGroup options={FORM_OPTIONS} value={form} onChange={setForm} accessibilityLabel="Form" style={styles.chipScroll} />
            <SectionLabel label="Route" />
            <ChipGroup options={ROUTE_OPTIONS} value={route} onChange={setRoute} accessibilityLabel="Route" style={styles.chipScroll} />
            <TouchableOpacity
              style={[styles.primaryBtn, !canSave && styles.primaryBtnDisabled]}
              onPress={commitMedication}
              disabled={!canSave}
              activeOpacity={0.85}
            >
              <ThemedText style={styles.primaryBtnText}>{logFirstDose ? 'Save and log dose' : 'Save'}</ThemedText>
            </TouchableOpacity>
            {strengthNeedsConfirm && (
              <ThemedText style={styles.gateHint}>Confirm the strength to continue.</ThemedText>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return null;
}

// ── Sub-components ─────────────────────────────────────────────────────────────

// The §6.5 strength-confirmation control. Shown wherever a strength can be saved,
// so the gate is uniform across the confirm and edit screens. It's a real toggle —
// ticking confirms, tapping again takes the confirmation back. Editing the strength
// also re-closes the gate (onEditStrength), so a changed value is never left
// silently "confirmed".
function StrengthGate({
  strength, confirmed, onToggle,
}: {
  strength: string;
  confirmed: boolean;
  onToggle: () => void;
}) {
  if (strength.trim().length === 0) return null;
  return (
    <>
      <TouchableOpacity
        style={styles.confirmCheckRow}
        onPress={onToggle}
        activeOpacity={0.7}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: confirmed }}
        accessibilityLabel="The strength matches the label"
        hitSlop={8}
      >
        <View style={[styles.checkbox, confirmed && styles.checkboxChecked]}>
          {confirmed && <Check size={16} color={theme.colorTextOnDark} strokeWidth={3} />}
        </View>
        <ThemedText style={styles.confirmCheckText}>The strength matches the label</ThemedText>
      </TouchableOpacity>
      <ThemedText style={styles.strengthHint}>
        Worth a quick check — the strength is the one thing worth getting exactly right.
      </ThemedText>
    </>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorSurface,
  },
  kav: {
    flex: 1,
  },

  introScroll: {
    padding: theme.space3,
    gap: theme.space2,
  },
  introHeading: {
    fontSize: theme.textXL,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
    marginTop: theme.space2,
  },
  introBody: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightBody,
    marginBottom: theme.space2,
  },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space1,
    backgroundColor: theme.colorNeutralDark,
    borderRadius: theme.radiusMedium,
    paddingVertical: theme.space2,
    minHeight: 52,
  },
  primaryBtnDisabled: {
    backgroundColor: theme.colorBorder,
  },
  primaryBtnText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextOnDark,
  },
  outlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space1,
    backgroundColor: theme.colorSurface,
    borderWidth: 1,
    borderColor: theme.colorBorderStrong,
    borderRadius: theme.radiusMedium,
    paddingVertical: theme.space2,
    minHeight: 52,
  },
  outlineBtnText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  linkBtn: {
    alignItems: 'center',
    paddingVertical: theme.space1,
    minHeight: 44,
    justifyContent: 'center',
  },
  linkBtnText: {
    fontSize: theme.textMD,
    color: colorRoles.action.onLight,
  },

  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space2,
    padding: theme.space3,
  },
  // Fills the body below the Header for the extraction night moment.
  momentBody: {
    flex: 1,
  },
  loadingText: {
    fontSize: theme.textLG,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightMedium,
  },
  loadingHint: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },

  confirmScroll: {
    padding: theme.space3,
    gap: theme.space2,
  },
  confirmHero: {
    borderRadius: theme.radiusMedium,
    overflow: 'hidden',
    backgroundColor: theme.colorNeutralLight,
    aspectRatio: 4 / 3,
    position: 'relative',
  },
  confirmPhoto: {
    width: '100%',
    height: '100%',
  },
  confirmOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: theme.space2,
    backgroundColor: theme.colorScrimDark,
    gap: 2,
  },
  confirmName: {
    fontSize: theme.textLG,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextOnDark,
  },
  confirmBrand: {
    fontSize: theme.textMD,
    color: theme.colorTextOnDarkMuted,
  },
  confirmCaption: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    textAlign: 'center',
    paddingVertical: theme.space1,
  },
  textInput: {
    // A TextInput is outside ThemedText's reach (the wrapper wraps Text), so the
    // field names its face directly — otherwise a swept screen keeps SF inputs.
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    paddingHorizontal: theme.space2,
    height: 48,
  },
  // The strength field while still unverified — a stronger border to draw the eye
  // to the one safety-critical value, calmly (no alarm colour).
  textInputUnconfirmed: {
    borderColor: theme.colorBorderStrong,
    borderWidth: 2,
  },
  confirmCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    paddingVertical: theme.space1,
    minHeight: 44,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: theme.colorBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: colorRoles.selected.ink,
    borderColor: colorRoles.selected.edge,
  },
  confirmCheckText: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  strengthHint: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    lineHeight: theme.lineHeightSM,
  },
  // Always-on FORMAT guidance under the Strength input (B-160 §4.2). Same tertiary
  // treatment as strengthHint, but distinct: this is format help (shown even when
  // empty), not the §6.5 confirm prompt (shown only with a value present).
  strengthFormatHint: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    lineHeight: theme.lineHeightSM,
  },
  gateHint: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    textAlign: 'center',
  },
  chipScroll: {
    marginBottom: theme.space1,
  },

  formScroll: {
    padding: theme.space3,
    gap: theme.space2,
  },
  failedBanner: {
    backgroundColor: theme.colorEventSymptomLight,
    borderRadius: theme.radiusSmall,
    padding: theme.space2,
  },
  failedBannerText: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    lineHeight: 18,
  },
  // D-M6 early-access label — quiet tertiary line, no badge/pill (§7.2).
  earlyAccessLabel: {
    fontSize: theme.textSM,
    color: theme.colorTextTertiary,
    lineHeight: theme.lineHeightSM,
    marginBottom: theme.space2,
  },
  // §6.2 cap band — calm neutral surface, NEVER error red. The label photo is saved.
  capBand: {
    backgroundColor: theme.colorSurfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    padding: theme.space2,
    gap: theme.space1,
  },
  capBandText: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    lineHeight: 18,
  },
  // The first B-333 care-first surface — quieter than the cap copy above it.
  careLine: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
    lineHeight: 16,
  },

  completeContainer: {
    flex: 1,
    backgroundColor: theme.colorSurface,
    justifyContent: 'center',
    alignItems: 'center',
    gap: theme.space2,
  },
  checkCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: theme.colorNeutralDark,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkMark: {
    fontSize: 36,
    color: theme.colorTextOnDark,
  },
  // `Animated.Text` can't be a ThemedText (no Animated variant — §7), so this one
  // resolves its face through the primitive's mapper instead of the wrapper. Same one
  // fact, same path; see components/log/SheetLogBeat.tsx for the full note.
  loggedText: {
    fontSize: 20,
    fontFamily: fontFamilyForWeight(theme.weightMedium),
    color: theme.colorNeutralDark,
  },
});
