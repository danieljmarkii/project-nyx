// Owner editor for the vomit structured fields (B-028). The n=1 read is NOT
// editable here (it's dismissible elsewhere) — only the descriptive/clinical
// facts that feed the vet report. Freely editable: tap an active chip to clear,
// tap another to change, type a note. Emits the full draft on Save; the parent
// decides whether anything actually changed and owns the write + provenance.
import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { FOREIGN_MATERIAL_CUE } from '../../constants/eventNoteCue';
import { ChipGroup } from '../ui/ChipGroup';
import { MultiChipGroup } from '../ui/MultiChipGroup';
import type { VomitEditableFields } from '../../lib/analysis';
import { RedFlagFloor, heldVomitRedFlags } from '../../lib/photoRedFlagHold';
import {
  VomitFieldOption,
  COLOUR_OPTIONS,
  CONTENT_OPTIONS,
  CONSISTENCY_OPTIONS,
  BLOOD_OPTIONS,
  TRISTATE_OPTIONS,
  heldWarningLine,
} from './vomitFields';
import { ThemedText } from '../ui/ThemedText';
import { PrimaryButton } from '../ui/PrimaryButton';
import { TextField } from '../ui/TextField';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';

interface Props {
  initial: VomitEditableFields;
  // The positives a non-answer may not lower (the photo read's, and the row's own): a red
  // flag there is held when the owner answers Unclear or clears the chip, and the field
  // says so (CUL-1104).
  redFlagFloor: RedFlagFloor<VomitEditableFields> | null;
  saving: boolean;
  onSave: (next: VomitEditableFields) => void;
  onCancel: () => void;
}

export function VomitFieldsEditor({ initial, redFlagFloor, saving, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState<VomitEditableFields>(initial);
  const held = heldVomitRedFlags(draft, redFlagFloor);

  const set = <K extends keyof VomitEditableFields>(key: K, value: VomitEditableFields[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  // Single-select enum: tap the active chip to clear back to null (freely
  // editable — the owner can remove a value the AI guessed). ChipGroup's default
  // `allowDeselect` hands back that null itself, so this only routes the value.
  const pickOne = <K extends keyof VomitEditableFields>(key: K) =>
    (next: string | null) => set(key, next as VomitEditableFields[K]);

  const toggleContent = (value: string) => {
    const cur = draft.contents ?? [];
    const next = cur.includes(value) ? cur.filter((c) => c !== value) : [...cur, value];
    set('contents', next.length > 0 ? next : null);
  };

  return (
    <View style={styles.wrap}>
      <ThemedText style={styles.intro}>Correct anything that doesn't look right.</ThemedText>

      <EnumRow
        label="Colour"
        options={COLOUR_OPTIONS}
        value={draft.colour}
        onChange={pickOne('colour')}
      />
      <EnumRow
        label="Consistency"
        options={CONSISTENCY_OPTIONS}
        value={draft.consistency}
        onChange={pickOne('consistency')}
      />

      <View style={styles.field}>
        <ThemedText style={styles.fieldLabel}>Contents</ThemedText>
        <MultiChipGroup
          options={CONTENT_OPTIONS}
          values={draft.contents ?? []}
          onToggle={toggleContent}
          accessibilityLabel="Contents"
        />
      </View>

      <EnumRow
        label="Blood"
        options={BLOOD_OPTIONS}
        value={draft.blood_present}
        onChange={pickOne('blood_present')}
        note={held.includes('blood') ? heldWarningLine('blood', draft.blood_present, redFlagFloor?.values.blood_present ?? null, redFlagFloor?.source.blood ?? 'record') : null}
      />
      <EnumRow
        label="Foreign material"
        options={TRISTATE_OPTIONS}
        value={draft.foreign_material_present}
        onChange={pickOne('foreign_material_present')}
        note={held.includes('foreign_material') ? heldWarningLine('foreign_material', draft.foreign_material_present, null, redFlagFloor?.source.foreign_material ?? 'record') : null}
      />

      {/* The note is only meaningful when foreign material is present. */}
      {draft.foreign_material_present === 'yes' ? (
        <View style={styles.field}>
          <TextField
            label="What was it?"
            placeholder="e.g. a strand of thread"
            value={draft.foreign_material_note ?? ''}
            onChangeText={(t) => set('foreign_material_note', t)}
            maxLength={140}
          />
          <ThemedText style={styles.noteCue}>{FOREIGN_MATERIAL_CUE}</ThemedText>
        </View>
      ) : null}

      <TextField
        label="Description"
        placeholder="What it looked like (optional)"
        value={draft.description ?? ''}
        onChangeText={(t) => set('description', t)}
        multiline
        maxLength={300}
      />

      {/* Cancel and Save on the shared button (CUL-1912). Save's wait is the button's own
          loading state; Cancel is unavailable while it runs, as before. */}
      <View style={styles.actions}>
        <PrimaryButton label="Cancel" variant="secondary" onPress={onCancel} disabled={saving} style={styles.action} />
        <PrimaryButton label="Save" onPress={() => onSave(draft)} loading={saving} style={styles.action} />
      </View>
    </View>
  );
}

// A labelled closed-set single-select, on the shared ChipGroup (CUL-154): it wraps,
// announces as a radio group named for its field, and spaces its rows so a chip's
// vertical hitSlop never overlaps the row below. The hand-rolled row it replaced
// did none of the last two.
function EnumRow({
  label,
  options,
  value,
  onChange,
  note = null,
}: {
  label: string;
  options: VomitFieldOption[];
  value: string | null;
  onChange: (next: string | null) => void;
  // One quiet line under the chips (CUL-1104's held warning); none by default.
  note?: string | null;
}) {
  useLiveRegionAnnouncement(note);
  return (
    <View style={styles.field}>
      <ThemedText style={styles.fieldLabel}>{label}</ThemedText>
      <ChipGroup options={options} value={value} onChange={onChange} accessibilityLabel={label} />
      {/* Spoken when it appears: a VoiceOver user who taps Unclear hears why the warning
          stays, as a sighted one reads it (C-44: the live region is Android's half). */}
      {note ? (
        <ThemedText style={styles.intro} accessibilityLiveRegion="polite">
          {note}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: theme.space2,
    gap: theme.space2,
  },
  intro: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    lineHeight: theme.lineHeightSM,
  },
  field: {
    gap: theme.space0_75,
  },
  noteCue: {
    fontSize: theme.textXS,
    color: theme.colorTextTertiary,
    lineHeight: theme.lineHeightXS,
  },
  fieldLabel: {
    fontSize: theme.textSM,
    fontWeight: theme.fontWeightMedium,
    color: theme.colorTextSecondary,
  },
  actions: {
    flexDirection: 'row',
    gap: theme.space1_5,
    marginTop: theme.space1,
  },
  action: {
    flex: 1,
  },
});
