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
// Done at the write, inside build*EditWrite, with the floor a REQUIRED argument, so no
// caller can write an owner edit without it.
//
// THE FLOOR IS TWO SOURCES, not one (adversarial pass 1). A positive can sit on the column
// with no positive in ai_raw_payload: the CUL-2808 presence write puts a red flag the photo
// raised on the column when a re-read's write-back fails, and leaves the payload alone by
// design; and an owner can raise a flag the photo missed. Every reader warns off the column,
// so a non-answer must never lower THE VALUE IT OVERWRITES either. The floor is the photo
// read's positive and the opened row's positive, the row's winning (it is what the readers
// show). Its `source` keeps the form line honest about where the finding came from.

/** The photo read's original values (`extract*EditableFromPayload(row.ai_raw_payload)`), or null with no read. */
export type PhotoRead<T> = T | null;

/** Where a held finding came from: the photo read itself, or the record it sits on. */
export type FloorSource = 'photo' | 'record';

/** The fields a non-answer would clear, for the form's line. */
export type HeldRedFlagField = 'blood' | 'foreign_material';

/**
 * The positives an owner non-answer may not lower. `values` holds the floor's value for each
 * red-flag field (null where there is none); `source` says where each came from.
 */
export interface RedFlagFloor<T> {
  values: T;
  source: Record<HeldRedFlagField, FloorSource | null>;
}

const VOMIT_BLOOD_POSITIVE: ReadonlySet<string> = new Set(['fresh_red', 'coffee_ground']);

function vomitBloodPositive(v: string | null | undefined): v is string {
  return typeof v === 'string' && VOMIT_BLOOD_POSITIVE.has(v);
}

/** The owner's answer reads as "not saying no": Unclear, or the chip cleared. */
function isNonAnswer(v: string | null | undefined): boolean {
  return v == null || v === 'unsure';
}

/**
 * The vomit floor from the photo read and the row as the editor opened on it (the values
 * the write overwrites). Null when neither holds a positive.
 */
export function vomitRedFlagFloor(
  photo: PhotoRead<VomitEditableFields>,
  opened: VomitEditableFields | null,
): RedFlagFloor<VomitEditableFields> | null {
  const photoBlood = vomitBloodPositive(photo?.blood_present) ? photo!.blood_present : null;
  const openedBlood = vomitBloodPositive(opened?.blood_present) ? opened!.blood_present : null;
  const blood = openedBlood ?? photoBlood;
  const photoForeign = photo?.foreign_material_present === 'yes';
  const openedForeign = opened?.foreign_material_present === 'yes';
  if (!blood && !photoForeign && !openedForeign) return null;
  return {
    values: {
      colour: null, consistency: null, contents: null, description: null,
      blood_present: blood,
      foreign_material_present: photoForeign || openedForeign ? 'yes' : null,
      foreign_material_note:
        (openedForeign ? normText(opened?.foreign_material_note) : null) ??
        (photoForeign ? normText(photo?.foreign_material_note) : null),
    },
    source: {
      blood: blood ? (blood === photoBlood ? 'photo' : 'record') : null,
      foreign_material: photoForeign ? 'photo' : openedForeign ? 'record' : null,
    },
  };
}

/** The stool floor; the blood type rides with its presence, the row's winning. */
export function stoolRedFlagFloor(
  photo: PhotoRead<StoolEditableFields>,
  opened: StoolEditableFields | null,
): RedFlagFloor<StoolEditableFields> | null {
  const photoBlood = photo?.stool_blood_present === 'yes';
  const openedBlood = opened?.stool_blood_present === 'yes';
  const photoForeign = photo?.foreign_material_present === 'yes';
  const openedForeign = opened?.foreign_material_present === 'yes';
  if (!photoBlood && !openedBlood && !photoForeign && !openedForeign) return null;
  const bloodType = openedBlood ? (opened?.stool_blood_type ?? null) : photoBlood ? (photo?.stool_blood_type ?? null) : null;
  return {
    values: {
      stool_consistency: null, stool_colour: null, stool_content: null, stool_mucus_present: null, description: null,
      stool_blood_present: photoBlood || openedBlood ? 'yes' : null,
      stool_blood_type: bloodType,
      foreign_material_present: photoForeign || openedForeign ? 'yes' : null,
      foreign_material_note:
        (openedForeign ? normText(opened?.foreign_material_note) : null) ??
        (photoForeign ? normText(photo?.foreign_material_note) : null),
    },
    source: {
      blood: photoBlood || openedBlood
        ? (photoBlood && (!openedBlood || (opened?.stool_blood_type ?? null) === (photo?.stool_blood_type ?? null)) ? 'photo' : 'record')
        : null,
      foreign_material: photoForeign ? 'photo' : openedForeign ? 'record' : null,
    },
  };
}

export function heldVomitRedFlags(
  draft: VomitEditableFields,
  floor: RedFlagFloor<VomitEditableFields> | null,
): HeldRedFlagField[] {
  if (!floor) return [];
  const held: HeldRedFlagField[] = [];
  if (floor.values.blood_present && isNonAnswer(draft.blood_present)) held.push('blood');
  if (floor.values.foreign_material_present === 'yes' && isNonAnswer(draft.foreign_material_present)) {
    held.push('foreign_material');
  }
  return held;
}

export function heldStoolRedFlags(
  draft: StoolEditableFields,
  floor: RedFlagFloor<StoolEditableFields> | null,
): HeldRedFlagField[] {
  if (!floor) return [];
  const held: HeldRedFlagField[] = [];
  if (floor.values.stool_blood_present === 'yes' && isNonAnswer(draft.stool_blood_present)) held.push('blood');
  if (floor.values.foreign_material_present === 'yes' && isNonAnswer(draft.foreign_material_present)) {
    held.push('foreign_material');
  }
  return held;
}

/** The edit as it is written: each held field carries the floor's positive back. */
export function holdVomitRedFlags(
  edits: VomitEditableFields,
  floor: RedFlagFloor<VomitEditableFields> | null,
): VomitEditableFields {
  const held = heldVomitRedFlags(edits, floor);
  if (!floor || held.length === 0) return edits;
  return {
    ...edits,
    ...(held.includes('blood') ? { blood_present: floor.values.blood_present } : {}),
    ...(held.includes('foreign_material')
      ? {
          foreign_material_present: 'yes',
          // The owner's own words win; the floor's describe the finding otherwise.
          foreign_material_note: normText(edits.foreign_material_note) ?? floor.values.foreign_material_note,
        }
      : {}),
  };
}

export function holdStoolRedFlags(
  edits: StoolEditableFields,
  floor: RedFlagFloor<StoolEditableFields> | null,
): StoolEditableFields {
  const held = heldStoolRedFlags(edits, floor);
  if (!floor || held.length === 0) return edits;
  return {
    ...edits,
    ...(held.includes('blood')
      ? { stool_blood_present: 'yes', stool_blood_type: floor.values.stool_blood_type }
      : {}),
    ...(held.includes('foreign_material')
      ? {
          foreign_material_present: 'yes',
          foreign_material_note: normText(edits.foreign_material_note) ?? floor.values.foreign_material_note,
        }
      : {}),
  };
}

// The opened row's values off the save's compare-and-set base: `shown` holds every editable
// column's pre-edit value (CUL-1356), so it is exactly what the write overwrites.
function shownText(shown: Record<string, unknown>, k: string): string | null {
  return typeof shown[k] === 'string' ? (shown[k] as string) : null;
}

export function vomitOpenedFromShown(shown: Record<string, unknown>): VomitEditableFields {
  return {
    colour: null, consistency: null, contents: null, description: null,
    blood_present: shownText(shown, 'blood_present'),
    foreign_material_present: shownText(shown, 'foreign_material_present'),
    foreign_material_note: shownText(shown, 'foreign_material_note'),
  };
}

export function stoolOpenedFromShown(shown: Record<string, unknown>): StoolEditableFields {
  return {
    stool_consistency: null, stool_colour: null, stool_content: null, stool_mucus_present: null, description: null,
    stool_blood_present: shownText(shown, 'stool_blood_present'),
    stool_blood_type: shownText(shown, 'stool_blood_type'),
    foreign_material_present: shownText(shown, 'foreign_material_present'),
    foreign_material_note: shownText(shown, 'foreign_material_note'),
  };
}
