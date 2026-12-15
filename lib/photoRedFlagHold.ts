// "Unclear" never clears a photo's red flag (CUL-1104). Pure: no Supabase, no React, so
// the field editors and the screens' tests import the real rule (C-34: a pure rule is
// never mocked). lib/analysis.ts applies it inside every owner-edit write.
import type { VomitEditableFields, StoolEditableFields } from './analysis';

function normText(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t.length > 0 ? t : null;
}

// ── "Unclear" never clears a photo's red flag (CUL-1104) ──────────────────────
// Home's red-flag card, the vet report's safety line and Ask all read a flag as
// PRESENT only off the current column (vomit blood fresh_red / coffee_ground; stool
// blood and foreign material `yes`). So an owner edit writing `unsure` (or a cleared
// null) over a positive the photo read raised used to delete the warning exactly as
// "None visible" does. An owner's "I can't tell" is an absence of confirmation, not a
// negative (clinical-guardrails: escalate on presence, never reassure on absence), so
// the EDIT keeps the photo's positive; the readers stay one-input (they never learn
// ai_raw_payload, CUL-1101's sanity check). Only a definite negative ("None visible" /
// "No") still changes the value: disputing a flag is CUL-1101's, not this rule's.
//
// Done at the write, inside build*EditWrite, with the photo read a REQUIRED argument,
// so no caller can write an owner edit without the floor.

/** The photo read's original values (`extract*EditableFromPayload(row.ai_raw_payload)`), or null with no read. */
export type PhotoRead<T> = T | null;

const VOMIT_BLOOD_POSITIVE: ReadonlySet<string> = new Set(['fresh_red', 'coffee_ground']);

/** The owner's answer reads as "not saying no": Unclear, or the chip cleared. */
function isNonAnswer(v: string | null | undefined): boolean {
  return v == null || v === 'unsure';
}

/** The fields whose photo positive a non-answer would clear, for the form's line. */
export type HeldRedFlagField = 'blood' | 'foreign_material';

export function heldVomitRedFlags(
  draft: VomitEditableFields,
  photo: PhotoRead<VomitEditableFields>,
): HeldRedFlagField[] {
  if (!photo) return [];
  const held: HeldRedFlagField[] = [];
  if (photo.blood_present && VOMIT_BLOOD_POSITIVE.has(photo.blood_present) && isNonAnswer(draft.blood_present)) {
    held.push('blood');
  }
  if (photo.foreign_material_present === 'yes' && isNonAnswer(draft.foreign_material_present)) {
    held.push('foreign_material');
  }
  return held;
}

export function heldStoolRedFlags(
  draft: StoolEditableFields,
  photo: PhotoRead<StoolEditableFields>,
): HeldRedFlagField[] {
  if (!photo) return [];
  const held: HeldRedFlagField[] = [];
  if (photo.stool_blood_present === 'yes' && isNonAnswer(draft.stool_blood_present)) held.push('blood');
  if (photo.foreign_material_present === 'yes' && isNonAnswer(draft.foreign_material_present)) {
    held.push('foreign_material');
  }
  return held;
}

/** The edit as it is written: each held field carries the photo's positive back. */
export function holdVomitRedFlags(
  edits: VomitEditableFields,
  photo: PhotoRead<VomitEditableFields>,
): VomitEditableFields {
  const held = heldVomitRedFlags(edits, photo);
  if (!photo || held.length === 0) return edits;
  return {
    ...edits,
    ...(held.includes('blood') ? { blood_present: photo.blood_present } : {}),
    ...(held.includes('foreign_material')
      ? {
          foreign_material_present: 'yes',
          // The owner's own words win; the photo's describe the finding otherwise.
          foreign_material_note: normText(edits.foreign_material_note) ?? photo.foreign_material_note,
        }
      : {}),
  };
}

export function holdStoolRedFlags(
  edits: StoolEditableFields,
  photo: PhotoRead<StoolEditableFields>,
): StoolEditableFields {
  const held = heldStoolRedFlags(edits, photo);
  if (!photo || held.length === 0) return edits;
  return {
    ...edits,
    ...(held.includes('blood')
      ? { stool_blood_present: 'yes', stool_blood_type: photo.stool_blood_type }
      : {}),
    ...(held.includes('foreign_material')
      ? {
          foreign_material_present: 'yes',
          foreign_material_note: normText(edits.foreign_material_note) ?? photo.foreign_material_note,
        }
      : {}),
  };
}

