// Regimen setup — B-117 PR 7. The medication twin of AddConditionModal: a
// pageSheet modal that captures a prescription/regimen ONCE (drug, dose, route,
// frequency, schedule, indication, prescriber, start, duration) so that logging a
// dose thereafter is a single confirm-don't-enter tap (spec §3/§5.4 — the wall of
// decisions lives on the regimen, not the dose).
//
// LOCAL-FIRST since CUL-901 (VV-3). This modal wrote straight to PostgREST for its
// whole life and told an owner with no signal "Could not save" — the last remote-first
// write in a local-first app. It now calls `lib/medicationSetup.ts`, which lands the
// row in SQLite at `synced = 0` and lets the B-117 push queue carry it up whenever
// the network returns. Nothing about a medication needs a server to be true.
//
// B-123 (re-validate caller ownership before any pet-scoped medications write) is
// still satisfied by RLS: `medications_owner` reuses `pet_id IN (SELECT id FROM pets
// WHERE user_id = auth.uid())` as the INSERT/UPDATE WITH CHECK, so the DB re-checks
// ownership when the queued row is pushed — the check moved in TIME, not away. This
// modal only ever receives the ACTIVE pet's id, never free input, and `pushRows`
// treats a success-with-zero-rows (silently RLS-filtered) as NOT synced, so the row
// stays queued rather than being marked as having landed (the food_items 009
// cautionary tale, in its sync-layer form).
import { useEffect, useState } from 'react';
import {
  Alert, KeyboardAvoidingView, Modal, Platform,
  ScrollView, StyleSheet, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { colorRoles, theme } from '../../constants/theme';
import { WhorlSpinner } from '../brand/WhorlSpinner';
import { getLibraryMedications, PickerMedication } from '../../lib/db';
import { dayKeyToLocalDate, toLocalDayKey } from '../../lib/utils';
import {
  MEDICATION_ROUTE_OPTIONS, buildRegimenPayload, canSaveRegimen,
  resolveDurationColumns, type RegimenFormValues,
} from '../../lib/medications';
import { startRegimen, updateRegimen } from '../../lib/medicationSetup';
import { medicineNameKey } from '../../lib/medicineName';
import type { NewRecordVisitLink } from '../../lib/vetVisitLink';
import { readLooseDoses, type LooseDoses } from '../../lib/visitProposalRecord';
import { formatVisitDate } from '../../lib/vetVisits';
import {
  VISIT_FORM_ADD_END,
  VISIT_FORM_ENDED,
  VISIT_FORM_PICK_FREQUENCY,
  VISIT_FORM_PICK_LENGTH,
  VISIT_FORM_PICK_START,
  VISIT_FORM_REMOVE_END,
  looseDosesLine,
  visitFormFoot,
  visitFormQuoteLabel,
  visitFormTitle,
} from '../../constants/visitSummaryCopy';
import { DOSE_CUE, INDICATION_CUE, SCHEDULE_NOTE_CUE } from '../../constants/eventNoteCue';
import { MedicationNameChips } from '../medication/MedicationNameChips';
import { ChipGroup } from '../ui/ChipGroup';
import { ThemedText } from '../ui/ThemedText';
import { usePetStore } from '../../store/petStore';
import { useSheetAnimationType } from '../motion/sheetMotion';

// The regimen row the card lists and this modal edits. A subset of `medications` —
// the columns the "Current medications" card and this form touch.
export interface Regimen {
  id: string;
  pet_id: string;
  medication_item_id: string | null;
  drug_name: string;
  dose_amount: string | null;
  route: string | null;
  doses_per_day: number | null;
  schedule_notes: string | null;
  indication: string | null;
  prescribed_by: string | null;
  started_at: string;
  target_duration_days: number | null;
  target_duration_doses: number | null; // B-618 — the doses-denominated sibling (migration 049); entry UI is PR 3
  status: 'active' | 'completed' | 'stopped';
  ended_at: string | null;
}

// Frequency presets → doses_per_day. "As needed" (PRN) carries no compliance
// target (§5.4), which is doses_per_day = null. doses_per_day is NUMERIC so finer
// schedules exist, but these presets cover the common cases and keep setup a few taps.
//
// `value` is the chip's identity (ChipGroup keys on a string) and is deliberately
// SEPARATE from `dosesPerDay` — the stored column. They can't be the same field
// because "As needed" stores null, and null is also ChipGroup's "nothing selected".
// Keeping them apart is what lets PRN be a real, selectable option rather than an
// absence: the chip 'prn' is selected, and the column it writes is null.
const FREQUENCY_OPTIONS: { value: string; label: string; dosesPerDay: number | null }[] = [
  { value: '1',   label: 'Once a day',  dosesPerDay: 1 },
  { value: '2',   label: 'Twice a day', dosesPerDay: 2 },
  { value: '3',   label: '3× a day',    dosesPerDay: 3 },
  { value: '4',   label: '4× a day',    dosesPerDay: 4 },
  { value: 'prn', label: 'As needed',   dosesPerDay: null },
];

// B-158 — course length as an explicit Ongoing (default) vs Set an end choice, so a
// chronic/seasonal med (allergy season, lifelong thyroid) needs no fake duration
// number. 'ongoing' → target_duration_days stays null (the card renders "Started …",
// never "Day X of Y"); 'fixed' reveals the days input. Stays a visible chip group
// rather than a menu because picking 'fixed' expands dependent inline UI (the days
// field) — the filter-UX rule for an option that reveals more.
const DURATION_MODE_OPTIONS: { value: 'ongoing' | 'fixed'; label: string }[] = [
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'fixed', label: 'Set an end' },
];

// B-618 — the unit a fixed course is counted in. 'days' is the default (D2 —
// continuity with every existing course and the verbal-Rx phrasing "give it two
// weeks"); 'doses' captures the dispensed truth for a bottle-counted course ("#28,
// until gone"), where a day count only ever approximates the end. A closed two-option
// set that gates the number field's unit label — a visible ChipGroup, never a menu
// (the B-146 / filter-UX closed-set single-select rule). The selected unit picks which
// ONE of target_duration_days / target_duration_doses the number writes
// (resolveDurationColumns, §5); the other is always null.
const DURATION_UNIT_OPTIONS: { value: 'days' | 'doses'; label: string }[] = [
  { value: 'days', label: 'Days' },
  { value: 'doses', label: 'Doses' },
];

/**
 * CUL-3037 (Visit summary PR-16) — VISIT MODE: the form opened from a summary's proposal, after
 * the owner tapped the quote to confirm the medicine was started (CUL-3085 b). Round 7 rule 1,
 * a diff on the shipped form and nothing else:
 *   - the RECORD's pet in the title (C-9), and the quote above the fields;
 *   - the name set, and NOTHING ELSE from the vet's words: no dose, frequency, day or length;
 *   - Frequency, Started and Course length start empty and hold Add off until answered (an
 *     unanswered length never saves as ongoing, rule 2);
 *   - an optional end day for a course already over;
 *   - S3: the name binds to a library item with the same name key, and doses already logged
 *     with no course are shown with their first day, never moved;
 *   - the save carries the visit through the claim check on the day picked and the origin
 *     marker beside it; a refused claim saves the course on its own (the host says so).
 * It reads nothing about the summary, so an out of date or deleted summary never blocks it.
 */
export interface VisitModeInput {
  visitId: string;
  /** 'YYYY-MM-DD'. */
  visitDay: string;
  name: string;
  quote: string;
  /** The visit's own pet's name. */
  petName: string;
}

/** Visit mode's three required answers (round 7 rules 1 and 2). Pure, so a test pins it. */
export function visitAnswered(a: {
  frequencyPicked: boolean;
  startPicked: boolean;
  durationMode: 'ongoing' | 'fixed' | null;
  targetDuration: string;
  startedOn: string;
  endedOn: string | null;
}): boolean {
  if (!a.frequencyPicked || !a.startPicked) return false;
  if (a.endedOn !== null && a.endedOn < a.startedOn) return false;
  // An end day answers the length question: a course already over is not ongoing (the end
  // day is its length), so Course length is optional then (pm-feature-review).
  if (a.durationMode === null) return a.endedOn !== null;
  // "Set an end" with no number would resolve to ongoing: unanswered, never saved as ongoing.
  if (a.durationMode === 'fixed' && !(Number(a.targetDuration) > 0)) return false;
  return true;
}

interface Props {
  visible: boolean;
  petId: string;
  existingRegimen?: Regimen;
  /** CUL-3037: open in visit mode (see `VisitModeInput`). Ignored while editing. */
  visit?: VisitModeInput | null;
  /** CUL-902 (VV-4) — PROVENANCE: the visit this course was prescribed at, when the
   *  after-visit screen is the host. Absent on the Pet-tab path, which is every
   *  other caller. It rides `startRegimen`'s own INSERT (spec §5.1 — never a
   *  follow-up UPDATE a crash could lose) and is refused on the device if it is not
   *  this pet's (CUL-945). It never moves a number: `started_at` and every dose
   *  count stay the course's own. */
  vetVisitId?: string | null;
  onClose: () => void;
  /** `visitLink` is what the writer did with `vetVisitId` (CUL-3053): null when none was
   *  passed; `linked: false` when D3 refused it and the course saved on its own, which the
   *  host says (it owns the visit's day formatting). */
  onAdded: (regimen: Regimen, visitLink: NewRecordVisitLink | null) => void;
  onUpdated?: (regimen: Regimen) => void;
}

export function AddMedicationModal({
  visible, petId, existingRegimen, vetVisitId, visit = null, onClose, onAdded, onUpdated,
}: Props) {
  const sheetAnimation = useSheetAnimationType();
  const isEditing = existingRegimen != null;
  const visitMode = !isEditing && visit !== null;

  // Species for the name-chip ordering (B-160). The modal only gets petId, so resolve
  // the pet from the store; petId is always the active pet (profile.tsx), so activePet
  // is the fallback if the list hasn't hydrated this id yet.
  const species = usePetStore((s) => (s.pets.find((p) => p.id === petId) ?? s.activePet)?.species);

  const [library, setLibrary] = useState<PickerMedication[]>([]);

  const [drugName, setDrugName] = useState('');
  const [medicationItemId, setMedicationItemId] = useState<string | null>(null);
  const [doseAmount, setDoseAmount] = useState('');
  const [route, setRoute] = useState<string | null>(null);
  const [dosesPerDay, setDosesPerDay] = useState<number | null>(1);
  const [scheduleNotes, setScheduleNotes] = useState('');
  const [indication, setIndication] = useState('');
  const [prescribedBy, setPrescribedBy] = useState('');
  const [startedAt, setStartedAt] = useState<Date>(new Date());
  const [targetDuration, setTargetDuration] = useState('');
  // Null only in visit mode, before the owner answers (rule 2: never saved as ongoing unasked).
  const [durationMode, setDurationMode] = useState<'ongoing' | 'fixed' | null>('ongoing');
  // Visit mode: which of the required answers the owner has given (always true otherwise).
  const [frequencyPicked, setFrequencyPicked] = useState(true);
  const [startPicked, setStartPicked] = useState(true);
  const [endedAt, setEndedAt] = useState<Date | null>(null);
  const [showEndPicker, setShowEndPicker] = useState(false);
  const [looseDoses, setLooseDoses] = useState<LooseDoses | null>(null);
  const [durationUnit, setDurationUnit] = useState<'days' | 'doses'>('days');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [saving, setSaving] = useState(false);

  // Seed the form on open; reset to defaults for a new regimen.
  useEffect(() => {
    if (!visible) return;
    if (existingRegimen) {
      setDrugName(existingRegimen.drug_name);
      setMedicationItemId(existingRegimen.medication_item_id);
      setDoseAmount(existingRegimen.dose_amount ?? '');
      setRoute(existingRegimen.route);
      setDosesPerDay(existingRegimen.doses_per_day);
      setScheduleNotes(existingRegimen.schedule_notes ?? '');
      setIndication(existingRegimen.indication ?? '');
      setPrescribedBy(existingRegimen.prescribed_by ?? '');
      // `started_at` is a DATE, so it is read back through `dayKeyToLocalDate` — a
      // bare `new Date(key)` parses UTC midnight, which for anyone BEHIND UTC seeds
      // the picker (and the label above it) with the PREVIOUS day (B-441).
      setStartedAt(
        (existingRegimen.started_at ? dayKeyToLocalDate(existingRegimen.started_at) : null)
          ?? new Date(),
      );
      // B-618 — an edit opens with the course's STORED unit lit (the DB CHECK
      // guarantees at most one denomination is set): a doses course seeds 'doses' +
      // its dose count, a days course 'days' + its day count, an ongoing course
      // 'days' (the default the owner meets if they later pick "Set an end"). Switching
      // units converts nothing — the number is the owner's to restate (§5).
      const days = existingRegimen.target_duration_days;
      const doses = existingRegimen.target_duration_doses;
      setDurationMode(days != null || doses != null ? 'fixed' : 'ongoing');
      setDurationUnit(doses != null ? 'doses' : 'days');
      setTargetDuration(
        doses != null ? String(doses) : days != null ? String(days) : '',
      );
    } else {
      setDrugName('');
      setMedicationItemId(null);
      setDoseAmount('');
      setRoute(null);
      setDosesPerDay(1);
      setScheduleNotes('');
      setIndication('');
      setPrescribedBy('');
      setStartedAt(new Date());
      setTargetDuration('');
      setDurationMode('ongoing');
      setDurationUnit('days'); // B-618 — days is the default unit for a new course (D2)
      if (visit) {
        // Visit mode: the name, and nothing else (round 7 rule 1).
        setDrugName(visit.name);
        setDosesPerDay(null);
        setDurationMode(null);
      }
    }
    const asking = !existingRegimen && visit != null;
    setFrequencyPicked(!asking);
    setStartPicked(!asking);
    setEndedAt(null);
    setShowEndPicker(false);
    setShowDatePicker(false);
  }, [visible, existingRegimen, visit]);

  // S3: bind the proposal's name to the medicine list when an item there has the same name key.
  // Only the link and the library's name: no route, no strength (nothing filled but the name).
  useEffect(() => {
    if (!visible || !visitMode || !visit) return;
    const key = medicineNameKey(visit.name);
    const item = library.find((m) => medicineNameKey(m.generic_name) === key
      || (m.brand_name != null && medicineNameKey(m.brand_name) === key));
    if (item) {
      setMedicationItemId(item.id);
      setDrugName(item.generic_name);
    }
  }, [visible, visitMode, visit, library]);

  // S3: doses already logged with no course, shown, never moved.
  useEffect(() => {
    if (!visible || !visitMode || !visit) return;
    let cancelled = false;
    setLooseDoses(null);
    readLooseDoses(petId, visit.name)
      .then((d) => { if (!cancelled) setLooseDoses(d); })
      .catch((err) => console.warn('[AddMedicationModal] loose dose read failed:', err));
    return () => { cancelled = true; };
  }, [visible, visitMode, visit, petId]);

  // Load "your medications" (the local library cache) so the owner can link a drug
  // they've already captured — that medication_item_id is what keeps PR 9's Signal
  // confounder pass keyed on a stable id. Degrades silently to text-only.
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    getLibraryMedications()
      .then((meds) => { if (!cancelled) setLibrary(meds); })
      .catch((err) => console.warn('[AddMedicationModal] library load failed:', err));
    return () => { cancelled = true; };
  }, [visible]);

  // Tap a library drug → fill the name + LINK the item + default the route (NOT the
  // dose: a drug's per-unit strength is not its dose, and fabricating one is a
  // dosing-safety footgun — the owner enters the real dose, spec §6.5 / medicationDose).
  function pickLibraryDrug(med: PickerMedication) {
    setMedicationItemId(med.id);
    setDrugName(med.generic_name);
    if (!route && med.default_route) setRoute(med.default_route);
  }

  // Editing the name unlinks the library item, so a free-text name never ships a
  // stale medication_item_id (buildRegimenPayload trusts this invariant).
  function onChangeDrugName(text: string) {
    setDrugName(text);
    if (medicationItemId) {
      const linked = library.find((m) => m.id === medicationItemId);
      if (!linked || linked.generic_name !== text) setMedicationItemId(null);
    }
  }

  function formValues(): RegimenFormValues {
    // B-618 §5 — the course-length controls (mode + unit + number field) resolve to
    // EXACTLY ONE of the two denomination columns; the other is explicitly null.
    // resolveDurationColumns owns the two rules (at-most-one, and a blank/zero/ongoing
    // field never fakes a course) so they are pinned by a unit test rather than living
    // as inline modal logic. The DB's medications_one_duration_denomination CHECK is
    // the backstop; the form can't set both because both columns branch on `durationUnit`.
    const duration = resolveDurationColumns({
      // Visit mode cannot reach here unanswered (`visitAnswered`); elsewhere it is never null.
      mode: durationMode ?? 'ongoing',
      unit: durationUnit,
      value: targetDuration,
    });
    return {
      drugName,
      medicationItemId,
      doseAmount,
      route,
      dosesPerDay,
      scheduleNotes,
      indication,
      prescribedBy,
      // The DATE the owner picked, keyed from its LOCAL components (B-441). It used
      // to be `toISOString().split('T')[0]` — the UTC day — so for anyone AHEAD of
      // UTC, local midnight is still yesterday in UTC and picking "today" in Sydney
      // stored YESTERDAY, permanently. #525 fixed the READER; this is the WRITER,
      // and until both are fixed the reader is being fed skewed rows.
      startedAt: toLocalDayKey(startedAt),
      targetDurationDays: duration.target_duration_days,
      targetDurationDoses: duration.target_duration_doses,
    };
  }

  async function handleSave() {
    if (!canSave) return;
    setSaving(true);
    try {
      const payload = buildRegimenPayload(formValues());

      if (isEditing && existingRegimen) {
        await updateRegimen(existingRegimen.id, payload);
        // Dismiss BEFORE the parent callback, so a hiccup in the optimistic rebuild
        // can never strand the modal with the Save spinner still spinning (the hang
        // the PM hit). The finally clears `saving` either way.
        onClose();
        // The updated regimen, assembled from what was just WRITTEN rather than read
        // back. The local row is the record now, and there is nothing to coerce:
        // `doses_per_day` is already a number here (PostgREST's NUMERIC-as-a-string
        // is a wire artifact, and this write never goes near the wire). The
        // lifecycle columns come from the row being edited because `updateRegimen`
        // deliberately does not touch them.
        onUpdated?.({ ...existingRegimen, ...payload });
      } else {
        // pet_id is the ACTIVE pet's (never free input); RLS re-validates
        // `pet_id IN (pets owned by auth.uid())` when the queued row is pushed.
        const ended = visitMode && endedAt ? toLocalDayKey(endedAt) : null;
        const { id, visitLink } = visitMode && visit
          ? await startRegimen({ petId, payload, vetVisitId: visit.visitId, visitOrigin: 'summary_made', endedAt: ended })
          : await startRegimen({ petId, payload, vetVisitId });
        onClose();
        onAdded({ id, pet_id: petId, ...payload, status: ended ? 'completed' : 'active', ended_at: ended }, visitLink);
      }
    } catch (e) {
      // This is NO LONGER the offline path. An unreachable server now leaves the row
      // queued at `synced = 0` and says nothing at all, which is the point of the
      // change. What still reaches here is a real device-side write failure, and an
      // owner told nothing would believe a course was recorded that was not.
      console.error('[AddMedicationModal] save failed:', e);
      Alert.alert('Could not save', 'Something went wrong. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const canSave = canSaveRegimen({ drugName }) && (!visitMode || visitAnswered({
    frequencyPicked, startPicked, durationMode, targetDuration,
    startedOn: toLocalDayKey(startedAt), endedOn: endedAt ? toLocalDayKey(endedAt) : null,
  }));

  // doses_per_day → the chip that represents it. A regimen saved with an off-preset
  // frequency (the column is NUMERIC — an imported 6× a day, a half dose) resolves to
  // null, i.e. no chip highlighted, which is honest: none of these five describes it.
  // It stays saved as-is unless the owner taps a preset, exactly as before.
  const selectedFrequency = frequencyPicked
    ? FREQUENCY_OPTIONS.find((o) => o.dosesPerDay === dosesPerDay)?.value ?? null
    : null;
  const visitDate = visit ? formatVisitDate(visit.visitDay) : '';

  return (
    <Modal visible={visible} animationType={sheetAnimation} presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={8}>
            <ThemedText style={styles.cancelText}>Cancel</ThemedText>
          </TouchableOpacity>
          <ThemedText style={styles.headerTitle}>
            {isEditing ? 'Edit medication' : visitMode && visit ? visitFormTitle(visit.petName) : 'Add medication'}
          </ThemedText>
          <TouchableOpacity onPress={handleSave} disabled={saving || !canSave} hitSlop={8} accessibilityRole="button" testID="medication-save">
            {saving
              ? <WhorlSpinner size="sm" ground="day" />
              : <ThemedText style={[styles.saveText, !canSave && styles.saveTextDisabled]}>
                  {isEditing ? 'Save' : 'Add'}
                </ThemedText>}
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">

            {/* Visit mode: the owner's own words, above everything (G4). */}
            {visitMode && visit ? (
              <View style={styles.says} testID="medication-visit-quote">
                <ThemedText style={styles.saysLabel}>{visitFormQuoteLabel(visitDate)}</ThemedText>
                <ThemedText style={styles.saysQuote}>{`“${visit.quote}”`}</ThemedText>
                {looseDoses ? (
                  <ThemedText style={styles.saysLabel} testID="medication-loose-doses">
                    {looseDosesLine(looseDoses.count, visit.name, formatVisitDate(looseDoses.firstOn))}
                  </ThemedText>
                ) : null}
              </View>
            ) : null}

            {/* Drug — link a library drug (keeps the medication_item_id) or type one. */}
            {!isEditing && library.length > 0 && (
              <>
                <ThemedText style={styles.label}>Your medications</ThemedText>
                {/* allowDeselect off: re-tapping the linked drug re-picks it (idempotent)
                    rather than dropping the medication_item_id while its name stays in
                    the field — unlinking is what editing the name is for, and only that
                    path keeps the id and the text in step. */}
                <ChipGroup
                  options={library.map((m) => ({ value: m.id, label: m.generic_name }))}
                  value={medicationItemId}
                  onChange={(next) => {
                    const med = library.find((m) => m.id === next);
                    if (med) pickLibraryDrug(med);
                  }}
                  allowDeselect={false}
                  accessibilityLabel="Your medications"
                />
              </>
            )}

            <ThemedText style={styles.label}>Medication</ThemedText>
            <TextInput
              style={styles.input}
              value={drugName}
              onChangeText={onChangeDrugName}
              placeholder="e.g. Prednisolone"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="sentences"
              returnKeyType="done"
              autoFocus={!isEditing && library.length === 0}
            />
            {/* Name shortcuts — empty-state only. Routes through onChangeDrugName (NOT
                a bare setter) so a free-text chip name clears any stale
                medication_item_id, exactly as typing does (§4.3 / buildRegimenPayload). */}
            {drugName.trim().length === 0 && (
              <MedicationNameChips species={species} onPick={onChangeDrugName} />
            )}

            <ThemedText style={styles.label}>Dose</ThemedText>
            <TextInput
              style={styles.input}
              value={doseAmount}
              onChangeText={setDoseAmount}
              placeholder="e.g. 1 tablet, 5 mg, 0.5 mL"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="none"
              returnKeyType="done"
            />
            <ThemedText style={styles.noteCue}>{DOSE_CUE}</ThemedText>

            <ThemedText style={styles.label}>Frequency</ThemedText>
            {/* allowDeselect off: every regimen has a frequency, and "no frequency" is
                already spelled "As needed" — a second tap must not clear it to an
                unlabelled null the owner can't see or re-enter. */}
            <ChipGroup
              options={FREQUENCY_OPTIONS}
              value={selectedFrequency}
              onChange={(next) => {
                const opt = FREQUENCY_OPTIONS.find((o) => o.value === next);
                if (opt) {
                  setDosesPerDay(opt.dosesPerDay);
                  setFrequencyPicked(true);
                }
              }}
              allowDeselect={false}
              accessibilityLabel="Frequency"
            />
            {visitMode && !frequencyPicked ? (
              <ThemedText style={styles.pickHint} testID="medication-pick-frequency">{VISIT_FORM_PICK_FREQUENCY}</ThemedText>
            ) : null}

            <ThemedText style={styles.label}>Route (optional)</ThemedText>
            {/* Optional field — a second tap clears it (ChipGroup's default), so an
                owner who guessed can take it back rather than being stuck with a route
                the label never stated. */}
            <ChipGroup
              options={MEDICATION_ROUTE_OPTIONS}
              value={route}
              onChange={setRoute}
              accessibilityLabel="Route"
            />

            <ThemedText style={styles.label}>Started</ThemedText>
            <TouchableOpacity
              style={styles.fieldBtn}
              onPress={() => {
                // Closing the picker on the day it shows is an answer too (visit mode).
                if (showDatePicker) setStartPicked(true);
                setShowDatePicker(!showDatePicker);
              }}
              activeOpacity={0.7}
              testID="medication-started"
            >
              <ThemedText style={styles.fieldBtnText}>
                {startPicked
                  ? startedAt.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' })
                  : VISIT_FORM_PICK_START}
              </ThemedText>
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
                  if (date) {
                    setStartedAt(date);
                    setStartPicked(true);
                    // An end day is never before the start: it follows a start moved past it.
                    setEndedAt((end) => (end && toLocalDayKey(end) < toLocalDayKey(date) ? date : end));
                  }
                }}
              />
            )}

            {/* Visit mode: an end day for a course already over (round 7 rule 1). Optional. */}
            {visitMode ? (
              <>
                <ThemedText style={styles.label}>{VISIT_FORM_ENDED}</ThemedText>
                <TouchableOpacity
                  style={styles.fieldBtn}
                  onPress={() => setShowEndPicker(!showEndPicker)}
                  activeOpacity={0.7}
                  testID="medication-ended"
                >
                  <ThemedText style={styles.fieldBtnText}>
                    {endedAt
                      ? endedAt.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' })
                      : VISIT_FORM_ADD_END}
                  </ThemedText>
                  <ThemedText style={styles.changeLabel}>{showEndPicker ? 'Done' : 'Change'}</ThemedText>
                </TouchableOpacity>
                {endedAt ? (
                  <TouchableOpacity
                    style={styles.removeEnd}
                    onPress={() => { setEndedAt(null); setShowEndPicker(false); }}
                    accessibilityRole="button"
                    testID="medication-ended-remove"
                  >
                    <ThemedText style={styles.changeLabel}>{VISIT_FORM_REMOVE_END}</ThemedText>
                  </TouchableOpacity>
                ) : null}
                {showEndPicker ? (
                  <DateTimePicker
                    value={endedAt ?? startedAt}
                    mode="date"
                    display="spinner"
                    themeVariant="light"
                    accentColor={colorRoles.action.onLight}
                    minimumDate={startedAt}
                    maximumDate={new Date()}
                    onChange={(_e: unknown, date?: Date) => {
                      if (Platform.OS === 'android') setShowEndPicker(false);
                      if (date) setEndedAt(date);
                    }}
                  />
                ) : null}
              </>
            ) : null}

            <ThemedText style={styles.label}>Course length</ThemedText>
            {/* allowDeselect off: one of the two is always true of a course. */}
            <ChipGroup
              options={DURATION_MODE_OPTIONS}
              value={durationMode}
              onChange={(next) => {
                const opt = DURATION_MODE_OPTIONS.find((o) => o.value === next);
                if (opt) setDurationMode(opt.value);
              }}
              allowDeselect={false}
              accessibilityLabel="Course length"
            />
            {visitMode && durationMode === null && endedAt === null ? (
              <ThemedText style={styles.pickHint} testID="medication-pick-length">{VISIT_FORM_PICK_LENGTH}</ThemedText>
            ) : null}
            {/* Only a fixed course needs a number — an ongoing med stays null (no fake
                duration), and the card reads "Started …" rather than "Day X of Y". */}
            {durationMode === 'fixed' && (
              <>
                {/* B-618 — days | doses picks how the course length is counted, and
                    gates the field's unit label below. allowDeselect off: a fixed
                    course is always counted in one of the two. */}
                <ChipGroup
                  options={DURATION_UNIT_OPTIONS}
                  value={durationUnit}
                  onChange={(next) => {
                    const opt = DURATION_UNIT_OPTIONS.find((o) => o.value === next);
                    // Switching units converts nothing (§5): "14 days" must never be
                    // silently reread as "14 doses", so clear the field for the owner
                    // to restate. Guard on a real change so re-tapping the lit chip
                    // (allowDeselect off → onChange fires with the same value) doesn't
                    // wipe a value the owner is mid-entry on.
                    if (opt && opt.value !== durationUnit) {
                      setDurationUnit(opt.value);
                      setTargetDuration('');
                    }
                  }}
                  allowDeselect={false}
                  accessibilityLabel="Course length unit"
                  style={styles.durationUnitChips}
                />
                <View style={styles.durationRow}>
                  <TextInput
                    style={[styles.input, styles.durationInput]}
                    value={targetDuration}
                    onChangeText={(t) => setTargetDuration(t.replace(/[^0-9]/g, ''))}
                    placeholder={durationUnit === 'doses' ? 'e.g. 28' : 'e.g. 14'}
                    placeholderTextColor={theme.colorTextSecondary}
                    keyboardType="number-pad"
                    returnKeyType="done"
                  />
                  {/* The unit word after the field (nyx-voice: the plain unit, days /
                      doses), tracking the selected chip. */}
                  <ThemedText style={styles.durationUnit}>{durationUnit === 'doses' ? 'doses' : 'days'}</ThemedText>
                </View>
              </>
            )}

            <ThemedText style={styles.label}>Schedule notes (optional)</ThemedText>
            <TextInput
              style={styles.input}
              value={scheduleNotes}
              onChangeText={setScheduleNotes}
              placeholder="e.g. 8am & 8pm, with food"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="sentences"
              returnKeyType="done"
            />
            <ThemedText style={styles.noteCue}>{SCHEDULE_NOTE_CUE}</ThemedText>

            <ThemedText style={styles.label}>What it's for (optional)</ThemedText>
            <TextInput
              style={styles.input}
              value={indication}
              onChangeText={setIndication}
              placeholder="e.g. Allergies, infection"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="sentences"
              returnKeyType="done"
            />
            <ThemedText style={styles.noteCue}>{INDICATION_CUE}</ThemedText>

            <ThemedText style={styles.label}>Prescribed by (optional)</ThemedText>
            <TextInput
              style={styles.input}
              value={prescribedBy}
              onChangeText={setPrescribedBy}
              placeholder="e.g. Dr. Chen"
              placeholderTextColor={theme.colorTextSecondary}
              autoCapitalize="words"
              returnKeyType="done"
            />

            {visitMode && visit ? (
              <ThemedText style={styles.visitFoot} testID="medication-visit-foot">{visitFormFoot(visitDate)}</ThemedText>
            ) : null}

          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
    fontSize: 17,
    fontWeight: theme.fontWeightMedium,
    color: theme.colorNeutralDark,
  },
  cancelText: {
    fontSize: 16,
    color: theme.colorTextSecondary,
  },
  saveText: {
    fontSize: 16,
    fontWeight: theme.fontWeightMedium,
    color: colorRoles.action.onLight,
  },
  saveTextDisabled: {
    opacity: theme.opacityDisabled,
  },
  form: {
    padding: theme.space3,
    paddingBottom: theme.space6,
    gap: theme.space1,
  },
  label: {
    fontSize: 12,
    fontWeight: theme.fontWeightMedium,
    color: theme.colorTextSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 4,
    marginTop: theme.space2,
  },
  input: {
    borderWidth: 1,
    borderColor: theme.colorBorder,
    borderRadius: theme.radiusSmall,
    paddingHorizontal: theme.space2,
    paddingVertical: 12,
    fontFamily: theme.fontBody,
    fontSize: 16,
    color: theme.colorTextPrimary,
    backgroundColor: theme.colorNeutralLight,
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
    fontSize: 16,
    color: theme.colorTextPrimary,
  },
  changeLabel: {
    fontSize: 14,
    color: colorRoles.action.onLight,
    fontWeight: theme.fontWeightMedium,
  },
  durationUnitChips: {
    // Extra space ABOVE the unit chips, so whitespace groups them DOWN with the number
    // field they govern ("[Days][Doses] → [14] days" is one control) and sets that whole
    // revealed detail apart from the Ongoing/Set-an-end toggle above — otherwise the two
    // chip rows read as one wrapping group (code-review NIT; Designer call).
    marginTop: theme.space1,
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
    fontSize: 16,
    color: theme.colorTextSecondary,
  },
  says: {
    gap: theme.space0_5,
    padding: theme.space1_5,
    borderRadius: theme.radiusSmall,
    backgroundColor: theme.colorSurfaceSubtle,
  },
  saysLabel: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
  },
  saysQuote: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
  },
  removeEnd: {
    // Its own row under the end day, at the 44pt floor, so the two never share a hit area (C-5).
    minHeight: theme.hitTarget,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  pickHint: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
  },
  noteCue: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    lineHeight: theme.lineHeightXS,
  },
  visitFoot: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
    marginTop: theme.space2,
  },
});
