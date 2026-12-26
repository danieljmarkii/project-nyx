// Edit profile's save payload for the weight field (CUL-1283).
//
// The form shows the stored kilograms as pounds rounded to 0.1 lb and used to write
// that display back on every save, so renaming Nyx moved her 3.73 kg clinic weight to
// 3.72 kg (and, since migration 072, minted a pet_weight_displacements row of pure
// rounding). What is pinned here is the component's half: an untouched field sends no
// weight_kg to the server OR the store, and an edited one still does. The rule itself
// is swept over every NUMERIC(5,2) value in `lib/weightUnits.test.ts`.
//
// PROVEN BY MUTATION: restoring the unconditional
// `weight_kg: lbs != null && !isNaN(lbs) ? lbsToKg(lbs) : null` reds both
// "untouched" tests (the payload carries weight_kg: 3.72).

const mockEq = jest.fn();
const mockUpdate = jest.fn((..._a: unknown[]) => ({ eq: (...b: unknown[]) => mockEq(...b) }));
const mockFrom = jest.fn((..._a: unknown[]) => ({ update: (...b: unknown[]) => mockUpdate(...b) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: (...a: unknown[]) => mockFrom(...a) } }));

// Which saves take their turn behind a weigh-in's write (CUL-3379).
const mockTyped = jest.fn();
let mockNewerWeighIn = false;
jest.mock('../../lib/weight', () => ({
  ...jest.requireActual('../../lib/weight'),
  writeTypedProfileWeight: async (petId: string, send: () => Promise<{ error: unknown }>) => {
    mockTyped(petId);
    return { ...(await send()), newerWeighIn: mockNewerWeighIn };
  },
}));

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
let mockOnline = true;
jest.mock('../../hooks/useIsOnline', () => ({ useIsOnline: () => mockOnline }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { EditPetModal, WEIGHT_INVALID_LINE, isEditedWeightInvalid } from './EditPetModal';
import { usePetStore, type Pet } from '../../store/petStore';
import { kgToLbs, lbsToKg } from '../../lib/weightUnits';

const NYX: Pet = {
  id: 'pet-nyx',
  name: 'Nyx',
  species: 'cat',
  breed: null,
  date_of_birth: null,
  date_of_birth_precision: 'exact',
  sex: 'female',
  weight_kg: 3.73,
  photo_path: null,
};

function seed(pet: Pet) {
  usePetStore.setState({ pets: [pet], activePet: pet });
}

function sentUpdate(): Record<string, unknown> {
  expect(mockFrom).toHaveBeenCalledWith('pets');
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  return mockUpdate.mock.calls[0][0] as Record<string, unknown>;
}

// Cold-cache warm-up: the first render of a Modal tree transforms RN's lazy internals
// and can outrun the 5 s default on CI (the AddMedicationModal.test.tsx measurement).
beforeAll(() => {
  seed(NYX);
  render(<EditPetModal visible onClose={jest.fn()} />).unmount();
}, 60000);

beforeEach(() => {
  mockOnline = true;
  mockFrom.mockClear();
  mockUpdate.mockClear();
  mockTyped.mockClear();
  mockNewerWeighIn = false;
  mockEq.mockClear().mockResolvedValue({ error: null });
  seed(NYX);
});

describe('EditPetModal weight on save', () => {
  it('sends no weight_kg when only the name changed on a 3.73 kg pet', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);

    // The field shows the rounded display, the value the old save wrote back.
    expect(screen.getByDisplayValue('8.2')).toBeTruthy();

    fireEvent.changeText(screen.getByDisplayValue('Nyx'), 'Nyx II');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    const payload = sentUpdate();
    expect(payload.name).toBe('Nyx II');
    expect(payload).not.toHaveProperty('weight_kg');
    expect(mockTyped).not.toHaveBeenCalled();
    expect(mockEq).toHaveBeenCalledWith('id', NYX.id);
    // The store keeps the exact stored value too.
    expect(usePetStore.getState().activePet?.weight_kg).toBe(3.73);
    expect(usePetStore.getState().activePet?.name).toBe('Nyx II');
  });

  it('sends no weight_kg when the weight is typed away and back to the same number', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);

    const field = screen.getByDisplayValue('8.2');
    fireEvent.changeText(field, '8');
    fireEvent.changeText(screen.getByDisplayValue('8'), '8.2');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(sentUpdate()).not.toHaveProperty('weight_kg');
    expect(usePetStore.getState().activePet?.weight_kg).toBe(3.73);
  });

  it('still writes a weight the owner changed', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);

    fireEvent.changeText(screen.getByDisplayValue('8.2'), '9');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(sentUpdate().weight_kg).toBe(lbsToKg(9));
    expect(mockTyped).toHaveBeenCalledWith(NYX.id);
    expect(usePetStore.getState().activePet?.weight_kg).toBe(lbsToKg(9));
  });

  it('leaves the phone at a weigh-in logged while the save was out (CUL-3379)', async () => {
    mockNewerWeighIn = true;
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);
    fireEvent.changeText(screen.getByDisplayValue('8.2'), '9');
    fireEvent.changeText(screen.getByDisplayValue('Nyx'), 'Nyx II');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(usePetStore.getState().activePet).toMatchObject({ name: 'Nyx II', weight_kg: 3.73 });
  });

  it('writes a weight typed with a decimal comma in full (CUL-3370)', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);

    fireEvent.changeText(screen.getByDisplayValue('8.2'), '8,9');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(sentUpdate().weight_kg).toBe(lbsToKg(8.9));
  });

  it('still clears a weight the owner emptied', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);

    fireEvent.changeText(screen.getByDisplayValue('8.2'), '');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(sentUpdate()).toHaveProperty('weight_kg', null);
    expect(usePetStore.getState().activePet?.weight_kg).toBeNull();
  });
});

// CUL-1286 — an edited weight that cannot be stored never clears the weight. A lone
// "." used to write weight_kg: null; 900 lb used to reach the NUMERIC(5,2) column.
// PROVEN BY MUTATION: making isEditedWeightInvalid return false reds 7 tests: the "."
// and 900 lb component tests and the five invalid rows of the table below.
describe('EditPetModal weight validation', () => {
  it('"." typed over 8.2 disables Save, shows the hint, and never writes', () => {
    render(<EditPetModal visible onClose={jest.fn()} />);
    fireEvent.changeText(screen.getByDisplayValue('8.2'), '.');
    expect(screen.getByText(WEIGHT_INVALID_LINE)).toBeTruthy();
    const save = screen.getByLabelText('Save, check the weight');
    expect(save.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(save);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(usePetStore.getState().activePet?.weight_kg).toBe(3.73);
  });

  it('900 lb disables Save, shows the hint, and never writes', () => {
    render(<EditPetModal visible onClose={jest.fn()} />);
    fireEvent.changeText(screen.getByDisplayValue('8.2'), '900');
    expect(screen.getByText(WEIGHT_INVALID_LINE)).toBeTruthy();
    const save = screen.getByLabelText('Save, check the weight');
    expect(save.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(save);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('an emptied field shows no hint and still clears on Save', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);
    fireEvent.changeText(screen.getByDisplayValue('8.2'), '   ');
    expect(screen.queryByTestId('edit-pet-weight-invalid')).toBeNull();
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sentUpdate()).toHaveProperty('weight_kg', null);
  });

  it('500 lb is accepted at the bound', async () => {
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);
    fireEvent.changeText(screen.getByDisplayValue('8.2'), '500');
    expect(screen.queryByTestId('edit-pet-weight-invalid')).toBeNull();
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sentUpdate().weight_kg).toBe(lbsToKg(500));
  });
});

describe('isEditedWeightInvalid', () => {
  it.each([
    ['.', 3.73, true],
    ['900', 3.73, true],
    ['0', 3.73, true],
    ['-4', 3.73, true],
    ['500.1', null, true],
    ['', 3.73, false],
    ['  ', null, false],
    ['9', 3.73, false],
    ['500', 3.73, false],
    // CUL-3370: a comma is a decimal point; unreadable text never saves, stored weight or not.
    ['8,9', 3.73, false],
    ['8,9', null, false],
    ['8 9', 3.73, true],
    ['8 9', null, true],
    ['.', null, true],
    ['1,250', null, true],
    // Untouched legacy value above the bound: writes nothing, so it blocks nothing.
    [kgToLbs(300), 300, false],
  ])('%p over seeded %p → %p', (str, seeded, expected) => {
    expect(isEditedWeightInvalid(str as string, seeded as number | null)).toBe(expected);
  });
});

// CUL-1911 — the design round's P9: the field says it is the profile weight, not a weigh-in.
describe('EditPetModal weight note', () => {
  it('says the profile weight is not a weigh-in, naming the pet', () => {
    render(<EditPetModal visible onClose={jest.fn()} />);
    expect(
      screen.getByText('This is Nyx’s profile weight. To track a change over time, log a weigh-in.'),
    ).toBeTruthy();
  });

  it('an emptied name leaves Save disabled, and its label says why', () => {
    render(<EditPetModal visible onClose={jest.fn()} />);
    fireEvent.changeText(screen.getByDisplayValue('Nyx'), '  ');
    const save = screen.getByLabelText('Save, add a name first');
    expect(save.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(save);
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

// CUL-1911 — the design round's P8: offline is said before the owner types, and a failed
// save is said in place, never as an alert after the tap.
describe('EditPetModal offline and failed saves', () => {
  it('offline: the band names the pet, and Save waits with that reason', () => {
    mockOnline = false;
    render(<EditPetModal visible onClose={jest.fn()} />);
    expect(screen.getByText('You’re offline. Changes to Nyx’s profile can be saved once you’re back.')).toBeTruthy();
    const save = screen.getByLabelText('Save, you’re offline');
    fireEvent.press(save);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('a failed save keeps every typed value and says so in the band', async () => {
    mockEq.mockResolvedValueOnce({ error: { message: 'boom' } });
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const onClose = jest.fn();
    render(<EditPetModal visible onClose={onClose} />);
    fireEvent.changeText(screen.getByDisplayValue('Nyx'), 'Nyx II');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() => expect(screen.getByText('Couldn’t save. Your changes are still here.')).toBeTruthy());
    expect(screen.getByDisplayValue('Nyx II')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
