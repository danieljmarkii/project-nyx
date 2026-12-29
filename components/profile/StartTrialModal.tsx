// Start a diet trial — B-417 PR 3 (spec §4.1; mock screens A–D, design-locked at
// round 4).
//
// THE FIELD TEST, and it governs every layout choice below: the sheet asks only
// what an owner can answer standing in a clinic car park holding a bag of food.
// `AddMedicationModal` is the right LOCATION precedent (D5 — the Pet tab card is
// where an owner already tells Culprit standing facts) and the WRONG shape one: it
// is 566 lines collecting eight fields. Three fields render here — the third
// added by R3, and it is PREFILLED rather than asked, so the default path still
// answers two questions. Everything else sits behind one disclosure, and every
// one of those is optional.
//
// R3 (PM, 2026-07-27): the start date is on the primary screen because its
// SEMANTIC is the thing most easily got wrong — "day 1 is the first day the
// animal has had ONLY the trial-approved foods" — and a definition behind a
// disclosure is a definition most owners never read. It costs a glance, not a
// decision.
//
// The acceptance criterion is a wall-clock number, not a taste judgement: the
// default path — trial food + indication, "More options" never opened — completes
// in under 15 seconds on a physical device, timed. Read cost is inside that
// budget; a required third answer would not be.
//
// FOUR SCREENS, one component:
//   'blocked' — a trial is already running (D). One active trial per pet is a
//               DATABASE constraint now, so this is a gate, not a nudge.
//   'form'    — A, plus B when the disclosure is open.
//   'picker'  — the multi-select food picker, for the trial diet or the extras.
//   'done'    — C, the two LOCKED teaching lines. Shown once.
import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Modal, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react-native';
import { colorRoles, theme } from '../../constants/theme';
import { TRIAL_VET_CUE } from '../../constants/eventNoteCue';
import { Divider } from '../ui/Divider';
import { ChipGroup } from '../ui/ChipGroup';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ThemedText } from '../ui/ThemedText';
import { WhorlSpinner } from '../brand/WhorlSpinner';
import { FoodPicker } from '../log/FoodPicker';
import { TrialProteinPicker } from './TrialProteinPicker';
import { TrialProteinMismatchNote } from './TrialProteinMismatchNote';
import { PickerFood } from '../../lib/db';
import { localDayIndexOf, toLocalDayKey } from '../../lib/utils';
import type { NewRecordVisitLink } from '../../lib/vetVisitLink';
import { trialTargetProtein, trialFoodProteinMismatches } from '../../lib/trialProtein';
import { proteinSourceBase } from '../../lib/proteinRelation';
import {
  INITIAL_TRIAL_PROTEIN_CHOICE, effectiveTrialProteinKey, mismatchHeadsUp,
  titleProtein, trialProteinToStore,
  TRIAL_PROTEIN_ROW_LABEL, TRIAL_PROTEIN_SUBLINE_CHOSEN, TRIAL_PROTEIN_SUBLINE_DERIVED,
  TRIAL_PROTEIN_SUBLINE_EMPTY, TRIAL_PROTEIN_VALUE_HYDROLYZED, TRIAL_PROTEIN_VALUE_UNSET,
  type TrialProteinChoice,
} from '../../lib/trialProteinPicker';
import {
  ALLOWED_SET_HELPER, INDICATION_OPTIONS, START_DATE_LABEL, TRIAL_DIET_HELPER,
  TRIAL_RECORD_DISCLOSURE, canStartTrial, defaultDurationDays, durationHelperLine,
  endActiveTrial, foodLabel, formatTrialEndDate, getActiveTrialForPet,
  getFoodPrimaryProteins,
  permittedRoleForFood, permittedRoleLabel, secondTrialIntro, startDateHelper,
  startDietTrial, startSheetIntro, stopReasonOptions, describeActiveTrial,
  trialEndDayKey, trialSetupLines, TrialEndRefused, trialEndRefusedNotice,
  type ActiveTrialSummary, type TrialFoodSelection, type TrialIndication,
} from '../../lib/dietTrialSetup';
import { useSheetAnimationType } from '../motion/sheetMotion';

interface Props {
  visible: boolean;
  petId: string;
  petName: string;
  species: string | null;
  /** Dismiss. The form's values are deliberately NOT reset here — see `reset`. */
  onClose: () => void;
  /** A trial now exists — the card reloads. Carries the new trial's id (CUL-901):
   *  `startDietTrial` has always returned it and this host discarded it, which VV-4
   *  cannot do — the after-visit screen has to name what it just linked.
   *  `visitLink` is what the writer did with `vetVisitId` (CUL-3053): null when none was
   *  passed; `linked: false` when D3 refused it and the trial saved on its own, which the
   *  host says (it owns the visit's day formatting). */
  onStarted: (trialId: string, visitLink: NewRecordVisitLink | null) => void;
  /** The owner wants to capture a food that isn't in the library yet. The host
   *  dismisses this sheet, routes to `/food-capture`, AND re-opens it when the
   *  tab regains focus (B-535) — the form's state survives because this
   *  component stays mounted, so the re-open resumes where they left off with
   *  the new food available in the picker. Preserving the form without the
   *  re-open was the pre-ship review's BROKEN-class finding: food-capture ends
   *  in `router.dismissAll()`, so the owner landed back on the tab modal-less
   *  and concluded the trial saved. */
  onAddFood: () => void;
  /** Screen C's quiet action. */
  onLogFirstMeal: () => void;
  /** CUL-902 (VV-4) — PROVENANCE: the visit this trial was prescribed at, when the
   *  after-visit screen is the host. Absent on the Pet-tab path. It rides
   *  `startDietTrial`'s own transaction (spec §5.1) and is refused on the device if
   *  it is not this pet's (CUL-945). A link says where a trial CAME FROM; the trial's
   *  start date, coverage and target stay its own (CUL-746, TG-5). */
  vetVisitId?: string | null;
}

type Step = 'loading' | 'blocked' | 'form' | 'picker' | 'protein-picker' | 'done';
type PickerTarget = 'primary' | 'permitted';

function toSelection(food: PickerFood): TrialFoodSelection {
  return {
    id: food.id,
    brand: food.brand,
    product_name: food.product_name,
    food_type: food.food_type,
  };
}

export function StartTrialModal({
  visible, petId, petName, species, onClose, onStarted, onAddFood, onLogFirstMeal,
  vetVisitId,
}: Props) {
  const sheetAnimation = useSheetAnimationType();
  const [step, setStep] = useState<Step>('loading');
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>('primary');

  const [primaryFoods, setPrimaryFoods] = useState<TrialFoodSelection[]>([]);
  const [permittedFoods, setPermittedFoods] = useState<TrialFoodSelection[]>([]);
  const [indication, setIndication] = useState<TrialIndication | null>(null);
  const [duration, setDuration] = useState('');
  // Whether the owner has typed a duration of their own. Until they have, the
  // indication chip OWNS the number (that is what "sets and shows the default"
  // means); the moment they edit it, their value is theirs and a later chip tap
  // must not silently overwrite it.
  const [durationTouched, setDurationTouched] = useState(false);
  const [startedAt, setStartedAt] = useState<Date>(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [vetName, setVetName] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // ── Trial protein (B-704 §7.1) ────────────────────────────────────────────
  // The owner's choice (default: derivation stands — the untouched golden path),
  // the picker's open state, and a per-food cache of the picked foods' OWN main
  // proteins (the derivation + mismatch source, read from the local cache).
  const [proteinChoice, setProteinChoice] = useState<TrialProteinChoice>(INITIAL_TRIAL_PROTEIN_CHOICE);
  const [foodProteins, setFoodProteins] = useState<Record<string, string | null>>({});

  const [existing, setExisting] = useState<ActiveTrialSummary | null>(null);
  const [stopReason, setStopReason] = useState<string | null>(null);
  // The end the owner has AGREED to but that has not been committed — see
  // handleEndAndContinue. Cleared by reset(), so cancelling out of the sheet
  // discards it and the running trial is untouched.
  const [pendingEnd, setPendingEnd] = useState<{ trialId: string; reason: string } | null>(null);

  const [startedSummary, setStartedSummary] =
    useState<{ food: string; endDate: string | null; dayCounter: number } | null>(null);

  const reset = useCallback(() => {
    setPrimaryFoods([]);
    setPermittedFoods([]);
    setIndication(null);
    setDuration('');
    setDurationTouched(false);
    setStartedAt(new Date());
    setShowDatePicker(false);
    setVetName('');
    setMoreOpen(false);
    setStopReason(null);
    setPendingEnd(null);
    setStartedSummary(null);
    setProteinChoice(INITIAL_TRIAL_PROTEIN_CHOICE);
    setFoodProteins({});
  }, []);

  // Re-check on every open, against the LOCAL MIRROR — never the network. One
  // active trial per pet became a UNIQUE partial index in migration 040, so a
  // second start is refused by the database; catching it here is what turns a
  // terminal 23505 on a later sync cycle into an ordered choice the owner makes
  // now, while the modal still exists to ask them.
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setStep('loading');
    getActiveTrialForPet(petId)
      .then((trial) => {
        if (cancelled) return;
        setExisting(trial);
        setStep(trial ? 'blocked' : 'form');
      })
      .catch((err) => {
        // Never block the owner on a failed read: a false "no trial" costs a
        // refused write they can retry, a false "already running" costs them the
        // feature entirely.
        console.warn('[StartTrialModal] active-trial check failed:', err);
        if (!cancelled) { setExisting(null); setStep('form'); }
      });
    return () => { cancelled = true; };
  }, [visible, petId]);

  // The picked foods' OWN main proteins, read from the local cache — the source the
  // "Trial protein" row derives from and the day-0 mismatch reads. Fetched here (not
  // carried on PickerFood) because the picker grid is a moment-of-event surface that
  // deliberately shows no protein line (Principle 1); widening PickerFood would carry
  // protein to a surface that must not render it. A lookup failure degrades to no
  // derivation (the row's empty state), never a guess.
  useEffect(() => {
    const ids = primaryFoods.map((f) => f.id);
    if (ids.length === 0) return;
    let cancelled = false;
    getFoodPrimaryProteins(ids)
      .then((map) => { if (!cancelled) setFoodProteins((prev) => ({ ...prev, ...map })); })
      .catch((err) => console.warn('[StartTrialModal] protein lookup failed:', err));
    return () => { cancelled = true; };
  }, [primaryFoods]);

  // The indication chip sets AND SHOWS the duration default without becoming a
  // third field (§4.1). P-1 provisional, pending Dr. Chen — see the lookup table.
  function pickIndication(next: string | null) {
    const value = (next as TrialIndication | null) ?? null;
    setIndication(value);
    if (value && !durationTouched) setDuration(String(defaultDurationDays(species, value)));
  }

  const targetDays = (() => {
    const parsed = parseInt(duration, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    return indication ? defaultDurationDays(species, indication) : 0;
  })();

  const startDayKey = toLocalDayKey(startedAt);
  const endDayKey = targetDays > 0 ? trialEndDayKey(startDayKey, targetDays) : null;
  // ONE date format on the sheet (B-565): the start date reads "28 July", matching
  // the derived end date, rather than "July 28, 2026" two fields apart. `startDayKey`
  // always parses back, so the fallback is unreachable and only satisfies the
  // `string | null` return type.
  const startDateDisplay = formatTrialEndDate(startDayKey) ?? startDayKey;
  const canStart = canStartTrial({ primaryFoods, indication });

  // ── Trial protein: derive, resolve, detect the mismatch (B-704 §6/§7.1) ─────
  // ONE derivation, through the shared predicate (§4 — never resolveTargetProtein
  // directly). The row PREFILLS from this; the picker highlights the same value.
  const derived = trialTargetProtein(
    { target_protein: null },
    primaryFoods.map((f) => ({ primaryProtein: foodProteins[f.id] ?? null })),
  );
  // A source-less process word ('hydrolyzed protein') is what the derived arm returns
  // for a hydrolyzed diet — it stays plain `canonicalizeProtein` for report
  // behavior-neutrality (B-705 unifies it under PR 5's cold-read gate). It is NOT a
  // nameable trial protein: the food list IS the trial (mock frame E). So the setup
  // surface treats it as "nothing derived" — the row shows the empty optional state,
  // and (via the same gate) the picker offers no such option and the mismatch stays
  // silent. One source gate, three surfaces.
  const derivedKey =
    derived.protein != null && proteinSourceBase(derived.protein) != null ? derived.protein : null;
  // The key the ROW shows and the mismatch reads. A `derived` choice resolves to
  // the (source-gated) derivation; an owner pick to their key; the two escape hatches
  // to null (no target named → the mismatch goes silent, TG-2).
  const effectiveProteinKey = effectiveTrialProteinKey(proteinChoice, derivedKey);
  // The day-0 catch, anchored by food id so each heads-up sits under its own row.
  const mismatchByFoodId = new Map(
    trialFoodProteinMismatches(
      effectiveProteinKey,
      primaryFoods.map((f) => ({
        foodItemId: f.id,
        foodLabel: foodLabel(f),
        primaryProtein: foodProteins[f.id] ?? null,
      })),
    ).map((m) => [m.foodItemId, m] as const),
  );

  // What the row renders — value + sub-line + whether the value is the dimmed
  // "Not set" register (E1: the row always renders, empty-but-optional when nothing
  // is named). Never a bare "Not set" for a chosen escape hatch: "No single protein"
  // is its own value, and "Not sure" reads as the honest empty set-prompt.
  const proteinRow = (() => {
    switch (proteinChoice.kind) {
      case 'protein':
        return { value: titleProtein(effectiveProteinKey ?? ''), sub: TRIAL_PROTEIN_SUBLINE_CHOSEN, dim: false };
      case 'hydrolyzed':
        return { value: TRIAL_PROTEIN_VALUE_HYDROLYZED, sub: TRIAL_PROTEIN_SUBLINE_CHOSEN, dim: false };
      case 'unset':
        return { value: TRIAL_PROTEIN_VALUE_UNSET, sub: TRIAL_PROTEIN_SUBLINE_EMPTY, dim: true };
      case 'derived':
        return derivedKey != null
          ? { value: titleProtein(derivedKey), sub: TRIAL_PROTEIN_SUBLINE_DERIVED, dim: false }
          : { value: TRIAL_PROTEIN_VALUE_UNSET, sub: TRIAL_PROTEIN_SUBLINE_EMPTY, dim: true };
    }
  })();

  function toggleFood(food: PickerFood) {
    const selection = toSelection(food);
    const setter = pickerTarget === 'primary' ? setPrimaryFoods : setPermittedFoods;
    setter((current) =>
      current.some((f) => f.id === food.id)
        ? current.filter((f) => f.id !== food.id)
        : [...current, selection],
    );
  }

  function removeFood(target: PickerTarget, id: string) {
    const setter = target === 'primary' ? setPrimaryFoods : setPermittedFoods;
    setter((current) => current.filter((f) => f.id !== id));
  }

  function openPicker(target: PickerTarget) {
    setPickerTarget(target);
    setStep('picker');
  }

  // NOTHING IS COMMITTED HERE. The end of the running trial is held until the new
  // one is actually being started (handleStart), because ending is destructive and
  // this app has no un-end path: committing on this button and then letting the
  // owner hit Cancel — or take a phone call, or have the app killed — would leave
  // an eight-week trial `abandoned` with a `stopped_reason`, unrecoverable, in
  // exchange for a decision they did not finish making. It also silently re-anchors
  // the vet report (scope-cascade rung 2 stops keying on the trial window and the
  // leading question flips off `diet_trial_working`).
  function handleEndAndContinue() {
    if (!existing || !stopReason) return;
    setPendingEnd({ trialId: existing.id, reason: stopReason });
    setStep('form');
  }

  async function handleStart() {
    if (!canStart || !indication) return;
    setSaving(true);
    try {
      // ORDERED, and now atomic from the owner's point of view: the old trial ends
      // only on the same action that creates the new one. The wire ordering is a
      // separate problem, owned by syncPendingDietTrials' gated two-pass push.
      if (pendingEnd) {
        try {
          await endActiveTrial(pendingEnd);
        } catch (e) {
          if (!(e instanceof TrialEndRefused)) throw e;
          // CUL-2012 — the owner's reason is not written over the first ending, but
          // it is never dropped without a word either: a reason the record does not
          // hold is said once, whichever way the slot check below goes.
          const notice = trialEndRefusedNotice({
            refusal: e, ownerReason: pendingEnd.reason, petName,
          });
          if (notice) Alert.alert(notice.title, notice.body);
          // CUL-1329 — the trial this sheet offered to end was already ended (on
          // another device, or the other host) while the form was open. That first
          // ending is the record and is left alone; the owner's reason here is
          // dropped rather than written over it. What the refusal does NOT settle is
          // whether the slot is free: the other device may have started a trial of
          // its own. So ask the record again, exactly as the sheet did on open —
          // starting on top of another running trial is the terminal 23505 the
          // pre-flight exists to prevent.
          const running = await getActiveTrialForPet(petId);
          if (running) {
            setPendingEnd(null);
            setStopReason(null);
            setExisting(running);
            setStep('blocked');
            return;
          }
          // Nothing is running: the owner asked for the old trial to end and a new
          // one to start, and the first half is already true. Carry on.
        }
        setPendingEnd(null);
        setExisting(null);
      }
      const { id: trialId, visitLink } = await startDietTrial({
        petId,
        vetVisitId,
        primaryFoods,
        permittedFoods,
        indication,
        targetDurationDays: targetDays,
        startedAt: startDayKey,
        vetName: vetName.trim() || null,
        // Null on the untouched golden path (derivation stands, read re-derives) and
        // on both escape hatches; the owner's canonical key on an explicit pick (§5).
        targetProtein: trialProteinToStore(proteinChoice),
      });
      setStartedSummary({
        food: foodLabel(primaryFoods[0]),
        endDate: endDayKey ? formatTrialEndDate(endDayKey) : null,
        // Day 1 IS the start day (the inclusive convention every trial surface
        // uses), so a trial started today is day 1 and a back-dated one is not.
        dayCounter: Math.max(
          1,
          (localDayIndexOf(toLocalDayKey(new Date())) ?? 0) -
            (localDayIndexOf(startDayKey) ?? 0) + 1,
        ),
      });
      setStep('done');
      onStarted(trialId, visitLink);
    } catch (e) {
      console.error('[StartTrialModal] start trial failed:', e);
      // Covers the end too: if endActiveTrial threw, startDietTrial was never
      // reached and the running trial is still running. Nothing partial lands.
      Alert.alert('Could not start the trial', 'Something went wrong. Try again.');
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    reset();
    onClose();
  }

  function handleDone() {
    reset();
    onClose();
  }

  // The picker reports a tap; the host applies it and returns to the form (setup is
  // first-set, so there is no correction-confirm — that is PR 4's mid-trial CHANGE
  // case). Mounted as a STEP that replaces the form, matching the FoodPicker
  // sub-screen's proven pattern rather than nesting a sheet inside a sheet — the
  // component itself is a self-contained Modal, so PR 4 can still mount it standalone.
  function handleProteinSelect(choice: TrialProteinChoice) {
    setProteinChoice(choice);
    setStep('form');
  }

  // ── Picker sub-screen ─────────────────────────────────────────────────────
  if (step === 'picker') {
    const selected = pickerTarget === 'primary' ? primaryFoods : permittedFoods;
    return (
      <Modal visible={visible} animationType={sheetAnimation} presentationStyle="pageSheet" onRequestClose={onClose}>
        <SafeAreaView style={styles.container}>
          <View style={styles.header}>
            <TouchableOpacity onPress={() => setStep('form')} hitSlop={8}>
              <ThemedText style={styles.cancelText}>Back</ThemedText>
            </TouchableOpacity>
            <ThemedText style={styles.headerTitle}>
              {pickerTarget === 'primary' ? 'Trial diet' : 'Also allowed'}
            </ThemedText>
            <TouchableOpacity onPress={() => setStep('form')} hitSlop={8}>
              <ThemedText style={styles.saveText}>
                {selected.length > 0 ? `Done (${selected.length})` : 'Done'}
              </ThemedText>
            </TouchableOpacity>
          </View>
          <FoodPicker
            petId={petId}
            petName={petName}
            selectedFoodIds={selected.map((f) => f.id)}
            onPickFood={toggleFood}
            // The trial food is usually a bag the owner was handed ten minutes
            // ago, so "not in the library yet" is the COMMON case here, not the
            // edge one. The host dismisses this sheet, routes to the capture
            // flow, and re-opens it on return (B-535); the form's values survive
            // because this component stays mounted, and the re-open lands on the
            // form step (the visible-effect re-runs), with the new food in the
            // picker one tap away.
            onAddNew={onAddFood}
          />
        </SafeAreaView>
      </Modal>
    );
  }

  // ── Trial protein picker sub-screen (§7.2) ────────────────────────────────
  // The shared picker, mounted as a step that replaces the form (the FoodPicker
  // pattern), so no sheet is nested inside a sheet. The component is a standalone
  // Modal, so PR 4 mounts the same one on the allowed-set screen.
  if (step === 'protein-picker') {
    return (
      <TrialProteinPicker
        visible={visible}
        petName={petName}
        choice={proteinChoice}
        derivedKey={derivedKey}
        derivedFoods={primaryFoods.map((f) => ({
          foodLabel: foodLabel(f),
          primaryProtein: foodProteins[f.id] ?? null,
        }))}
        onSelect={handleProteinSelect}
        onClose={() => setStep('form')}
      />
    );
  }

  // ── Screen D — a trial is already running ─────────────────────────────────
  if (step === 'blocked' && existing) {
    const { complete } = describeActiveTrial(existing);
    const reasons = stopReasonOptions(petName, complete);
    return (
      <Modal visible={visible} animationType={sheetAnimation} presentationStyle="pageSheet" onRequestClose={onClose}>
        <SafeAreaView style={styles.container}>
          <View style={styles.header}>
            <TouchableOpacity onPress={handleCancel} hitSlop={8}>
              <ThemedText style={styles.cancelText}>Cancel</ThemedText>
            </TouchableOpacity>
            <ThemedText style={styles.headerTitle}>Diet trial</ThemedText>
            <View style={styles.headerSpacer} />
          </View>
          <ScrollView contentContainerStyle={styles.form}>
            <ThemedText style={styles.sheetTitle}>{petName} already has a trial running</ThemedText>
            <ThemedText style={styles.sheetSub}>{secondTrialIntro(petName, existing)}</ThemedText>
            <Divider style={styles.blockDivider} />
            {/* The options are DAY-DEPENDENT. At day 23 of 56 the trial cannot
                have run its course, so "It ran its course" is absent — offering it
                would write `completed` over an abandoned trial and destroy the
                `stopped_reason` a vet prescribes differently from. */}
            <ThemedText style={styles.reasonPrompt}>
              {complete
                ? 'How did this one end?'
                : `${describeActiveTrial(existing).dayLine}, so this one is ending early. Which was it?`}
            </ThemedText>
            {reasons.map((r) => (
              <TouchableOpacity
                key={r.value}
                style={styles.reasonRow}
                onPress={() => setStopReason(r.value)}
                activeOpacity={0.7}
                accessibilityRole="radio"
                accessibilityState={{ checked: stopReason === r.value }}
                hitSlop={4}
              >
                <View style={[styles.radio, stopReason === r.value && styles.radioOn]} />
                <ThemedText style={styles.reasonLabel}>{r.label}</ThemedText>
              </TouchableOpacity>
            ))}
            {/* ORDERED, not simultaneous (§3.3): the running trial is ended first
                and only then does the form open. The wire order is enforced
                separately — `syncPendingDietTrials` pushes ending trials before
                starting ones, or the UNIQUE active index rejects the new row. */}
            <PrimaryButton
              label="End this one and start the new one"
              onPress={handleEndAndContinue}
              disabled={!stopReason}
              style={styles.primaryAction}
            />
            <TouchableOpacity onPress={handleCancel} style={styles.quietAction} hitSlop={8}>
              <ThemedText style={styles.quietActionText}>Keep the current trial</ThemedText>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    );
  }

  // ── Screen C — the teaching moment, once ──────────────────────────────────
  if (step === 'done' && startedSummary) {
    const [everyoneLine, oralRouteLine] = trialSetupLines(petName);
    return (
      <Modal visible={visible} animationType={sheetAnimation} presentationStyle="pageSheet" onRequestClose={handleDone}>
        <SafeAreaView style={styles.container}>
          <View style={styles.header}>
            <View style={styles.headerSpacer} />
            <ThemedText style={styles.headerTitle}>Diet trial</ThemedText>
            <View style={styles.headerSpacer} />
          </View>
          <ScrollView contentContainerStyle={styles.form}>
            {/* R3 MADE BACK-DATING THE ENCOURAGED PATH, and this sheet was still
                written for the only path that existed before it. The clinic
                hand-off — set day 1 to the day the vet started them — ended on
                "Mochi is on day 1" with the card behind it already reading
                "Day 11 of 56": the sheet and the card disagreeing inside one tap,
                on the flow R3 exists to make normal. */}
            <ThemedText style={styles.sheetTitle}>
              {petName} is on day {startedSummary?.dayCounter ?? 1}
            </ThemedText>
            <ThemedText style={styles.sheetSub}>
              {startedSummary.food}
              {startedSummary.endDate ? `, through ${startedSummary.endDate}` : ''}. Two things
              worth knowing{(startedSummary?.dayCounter ?? 1) > 1 ? '' : ' before day 1'}.
            </ThemedText>
            <Divider style={styles.blockDivider} />
            {/* Both lines are LOCKED in §4.1. Setup, not a log moment — Principle 1
                (zero decisions at moment of event) is untouched, because none of
                this is asked while anything is happening to the pet. */}
            <ThemedText style={styles.teachLine}>{everyoneLine}</ThemedText>
            <Divider style={styles.blockDivider} />
            <ThemedText style={styles.teachLine}>{oralRouteLine}</ThemedText>
            <PrimaryButton label="Got it" onPress={handleDone} style={styles.primaryAction} />
            <TouchableOpacity
              onPress={() => { reset(); onLogFirstMeal(); }}
              style={styles.quietAction}
              hitSlop={8}
            >
              {/* "first meal" only holds on a same-day start; R3 made back-dating
                  the encouraged path, so a day-11 trial's first meal was days ago. */}
              <ThemedText style={styles.quietActionText}>
                {(startedSummary?.dayCounter ?? 1) > 1
                  ? `Log a meal for ${petName}`
                  : `Log ${petName}’s first meal`}
              </ThemedText>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    );
  }

  // ── Screens A + B — the form ──────────────────────────────────────────────
  return (
    <Modal visible={visible} animationType={sheetAnimation} presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={handleCancel} hitSlop={8}>
            <ThemedText style={styles.cancelText}>Cancel</ThemedText>
          </TouchableOpacity>
          <ThemedText style={styles.headerTitle}>Start a diet trial</ThemedText>
          <View style={styles.headerSpacer} />
        </View>

        {step === 'loading' ? (
          <WhorlSpinner size="md" ground="day" style={styles.loader} />
        ) : (
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
              <ThemedText style={styles.sheetSub}>{startSheetIntro(petName)}</ThemedText>

              {/* ── Trial diet — MULTIPLE foods (§4.1) ───────────────────────
                  A real trial is often a wet and a dry of the same diet, or two
                  forms the vet named together. N rows at role='primary_diet';
                  the FIRST also lands on the legacy `diet_trials.food_item_id`
                  so the seven shipped readers keep rendering a name. */}
              <ThemedText style={styles.label}>Trial diet</ThemedText>
              {primaryFoods.map((f) => {
                const mismatch = mismatchByFoodId.get(f.id);
                // The heads-up renders INLINE, immediately below its own food row
                // (§6.1 / §6.6): it shares a viewport with the bag it names, on the
                // smallest device, without a scroll or a disclosure. `effectiveProteinKey`
                // is non-null whenever a mismatch exists (the predicate returns [] for a
                // null target), so the copy always has a target to name.
                const headsUp =
                  mismatch && effectiveProteinKey != null
                    ? mismatchHeadsUp({
                        foodLabel: mismatch.foodLabel,
                        foodProtein: mismatch.foodProtein,
                        petName,
                        targetProtein: effectiveProteinKey,
                      })
                    : null;
                return (
                  <Fragment key={f.id}>
                    <FoodRow
                      title={foodLabel(f)}
                      onPress={() => openPicker('primary')}
                      onRemove={() => removeFood('primary', f.id)}
                    />
                    {headsUp ? (
                      <TrialProteinMismatchNote fact={headsUp.fact} advice={headsUp.advice} />
                    ) : null}
                  </Fragment>
                );
              })}
              <AddRow
                label={primaryFoods.length === 0 ? 'Choose the trial diet' : 'Add another trial food'}
                onPress={() => openPicker('primary')}
              />
              <ThemedText style={styles.help}>{TRIAL_DIET_HELPER}</ThemedText>

              {/* ── Trial protein — a derived CONFIRMATION, not a question (§7.1) ──
                  Always rendered (TP-1 ruled E1): pre-filled from the picked foods
                  when derivation yields one, an empty-but-optional set-prompt when
                  it doesn't. A glance, not a decision — the golden path stays two
                  answers. Tapping opens the shared picker. */}
              {primaryFoods.length > 0 ? (
                <TrialProteinRow
                  value={proteinRow.value}
                  sub={proteinRow.sub}
                  dim={proteinRow.dim}
                  onPress={() => setStep('protein-picker')}
                />
              ) : null}

              {/* ── What's it for ───────────────────────────────────────────
                  Three short always-visible options on a hot path → visible
                  chips through the wrapping ChipGroup, per the filter-UX pattern
                  language (never a hidden-overflow h-scroll row, B-146). */}
              <ThemedText style={styles.label}>What’s it for</ThemedText>
              <ChipGroup
                options={INDICATION_OPTIONS}
                value={indication}
                onChange={pickIndication}
                allowDeselect={false}
                accessibilityLabel="What the trial is for"
              />
              {/* The duration/end-date line used to render here, under the chips —
                  but it names the end date the START DATE determines, so a
                  back-date changed a sentence scrolled off the top. It moved below
                  the start-date field it describes (B-565). */}

              {/* ── First day — the start-date field (R3, mock round 5) ──────
                  PROMOTED FROM "More options", and the promotion is a clinical
                  fix rather than a layout preference. Day 1 is the first day of
                  EXCLUSIVE feeding, after the ≥1-week transition — a definition
                  the owner cannot apply if the field it governs is behind a
                  disclosure they never open. The car-park owner starts the
                  countdown on the day the vet handed over the bag, so the whole
                  transition week lands inside the window and ~14 vet-INSTRUCTED
                  feedings of the old food enter the record as the owner's slips.
                  Back-dating is the affordance that keeps them out.

                  Still not a third DECISION: it is prefilled Today, so the
                  default path stays "read it and carry on" and Jordan's
                  under-15-seconds constraint holds. */}
              <ThemedText style={styles.label}>{START_DATE_LABEL}</ThemedText>
              <TouchableOpacity
                style={styles.fieldBtn}
                onPress={() => setShowDatePicker((v) => !v)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${START_DATE_LABEL}: ${startDateDisplay}`}
              >
                <ThemedText style={styles.fieldBtnText}>{startDateDisplay}</ThemedText>
                <ThemedText style={styles.changeLabel}>{showDatePicker ? 'Done' : 'Change'}</ThemedText>
              </TouchableOpacity>
              {showDatePicker && (
                <DateTimePicker
                  value={startedAt}
                  mode="date"
                  display="spinner"
                  themeVariant="light"
                  accentColor={colorRoles.action.onLight}
                  maximumDate={new Date()}
                  onChange={(_e: unknown, date?: Date) => {
                    if (Platform.OS === 'android') setShowDatePicker(false);
                    if (date) setStartedAt(date);
                  }}
                />
              )}
              <ThemedText style={styles.help}>{startDateHelper(petName)}</ThemedText>
              {/* Moved here from under the indication chips (B-565): this line
                  names the end date the start date above it determines, so a
                  back-date now changes a sentence the owner can see. */}
              {indication ? (
                <ThemedText style={styles.help}>
                  {durationHelperLine(indication, targetDays, startDayKey, endDayKey)}
                </ThemedText>
              ) : null}

              {/* ── One disclosure. Three fields, none required. ────────────── */}
              <TouchableOpacity
                style={styles.disclosure}
                onPress={() => setMoreOpen((v) => !v)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityState={{ expanded: moreOpen }}
                hitSlop={8}
              >
                <ThemedText style={styles.disclosureText}>More options</ThemedText>
                {moreOpen
                  ? <ChevronUp size={18} color={theme.colorTextSecondary} />
                  : <ChevronDown size={18} color={theme.colorTextSecondary} />}
              </TouchableOpacity>

              {moreOpen && (
                <>
                  {/* Copy locked to PROVENANCE. Never "treats you'll still give"
                      — that phrasing turns the field into a self-granted loophole
                      that silently zeroes the exposure count. */}
                  <ThemedText style={styles.label}>Also allowed</ThemedText>
                  {permittedFoods.map((f) => (
                    <FoodRow
                      key={f.id}
                      title={foodLabel(f)}
                      // The role is INFERRED from the library's own food_type and
                      // shown back here, so the owner can see what was assumed.
                      subtitle={permittedRoleLabel(permittedRoleForFood(f.food_type))}
                      onPress={() => openPicker('permitted')}
                      onRemove={() => removeFood('permitted', f.id)}
                    />
                  ))}
                  <AddRow
                    label={permittedFoods.length === 0 ? 'Add a permitted food' : 'Add another'}
                    onPress={() => openPicker('permitted')}
                  />
                  <ThemedText style={styles.help}>{ALLOWED_SET_HELPER}</ThemedText>

                  <ThemedText style={styles.label}>How long</ThemedText>
                  <View style={styles.durationRow}>
                    <TextInput
                      style={[styles.input, styles.durationInput]}
                      value={duration}
                      onChangeText={(t) => { setDuration(t.replace(/[^0-9]/g, '')); setDurationTouched(true); }}
                      placeholder="e.g. 56"
                      placeholderTextColor={theme.colorTextSecondary}
                      keyboardType="number-pad"
                      returnKeyType="done"
                      accessibilityLabel="Trial length in days"
                    />
                    <ThemedText style={styles.durationUnit}>days</ThemedText>
                  </View>
                  {/* The field renders its resulting END DATE, not just a day
                      count — "56 days" is not a thing an owner can plan around. */}
                  {endDayKey ? (
                    <ThemedText style={styles.help}>Ends {formatTrialEndDate(endDayKey)}.</ThemedText>
                  ) : null}

                  {/* The start date used to live here; R3 moved it to the
                      primary screen (mock round 5, screen B's own caption). It is
                      NOT duplicated — one field, one state, one place. */}

                  <ThemedText style={styles.label}>Vet (optional)</ThemedText>
                  <TextInput
                    style={styles.input}
                    value={vetName}
                    onChangeText={setVetName}
                    placeholder="Who prescribed it"
                    placeholderTextColor={theme.colorTextSecondary}
                    autoCapitalize="words"
                    returnKeyType="done"
                  />
                  <ThemedText style={styles.help}>{TRIAL_VET_CUE}</ThemedText>
                </>
              )}

              {/* ── C6 (PM, 2026-07-25) — the disclosure, at the confirm action ──
                  This is the first record Culprit keeps that is a judgement about
                  a PERSON rather than a fact about a pet, on an artifact that
                  already names both owner and vet. It renders BEFORE the commit,
                  not on the card afterwards: "they consented by tapping Start" is
                  not consent to a disclosure never shown to them. Same warm
                  register as the rest of the sheet — no legal voice, no checkbox. */}
              <ThemedText style={styles.consent}>{TRIAL_RECORD_DISCLOSURE}</ThemedText>
              <PrimaryButton
                label="Start trial"
                onPress={handleStart}
                disabled={!canStart || saving}
                loading={saving}
                style={styles.primaryAction}
              />
            </ScrollView>
          </KeyboardAvoidingView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

// The derived "Trial protein" row (§7.1, mock frames B/D). Label + value + a
// provenance/set-prompt sub-line + a chevron; tapping opens the picker. The value
// dims to the "Not set" register only in the empty state — never for a chosen
// escape hatch, which carries its own words.
function TrialProteinRow({
  value, sub, dim, onPress,
}: {
  value: string;
  sub: string;
  dim: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      testID="trial-protein-row"
      style={styles.proteinRow}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${TRIAL_PROTEIN_ROW_LABEL}: ${value}. ${sub}`}
    >
      <View style={styles.flex}>
        <ThemedText style={styles.proteinRowLabel}>{TRIAL_PROTEIN_ROW_LABEL}</ThemedText>
        <ThemedText style={[styles.proteinRowValue, dim && styles.proteinRowValueDim]}>{value}</ThemedText>
        <ThemedText style={styles.proteinRowSub}>{sub}</ThemedText>
      </View>
      <ChevronRight size={18} color={theme.colorTextTertiary} />
    </TouchableOpacity>
  );
}

// One chosen food. The row opens the picker (where it can be deselected among the
// rest); "Remove" is a separate control so a single food can be dropped without a
// round trip. Both clear the 44pt floor.
function FoodRow({
  title, subtitle, onPress, onRemove,
}: {
  title: string;
  subtitle?: string;
  onPress: () => void;
  onRemove: () => void;
}) {
  return (
    <View style={styles.foodRow}>
      <TouchableOpacity style={styles.foodRowMain} onPress={onPress} activeOpacity={0.7} hitSlop={4}>
        <View style={styles.flex}>
          <ThemedText style={styles.foodRowTitle} numberOfLines={2}>{title}</ThemedText>
          {subtitle ? <ThemedText style={styles.foodRowSub}>{subtitle}</ThemedText> : null}
        </View>
        <ChevronRight size={18} color={theme.colorTextTertiary} />
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onRemove}
        style={styles.removeTouch}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Remove ${title}`}
      >
        <ThemedText style={styles.removeText}>Remove</ThemedText>
      </TouchableOpacity>
    </View>
  );
}

function AddRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={styles.addRow}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {/* geist-ok: Icon glyph, not copy — stays a raw <Text>. Beyond that rule the cmap forces it:
          no loaded Geist weight carries U+FF0B, so sweeping this hands the render to OS
          fallback at a size tuned for a different face. CUL-364 §7. */}
      <Text style={styles.addRowPlus}>＋</Text>
      <ThemedText style={styles.addRowText}>{label}</ThemedText>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    flex: 1,
    backgroundColor: theme.colorSurface,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space3,
    paddingVertical: theme.space2,
    borderBottomWidth: 1,
    borderBottomColor: theme.colorBorder,
  },
  headerTitle: {
    fontSize: theme.textLG,
    fontWeight: theme.weightMedium,
    color: theme.colorNeutralDark,
  },
  headerSpacer: {
    width: 56,
  },
  cancelText: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
  },
  saveText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: colorRoles.action.onLight,
  },
  loader: {
    alignSelf: 'center',
    paddingVertical: theme.space4,
  },
  form: {
    padding: theme.space3,
    paddingBottom: theme.space6,
    gap: theme.space1,
  },
  sheetTitle: {
    fontSize: theme.textXL,
    fontWeight: theme.weightSemibold,
    color: theme.colorNeutralDark,
  },
  sheetSub: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
    marginBottom: theme.space1,
  },
  label: {
    fontSize: theme.textXS,
    fontWeight: theme.weightMedium,
    color: theme.colorTextSecondary,
    textTransform: 'uppercase',
    letterSpacing: theme.trackingWidest,
    marginTop: theme.space2,
    marginBottom: 4,
  },
  help: {
    fontSize: theme.textSM,
    lineHeight: 19,
    color: theme.colorTextTertiary,
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    paddingHorizontal: theme.space2,
    paddingVertical: 12,
    fontFamily: theme.fontBody,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    backgroundColor: theme.colorNeutralLight,
  },
  foodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorNeutralLight,
    paddingHorizontal: theme.space2,
    marginBottom: theme.space1,
  },
  foodRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: 52,
  },
  foodRowTitle: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  foodRowSub: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: 2,
  },
  proteinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    minHeight: 56,
    paddingHorizontal: theme.space2,
    paddingVertical: theme.space1,
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorNeutralLight,
    marginTop: theme.space1,
  },
  proteinRowLabel: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
  },
  proteinRowValue: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
    marginTop: theme.spaceMicro,
  },
  proteinRowValueDim: {
    fontWeight: theme.weightRegular,
    color: theme.colorTextTertiary,
  },
  proteinRowSub: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    marginTop: theme.spaceMicro,
  },
  removeTouch: {
    minHeight: 44,
    justifyContent: 'center',
  },
  removeText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space1,
    minHeight: 48,
    paddingHorizontal: theme.space2,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
  },
  addRowPlus: {
    fontSize: theme.textMD,
    color: colorRoles.action.onLight,
  },
  addRowText: {
    fontSize: theme.textMD,
    color: colorRoles.action.onLight,
  },
  disclosure: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    marginTop: theme.space2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorder,
    paddingTop: theme.space2,
  },
  disclosureText: {
    fontSize: theme.textMD,
    fontWeight: theme.weightMedium,
    color: theme.colorTextSecondary,
  },
  durationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
  },
  durationInput: {
    flex: 1,
  },
  durationUnit: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
  },
  fieldBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    paddingHorizontal: theme.space2,
    paddingVertical: 12,
    backgroundColor: theme.colorNeutralLight,
  },
  fieldBtnText: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  changeLabel: {
    fontSize: theme.textSM,
    color: colorRoles.action.onLight,
    fontWeight: theme.weightMedium,
  },
  consent: {
    fontSize: theme.textSM,
    lineHeight: theme.lineHeightBody,
    color: theme.colorTextSecondary,
    backgroundColor: theme.colorNeutralLight,
    borderRadius: theme.radiusSmall,
    padding: theme.space2,
    marginTop: theme.space3,
  },
  primaryAction: {
    marginTop: theme.space2,
  },
  quietAction: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: theme.space1,
  },
  quietActionText: {
    fontSize: theme.textMD,
    color: theme.colorTextSecondary,
  },
  blockDivider: {
    marginVertical: theme.space2,
  },
  reasonPrompt: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    marginBottom: theme.space1,
  },
  reasonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
    minHeight: 48,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: theme.radiusFull,
    borderWidth: 2,
    borderColor: theme.colorBorderStrong,
  },
  radioOn: {
    borderColor: colorRoles.selected.edge,
    borderWidth: 6,
  },
  reasonLabel: {
    flex: 1,
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  teachLine: {
    fontSize: theme.textMD,
    lineHeight: 22,
    color: theme.colorTextPrimary,
  },
});
