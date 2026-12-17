// Food detail screen. Step 6 of the food-library-redesign track.
// Editable view of a single food_items row. Reaches Supabase directly (not
// the food_items_cache) because we need the richer columns —
// ingredients_notes, primary_protein, photo_paths — that the cache doesn't
// carry.
//
// Realtime: subscribes to postgres_changes on the food_items row so the
// pending → completed transition lands without a manual refresh.
import { useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, TextInput, TouchableOpacity, ScrollView,
  KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { colorRoles, theme } from '../../constants/theme';
import { WhorlSpinner } from '../../components/brand/WhorlSpinner';
import { Header } from '../../components/ui/Header';
import { SectionLabel } from '../../components/ui/SectionLabel';
import { FilterChip } from '../../components/ui/FilterChip';
import { ChipGroup } from '../../components/ui/ChipGroup';
import {
  ProteinSetPicker,
  type ProteinSetPickerHandle,
} from '../../components/food/ProteinSetPicker';
import { PhotoCarousel } from '../../components/food/PhotoCarousel';
import { ExtractionFailedBanner } from '../../components/food/ExtractionFailedBanner';
import { AlwaysAvailableCard } from '../../components/food/AlwaysAvailableCard';
import { supabase } from '../../lib/supabase';
import { parseGateResponse } from '../../lib/appConfig';
import { retryNoticeOf, RETRY_READING_OFF_NOTICE, RETRY_TRANSPORT_NOTICE, type RetryOutcome } from '../../lib/foodRetry';
import { useAiConsentDoor } from '../../hooks/useAiConsentDoor';
import { AiConsentSheet } from '../../components/consent/AiConsentSheet';
import { useAuthStore } from '../../store/authStore';
import { cachedAiConsent } from '../../store/aiConsentState';
import { uploadPhoto, compressForUpload } from '../../lib/storage';
import { writeFoodPhotoList, foodPathsWithSlot } from '../../lib/foodPhotoList';
import { getDb, getMixedBowls } from '../../lib/db';
import { seedPickerProteins, pickerProteinWrite, proteinsToCacheText } from '../../lib/protein';
import { foodIntakeKey } from '../../lib/food';
import { archiveFood, restoreFood, type ArchiveResult } from '../../lib/foodArchive';
import { useSnackbarStore } from '../../store/snackbarStore';
import { useFoodLibraryStore } from '../../store/foodLibraryStore';
import { usePetStore } from '../../store/petStore';
import { ProteinDisclosure } from '../../components/food/ProteinDisclosure';
import { TrialContaminantNote } from '../../components/food/TrialContaminantNote';
import { TrialMembershipRow } from '../../components/food/TrialMembershipRow';
import { AddTrialFoodSheet } from '../../components/profile/AddTrialFoodSheet';
import {
  loadTrialProteinContext,
  foodContaminantFlag,
  standingFlagCopy,
  type TrialProteinContext,
} from '../../lib/trialContaminant';
import { useTrialAllowedSet } from '../../hooks/useTrialAllowedSet';
import { addToTrialListLabel, trialMembershipLine } from '../../lib/trialLibraryChrome';
import { buildAddTrialFoodSheet, ADD_TRIAL_FOOD_ERROR } from '../../lib/trialFoodsScreen';
import { addTrialFood, foodLabel } from '../../lib/dietTrialSetup';
import { ThemedText } from '../../components/ui/ThemedText';
import { MixedBowlsSection, type MixedBowlsState } from '../../components/food/MixedBowlsSection';
import { foodMixLines } from '../../lib/foodMixedBowls';
import { historyDayHref } from '../../lib/historyDateFilter';
import { useAllowlistFlag } from '../../hooks/useAppConfig';
import { useFoodLinkDraft } from '../../hooks/useFoodLinkDraft';
import { FoodLinkSection } from '../../components/food/FoodLinkSection';
import {
  FOOD_LINK_COLUMNS, draftDirty, foodLinkFromRow, readFoodLink, writeFoodLink, type FoodLinkColumns,
} from '../../lib/foodLink';

const FOOD_FORMATS = [
  { value: 'dry_kibble', label: 'Dry kibble' },
  { value: 'wet_canned', label: 'Wet / canned' },
  { value: 'raw', label: 'Raw' },
  { value: 'freeze_dried', label: 'Freeze-dried' },
  { value: 'jerky', label: 'Jerky' },
  { value: 'fresh_cooked', label: 'Fresh cooked' },
  // B-102: people-food given to a pet (deli meat, rotisserie chicken). This
  // screen is the re-classification surface for existing rows (requirements
  // D8), so the chip must live here too. After 'fresh_cooked' per migration 019.
  { value: 'human_food', label: 'Human food' },
  { value: 'topper', label: 'Topper' },
  { value: 'treat', label: 'Treat' },
  { value: 'other', label: 'Other' },
];

// B-011 usage classification. NULL preserved for legacy rows the user hasn't
// classified yet — this screen is the only manual-backfill entry point.
type FoodType = 'meal' | 'treat' | 'other';
const FOOD_TYPES: { value: FoodType; label: string }[] = [
  { value: 'meal',  label: 'Meal' },
  { value: 'treat', label: 'Treat' },
  { value: 'other', label: 'Other' },
];

type ExtractionStatus = 'pending' | 'completed' | 'failed' | 'manual';

interface FoodRow {
  id: string;
  brand: string;
  product_name: string;
  format: string;
  food_type: FoodType | null;
  ingredients_notes: string | null;
  upc_barcode: string | null;
  photo_paths: string[];
  primary_protein: string | null;
  // B-351: the ordered canonical protein set. primary_protein is its derived
  // proteins[0]; the tail is what the D8 "Also contains" line edits.
  proteins: string[] | null;
  ai_extraction_status: ExtractionStatus;
  ai_extraction_error: string | null;
  // B-351 slice 4 (D10 / B-413): the second arm of the protein-set completeness
  // gate. Untyped by design — it is jsonb, rows predating PR 2 have no
  // `proteins` key at all, and lib/protein's gate is written to tolerate any
  // shape (anything unreadable counts as "panel unread", never as "clean").
  ai_extraction_confidence: unknown;
  source: string;
}

// Links PR-08 (CUL-3189): the row carries the food's one link (migration 133). Read
// whatever the `links` flag says (the flag gates the door, never the data, T-7); only
// lib/foodLink.ts ever writes these columns (CUL-3239).
type FoodRowWithLink = FoodRow & Partial<FoodLinkColumns>;

// Spec §6: a link address never reaches a log. A Postgres CHECK failure quotes the
// whole row (the address included) in `details`, so a failed write on this screen logs
// its code only, as Save does (CUL-3241).
function errorCode(err: unknown): string {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return typeof code === 'string' && code ? code : 'unknown';
}

const SELECT_COLS: string = 'id, brand, product_name, format, food_type, ingredients_notes, upc_barcode, photo_paths, primary_protein, proteins, ai_extraction_status, ai_extraction_error, ai_extraction_confidence, source, ' + FOOD_LINK_COLUMNS.join(', ');

export default function FoodDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { activePet } = usePetStore();

  const [row, setRow] = useState<FoodRow | null>(null);
  // The food link (spec §2.2, P2 A): one field of this form, saved by its Save. With
  // `links` off the section is never drawn, so nothing can add, read or write a link.
  const linksOn = useAllowlistFlag('links');
  const foodLink = useFoodLinkDraft();
  const linkLoaded = useRef(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Editable fields — seeded from row on first load and on realtime updates.
  // Snapshot of the values we loaded from the server (so we can diff on save
  // and flip `source` to 'user' only when the user actually overrode AI fields).
  const [brand, setBrand] = useState('');
  const [productName, setProductName] = useState('');
  const [format, setFormat] = useState('dry_kibble');
  const [foodType, setFoodType] = useState<FoodType | null>(null);
  const [ingredients, setIngredients] = useState('');
  const [barcode, setBarcode] = useState('');
  // B-332: primary_protein is now owner-editable here (was extraction-only).
  // B-351 PR 3 widens it to the D8 two-line set — `alsoContains` is the tail of
  // food_items.proteins, with primaryProtein as its (raw, unrewritten) head.
  const [primaryProtein, setPrimaryProtein] = useState<string | null>(null);
  const [alsoContains, setAlsoContains] = useState<string[]>([]);
  const proteinPickerRef = useRef<ProteinSetPickerHandle>(null);
  // Flipped only by an owner tap/keystroke in the picker. Gates BOTH the reseed
  // (an in-progress edit is never stomped by a realtime AI completion) and the
  // write (an untouched picker never re-keys a stored value the owner didn't
  // author — see pickerProteinsToSet's Class-A note).
  const proteinTouched = useRef(false);
  const baseline = useRef<Pick<FoodRow, 'brand' | 'product_name' | 'format' | 'food_type' | 'ingredients_notes' | 'upc_barcode' | 'primary_protein'> | null>(null);

  // B-351 slice 4 — the active-trial context for the Tier-2 standing note. Loaded
  // best-effort once per mount (TTL-cached in lib/trialContaminant); null offline,
  // with no trial, or when the trial food's target protein is unknown, and a null
  // context renders NOTHING rather than an all-clear.
  const [trialCtx, setTrialCtx] = useState<TrialProteinContext | null>(null);

  // B-616 FR-13/FR-14 — the active pet's allowed set, for this food's membership
  // fact and the mid-trial add. INDEPENDENT of `trialCtx` above and deliberately
  // so: that one is the B-351 protein-conflict context (Tier 2), this one is
  // list membership. C2 forbids the two combining into a per-food verdict, and
  // keeping them as two reads with two renderers is how that stays true by
  // construction rather than by discipline.
  const trialSet = useTrialAllowedSet(activePet?.id ?? null);
  // The mid-trial add's confirm sheet (FR-11), reused verbatim from PR 2 — the
  // food is already known here, so this screen skips the picker step and opens
  // the same sheet directly. Null = closed.
  const [addingToTrial, setAddingToTrial] = useState(false);
  const [trialAddSaving, setTrialAddSaving] = useState(false);
  const [trialAddError, setTrialAddError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // CUL-1905: the retry sends the stored label photos to Anthropic, so it passes the
  // same consent door as Add by photo (CUL-1834) before the invoke, on both buttons.
  const consentDoor = useAiConsentDoor('label');
  // The row as it is now, for a handler that resumes after the door: the closure's `row`
  // is the one from the tap, and a realtime update can land while the sheet is up.
  const rowRef = useRef<FoodRow | null>(null);
  rowRef.current = row;
  const [addingPhoto, setAddingPhoto] = useState(false);
  const [removing, setRemoving] = useState(false);

  // ── Fetch + realtime subscription ──
  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from('food_items')
        .select(SELECT_COLS)
        .eq('id', id)
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        // Two different owner-facing truths here: a failed read is retryable, a
        // missing row is not. Neither is served by the raw Postgres string.
        if (error) console.warn('[food-detail] load failed:', error.message);
        setLoadError(error ? "Couldn't load this food. Check your connection and try again." : 'Food not found');
        return;
      }
      // SELECT_COLS is built from FOOD_LINK_COLUMNS, so supabase-js cannot infer the row.
      applyRow(data as unknown as FoodRowWithLink);
    })();

    // Realtime postgres_changes — fires when the Edge Function writes back
    // (pending → completed/failed) or when another device edits the row.
    // Filter by id so we only get this row's events.
    const channel = supabase
      .channel(`food_items:${id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'food_items', filter: `id=eq.${id}` },
        (payload) => {
          const next = payload.new as FoodRow;
          if (!next) return;
          applyRow(next);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [id]);

  // The trial context keys off the ACTIVE pet: a diet trial belongs to a pet, and
  // the food library is per-account and shared across them. So the note reads
  // "off Mochi's trial diet" for whichever pet is in focus, which is the same
  // scoping every other pet-specific annotation on the food surfaces uses.
  useEffect(() => {
    let cancelled = false;
    const petId = activePet?.id;
    if (!petId) { setTrialCtx(null); return; }
    loadTrialProteinContext(petId)
      .then((ctx) => { if (!cancelled) setTrialCtx(ctx); })
      .catch(() => { if (!cancelled) setTrialCtx(null); });
    return () => { cancelled = true; };
  }, [activePet?.id]);

  // Spec §7.4: the bowls this food was mixed into, for the ACTIVE pet (bowls belong to a
  // pet; the library is per-account, the trial note above scopes the same way). Keyed on
  // the SAVED brand+product, the key the Foods tab's "in a mix" note counts on.
  const [mixState, setMixState] = useState<MixedBowlsState>({ status: 'loading' });
  const [mixReadTick, setMixReadTick] = useState(0);
  const mixFoodKey = row ? foodIntakeKey(row.brand, row.product_name) : null;
  useEffect(() => {
    const petId = activePet?.id;
    if (!petId || mixFoodKey === null) { setMixState({ status: 'loading' }); return; }
    let cancelled = false;
    setMixState({ status: 'loading' });
    getMixedBowls(petId)
      .then((bowls) => { if (!cancelled) setMixState({ status: 'ready', lines: foodMixLines(mixFoodKey, bowls) }); })
      .catch((e) => {
        console.error('[food-detail] mixed bowls read failed:', e);
        if (!cancelled) setMixState({ status: 'error' });
      });
    return () => { cancelled = true; };
  }, [activePet?.id, mixFoodKey, mixReadTick]);

  function applyRow(next: FoodRow) {
    // The first load seeds the link draft; a later row (realtime) moves it only while
    // the owner has not touched it, so a Save never writes over a link they never saw.
    const storedLink = foodLinkFromRow(next as FoodRowWithLink);
    if (!linkLoaded.current) { linkLoaded.current = true; foodLink.load(storedLink); }
    else foodLink.serverMoved(storedLink);
    // CUL-651 — where the raw failure string goes now that it is off the screen.
    // `ai_extraction_error` is the Edge Function's verbatim `err.message`, which is
    // the one thing that actually says WHY extraction failed, so it is logged
    // rather than dropped: unactionable to an owner, and the first thing anyone
    // debugging a stuck food wants. Same split the load path above already makes
    // (`console.warn` the Postgres string, show the owner mapped copy). Both
    // callers of applyRow funnel through here, so a failure that arrives over
    // realtime is logged exactly like one that arrives on first load.
    if (next.ai_extraction_status === 'failed' && next.ai_extraction_error) {
      console.warn(`[food-detail] extraction failed for ${next.id}:`, next.ai_extraction_error);
    }
    // Capture the *previous* baseline before we mutate it — the field-seeding
    // logic below uses it to detect "user has not edited this field" (i.e.
    // form value still equals the last value we loaded from the server). If
    // it matches, we update from the server (so AI completion lands cleanly).
    // If it diverges, the user has typed — leave their edit alone.
    const prev = baseline.current;
    setRow(next);
    baseline.current = {
      brand: next.brand,
      product_name: next.product_name,
      format: next.format,
      food_type: next.food_type,
      ingredients_notes: next.ingredients_notes,
      upc_barcode: next.upc_barcode,
      primary_protein: next.primary_protein,
    };
    const nextIngredients = next.ingredients_notes ?? '';
    const nextBarcode = next.upc_barcode ?? '';
    setBrand((cur) => (!prev || cur === prev.brand) ? next.brand : cur);
    setProductName((cur) => (!prev || cur === prev.product_name) ? next.product_name : cur);
    setFormat((cur) => (!prev || cur === prev.format) ? next.format : cur);
    setFoodType((cur) => (!prev || cur === prev.food_type) ? next.food_type : cur);
    setIngredients((cur) => (!prev || cur === (prev.ingredients_notes ?? '')) ? nextIngredients : cur);
    setBarcode((cur) => (!prev || cur === (prev.upc_barcode ?? '')) ? nextBarcode : cur);
    // Reseed the protein set only while the owner hasn't touched the picker — so
    // an AI completion landing via realtime shows the read proteins, but an
    // in-progress owner edit is never stomped. (The other fields diff against
    // `prev` for the same reason; the picker has an explicit touch signal, which
    // is more honest for a two-line control than diffing either line alone.)
    if (!proteinTouched.current) {
      const seeded = seedPickerProteins(next.primary_protein, next.proteins);
      setPrimaryProtein(seeded.main);
      setAlsoContains(seeded.alsoContains);
    }
  }

  // ── Save ──
  async function handleSave() {
    if (!row || !baseline.current) return;
    if (!brand.trim() || !productName.trim()) {
      Alert.alert('Brand and product name are required.');
      return;
    }
    const trimmedBarcode = barcode.trim() || null;
    const trimmedIngredients = ingredients.trim() || null;

    const base = baseline.current;
    // The protein "Other" field commits on blur — and this form lives in a
    // ScrollView with keyboardShouldPersistTaps="handled", where tapping Save
    // does NOT blur it. So ask the picker to resolve any open draft before
    // reading the values, or a typed protein saves un-normalized AND the main it
    // replaced is silently dropped instead of demoted.
    const pendingProteins = proteinPickerRef.current?.commitPending() ?? null;
    const mainToSave = pendingProteins ? pendingProteins.main : primaryProtein;
    const tailToSave = pendingProteins ? pendingProteins.alsoContains : alsoContains;
    if (pendingProteins) {
      proteinTouched.current = true;
      setPrimaryProtein(pendingProteins.main);
      setAlsoContains(pendingProteins.alsoContains);
    }
    // B-351: the picker's two lines flatten to one ordered set, with
    // primary_protein written as its derived head (migration 039's contract).
    // Both columns are written together or not at all — a partial write is what
    // opened the primary/proteins desync window this PR closes.
    // R7(b), B-529: one value carrying both columns, so no path below can
    // write the head without the set (or the reverse).
    const proteinWrite = pickerProteinWrite(mainToSave, tailToSave);
    const proteinSet = proteinWrite.proteins;
    const proteinChanged =
      proteinTouched.current &&
      (proteinSet.join(' ') !== (row.proteins ?? []).join(' ') ||
        proteinWrite.primaryProtein !== base.primary_protein);

    const changed =
      brand.trim() !== base.brand ||
      productName.trim() !== base.product_name ||
      format !== base.format ||
      foodType !== base.food_type ||
      trimmedIngredients !== base.ingredients_notes ||
      trimmedBarcode !== base.upc_barcode ||
      proteinChanged;

    // With `links` off the draft is never touched, so this is always false and
    // Save is exactly what it was before the food link existed.
    const linkChanged = linksOn && draftDirty(foodLink.draft);

    if (!changed && !linkChanged) {
      router.back();
      return;
    }

    setSaving(true);
    try {
      // The form's fields first, then the link: a failed field write stops before the
      // link moves, so "Could not save" is true of the whole form (P2 A).
      if (changed) {
        // If the user overrode AI-extracted values, flip source to 'user' so
        // future analytics can tell ground truth from model output. Manual rows
        // stay 'user' either way; 'curated' is never auto-downgraded.
        const nextSource = row.source === 'ai_extracted' ? 'user' : row.source;
        const update: Record<string, unknown> = {
          brand: brand.trim(),
          product_name: productName.trim(),
          format,
          food_type: foodType,
          ingredients_notes: trimmedIngredients,
          upc_barcode: trimmedBarcode,
          source: nextSource,
        };
        // Omit the protein columns entirely when the picker was never touched — the
        // same never-clobber rule the capture screen applies. Saving an edit to the
        // brand must not re-key a stored protein the owner never authored.
        if (proteinTouched.current) {
          update.primary_protein = proteinWrite.primaryProtein;
          update.proteins = proteinWrite.proteins;
        }
        const { error } = await supabase
          .from('food_items')
          .update(update)
          .eq('id', row.id);

        if (error) {
          // The code only: the row now holds a link, and a CHECK's `details` quotes the row.
          console.error('[food-detail] save failed:', error.code ?? 'unknown');
          Alert.alert('Could not save', 'Something went wrong. Try again in a moment.');
          return;
        }

        // Keep the local picker cache in sync so the tile reflects the edit
        // without waiting for a fresh sync.
        try {
          const db = getDb();
          await db.runAsync(
            // ingredients_notes rides along so the cached row matches the server row
            // this save just wrote — the cache now backs the Tier-1 disclosure, and a
            // stale panel there would be read by a gate that cares about it.
            // NOTE it does NOT flip the row to "read": D10 is a CONJUNCTION, and this
            // screen has no honest value to write for the other arm
            // (ai_extraction_confidence attests an EXTRACTION, and none ran here). An
            // owner-typed panel therefore still reads as not-captured — the
            // deliberate under-claim documented on proteinSetCompleteness, and B-437
            // is the provenance-column fix. Do not "close" this by inventing a
            // confidence value; that trades a harmless qualifier for a false
            // completeness claim on the vet report.
            `UPDATE food_items_cache
               SET brand = ?, product_name = ?, format = ?, food_type = ?, ingredients_notes = ?
             WHERE id = ?`,
            [brand.trim(), productName.trim(), format, foodType, trimmedIngredients, row.id],
          );
          // Mirrors the server write above: protein columns move together, and only
          // when the owner touched the picker.
          if (proteinTouched.current) {
            await db.runAsync(
              `UPDATE food_items_cache SET primary_protein = ?, proteins = ? WHERE id = ?`,
              [proteinWrite.primaryProtein, proteinsToCacheText(proteinSet), row.id],
            );
          }
        } catch (err) {
          console.warn('[food-detail] cache update failed:', err);
        }
      }

      // The link, in its own five-column write (lib/foodLink.ts). If another phone
      // changed the link since this food opened, nothing is written, the stored link
      // is shown, and the owner is told; the fields above are saved.
      if (linkChanged) {
        const draft = await foodLink.settled();
        // Re-read after the wait: an Undo during it leaves nothing to write.
        if (draftDirty(draft)) {
          const result = await writeFoodLink(row.id, draft);
          if (result === 'changed_elsewhere') {
            const fresh = await readFoodLink(row.id);
            if (fresh.ok) foodLink.load(fresh.link);
            Alert.alert(
              'The link changed on another device',
              fresh.ok
                ? 'Here is the link this food has now. Make your change again if you still want it.'
                : 'Check your connection, then open this food again to see its link.',
            );
            return;
          }
          if (result === 'failed') {
            Alert.alert(
              changed ? 'Could not save the link' : 'Could not save',
              changed
                ? 'The rest of this food is saved. Try the link again in a moment.'
                : 'Something went wrong. Try again in a moment.',
            );
            return;
          }
        }
      }

      router.back();
    } finally {
      // Never strand the Save button disabled — even if supabase-js throws rather
      // than resolving { error } (B-134; the medication twin already does this).
      setSaving(false);
    }
  }

  // ── Add photo ─────────────────────────────────────────────────────────────
  // Two-step prompt: which slot, then where the photo comes from. Replacing
  // a slot overwrites the existing storage object at the canonical path; new
  // photos beyond the three canonical slots append as "additional". The
  // storage path's slot suffix is how we later identify which photo is what
  // (the array itself is positional but can be sparse when ingredients was
  // skipped at capture).
  type AddSlot = 'front' | 'ingredients' | 'barcode' | 'additional';
  async function handleAddPhoto() {
    if (!row) return;
    const slot = await new Promise<AddSlot | null>((resolve) => {
      Alert.alert(
        'Which photo?',
        'Replace or add a specific shot of the package.',
        [
          { text: 'Front of package', onPress: () => resolve('front') },
          { text: 'Ingredients label', onPress: () => resolve('ingredients') },
          { text: 'Barcode',           onPress: () => resolve('barcode') },
          { text: 'Other',             onPress: () => resolve('additional') },
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      );
    });
    if (!slot) return;

    const source = await new Promise<'camera' | 'library' | null>((resolve) => {
      Alert.alert(
        'Add photo',
        undefined,
        [
          { text: 'Take photo', onPress: () => resolve('camera') },
          { text: 'Choose from library', onPress: () => resolve('library') },
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      );
    });
    if (!source) return;

    if (source === 'camera') {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Camera access needed', 'Allow camera access in Settings.');
        return;
      }
    }
    // The library needs no grant: the system picker hands back only the chosen
    // photo (CUL-1840, App Review 5.1.1(iii)).

    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.9,
      exif: false,
    };
    const result = source === 'camera'
      ? await ImagePicker.launchCameraAsync(opts)
      : await ImagePicker.launchImageLibraryAsync(opts);

    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];

    setAddingPhoto(true);
    try {
      // Build the storage path. Canonical slots reuse a stable name so the
      // bucket doesn't accumulate dupes when the user replaces a shot;
      // additional slots get a unique index.
      const storagePath = slot === 'additional'
        ? `${row.id}/${row.photo_paths.length}-additional.jpg`
        : `${row.id}/${slot === 'front' ? 0 : slot === 'ingredients' ? 1 : 2}-${slot}.jpg`;

      const compressedUri = await compressForUpload(asset.uri, asset.width, asset.height);
      await uploadPhoto('nyx-food-photos', storagePath, compressedUri);

      // Replace the existing path for this slot if one already exists; else
      // append. CUL-2712: a compare-and-set on the list this page loaded, so a queued
      // capture photo that landed while the page was open is rebuilt into the write,
      // never dropped from the list.
      const written = await writeFoodPhotoList(
        row.id,
        row.photo_paths,
        (held) => foodPathsWithSlot(held, slot, storagePath),
      );
      // The reason only, never `written.message`: that is the server's text (CUL-3241).
      if (!written.ok) throw Object.assign(new Error('photo list not written'), { code: `photo_list_${written.reason}` });
      setRow({ ...row, photo_paths: written.paths });
      // CUL-2704: a photo still queued from an offline capture for this slot is older
      // than the one just chosen. Retire it unsent (marked, not deleted, so the sign-out
      // wipe still finds its file through the row). Best-effort: the drain also retires
      // it on its own once it reads the filled slot.
      if (slot !== 'additional') {
        try {
          await getDb().runAsync(
            'UPDATE food_photo_uploads SET synced = 1 WHERE food_item_id = ? AND slot = ?',
            [row.id, slot],
          );
        } catch (queueErr) {
          console.warn('[food-detail] queued photo not retired:', errorCode(queueErr));
        }
      }
    } catch (err) {
      console.error('[food-detail] add photo failed:', errorCode(err));
      Alert.alert('Could not add photo', 'Try again in a moment.');
    } finally {
      setAddingPhoto(false);
    }
  }

  // ── Re-run extraction ──
  //
  // CUL-769: the retry NEVER writes 'pending' to the server. It used to, so another
  // device would see the read in flight, and a call that never came back (offline, the
  // cap, the flag, a declined owner: the last three answer with a typed 200 and touch
  // nothing) left a CONFIRMED food at 'pending' for good: the Ingredients field became a
  // "Reading the label…" spinner, the retry vanished, and the stale-capture reaper was one
  // guard away from hard-deleting it with its trial and feeding links. The flip is local
  // now; the function writes the only statuses the server ever sees here ('completed', or
  // 'failed' from its catch), and the screen re-reads the row once the call answers, so
  // it ends on the server's truth whatever happened. A few seconds of "in flight" on a
  // second phone is what that costs.
  async function handleRetry() {
    if (!row) return;
    if (row.photo_paths.length === 0) {
      Alert.alert('Add a photo first', 'The AI needs at least one photo to extract from.');
      return;
    }
    // The door answers before anything is sent. Not now leaves the food as it was (the
    // owner can tap again); a no, given now or already on file, sends nothing and says
    // the label wasn't read, so the tap never reads as a read that ran.
    const answer = await consentDoor.ask();
    if (answer === 'not_now') return;
    if (answer === 'declined') {
      Alert.alert(RETRY_READING_OFF_NOTICE.title, RETRY_READING_OFF_NOTICE.body);
      return;
    }
    // A read that failed or stalled answers 'unreadable' (CUL-1933): nothing is sent,
    // since the server's gate is still held (CUL-552). The cached check is the second
    // lock this door had first (#1213): the retry loses nothing by waiting (the food
    // and its photos are saved), so it sends only on a yes this phone actually holds.
    const userId = useAuthStore.getState().user?.id ?? null;
    if (answer === 'unreadable' || !userId || cachedAiConsent(userId)?.granted !== true) {
      Alert.alert(RETRY_TRANSPORT_NOTICE.title, RETRY_TRANSPORT_NOTICE.body);
      return;
    }
    const before = rowRef.current;
    if (!before || before.photo_paths.length === 0) return;
    setRetrying(true);
    // Local only: the UI leaves the 'failed' state at once.
    setRow((cur) => (cur ? { ...cur, ai_extraction_status: 'pending', ai_extraction_error: null } : cur));

    let outcome: RetryOutcome;
    try {
      const { data, error } = await supabase.functions.invoke('extract-food-from-photo', {
        body: { food_item_id: before.id, photo_paths: before.photo_paths },
      });
      if (error) console.warn('[food-detail] extraction retry failed:', error.message);
      outcome = error ? { kind: 'transport_error' } : { kind: 'answered', gate: parseGateResponse(data) };
    } catch (err) {
      console.warn('[food-detail] extraction retry threw:', err);
      outcome = { kind: 'transport_error' };
    }

    await settleAfterRetry(before);
    setRetrying(false);
    const notice = retryNoticeOf(outcome, cachedAiConsent(userId));
    if (notice) Alert.alert(notice.title, notice.body);
  }

  // The row as the server holds it after a retry. If that read fails too, the status the
  // screen had before the tap comes back (the server's, since the retry wrote nothing), so
  // the local 'pending' never outlives the call that set it.
  async function settleAfterRetry(before: FoodRow) {
    try {
      const { data, error } = await supabase
        .from('food_items')
        .select(SELECT_COLS)
        .eq('id', before.id)
        .maybeSingle();
      if (error) throw error;
      if (data) {
        applyRow(data as unknown as FoodRowWithLink);
        return;
      }
    } catch (err) {
      console.warn('[food-detail] re-read after retry failed:', err);
    }
    setRow((cur) =>
      cur && cur.ai_extraction_status === 'pending'
        ? { ...cur, ai_extraction_status: before.ai_extraction_status, ai_extraction_error: before.ai_extraction_error }
        : cur,
    );
  }

  // ── Remove from library (archive) ─────────────────────────────────────────
  // B-005 PR 2: replaces the old destructive delete cascade. "Remove from
  // library" now ARCHIVES the food — a reversible flag flip (archiveFood) that
  // hides it from the picker/library while leaving every logged meal, diet trial,
  // and the vet report untouched (the load-bearing invariant: archive filters
  // picker/library reads only). Erasing a specific meal's history stays a
  // per-event Timeline action, as before.
  //
  // No confirmation dialog: the undo snackbar is the safety net (the Linear/Gmail
  // undo-over-confirm pattern), and nothing is destroyed, so a modal asking
  // "are you sure?" for a reversible tidy-up would be friction, not safety.
  async function handleArchive() {
    if (!row || removing) return;
    setRemoving(true);
    try {
      const result = await archiveFood({
        id: row.id,
        brand: row.brand,
        product_name: row.product_name,
        format: row.format,
      });
      // Refresh the (mounted-but-unfocused) Foods tab / picker so the tile drops
      // out, then dismiss this modal and arm Undo over the surface underneath.
      useFoodLibraryStore.getState().notifyChanged();
      const foodName = row.product_name.trim() || row.brand.trim() || 'this food';
      armUndo(result, foodName);
      router.back();
    } catch (err) {
      console.error('[food-detail] remove food failed:', errorCode(err));
      Alert.alert('Could not remove food', 'Something went wrong. Try again in a moment.');
      setRemoving(false);
    }
  }

  // FR-14's write. Identical contract to the §2.2 screen's: one insert with
  // `allowed_from` = today (never the trial's start — the add does not rewrite
  // history), the role inferred from the food's own type, and the hydration tick
  // bumped by `addTrialFood` so the fact row above replaces the action without a
  // manual reload. A failure keeps the sheet open and says so — a sheet that
  // closed over a failed insert would leave an owner believing a food is
  // permitted when the record says it is not, which is the one screen-vs-record
  // disagreement this whole track exists to prevent.
  async function handleAddToTrialList() {
    if (!row || trialSet.status !== 'ready' || !activePet || trialAddSaving) return;
    setTrialAddSaving(true);
    setTrialAddError(null);
    try {
      await addTrialFood({
        trialId: trialSet.trial.id,
        petId: activePet.id,
        // The SAVED row, not the in-progress form state: the membership this
        // writes has to key off the food as the record holds it, or an unsaved
        // brand edit would put a food on the list under a name nothing else uses.
        food: {
          id: row.id,
          brand: row.brand,
          product_name: row.product_name,
          food_type: row.food_type,
        },
      });
      setAddingToTrial(false);
    } catch (err) {
      console.error('[food-detail] add to trial list failed:', err);
      setTrialAddError(ADD_TRIAL_FOOD_ERROR);
    } finally {
      setTrialAddSaving(false);
    }
  }

  // Arm the undo snackbar. Factored out so an Undo that fails (network) can
  // re-arm itself, keeping the reversal retryable rather than stranding the food
  // as silently archived. Reads the stores via getState so the closure stays
  // valid after this modal unmounts (router.back). delayMs lets the dismissing
  // modal clear before the root overlay reveals (the momentStore pattern).
  function armUndo(result: ArchiveResult, foodName: string) {
    useSnackbarStore.getState().show(
      {
        // Reassure at the moment of removal that this is NOT the old destructive
        // delete — the pet's logged meals + reports survive (B-005 invariant). The
        // owner's live anxiety ("did I just erase weeks of diet-trial history?")
        // is answered here, not only in the Archived-section hint they'd have to
        // go find (pm-feature-review, B-005 PR 3).
        message: `Removed ${foodName} — your logged meals stay in your history`,
        actionLabel: 'Undo',
        onAction: async () => {
          try {
            await restoreFood(result);
            useFoodLibraryStore.getState().notifyChanged();
          } catch (err) {
            console.warn('[food-detail] restore failed:', errorCode(err));
            Alert.alert('Could not undo', 'Something went wrong. Try again in a moment.');
            armUndo(result, foodName);
          }
        },
      },
      { delayMs: 300 },
    );
  }

  // ── Render ──
  if (loadError) {
    return (
      <SafeAreaView style={styles.container}>
        <Header leading="back" title="Food" onLeadingPress={() => router.back()} />
        <View style={styles.centerMessage}>
          <ThemedText style={styles.errorText}>{loadError}</ThemedText>
        </View>
      </SafeAreaView>
    );
  }

  if (!row) {
    return (
      <SafeAreaView style={styles.container}>
        <Header leading="back" title="Food" onLeadingPress={() => router.back()} />
        <View style={styles.centerMessage}>
          <WhorlSpinner size="md" ground="day" />
        </View>
      </SafeAreaView>
    );
  }

  // Tier-2 standing note. Derived from the SAVED protein set (not the picker's
  // in-progress state) and suppressed entirely for the trial diet itself — that
  // food's own contamination is a trial-level standing fact that belongs on the
  // diet-trial card (B-417 C2), and foodContaminantFlag enforces it.
  const contaminantFlag = foodContaminantFlag(
    trialCtx,
    row.id,
    row.proteins ?? [],
    // The brand+product key closes rule 2's duplicate-capture hole: a
    // re-photographed bag of the trial diet has a different id but is the same
    // food, and must not carry an off-trial note against itself.
    foodIntakeKey(row.brand, row.product_name),
  );
  const standingFlag = contaminantFlag
    ? standingFlagCopy(contaminantFlag, activePet?.name ?? 'your pet')
    : null;

  // FR-13/FR-14. `trialMembershipLine` resolves through the one membership
  // predicate and returns null for a food that is not on the list — so the fact
  // row is ABSENT rather than negative (R1), and the add action takes its place
  // only while a trial is actually running. Both are null with no trial or an
  // unhydrated read, and `TrialMembershipRow` renders nothing at all then (R2).
  const petName = activePet?.name ?? 'your pet';
  const trialLine = trialMembershipLine(
    trialSet,
    { id: row.id, brand: row.brand, productName: row.product_name },
    petName,
  );
  const canAddToTrial = trialSet.status === 'ready' && trialLine === null;

  const isPending = row.ai_extraction_status === 'pending';
  const isFailed = row.ai_extraction_status === 'failed';
  const isCompleted = row.ai_extraction_status === 'completed';

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Header leading="back" title="Food" onLeadingPress={() => router.back()} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <PhotoCarousel
            photoPaths={row.photo_paths}
            onAddPhoto={addingPhoto ? undefined : handleAddPhoto}
          />
          {addingPhoto && (
            <View style={styles.photoUploadingRow}>
              <WhorlSpinner size="sm" ground="day" />
              <ThemedText style={styles.photoUploadingText}>Adding photo…</ThemedText>
            </View>
          )}
          {/* Links PR-08 (CUL-3189): the food's one link, under its photos (§2.2). The
              screen holds the gate; FoodLinkSection draws every piece of it. */}
          {linksOn && (
            <FoodLinkSection
              draft={foodLink.draft}
              onAdd={foodLink.add}
              onRemove={foodLink.remove}
              onUndo={foodLink.undo}
            />
          )}

          <View style={styles.body}>
            {/* CUL-651. The banner takes no error prop, so the stored string has
                nowhere to land — but the stored string is still what GATES it, and
                that is deliberate rather than left over.

                `ai_extraction_error` is non-null only when the Edge Function ran
                and genuinely failed (its catch block is the only writer). A NULL
                error on a 'failed' row means extraction never ran at all —
                `food-capture.tsx:631` upserts `'failed'` for the §4.3 cap, the
                feature flag being off, and a transport fault alike, and the
                function returns from all three without touching the row. So this
                condition is not belt-and-braces; it is the only thing on the
                client that separates "we tried and could not read it" from "we
                did not try".

                That mattered because the retry USED to be destructive on the rows
                it separates out: it wrote `'pending'` to the server, the cap and
                flag-off paths answered with a typed 200 that wrote nothing back, and
                the row stayed `'pending'`, its Ingredients field a spinner and the
                food one guard from the reaper. Since CUL-769 the retry writes nothing
                to the server and tells the owner what the gate said, so the button is
                safe; whether these rows should show it is still CUL-768's state model.

                This session widened the gate to `isFailed` alone — the silent-
                failure argument is real, and the spec forbids a silent extraction
                failure — and reverted it when the product review traced where the
                newly-shown button leads. Those rows do need a state, but it is the
                capture screen's calm care-first cap band, not a fault banner with
                a button that can destroy the record: withholding an affordance is
                cheap, a destructive one is not. That work needs the state model
                `'failed'` is currently collapsing three ways, and it is CUL-768.
                Do not re-widen this without it. */}
            {isFailed && row.ai_extraction_error && (
              <ExtractionFailedBanner onRetry={handleRetry} retrying={retrying || consentDoor.settling} />
            )}

            {/* B-616 FR-13/FR-14 (mock D) — the food's relationship to the
                running trial, stated first because it is the question an owner
                mid-trial opens this screen to answer. Kept well clear of the
                B-351 contaminant note further down: the two are independent and
                must never read as one verdict (FR-15/C2). */}
            <TrialMembershipRow
              line={trialLine}
              addLabel={addToTrialListLabel(petName)}
              onAdd={canAddToTrial ? () => { setTrialAddError(null); setAddingToTrial(true); } : null}
            />

            <SectionLabel label="Brand" />
            <TextInput
              style={styles.textInput}
              value={brand}
              onChangeText={setBrand}
              placeholder="e.g. Royal Canin"
              placeholderTextColor={theme.colorTextTertiary}
              autoCapitalize="words"
            />

            <SectionLabel label="Product name" />
            <TextInput
              style={styles.textInput}
              value={productName}
              onChangeText={setProductName}
              placeholder="e.g. Gastrointestinal Adult"
              placeholderTextColor={theme.colorTextTertiary}
              autoCapitalize="words"
            />

            <SectionLabel label="Format" />
            <ChipGroup
              options={FOOD_FORMATS}
              value={format}
              // allowDeselect={false} guarantees a non-null value at runtime; the guard
              // also narrows ChipGroup's (string | null) onChange to the string this setter wants.
              onChange={(v) => { if (v !== null) setFormat(v); }}
              allowDeselect={false}
              accessibilityLabel="Format"
              style={styles.formatRow}
            />

            <ProteinSetPicker
              ref={proteinPickerRef}
              main={primaryProtein}
              alsoContains={alsoContains}
              onChange={(next) => {
                proteinTouched.current = true;
                setPrimaryProtein(next.main);
                setAlsoContains(next.alsoContains);
              }}
            />
            {/* Tier-1 (D7): the chips above already SHOW the set, so the only thing
                left to disclose is whether it is the whole set — which is exactly
                what D10 says no surface may leave implied. Reads from `row` (the
                stored record), never from the in-progress picker state, so it
                describes what is saved rather than flickering mid-edit. */}
            <ProteinDisclosure
              input={{
                proteins: row.proteins ?? [],
                ingredientsNotes: row.ingredients_notes,
                extractionConfidence: row.ai_extraction_confidence,
              }}
            />
            {/* Tier-2 (D2/§8): the standing register of the same fact the completion
                card reports once. This is where a food flagged on its first log
                keeps saying so — which is what makes the one-heads-up-per-food rule
                affordable rather than a silent drop. */}
            {standingFlag && (
              <TrialContaminantNote title={standingFlag.title} body={standingFlag.body} />
            )}

            <SectionLabel label="Type" />
            <View style={styles.foodTypeRow}>
              {FOOD_TYPES.map((t) => (
                <FilterChip
                  key={t.value}
                  label={t.label}
                  active={foodType === t.value}
                  onPress={() => setFoodType(t.value)}
                  variant="filled"
                />
              ))}
            </View>

            <SectionLabel label="Ingredients" />
            {isPending ? (
              <View style={styles.pendingBox}>
                <WhorlSpinner size="sm" ground="day" />
                <ThemedText style={styles.pendingText}>Reading the label…</ThemedText>
              </View>
            ) : (
              <TextInput
                style={[styles.textInput, styles.ingredientsInput]}
                value={ingredients}
                onChangeText={setIngredients}
                placeholder="Full ingredients list, in order as printed"
                placeholderTextColor={theme.colorTextTertiary}
                multiline
                textAlignVertical="top"
              />
            )}

            <SectionLabel label="UPC barcode" />
            <TextInput
              style={styles.textInput}
              value={barcode}
              onChangeText={setBarcode}
              placeholder="Tap to add"
              placeholderTextColor={theme.colorTextTertiary}
              keyboardType="numeric"
              autoCapitalize="none"
              autoCorrect={false}
            />

            {/* B-040 R1 + multi-pet §3.4 — "Always available" standing fact.
                Set-once, lives in the food domain (never the pet page). Renders
                one toggle row per active pet in multi-pet households; the
                single toggle otherwise. */}
            <AlwaysAvailableCard foodItemId={row.id} />

            {/* Mixed meals §7.4 (CUL-2085): read-only, absent unless the food was mixed;
                each line lands on its newest bowl's day in History. */}
            <MixedBowlsSection
              state={mixState}
              onOpenDay={(dayKey) => router.push(historyDayHref(dayKey))}
              onRetry={() => setMixReadTick((t) => t + 1)}
            />

            {/* A "try again" affordance for completed extractions — useful when
                the AI got it wrong but the user wants to re-run rather than
                hand-edit everything. Hidden during pending to keep the UI calm. */}
            {isCompleted && (
              <TouchableOpacity
                style={styles.secondaryAction}
                onPress={handleRetry}
                disabled={retrying}
                hitSlop={8}
                testID="food-extraction-rerun"
                activeOpacity={0.7}
              >
                {retrying || consentDoor.settling
                  ? <WhorlSpinner size="sm" ground="day" />
                  : <ThemedText style={styles.secondaryActionText}>Re-run AI extraction</ThemedText>}
              </TouchableOpacity>
            )}

            {/* B-005 PR 2 — "Remove from library" ARCHIVES (reversible); it no
                longer erases meal history. Styled calm, not alarm-red: the action
                is undoable and destroys nothing. */}
            <TouchableOpacity
              style={styles.removeAction}
              onPress={handleArchive}
              disabled={removing}
              hitSlop={8}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Remove this food from your library"
            >
              {removing
                ? <WhorlSpinner size="sm" ground="day" />
                : <ThemedText style={styles.removeActionText}>Remove from library</ThemedText>}
            </TouchableOpacity>
          </View>
        </ScrollView>

        <View style={styles.bottomAction}>
          <TouchableOpacity
            style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={saving}
            activeOpacity={0.85}
          >
            {saving
              ? <WhorlSpinner size="sm" tint="#fff" />
              : <ThemedText style={styles.saveBtnText}>Save</ThemedText>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* §2.3's confirm sheet, reused verbatim from PR 2 rather than a second
          sheet — the three facts it states (and above all "Earlier feedings —
          Keep the reading they already have") are the disclosure that makes the
          dated write honest, and they must be identical from both entry points. */}
      {addingToTrial && trialSet.status === 'ready' && (
        <AddTrialFoodSheet
          model={buildAddTrialFoodSheet(
            petName,
            foodLabel({ brand: row.brand, product_name: row.product_name }),
            trialSet.trial,
          )}
          saving={trialAddSaving}
          error={trialAddError}
          onConfirm={handleAddToTrialList}
          onCancel={() => {
            if (trialAddSaving) return;
            setTrialAddError(null);
            setAddingToTrial(false);
          }}
        />
      )}

      <AiConsentSheet {...consentDoor.sheetProps} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colorSurface,
  },
  scroll: {
    paddingBottom: theme.space3,
  },
  body: {
    padding: theme.space3,
    gap: theme.space2,
  },
  centerMessage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space3,
  },
  errorText: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
    textAlign: 'center',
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
    minHeight: 48,
    paddingVertical: theme.space1,
  },
  ingredientsInput: {
    minHeight: 120,
    paddingTop: theme.space2,
  },
  formatRow: {
    marginBottom: theme.space1,
  },
  foodTypeRow: {
    flexDirection: 'row',
    gap: theme.space1,
    marginBottom: theme.space1,
  },
  pendingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    padding: theme.space2,
    minHeight: 48,
  },
  pendingText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  secondaryAction: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.space2,
    minHeight: 44,
  },
  secondaryActionText: {
    fontSize: theme.textMD,
    color: colorRoles.action.onLight,
  },
  removeAction: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.space2,
    marginTop: theme.space1,
    minHeight: 44,
  },
  removeActionText: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
  },
  photoUploadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space1,
    paddingVertical: theme.space1,
    backgroundColor: theme.colorNeutralLight,
  },
  photoUploadingText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  bottomAction: {
    borderTopWidth: 1,
    borderTopColor: theme.colorBorder,
    padding: theme.space2,
  },
  saveBtn: {
    backgroundColor: theme.colorNeutralDark,
    borderRadius: theme.radiusMedium,
    paddingVertical: theme.space2,
    alignItems: 'center',
    minHeight: 52,
    justifyContent: 'center',
  },
  saveBtnDisabled: {
    opacity: 0.6,
  },
  saveBtnText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: '#fff',
  },
});
