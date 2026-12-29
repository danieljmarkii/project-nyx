import { render, fireEvent, within } from '@testing-library/react-native';
import { VomitFieldsEditor } from './VomitFieldsEditor';
import { FOREIGN_MATERIAL_CUE } from '../../constants/eventNoteCue';
import type { VomitEditableFields } from '../../lib/analysis';
import { vomitRedFlagFloor } from '../../lib/photoRedFlagHold';
import { commonAncestor, facing, flat, owningTouchable } from '../../testUtils/tree';

// CUL-154 — the owner's correction editor for a vomit read, on the shared chip
// primitives. Two halves, split by required direction (C-18):
//   · GUARDS (red before the convergence): every single-select field is a labelled
//     radio group, Contents is a checkbox group, and two wrapped rows of chips do
//     not share a tap zone.
//   · REFACTOR SAFETY (green before and after): tap-to-clear still clears, and a
//     changed field still reaches Save.

jest.mock('../brand/WhorlSpinner', () => ({ WhorlSpinner: () => null }));

const INITIAL: VomitEditableFields = {
  colour: 'yellow',
  consistency: null,
  contents: ['bile'],
  blood_present: null,
  foreign_material_present: null,
  foreign_material_note: null,
  description: null,
};

function renderEditor(initial: VomitEditableFields = INITIAL) {
  const onSave = jest.fn();
  const utils = render(
    <VomitFieldsEditor initial={initial} redFlagFloor={null} saving={false} onSave={onSave} onCancel={() => {}} />,
  );
  return { ...utils, onSave };
}

describe('VomitFieldsEditor', () => {
  it('says What was it? may be printed, only while the box is there (CUL-3421)', () => {
    const { getByLabelText, getByText, getByPlaceholderText, queryByText } = renderEditor();
    expect(queryByText(FOREIGN_MATERIAL_CUE)).toBeNull();
    fireEvent.press(within(getByLabelText('Foreign material')).getByRole('radio', { name: 'Yes' }));
    expect(getByText('What was it?')).toBeTruthy();
    expect(getByText(FOREIGN_MATERIAL_CUE)).toBeTruthy();
    // Still there once she has typed.
    fireEvent.changeText(getByPlaceholderText('e.g. a strand of thread'), 'string from a toy');
    expect(getByText(FOREIGN_MATERIAL_CUE)).toBeTruthy();
  });

  it.each(['Colour', 'Consistency', 'Blood', 'Foreign material'])(
    'renders %s as a labelled radio group',
    (field) => {
      const { getByLabelText } = renderEditor();
      const group = getByLabelText(field);
      expect(group.props.accessibilityRole).toBe('radiogroup');
      expect(within(group).getAllByRole('radio').length).toBeGreaterThan(1);
    },
  );

  it('marks the stored single-select value as the selected radio', () => {
    const { getByLabelText } = renderEditor();
    const colour = within(getByLabelText('Colour'));
    expect(colour.getByRole('radio', { name: 'Yellow' }).props.accessibilityState.selected).toBe(true);
    expect(colour.getByRole('radio', { name: 'Green' }).props.accessibilityState.selected).toBe(false);
  });

  it('renders Contents as checkboxes carrying their checked state', () => {
    const { getByLabelText } = renderEditor();
    const contents = within(getByLabelText('Contents'));
    expect(contents.getByRole('checkbox', { name: 'Bile' }).props.accessibilityState.checked).toBe(true);
    expect(contents.getByRole('checkbox', { name: 'Foam' }).props.accessibilityState.checked).toBe(false);
  });

  // C-5: two wrapped rows face each other vertically, each chip reaching its full
  // vertical hitSlop into the gap. Read the RENDERED row gap off the flattened
  // style and the RENDERED reach off the chip, never restated tokens.
  //
  // Found by the chip's own (unique) label rather than the group's, so the pre-fix
  // tree reaches the gap assertion and reds ON it, not on a missing label.
  it.each([
    ['Colour', 'Yellow', 'Green'],
    ['Contents', 'Bile', 'Foam'],
  ])('keeps vertically adjacent chips in %s from sharing a tap zone', (_field, a, b) => {
    const { getByText } = renderEditor();
    const chipA = owningTouchable(getByText(a));
    const chipB = owningTouchable(getByText(b));
    const row = commonAncestor(chipA, chipB);
    const rowGap = flat(row).rowGap ?? flat(row).gap ?? 0;
    // A wrapped chip faces the one below it across the row gap: its bottom reach
    // plus the lower chip's top reach, both off the rendered hitSlop.
    const reach = facing(chipA, 'bottom') + facing(chipB, 'top');
    expect(reach).toBeGreaterThan(0); // non-vacuity: the chips really do reach
    expect(rowGap).toBeGreaterThanOrEqual(reach);
  });

  // The refactor-safety half queries by chip text alone (each label below is unique
  // on this editor), so it runs unchanged against the pre-convergence tree.
  it('re-tapping the selected value clears it to null on Save (tap-to-clear)', () => {
    const { getByText, onSave } = renderEditor();
    fireEvent.press(getByText('Yellow'));
    fireEvent.press(getByText('Save'));
    expect(onSave).toHaveBeenCalledWith({ ...INITIAL, colour: null });
  });

  it('a new pick and a Contents toggle both reach Save', () => {
    const { getByText, onSave } = renderEditor();
    fireEvent.press(getByText('Foamy'));
    fireEvent.press(getByText('Bile'));
    fireEvent.press(getByText('Foam'));
    fireEvent.press(getByText('Save'));
    expect(onSave).toHaveBeenCalledWith({ ...INITIAL, consistency: 'foamy', contents: ['foam'] });
  });

  it('clearing the last Contents chip stores null, not an empty list', () => {
    const { getByText, onSave } = renderEditor();
    fireEvent.press(getByText('Bile'));
    fireEvent.press(getByText('Save'));
    expect(onSave).toHaveBeenCalledWith({ ...INITIAL, contents: null });
  });
});

// CUL-1104 — Unclear (or a cleared chip) over a red flag the photo raised: the form says
// the warning stays, and why, before Save. A definite "None visible" never shows it.
describe('CUL-1104 — the held-warning line', () => {
  const PHOTO: VomitEditableFields = { ...INITIAL, blood_present: 'fresh_red', foreign_material_present: 'yes' };
  const BLOOD_LINE = 'Unclear is a fair answer. The photo showed fresh red blood, so the warning stays.';
  const FOREIGN_LINE = 'Unclear is a fair answer. The photo showed something that may not be food, so the warning stays.';

  function renderHeld(initial: VomitEditableFields, photoRead: VomitEditableFields | null = PHOTO) {
    return render(
      <VomitFieldsEditor initial={initial} redFlagFloor={vomitRedFlagFloor(photoRead, initial)} saving={false} onSave={jest.fn()} onCancel={() => {}} />,
    );
  }

  it('shows under Blood when the owner picks Unclear over a photo positive, and leaves on None visible', () => {
    const { getByLabelText, queryByText } = renderHeld(PHOTO);
    expect(queryByText(BLOOD_LINE)).toBeNull();
    fireEvent.press(within(getByLabelText('Blood')).getByText('Unclear'));
    expect(queryByText(BLOOD_LINE)).not.toBeNull();
    fireEvent.press(within(getByLabelText('Blood')).getByText('None visible'));
    expect(queryByText(BLOOD_LINE)).toBeNull();
  });

  it('shows on an existing row whose Unclear already sits over the photo positive', () => {
    const { queryByText } = renderHeld({ ...PHOTO, blood_present: 'unsure', foreign_material_present: 'unsure' });
    expect(queryByText(BLOOD_LINE)).not.toBeNull();
    expect(queryByText(FOREIGN_LINE)).not.toBeNull();
  });

  it('a cleared chip says the same, without the "Unclear" lead', () => {
    const { queryByText } = renderHeld({ ...PHOTO, blood_present: null });
    expect(queryByText('The photo showed fresh red blood, so the warning stays.')).not.toBeNull();
  });

  it('a positive the record holds with none in the photo read is held and named as the record', () => {
    const { getByLabelText, queryByText } = renderHeld({ ...INITIAL, blood_present: 'fresh_red' }, { ...INITIAL, blood_present: 'none_visible' });
    fireEvent.press(within(getByLabelText('Blood')).getByText('Unclear'));
    expect(queryByText('Unclear is a fair answer. This log already records fresh red blood, so the warning stays.')).not.toBeNull();
  });

  it('says nothing without a photo positive', () => {
    const { queryByText } = renderHeld({ ...INITIAL, blood_present: 'unsure' }, null);
    expect(queryByText(/so the warning stays/)).toBeNull();
  });
});
