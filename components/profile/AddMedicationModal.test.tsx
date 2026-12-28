// The regimen setup modal's WRITE PATH (CUL-901 / VV-3).
//
// This file did not exist before VV-3, and the gap is the point: the modal wrote a
// medication straight to PostgREST for its whole life, so its offline behaviour —
// an Alert and no row — was never asserted anywhere, and nothing would have gone red
// when the after-visit screen inherited it.
//
// What is pinned here is only what this component OWNS: that the two buttons reach
// the local-first write path, with what the owner typed, and that the parent is
// handed back a regimen carrying the id the write returned (VV-4's plan row needs to
// name what it just created). The write's own behaviour — the row, `synced = 0`, the
// visit link, the queue predicate — is proven against a real SQLite engine in
// `lib/medicationSetup.test.ts`, not restated here.
//
// PROVEN BY MUTATION, not by reading: restoring the pre-VV-3 `handleSave` (the
// `supabase.from('medications').insert(...)` branch) reds "saves a new regimen
// through the local-first write path" and "never touches the network directly".

const mockLibrary = jest.fn().mockResolvedValue([]);
jest.mock('../../lib/db', () => ({ getLibraryMedications: () => mockLibrary() }));
const mockLooseDoses = jest.fn().mockResolvedValue(null);
jest.mock('../../lib/visitProposalRecord', () => ({ readLooseDoses: (...a: unknown[]) => mockLooseDoses(...a) }));

const mockStartRegimen = jest.fn();
const VISIT_LINK = {
  kind: 'course',
  linked: false,
  visitDay: '2026-09-16',
  verdict: { allowed: false, reason: 'started_after_visit', startedOn: '2026-12-01', afterDay: '2026-11-14' },
};
const mockUpdateRegimen = jest.fn();
jest.mock('../../lib/medicationSetup', () => ({
  startRegimen: (...a: unknown[]) => mockStartRegimen(...a),
  updateRegimen: (...a: unknown[]) => mockUpdateRegimen(...a),
  endRegimen: jest.fn(),
}));

// The network, present ONLY so the suite can assert nothing reaches it. A bare
// jest.fn() would let a reintroduced `.from('medications').insert()` chain resolve
// undefined and throw somewhere unhelpful; this makes the intent legible.
const mockFrom = jest.fn((..._a: unknown[]) => {
  throw new Error('the modal must not write through supabase');
});
jest.mock('../../lib/supabase', () => ({ supabase: { from: (...a: unknown[]) => mockFrom(...a) } }));

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { AddMedicationModal, visitAnswered, type Regimen } from './AddMedicationModal';
import { DOSE_CUE, INDICATION_CUE, SCHEDULE_NOTE_CUE } from '../../constants/eventNoteCue';
import { usePetStore } from '../../store/petStore';

const PET = 'pet-1';

const EXISTING: Regimen = {
  id: 'med-1',
  pet_id: PET,
  medication_item_id: null,
  drug_name: 'prednisolone',
  dose_amount: '5 mg',
  route: 'oral',
  doses_per_day: 2,
  schedule_notes: null,
  indication: null,
  prescribed_by: null,
  started_at: '2026-09-01',
  target_duration_days: null,
  target_duration_doses: null,
  status: 'active',
  ended_at: null,
};

function renderModal(props: Partial<React.ComponentProps<typeof AddMedicationModal>> = {}) {
  const onAdded = jest.fn();
  const onUpdated = jest.fn();
  const onClose = jest.fn();
  render(
    <AddMedicationModal
      visible
      petId={PET}
      onClose={onClose}
      onAdded={onAdded}
      onUpdated={onUpdated}
      {...props}
    />,
  );
  return { onAdded, onUpdated, onClose };
}

// COLD-CACHE WARM-UP, with its own timeout, and it is not ceremony: measured, the
// FIRST render of this tree costs ~5.5 s on an empty jest cache and ~0.1 s after,
// because jest-expo transforms React Native's lazily-`require`d internals (Modal,
// ScrollView, the pressables) during render rather than at import. CI always runs
// cold, so whichever test rendered first would have blown the 5 s default and gone
// red on a change it had nothing to do with. Paying it in a hook keeps every TEST on
// the default bound, so a genuine hang still reports in five seconds rather than
// thirty. Raising `jest.setTimeout` for the file would have hidden that instead.
beforeAll(() => {
  const tree = render(
    <AddMedicationModal
      visible
      petId={PET}
      onClose={jest.fn()}
      onAdded={jest.fn()}
      onUpdated={jest.fn()}
    />,
  );
  tree.unmount();
}, 60000);

beforeEach(() => {
  mockStartRegimen.mockClear().mockResolvedValue({ id: 'regimen-9', visitLink: VISIT_LINK });
  mockUpdateRegimen.mockClear().mockResolvedValue(undefined);
  mockFrom.mockClear();
  usePetStore.setState({
    pets: [{ id: PET, name: 'Mochi', species: 'dog' } as never],
    activePet: { id: PET, name: 'Mochi', species: 'dog' } as never,
  });
});

describe('the boxes the report prints say so (CUL-3417, CUL-3421)', () => {
  const visit = { visitId: 'visit-sep16', visitDay: '2026-09-16', name: 'Motozol', quote: 'Motozol. Once a day.', petName: 'Nyx' };
  it.each([['adding', {}], ['editing', { existingRegimen: { ...EXISTING, schedule_notes: '8am and 8pm' } }], ['a visit’s medicine', { visit }]])('%s shows a line under Dose, Schedule notes and What it’s for', (_n, props) => {
    renderModal(props);
    // Which line sits under which box is the guard's to hold; the words are the same today.
    expect(screen.getAllByText(/printed on the vet report/i).map((n) => n.props.children)).toEqual([
      DOSE_CUE, SCHEDULE_NOTE_CUE, INDICATION_CUE,
    ]);
  });
});

describe('adding a medication', () => {
  it('saves a new regimen through the local-first write path', async () => {
    const { onAdded, onClose } = renderModal();

    fireEvent.changeText(screen.getByPlaceholderText('e.g. Prednisolone'), 'gabapentin');
    fireEvent.changeText(screen.getByPlaceholderText('e.g. 1 tablet, 5 mg, 0.5 mL'), '100 mg');
    fireEvent.press(screen.getByText('Add'));

    await waitFor(() => expect(mockStartRegimen).toHaveBeenCalledTimes(1));
    const [input] = mockStartRegimen.mock.calls[0];
    expect(input.petId).toBe(PET);
    expect(input.payload.drug_name).toBe('gabapentin');
    expect(input.payload.dose_amount).toBe('100 mg');

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // The parent is handed the id the write returned, not one it has to go and find.
    await waitFor(() =>
      expect(onAdded).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'regimen-9',
          pet_id: PET,
          drug_name: 'gabapentin',
          status: 'active',
          ended_at: null,
        }),
        // CUL-3053: what the writer did with the visit link reaches the host unchanged.
        VISIT_LINK,
      ),
    );
  });

  it('never touches the network directly', async () => {
    renderModal();
    fireEvent.changeText(screen.getByPlaceholderText('e.g. Prednisolone'), 'gabapentin');
    fireEvent.press(screen.getByText('Add'));

    await waitFor(() => expect(mockStartRegimen).toHaveBeenCalled());
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('says nothing when the device is offline — the row is queued, not lost', async () => {
    // The behaviour this whole PR exists for. `startRegimen` resolves offline (its
    // flush is fire-and-forget), so there is no alert and no error state: the owner
    // in a clinic car park sees the course appear, exactly as they would on wifi.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { onAdded } = renderModal();

    fireEvent.changeText(screen.getByPlaceholderText('e.g. Prednisolone'), 'gabapentin');
    fireEvent.press(screen.getByText('Add'));

    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('still tells the owner when the DEVICE write fails', async () => {
    // Local-first removes the network failure, not every failure. A write that does
    // not land must never look like one that did.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockStartRegimen.mockRejectedValue(new Error('disk full'));
    const { onAdded, onClose } = renderModal();

    fireEvent.changeText(screen.getByPlaceholderText('e.g. Prednisolone'), 'gabapentin');
    fireEvent.press(screen.getByText('Add'));

    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.any(String)));
    expect(onAdded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('refuses to write with no drug name — the one required column', async () => {
    renderModal();
    fireEvent.press(screen.getByText('Add'));
    expect(mockStartRegimen).not.toHaveBeenCalled();
  });
});

describe('editing a medication', () => {
  it('edits through the local-first path and hands back the merged regimen', async () => {
    const { onUpdated, onClose } = renderModal({ existingRegimen: EXISTING });

    fireEvent.changeText(screen.getByPlaceholderText('e.g. 1 tablet, 5 mg, 0.5 mL'), '2.5 mg');
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() => expect(mockUpdateRegimen).toHaveBeenCalledTimes(1));
    const [id, payload] = mockUpdateRegimen.mock.calls[0];
    expect(id).toBe('med-1');
    expect(payload.dose_amount).toBe('2.5 mg');
    expect(mockStartRegimen).not.toHaveBeenCalled();

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // The row's identity and lifecycle survive an edit: this used to come back from
    // the server, and now it is carried, so a dropped key would silently blank a
    // column on the card.
    await waitFor(() =>
      expect(onUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'med-1',
          pet_id: PET,
          status: 'active',
          ended_at: null,
          dose_amount: '2.5 mg',
          drug_name: 'prednisolone',
        }),
      ),
    );
  });

  it('does not report an edit that wrote nothing', async () => {
    // `onUpdated` used to be called unconditionally after the await, so a write that
    // matched no local row still repainted the card with the new dose — the card
    // would show a correction that exists nowhere. `updateRegimen` now throws on a
    // zero-row match; this is the half that proves the modal honours it.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockUpdateRegimen.mockRejectedValue(new Error('matched no local row'));
    const { onUpdated, onClose } = renderModal({ existingRegimen: EXISTING });

    fireEvent.changeText(screen.getByPlaceholderText('e.g. 1 tablet, 5 mg, 0.5 mL'), '2.5 mg');
    fireEvent.press(screen.getByText('Save'));

    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.any(String)));
    expect(onUpdated).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});


// ── CUL-3037: visit mode (round 7 rules 1 and 2, mock G4) ──────────────────────────────────
//
// Opened from a summary's proposal after the owner tapped the quote (CUL-3085 b). The name is
// set and NOTHING ELSE from the vet's words; Frequency, Started and Course length hold Add off
// until answered; the save carries the visit and the origin marker.
describe('visit mode (CUL-3037)', () => {
  const VISIT = { visitId: 'visit-sep16', visitDay: '2026-09-16', name: 'Motozol', quote: 'Treat left ear. Motozol. Once a day.', petName: 'Nyx' };

  beforeEach(() => {
    mockLibrary.mockReset().mockResolvedValue([]);
    mockLooseDoses.mockReset().mockResolvedValue(null);
  });

  it('opens with the name and the quote, and nothing else filled, even where the notes say "Once a day"', async () => {
    renderModal({ visit: VISIT, petId: PET });
    expect(screen.getByText('Add Nyx’s medication')).toBeTruthy();
    expect(screen.getByDisplayValue('Motozol')).toBeTruthy();
    expect(screen.getByText('“Treat left ear. Motozol. Once a day.”')).toBeTruthy();
    expect(screen.getByPlaceholderText('e.g. 1 tablet, 5 mg, 0.5 mL').props.value).toBe('');
    expect(screen.getByText('Pick the day you started')).toBeTruthy();
    // No frequency chip is selected: "Once a day" is not lit, and no length is chosen.
    const lit = screen.queryAllByRole('radio').filter((n) => n.props.accessibilityState?.checked || n.props.accessibilityState?.selected);
    expect(lit).toEqual([]);
    await waitFor(() => expect(mockLooseDoses).toHaveBeenCalledWith(PET, 'Motozol'));
  });

  it('holds Add off until frequency, start and length are answered: an unanswered length never reaches startRegimen', async () => {
    renderModal({ visit: VISIT, petId: PET });
    fireEvent.press(screen.getByTestId('medication-save'));
    fireEvent.press(screen.getByText('Once a day'));
    fireEvent.press(screen.getByTestId('medication-started'));
    fireEvent.press(screen.getByTestId('medication-started')); // closed on the day shown: answered
    fireEvent.press(screen.getByTestId('medication-save'));
    await Promise.resolve();
    expect(mockStartRegimen).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('Ongoing'));
    fireEvent.press(screen.getByTestId('medication-save'));
    await waitFor(() => expect(mockStartRegimen).toHaveBeenCalledTimes(1));
    const [input] = mockStartRegimen.mock.calls[0];
    expect(input).toMatchObject({ petId: PET, vetVisitId: 'visit-sep16', visitOrigin: 'summary_made', endedAt: null });
    expect(input.payload).toMatchObject({ drug_name: 'Motozol', dose_amount: null, doses_per_day: 1, target_duration_days: null });
  });

  it('binds the name to a library item with the same name key, and fills no route from it (S3)', async () => {
    mockLibrary.mockResolvedValue([{ id: 'item-moto', generic_name: 'Motozol', brand_name: null, default_route: 'otic' }]);
    renderModal({ visit: { ...VISIT, name: 'MOTOZOL' }, petId: PET });
    await waitFor(() => expect(screen.getByDisplayValue('Motozol')).toBeTruthy());
    fireEvent.press(screen.getByText('Twice a day'));
    fireEvent.press(screen.getByTestId('medication-started'));
    fireEvent.press(screen.getByTestId('medication-started'));
    fireEvent.press(screen.getByText('Ongoing'));
    fireEvent.press(screen.getByTestId('medication-save'));
    await waitFor(() => expect(mockStartRegimen).toHaveBeenCalledTimes(1));
    expect(mockStartRegimen.mock.calls[0][0].payload).toMatchObject({ medication_item_id: 'item-moto', route: null });
  });

  it('shows doses already logged with no course, and never moves them (S3)', async () => {
    mockLooseDoses.mockResolvedValue({ count: 3, firstOn: '2026-11-10' });
    renderModal({ visit: VISIT, petId: PET });
    await waitFor(() => expect(screen.getByTestId('medication-loose-doses')).toBeTruthy());
    expect(screen.getByTestId('medication-loose-doses').props.children).toMatch(/^3 doses of Motozol logged with no course, first Nov 10/);
  });

  it('the shipped form is unchanged without a visit: Started defaults to today, Once a day lit, Add on with a name', () => {
    renderModal();
    expect(screen.queryByText('Pick the day you started')).toBeNull();
    expect(screen.queryByTestId('medication-visit-quote')).toBeNull();
    expect(screen.queryByTestId('medication-ended')).toBeNull();
    // The non-vacuity floor for visit mode's "nothing lit": the shipped form lights its defaults.
    const lit = screen.queryAllByRole('radio').filter((n) => n.props.accessibilityState?.checked || n.props.accessibilityState?.selected);
    expect(lit.length).toBeGreaterThan(0);
  });
});

describe('visitAnswered (round 7 rule 2)', () => {
  const base = { frequencyPicked: true, startPicked: true, durationMode: 'ongoing' as const, targetDuration: '', startedOn: '2026-09-16', endedOn: null };
  it('needs every answer', () => {
    expect(visitAnswered(base)).toBe(true);
    expect(visitAnswered({ ...base, frequencyPicked: false })).toBe(false);
    expect(visitAnswered({ ...base, startPicked: false })).toBe(false);
    expect(visitAnswered({ ...base, durationMode: null })).toBe(false);
  });
  it('"Set an end" with no number is unanswered, never ongoing', () => {
    expect(visitAnswered({ ...base, durationMode: 'fixed', targetDuration: '' })).toBe(false);
    expect(visitAnswered({ ...base, durationMode: 'fixed', targetDuration: '0' })).toBe(false);
    expect(visitAnswered({ ...base, durationMode: 'fixed', targetDuration: '10' })).toBe(true);
  });
  it('an end day answers the length: a course already over needs no Ongoing or Set an end', () => {
    expect(visitAnswered({ ...base, durationMode: null, endedOn: '2026-09-26' })).toBe(true);
    expect(visitAnswered({ ...base, durationMode: null, endedOn: null })).toBe(false);
  });

  it('an end day before the start is refused', () => {
    expect(visitAnswered({ ...base, endedOn: '2026-09-10' })).toBe(false);
    expect(visitAnswered({ ...base, endedOn: '2026-09-20' })).toBe(true);
  });
});
