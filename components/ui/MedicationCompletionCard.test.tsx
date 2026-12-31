// B-157 (CUL-284) — the §6.4 double-dose note, rendered on the medication completion
// card at log time.
//
// The detector is lib/medications.test.ts's job (detectDoubleDose, the window math,
// the copy string); the hand-off is store/momentStore.test.ts's (the eventId + visible
// guards, the dwell extension). What ONLY a rendered card can answer, and what this
// suite owns:
//   • the note actually DRAWS — the whole of CUL-284 is that a correct detector had no
//     surface here, so a card that quietly forgets to render it is the same bug back;
//   • it CLEARS when the owner downgrades off 'given' — a note left standing over a
//     dose the owner just marked missed is a false claim about the record;
//   • it never co-renders with the in-doubt prompt, and there is no all-clear state.

jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/sync', () => ({
  syncPendingEvents: jest.fn().mockResolvedValue(undefined),
  syncPendingMedicationAdministrations: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn().mockResolvedValue(null),
    setItem: jest.fn().mockResolvedValue(undefined),
    removeItem: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
// The Signal's refresh edge (CUL-1948), stubbed so a time edit's regen is assertable and
// arms no real timer. The rest of the module stays real.
const mockRegen = jest.fn();
jest.mock('../../lib/signal', () => ({
  ...jest.requireActual('../../lib/signal'),
  triggerSignalRegenDebounced: (...a: unknown[]) => mockRegen(...a),
}));

const mockUpdateDoseAdherence = jest.fn().mockResolvedValue(undefined);
const mockGetDoubleDoseFlag = jest.fn();
jest.mock('../../lib/db', () => ({
  updateEvent: jest.fn().mockResolvedValue(undefined),
  updateDoseAdherence: (...a: unknown[]) => mockUpdateDoseAdherence(...a),
  updateDoseHowGiven: jest.fn().mockResolvedValue(undefined),
  getDoubleDoseFlag: (...a: unknown[]) => mockGetDoubleDoseFlag(...a),
  // Defaults to 'now' because that is the ONLY value a dose can hold here:
  // insertMedicationDose hardcodes occurred_at_source 'now' (there is no photo
  // path onto this card). beforeEach re-arms it.
  getEventSource: jest.fn(),
}));

import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Alert, Animated, LayoutAnimation } from 'react-native';
import { MedicationCompletionCard } from './MedicationCompletionCard';
import * as actionWhere from '../../constants/actionWhereCopy';
import { reverseLoggedEvent } from '../../lib/undoLog';
import { useMomentStore } from '../../store/momentStore';
import { updateEvent, getEventSource } from '../../lib/db';
import { usePetStore } from '../../store/petStore';
import { useSyncStore } from '../../store/syncStore';
import { formatTime } from '../../lib/utils';
import { OPAQUE_HEX, shadowedGrounds } from '../../testUtils/tree';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import { COMPLETION_MOTION } from '../motion/completionMotion';

const CONFLICT = { conflict: true, otherEventId: 'm0', gapMinutes: 95 };
const NO_CONFLICT = { conflict: false, otherEventId: null, gapMinutes: null };

// The exact string doubleDoseNote() builds for a 95-minute gap. Asserted verbatim so a
// copy drift on either surface has to be a deliberate edit: the whole point of CUL-284
// is that the card says the SAME thing the dose detail screen does.
const NOTE = "Logged within about 2 hours of another Prednisolone dose — worth double-checking it wasn't a repeat.";

type MedOver = Partial<Parameters<ReturnType<typeof useMomentStore.getState>['showMedication']>[0]>;

function seedDose(over: MedOver = {}, activePetId = 'p1') {
  usePetStore.setState({
    pets: [
      { id: 'p1', name: 'Mochi' },
      { id: 'p2', name: 'Biscuit' },
    ] as never,
    activePet: { id: activePetId, name: activePetId === 'p1' ? 'Mochi' : 'Biscuit' } as never,
  });
  act(() => {
    useMomentStore.getState().showMedication({
      eventId: 'm1',
      petId: 'p1',
      medicationItemId: 'drug-1',
      occurredAt: '2026-06-07T14:00:00.000Z',
      drugName: 'Prednisolone',
      adherence: 'given',
      howGiven: null,
      ...over,
    });
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockGetDoubleDoseFlag.mockResolvedValue(NO_CONFLICT);
  useMomentStore.getState().hide();
  useMomentStore.setState({ payload: null, removed: false });
  (reverseLoggedEvent as jest.Mock).mockResolvedValue(undefined);
  (getEventSource as jest.Mock).mockResolvedValue('now');
});

afterEach(() => {
  jest.useRealTimers();
});

describe('MedicationCompletionCard — the log-time double-dose note (B-157)', () => {
  it('renders the note when the check found a conflict', () => {
    seedDose({ doubleDose: CONFLICT });
    const { getByText } = render(<MedicationCompletionCard />);
    getByText(NOTE);
  });

  it('names the drug the way the owner just tapped it (B-171 display name)', () => {
    // The dose detail screen passes the GENERIC name; the card has the display-ready
    // brand-preferred one, so the confirmation echoes the word on the tile.
    seedDose({ drugName: 'Clavamox', doubleDose: CONFLICT });
    const { getByText } = render(<MedicationCompletionCard />);
    getByText(/another Clavamox dose/);
  });

  it('renders NOTHING — never an all-clear — when the check found no conflict', () => {
    seedDose({ doubleDose: NO_CONFLICT });
    const { queryByText } = render(<MedicationCompletionCard />);
    expect(queryByText(/double-checking/)).toBeNull();
    // §6.1: absence of a flag is never reassurance. There is no copy to render here,
    // and this asserts none crept in — the detector deliberately under-fires, so a
    // "no repeat found" line would be a claim the record cannot back.
    expect(queryByText(/no repeat|only dose|all clear|looks fine/i)).toBeNull();
  });

  it('renders nothing while the check has not resolved (absent flag ≠ clean)', () => {
    seedDose();
    const { queryByText } = render(<MedicationCompletionCard />);
    expect(queryByText(/double-checking/)).toBeNull();
  });

  it('CLEARS the note when the owner downgrades the dose off "given"', async () => {
    // The staleness guarantee, end to end: the detector fires only on a 'given' focal
    // dose, so marking it missed must retire the note — leaving it up would state that
    // a dose the owner just said did not happen was a possible repeat.
    seedDose({ doubleDose: CONFLICT });
    const { getByText, queryByText } = render(<MedicationCompletionCard />);
    getByText(NOTE);

    mockGetDoubleDoseFlag.mockResolvedValue(NO_CONFLICT);
    const tick = useSyncStore.getState().hydrationTick;
    await act(async () => {
      fireEvent.press(getByText('Missed'));
    });

    expect(mockUpdateDoseAdherence).toHaveBeenCalledWith('m1', 'missed');
    // Through the one re-rating path, which re-reads Home: its row must not keep a teal
    // "Given" over a dose the owner just said was missed (History v2 HV-6, B2).
    expect(useSyncStore.getState().hydrationTick).toBe(tick + 1);
    // The recheck runs against the NEW adherence, not the one the card was showing.
    expect(mockGetDoubleDoseFlag).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'm1', petId: 'p1', medicationItemId: 'drug-1', adherence: 'missed' }),
    );
    expect(queryByText(NOTE)).toBeNull();
  });

  it('SURFACES the note when an in-doubt combo dose is resolved up to "given"', async () => {
    // A not-finished-vehicle combo lands UNCONFIRMED (adherence null). Since CUL-572 the
    // detector may find a conflict for it (the case below); here it found none, and the
    // owner's own "given" tap is what surfaces one.
    seedDose({ adherence: null, pairedFoodName: 'chicken', vehicleIntake: 'refused' });
    const { getByText, queryByText } = render(<MedicationCompletionCard />);
    expect(queryByText(NOTE)).toBeNull();
    // The in-doubt prompt is up, and the note is not.
    getByText('Did Mochi still get it?');

    mockGetDoubleDoseFlag.mockResolvedValue(CONFLICT);
    await act(async () => {
      fireEvent.press(getByText('Given'));
    });

    getByText(NOTE);
    // Resolving the dose retires the in-doubt prompt, so the two still never co-render.
    expect(queryByText('Did Mochi still get it?')).toBeNull();
  });

  it('an in-doubt dose that already carries a conflict shows the question AND the note (CUL-572)', () => {
    // The unanswered dose counts as one that may have gone in. The owner being asked
    // "did it still get it?" is the one most likely to give another, so the note stands
    // beside the question rather than waiting for an answer (the louder card, CUL-572).
    seedDose({ adherence: null, pairedFoodName: 'chicken', vehicleIntake: 'refused', doubleDose: CONFLICT });
    const { getByText } = render(<MedicationCompletionCard />);
    getByText('Did Mochi still get it?');
    getByText(NOTE);
  });

  it('keeps the dose logged and KEEPS the note when the recheck itself fails', async () => {
    // A check failure is a display miss, never data loss: it must not revert the
    // adherence write or alarm the owner.
    //
    // It must also not CLEAR the note, and that is a decision rather than an accident.
    // When the recheck fails the app does not know the truth, so the choice is between
    // over-flagging (keep a note we already had evidence for) and under-flagging (make
    // it disappear). The clinical-guardrails asymmetry settles it: escalate on
    // presence, never reassure on absence. Retiring a standing flag because a read
    // threw would be manufacturing silence out of ignorance — and the note stays
    // honest anyway ("worth double-checking"), while the dose detail screen recomputes
    // it cleanly on the next focus.
    seedDose({ doubleDose: CONFLICT });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGetDoubleDoseFlag.mockRejectedValue(new Error('sqlite is having a day'));
    const { getByText } = render(<MedicationCompletionCard />);
    await act(async () => {
      fireEvent.press(getByText('Partial'));
    });
    expect(mockUpdateDoseAdherence).toHaveBeenCalledWith('m1', 'partial');
    getByText(NOTE);
    warn.mockRestore();
  });
});


// ── Undo (CUL-612 · §5) ──────────────────────────────────────────────────────
//
// The reversal's mechanics are momentStore.test.ts's. What only this card can
// answer is the safety half: the adherence chips are the B-156 G1 fail-safe
// surface, so they must not survive the removal of the dose they describe — and
// Undo must stay a reversal, never a second route to an affirmative.
describe('MedicationCompletionCard — Undo', () => {
  async function pressUndo(view: ReturnType<typeof render>) {
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
  }

  it('removes the dose and swaps the card to its removal line', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    await pressUndo(view);
    expect(reverseLoggedEvent).toHaveBeenCalledWith('m1', { purgePhotos: true });
    view.getByText('Removed');
    view.getByText('Taken out of Mochi’s record');
  });

  it('takes the adherence chips with it — no adherence write against a removed dose', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    await pressUndo(view);
    expect(view.queryByText('Given')).toBeNull();
    expect(view.queryByText('Refused')).toBeNull();
    expect(view.queryByText('How was it given? (optional)')).toBeNull();
    // Belt-and-braces on the invariant itself: nothing wrote an adherence.
    expect(mockUpdateDoseAdherence).not.toHaveBeenCalled();
  });

  it('takes a standing double-dose note with it', async () => {
    // Removing the dose IS the correct response to a double — so the note has
    // nothing left to warn about, and leaving it up would describe a row that is
    // no longer in the record.
    seedDose({ doubleDose: CONFLICT });
    const view = render(<MedicationCompletionCard />);
    view.getByText(/another Prednisolone dose/);
    await pressUndo(view);
    expect(view.queryByText(/another Prednisolone dose/)).toBeNull();
  });

  it('renders on a COMBO dose, where Change time deliberately does not', () => {
    // The combo is the densest, most error-prone path onto this card — logged from
    // another card, against a meal — so it is exactly where a reversal is most
    // likely needed, and it is the one place the time picker withholds itself.
    seedDose({ pairedFoodName: 'Delectables', howGiven: 'in_treat' });
    const view = render(<MedicationCompletionCard />);
    view.getByLabelText('Undo — remove this dose');
    expect(view.queryByLabelText('Change time of this dose')).toBeNull();
  });

  it('on a FAILED write, keeps the card and its chips intact', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (reverseLoggedEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    seedDose();
    const view = render(<MedicationCompletionCard />);
    await pressUndo(view);
    expect(view.queryByText('Removed')).toBeNull();
    view.getByLabelText('Undo — remove this dose');
    expect(alert.mock.calls[0][0]).toBe('Could not remove that dose');
    alert.mockRestore();
  });
});

// ── CUL-614 · §5 "Dwell" — the WIRING ────────────────────────────────────────
// The state machine itself is proven in store/momentStore.test.ts. What that suite
// cannot see is this file's two lines of JSX: an edit that swapped onTouchStart for
// onTouchEnd, or dropped onTouchCancel, would leave every store test green while the
// card either dismissed under the owner's finger or never dismissed at all. So these
// assert the end-to-end path — a touch on the rendered card reaching the store — and
// exercise it through the real store rather than a spy, which is what makes them a
// statement about behaviour instead of about the props object.
describe('MedicationCompletionCard — the dwell pause is actually wired (CUL-614)', () => {
  it('a finger on the card holds it open past its dwell', () => {
    seedDose();
    const { getByTestId } = render(<MedicationCompletionCard />);
    fireEvent(getByTestId('medication-card-surface'), 'touchStart');
    act(() => { jest.advanceTimersByTime(15_000); });
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('lifting the finger restores a window, so the card still dismisses', () => {
    // The other half, and the one a swapped-handler edit would break: a pause with no
    // working resume is a card that never leaves.
    seedDose();
    const { getByTestId } = render(<MedicationCompletionCard />);
    const card = getByTestId('medication-card-surface');
    fireEvent(card, 'touchStart');
    fireEvent(card, 'touchEnd');
    act(() => { jest.advanceTimersByTime(4999); });
    expect(useMomentStore.getState().visible).toBe(true);
    act(() => { jest.advanceTimersByTime(2); });
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('a CANCELLED gesture resumes too — the responder can end a touch elsewhere', () => {
    // onTouchCancel is not belt-and-braces: a scroll claiming the responder, or a Modal
    // mounting over the card, ends the gesture there and no touchEnd ever fires.
    seedDose();
    const { getByTestId } = render(<MedicationCompletionCard />);
    const card = getByTestId('medication-card-surface');
    fireEvent(card, 'touchStart');
    fireEvent(card, 'touchCancel');
    act(() => { jest.advanceTimersByTime(5001); });
    expect(useMomentStore.getState().visible).toBe(false);
  });
});

// ── The "Change time" sheet (CUL-621) ────────────────────────────────────────
// Same rationale as the meal card's block: this card carried its own inline copy
// of the picker modal with no coverage of it, so adopting the shared
// <TimeEditSheet/> would have been a blind swap. Pins the question asked, the
// three fields written, cancel writing nothing, and the button role the inline
// copy never declared. The combo path's WITHHOLDING is covered above.
describe('MedicationCompletionCard — Change time', () => {
  function openPicker(view: ReturnType<typeof render>) {
    fireEvent.press(view.getByLabelText('Change time of this dose'));
  }

  it('asks about the DOSE, not a generic "when did this happen"', () => {
    // The sheet's title names the field being written (CUL-606's required-title
    // rule). A dose is a witnessed point in time, so the question is about it.
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    view.getByText('When was this dose given?');
    expect(view.queryByText('When did this happen?')).toBeNull();
  });

  it('writes the moved time, stamps manual, and re-asserts witnessed', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    // The picker opens on THIS record's time. Asserted before any change event,
    // because a `change` overrides the seed — so every assertion downstream of one
    // passes just as happily when the card seeds the sheet from the wrong value
    // (a stale closure, the wrong field, another pet's payload). The write path is
    // covered by the eventId check below; this covers the read path.
    expect(view.UNSAFE_getByType('DateTimePicker' as never).props.value)
      .toEqual(new Date('2026-06-07T14:00:00.000Z'));
    const moved = new Date(2026, 5, 7, 9, 30);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, moved);
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });

    const [id, fields] = (updateEvent as jest.Mock).mock.calls[0];
    expect(id).toBe('m1');
    expect(fields.occurred_at).toBe(moved.toISOString());
    expect(fields.occurred_at_source).toBe('manual');
    expect(fields.confidence).toEqual({ value: 'witnessed', earliest: null, latest: null });
    expect(useMomentStore.getState().visible).toBe(false);
  });

  // ── Provenance on a peek-and-save (CUL-701) ────────────────────────────────
  // Save is live the moment the sheet opens, so "tap Change time, look, tap Save"
  // scrubs nothing — and this card used to answer it by writing
  // occurred_at_source: 'manual' unconditionally, flipping the column from the
  // 'now' insertMedicationDose stamped. That column is how the vet report and the
  // correlation engine tell an app-stamped time from an owner-chosen one, so the
  // write asserted a human decision nobody made.
  //
  // Unlike the meal card, nothing owner-authored is destroyed — a dose is always
  // 'now' at insert, there being no photo path onto this card. The cost is the
  // false claim alone. It routes through the same shared predicate anyway, so the
  // two cards cannot drift and a future dose path that DID carry a stamp would
  // inherit the rule rather than have to rediscover it.
  it("preserves the auto-stamped 'now' on a peek-and-save", async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => { fireEvent.press(view.getByText('Save')); });

    expect(getEventSource).toHaveBeenCalledWith('m1');
    const fields = (updateEvent as jest.Mock).mock.calls[0][1];
    expect(fields.occurred_at_source).toBe('now');
    // The save still HAPPENED — this is a provenance rule, not a refusal to write.
    expect(fields.occurred_at).toBe('2026-06-07T14:00:00.000Z');
  });

  // CUL-1947 — a moved time moves a cut on the gap warning's logged clock, and this
  // card schedules no regen, so Home's gap read re-runs on the local record tick alone,
  // after the write. A peek-and-save moved nothing and owes no re-read.
  it('a moved time bumps the record tick, after the write; a peek-and-save does not', async () => {
    const { useSyncStore } = require('../../store/syncStore');
    // CUL-3653: a gap warning kept in memory follows the moved cut too.
    const noted = jest.spyOn(require('../../lib/gapWarningMemory'), 'noteGapEntry');
    useSyncStore.setState({ recordTick: 0 });
    seedDose();
    const peek = render(<MedicationCompletionCard />);
    openPicker(peek);
    await act(async () => { fireEvent.press(peek.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(1);
    expect(useSyncStore.getState().recordTick).toBe(0);
    peek.unmount();

    let tickAtWrite = -1;
    (updateEvent as jest.Mock).mockImplementationOnce(async () => {
      tickAtWrite = useSyncStore.getState().recordTick;
    });
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(2);
    expect(tickAtWrite).toBe(0);
    expect(useSyncStore.getState().recordTick).toBe(1);
    const [id, fields] = (updateEvent as jest.Mock).mock.calls[1];
    expect(noted).toHaveBeenLastCalledWith(id, fields.occurred_at);
    noted.mockRestore();
  });

  // CUL-1948 — the server half of a moved time. The edit screen rebuilds the Signal when the
  // instant moved (app/edit-event.tsx, `engineInputMoved`); this card did not, so every
  // server-built finding kept counting the record at its old time. The regen is for the
  // RECORD's pet (the active pet here is another one), only after the write has landed,
  // and never for a peek-and-save, which would spend a daily cap unit on nothing (CUL-1087).
  it('a moved time schedules the Signal regen for the record\'s pet after the write lands; a peek-and-save schedules none', async () => {
    seedDose({}, 'p2');
    const peek = render(<MedicationCompletionCard />);
    openPicker(peek);
    await act(async () => { fireEvent.press(peek.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(1);
    expect(mockRegen).not.toHaveBeenCalled();
    peek.unmount();

    let writeLanded = false;
    let landedAtRegen: boolean | null = null;
    (updateEvent as jest.Mock).mockImplementationOnce(async () => { writeLanded = true; });
    (mockRegen as jest.Mock).mockImplementationOnce(() => { landedAtRegen = writeLanded; });
    seedDose({}, 'p2');
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(2);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('p1');
    expect(landedAtRegen).toBe(true);
  });

  // A write that lands and then throws (anything after it in the try) has still moved the
  // record, so the regen still goes; a write that never landed asks for nothing.
  it('a moved time whose save lands then throws still schedules the regen; one that never lands does not', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { syncPendingEvents } = require('../../lib/sync');
    (syncPendingEvents as jest.Mock).mockImplementationOnce(() => { throw new Error('push refused'); });
    seedDose({}, 'p1');
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('p1');
    view.unmount();

    (updateEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    seedDose({}, 'p1');
    const failed = render(<MedicationCompletionCard />);
    openPicker(failed);
    await act(async () => {
      fireEvent(failed.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 45));
    });
    await act(async () => { fireEvent.press(failed.getByText('Save')); });
    expect(alert).toHaveBeenCalledTimes(2);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    err.mockRestore();
    alert.mockRestore();
  });

  it('Cancel writes nothing and leaves the card standing', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Cancel')); });

    expect(updateEvent as jest.Mock).not.toHaveBeenCalled();
    expect(useMomentStore.getState().visible).toBe(true);
    // …and the sheet is GONE. Without this line the test passes with `onCancel`
    // wired to a no-op — Cancel becomes a dead button, the sheet sticks open over
    // the card, and "writes nothing / card still standing" are both still true.
    // Found by the code-reviewer's mutation pass on this very suite.
    expect(view.queryByText('When was this dose given?')).toBeNull();
  });

  // CUL-703 — same as the meal card: the explicit nulls this write carried would
  // have let a time edit erase a dose note the first day a dose path writes one.
  it('a time edit never restates notes or severity', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => { fireEvent.press(view.getByText('Save')); });

    const fields = (updateEvent as jest.Mock).mock.calls[0][1];
    expect(fields).not.toHaveProperty('notes');
    expect(fields).not.toHaveProperty('severity');
  });

  // CUL-709 — see the meal card's twin. A second dose landing mid-edit swaps the
  // payload in place; Save must refuse rather than re-date the new dose with the
  // old draft.
  it('writes nothing when another log replaced the card while the sheet was open', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    seedDose({ eventId: 'm2', occurredAt: '2026-06-07T16:00:00.000Z' });
    await act(async () => { fireEvent.press(view.getByText('Save')); });

    expect(updateEvent as jest.Mock).not.toHaveBeenCalled();
    expect(view.queryByText('When was this dose given?')).toBeNull();
    expect(useMomentStore.getState().payload?.eventId).toBe('m2');
  });

  it('announces its two actions as buttons', () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    openPicker(view);
    view.getByRole('button', { name: 'Cancel' });
    view.getByRole('button', { name: 'Save' });
  });
});


// ── One card, one pet (CUL-626) ──────────────────────────────────────────────
//
// The card outlives a pet switch: it is queued against the pet captured at write
// time, and the store can move under it (log Mochi's dose, switch to Biscuit
// before the 5s dismiss). Every name on it must come from the payload's petId.
//
// Until CUL-626 the two clinical strings here read the ACTIVE pet, so a card about
// Mochi's dose asked whether BISCUIT still got it — over a record that is Mochi's —
// while the removal line on the same card said Mochi. Same class as CUL-574; a
// clinical heads-up naming the wrong animal is worse than no name at all.
describe('MedicationCompletionCard — one card, one pet (CUL-626)', () => {
  it('the adherence prompt names the DOSE’s pet, not a since-switched active one', () => {
    seedDose({ adherence: null }, 'p2');
    const view = render(<MedicationCompletionCard />);
    view.getByText('Did Mochi take it?');
    expect(view.queryByText('Did Biscuit take it?')).toBeNull();
  });

  it('the confirm-to-correct restatement names the DOSE’s pet too', () => {
    seedDose({}, 'p2');
    const view = render(<MedicationCompletionCard />);
    view.getByText('Mochi took it — tap to change.');
    expect(view.queryByText('Biscuit took it — tap to change.')).toBeNull();
  });

  it('the in-doubt sharpening and its reason line both name the DOSE’s pet', () => {
    // The highest-stakes pair on this card: an unconfirmed dose whose vehicle was
    // refused. Both strings interpolate the name, and they must agree with each
    // other AND with the record.
    seedDose({ adherence: null, pairedFoodName: 'chicken', vehicleIntake: 'refused' }, 'p2');
    const view = render(<MedicationCompletionCard />);
    view.getByText('Did Mochi still get it?');
    view.getByText("Mochi didn't finish the food.");
    expect(view.queryByText('Did Biscuit still get it?')).toBeNull();
    expect(view.queryByText("Biscuit didn't finish the food.")).toBeNull();
  });

  // `pets` holds only non-archived pets, so archiving the dose's pet makes the
  // lookup miss. It must fall to the anonymous form — the `?? activePet` rung this
  // card used to carry named the wrong animal on exactly this path, which is the
  // whole defect (store/petStore.ts :: resolveRecordPetName carries the argument).
  it('falls to the anonymous form when the dose’s pet is gone, never to the active one', () => {
    seedDose({ adherence: null }, 'p2');
    act(() => {
      usePetStore.setState({ pets: [{ id: 'p2', name: 'Biscuit' }] as never });
    });
    const view = render(<MedicationCompletionCard />);
    view.getByText('Did your pet take it?');
    expect(view.queryByText('Did Biscuit take it?')).toBeNull();
  });

  // The removal line was already correct (CUL-612 resolved it from the payload and
  // deliberately left the rest alone). Pinned here so the CUL-626 rebase — which
  // routes it through the same one name — is provably a no-op for it.
  it('the removal line still names the DOSE’s pet', async () => {
    seedDose({}, 'p2');
    const view = render(<MedicationCompletionCard />);
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
    view.getByText('Taken out of Mochi’s record');
  });
});

// ── CUL-1275 — the card SPEAKS ────────────────────────────────────────────────
//
// The header had no live region and the removal line's was Android-only, so a dose was
// confirmed to NEITHER screen reader and an Undo to TalkBack alone. The header is now
// one summary node with a live region (Android), and `useLiveRegionAnnouncement` is its
// iOS half.
describe('MedicationCompletionCard — the VoiceOver announcement (CUL-1275)', () => {
  const { AccessibilityInfo, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
  // The literal line, not the helper: rewording it must red here (CUL-3277).
  const HEADER = `Logged · Prednisolone. ${formatTime(new Date('2026-06-07T14:00:00.000Z'))}. Undo is at the top of the card at the bottom of the screen.`;
  let announce: jest.SpyInstance;
  const prevOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'ios';
    // RN's jest preset already makes this a `jest.fn`, and `spyOn` over a mock returns
    // THAT mock, calls and all — so every earlier render in the file is still on it.
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    announce.mockClear();
  });
  afterEach(() => {
    announce.mockRestore();
    Platform.OS = prevOS;
  });

  it('speaks the drug and the time when the card appears — one summary node', () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(HEADER);
    const node = view.getByLabelText(HEADER);
    expect(node.props.accessible).toBe(true);
    expect(node.props.accessibilityLiveRegion).toBe('polite');
  });

  it('speaks a combo dose as the pairing its subline shows, not a time it does not show', () => {
    seedDose({ pairedFoodName: 'Chicken Pate' });
    render(<MedicationCompletionCard />);
    expect(announce).toHaveBeenCalledWith('Logged together. Prednisolone · with Chicken Pate. Undo is at the top of the card at the bottom of the screen.');
  });

  it('speaks the reversal when Undo lands, naming the DOSE’s pet', async () => {
    seedDose({}, 'p2'); // logged for Mochi while Biscuit is active
    const view = render(<MedicationCompletionCard />);
    announce.mockClear();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
    expect(announce).toHaveBeenCalledWith('Removed. Taken out of Mochi’s record');
    expect(view.getByLabelText('Removed. Taken out of Mochi’s record').props.accessible).toBe(true);
  });

  it('is silent on Android — the live region already speaks there', () => {
    Platform.OS = 'android';
    seedDose();
    render(<MedicationCompletionCard />);
    expect(announce).not.toHaveBeenCalled();
  });
});

// CUL-1691 PR 1 (spec §1): the daylight ground is OPAQUE under its shadow. iOS traces a
// layer shadow off the composite alpha, so a translucent card grains (#1125).
describe('MedicationCompletionCard — the opaque daylight ground (CUL-1691)', () => {
  it('puts its shadow on an opaque ground', () => {
    const view = render(<MedicationCompletionCard />);
    seedDose();
    const grounds = shadowedGrounds(view.UNSAFE_root);
    expect(grounds.length).toBeGreaterThan(0);
    for (const g of grounds) expect(g).toMatch(OPAQUE_HEX);
  });
});

// ── CUL-1691 PR 3: the motion, the gold, the leaving body ──────────────────────────

function haloLayer(view: ReturnType<typeof render>) {
  return view.queryByTestId('completion-mark-halo-layer', { includeHiddenElements: true });
}
function advance(ms: number) {
  act(() => { jest.advanceTimersByTime(ms); });
}
/** Past the gold's own valve: wherever the halo will end, it has ended. */
const HALO_REST_MS = COMPLETION_MOTION.haloDelayMs + COMPLETION_MOTION.haloFadeMs + COMPLETION_MOTION.valveSlackMs + 10;

describe('MedicationCompletionCard — the gold is doseCelebrates (CUL-1691 §2.1)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  it('a standalone dose, Given, with the check settled, draws the gold', () => {
    const view = render(<MedicationCompletionCard />);
    seedDose({ doubleDoseSettled: true });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).not.toBeNull();
  });

  for (const [name, over] of [
    ['Refused', { adherence: 'refused' }],
    ['an assumed given on an unrated combo', { pairedFoodName: 'Kibble', vehicleIntake: null }],
    ['a given dose carrying a double-dose conflict', { doubleDose: CONFLICT }],
  ] as const) {
    it(`${name} draws no gold at any frame`, () => {
      const view = render(<MedicationCompletionCard />);
      seedDose({ ...over, doubleDoseSettled: true } as MedOver);
      for (const ms of [0, 100, 200, 300, 500]) {
        advance(ms);
        expect(haloLayer(view)).toBeNull();
      }
    });
  }

  it('an in-doubt combo answered Given gains the gold', async () => {
    const view = render(<MedicationCompletionCard />);
    seedDose({ adherence: null, pairedFoodName: 'Kibble', vehicleIntake: 'refused', doubleDoseSettled: true });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
    await act(async () => { fireEvent.press(view.getByText('Given')); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).not.toBeNull();
  });

  it('an in-doubt combo answered Given whose recheck finds a conflict never shows gold', async () => {
    let resolve: (v: unknown) => void = () => {};
    mockGetDoubleDoseFlag.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const view = render(<MedicationCompletionCard />);
    seedDose({ adherence: null, pairedFoodName: 'Kibble', vehicleIntake: 'refused', doubleDoseSettled: true });
    advance(HALO_REST_MS);
    await act(async () => { fireEvent.press(view.getByText('Given')); });
    // The recheck is in flight: the wait is re-armed, so no gold.
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
    await act(async () => { resolve(CONFLICT); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
    view.getByText(NOTE);
  });

  it('a failed recheck after Given leaves no gold (an unknown is not a clear check)', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGetDoubleDoseFlag.mockRejectedValueOnce(new Error('sqlite'));
    const view = render(<MedicationCompletionCard />);
    seedDose({ adherence: null, pairedFoodName: 'Kibble', vehicleIntake: 'refused', doubleDoseSettled: true });
    advance(HALO_REST_MS);
    await act(async () => { fireEvent.press(view.getByText('Given')); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
  });

  it('conflict, then Missed, then Given with a failing recheck: no gold over the possible repeat', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const view = render(<MedicationCompletionCard />);
    seedDose({ doubleDose: CONFLICT, doubleDoseSettled: true });
    mockGetDoubleDoseFlag.mockResolvedValueOnce(NO_CONFLICT);
    await act(async () => { fireEvent.press(view.getByText('Missed')); });
    mockGetDoubleDoseFlag.mockRejectedValueOnce(new Error('sqlite'));
    await act(async () => { fireEvent.press(view.getByText('Given')); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
  });

  it('a pending check starts no native gold clock: nothing is mounted until the beat sees it settled', () => {
    const view = render(<MedicationCompletionCard />);
    seedDose();
    advance(100);
    expect(haloLayer(view)).toBeNull();
    act(() => { useMomentStore.getState().markDoubleDoseSettled('m1'); });
    advance(50);
    // Settled before it is due, but the gold still waits for its beat.
    expect(haloLayer(view)).toBeNull();
    advance(COMPLETION_MOTION.haloDelayMs);
    expect(haloLayer(view)).not.toBeNull();
  });

  it('Given then Missed: the gold leaves and the disc never replays', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    try {
      const view = render(<MedicationCompletionCard />);
      seedDose({ doubleDoseSettled: true });
      advance(HALO_REST_MS);
      expect(haloLayer(view)).not.toBeNull();
      timing.mockClear();
      await act(async () => { fireEvent.press(view.getByText('Missed')); });
      expect(timing).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ toValue: 0, duration: COMPLETION_MOTION.haloLeaveMs }),
      );
      // A correction is not a new record: no second pen stroke on the card's clock.
      expect(timing).not.toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ toValue: COMPLETION_MOTION.labelBeatMs + COMPLETION_MOTION.labelFadeMs }),
      );
      advance(HALO_REST_MS);
      expect(haloLayer(view)).toBeNull();
    } finally {
      timing.mockRestore();
    }
  });
});

describe('MedicationCompletionCard — the gold waits on the double-dose check (CUL-1691 §2.3)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  it('settled before the gold is due: the gold blooms on time', () => {
    const view = render(<MedicationCompletionCard />);
    seedDose();
    advance(20);
    act(() => { useMomentStore.getState().markDoubleDoseSettled('m1'); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).not.toBeNull();
  });

  it('still pending when the gold is due: absent on this arrival, and a late settle does not bloom it', () => {
    const view = render(<MedicationCompletionCard />);
    seedDose();
    advance(COMPLETION_MOTION.haloDelayMs + 10);
    act(() => { useMomentStore.getState().markDoubleDoseSettled('m1'); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
  });

  it('a touch while the check is pending holds the gold at 0', () => {
    const view = render(<MedicationCompletionCard />);
    seedDose();
    advance(100);
    const surface = view.getByTestId('medication-card-surface');
    act(() => { fireEvent(surface, 'touchStart'); });
    act(() => { fireEvent(surface, 'touchEnd'); });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
  });

  it('a conflict landing after the bloom takes the gold away over haloLeaveMs', () => {
    const configureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
    const timing = jest.spyOn(Animated, 'timing');
    try {
      const view = render(<MedicationCompletionCard />);
      seedDose({ doubleDoseSettled: true });
      advance(HALO_REST_MS);
      expect(haloLayer(view)).not.toBeNull();
      timing.mockClear();
      act(() => { useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given'); });
      expect(configureNext).toHaveBeenCalled();
      expect(timing).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ toValue: 0, duration: COMPLETION_MOTION.haloLeaveMs }),
      );
      advance(HALO_REST_MS);
      expect(haloLayer(view)).toBeNull();
      view.getByText(NOTE);
    } finally {
      configureNext.mockRestore();
      timing.mockRestore();
    }
  });
});

describe('MedicationCompletionCard — Reduce Motion (CUL-1691 §2.3)', () => {
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  for (const setting of [true, null] as const) {
    it(`reduceMotion ${String(setting)}: a crossfade, nothing springs, the gold at rest`, () => {
      useReducedMotionStore.setState({ reduceMotion: setting });
      const spring = jest.spyOn(Animated, 'spring');
      const timing = jest.spyOn(Animated, 'timing');
      try {
        const view = render(<MedicationCompletionCard />);
        seedDose({ doubleDoseSettled: true });
        expect(spring).not.toHaveBeenCalled();
        expect(timing).toHaveBeenCalledWith(
          expect.anything(), expect.objectContaining({ toValue: 1, duration: COMPLETION_MOTION.crossfadeMs }),
        );
        expect(haloLayer(view)).not.toBeNull();
      } finally {
        spring.mockRestore();
        timing.mockRestore();
      }
    });
  }

  it('reduceMotion false: the card rises on its spring', () => {
    useReducedMotionStore.setState({ reduceMotion: false });
    const spring = jest.spyOn(Animated, 'spring');
    try {
      render(<MedicationCompletionCard />);
      seedDose();
      expect(spring).toHaveBeenCalledTimes(1);
    } finally {
      spring.mockRestore();
    }
  });
});

describe('MedicationCompletionCard — the leaving body after Undo (CUL-1691 §2.3)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  const HIDDEN = { includeHiddenElements: true } as const;
  type Node = { props: Record<string, unknown>; parent: Node | null };
  function controls(view: ReturnType<typeof render>) {
    const rows = view.UNSAFE_root.findAll((n: Node) =>
      typeof n.props.onChange === 'function' && n.props.size === 'compact') as unknown as Node[];
    let time: Node | null = view.getByLabelText('Change time of this dose', HIDDEN) as unknown as Node;
    while (time && typeof time.props.onPress !== 'function') time = time.parent;
    return {
      adherence: () => (rows[0].props.onChange as (v: unknown) => void)('refused'),
      vehicle: () => (rows[1].props.onChange as (v: unknown) => void)('in_food'),
      changeTime: () => (time!.props.onPress as () => void)(),
    };
  }
  function assertNothingWritten(view: ReturnType<typeof render>) {
    expect(mockUpdateDoseAdherence).not.toHaveBeenCalled();
    expect(view.queryByText('When was this dose given?', HIDDEN)).toBeNull();
    const p = useMomentStore.getState().payload;
    expect(p).toHaveProperty('adherence', 'given');
    expect(p).toHaveProperty('howGiven', null);
  }

  it('from the tap, before the reversal lands: every write and door is refused, and nothing visual changes', async () => {
    (reverseLoggedEvent as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    seedDose();
    const view = render(<MedicationCompletionCard />);
    const c = controls(view);
    act(() => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
    expect(useMomentStore.getState().undoing).toBe('m1');
    expect(view.getByTestId('medication-card-body').props.accessibilityElementsHidden).toBeUndefined();
    expect(view.getByTestId('medication-card-surface').props.pointerEvents).toBe('none');
    await act(async () => { c.adherence(); c.vehicle(); c.changeTime(); });
    assertNothingWritten(view);
  });

  it('while leaving: hidden from assistive tech, no live region, the header still speaks the logged sentence', async () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    const c = controls(view);
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
    expect(useMomentStore.getState().removed).toBe(true);
    const body = view.getByTestId('medication-card-body', HIDDEN);
    expect(body.props.pointerEvents).toBe('none');
    expect(body.props.accessibilityElementsHidden).toBe(true);
    expect(body.props.importantForAccessibility).toBe('no-hide-descendants');
    const header = view.getByLabelText(/^Logged · Prednisolone\./, HIDDEN);
    expect(header.props.accessibilityLiveRegion).toBeUndefined();
    expect(view.queryByText('Removed', HIDDEN)).toBeNull();
    await act(async () => { c.adherence(); c.vehicle(); c.changeTime(); });
    assertNothingWritten(view);
  });

  it('the pen un-writes, then "Removed" lands under FOLD_LAYOUT and re-arms its 2.4s dwell', async () => {
    const configureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
    const real = useMomentStore.getState().armRemovedDwell;
    const armed: string[] = [];
    useMomentStore.setState({ armRemovedDwell: (id: string) => { armed.push(id); real(id); } });
    try {
      seedDose({ doubleDose: CONFLICT });
      const view = render(<MedicationCompletionCard />);
      await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
      advance(COMPLETION_MOTION.unwriteMs + 10);
      expect(configureNext).toHaveBeenCalled();
      expect(view.getByText('Removed').parent).toBeTruthy();
      expect(view.queryByTestId('medication-card-body', HIDDEN)).toBeNull();
      advance(400);
      expect(armed).toEqual(['m1']);
    } finally {
      configureNext.mockRestore();
      useMomentStore.setState({ armRemovedDwell: real });
    }
  });
});

// CUL-3277: under assistive tech the card dwells 30 s (CUL-3274), so its spoken label ends
// by saying where Undo is. Undo sits in this card's header row, so it says "the top of the card
// at the bottom of the screen" (PM rulings 2026-12-21), true from wherever focus is.
describe('MedicationCompletionCard — where Undo is, said to a screen reader (CUL-3277)', () => {
  const SAID = 'Undo is at the top of the card at the bottom of the screen.';

  // The nearest node holding both: the header row while they share it.
  function sharedRow(a: { parent: unknown }, b: { parent: unknown }): unknown {
    const seen = new Set<unknown>();
    for (let n: unknown = a; n; n = (n as { parent: unknown }).parent) seen.add(n);
    for (let n: unknown = b; n; n = (n as { parent: unknown }).parent) if (seen.has(n)) return n;
    return null;
  }
  // Depth-first order inside the row: Undo comes after the header node, never before it.
  function before(row: unknown, a: unknown, b: unknown): boolean {
    const order: unknown[] = [];
    const walk = (n: unknown): void => {
      order.push(n);
      for (const c of ((n as { children?: unknown[] }).children ?? [])) if (typeof c === 'object') walk(c);
    };
    walk(row);
    return order.indexOf(a) > -1 && order.indexOf(a) < order.indexOf(b);
  }

  it('ends the header’s spoken label with where Undo is, and never draws it', () => {
    seedDose();
    const view = render(<MedicationCompletionCard />);
    const header = view.getByLabelText(/^Logged · Prednisolone\. /);
    expect(header.props.accessibilityLabel.endsWith(` ${SAID}`)).toBe(true);
    expect(view.queryByText(/top of the card/)).toBeNull();
  });

  it('reads the line from the shared copy module, handed its own Undo word', () => {
    const spy = jest.spyOn(actionWhere, 'headerUndoLine').mockImplementation((label) => `<<${label}>>`);
    try {
      seedDose();
      const view = render(<MedicationCompletionCard />);
      expect(view.getByLabelText(/^Logged · Prednisolone\. /).props.accessibilityLabel.endsWith('. <<Undo>>')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  // The layout pin: the words are true only while Undo shares the header row with the check
  // and sits above the follow-ups. Moving Undo below them reds this before it lies aloud.
  it('keeps Undo in the header row, above the follow-ups, so the words stay true', () => {
    seedDose({ adherence: null, pairedFoodName: 'chicken', vehicleIntake: 'refused' });
    const view = render(<MedicationCompletionCard />);
    const undo = view.getByLabelText('Undo — remove this dose');
    const row = sharedRow(undo as never, view.getByTestId('med-card-check') as never);
    expect(row).not.toBeNull();
    expect(before(row, view.getByLabelText(/^Logged together\. /), undo)).toBe(true);
    expect(within(row as never).queryByText('Did Mochi still get it?')).toBeNull();
    view.getByText('Did Mochi still get it?');
  });

  it('holds the line off an in-doubt combo dose, whose question comes before any Undo (PM, 2026-12-21)', async () => {
    const { AccessibilityInfo } = jest.requireActual<typeof import('react-native')>('react-native');
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    announce.mockClear();
    seedDose({ adherence: null, pairedFoodName: 'chicken', vehicleIntake: 'refused' });
    const view = render(<MedicationCompletionCard />);
    // The iOS arrival announcement is the same label: nothing about Undo there either.
    for (const [line] of announce.mock.calls) expect(String(line)).not.toMatch(/Undo/);
    announce.mockRestore();
    const header = view.getByLabelText('Logged together. Prednisolone · with chicken');
    expect(header.props.accessible).toBe(true);
    // Answering the question never re-labels the node, so nothing is said again.
    await act(async () => { fireEvent.press(view.getByText('Missed')); });
    view.getByLabelText('Logged together. Prednisolone · with chicken');
    expect(view.queryByLabelText(/top of the card/)).toBeNull();
  });

  it('keeps the line on a combo whose vehicle was finished: nothing is in doubt', () => {
    seedDose({ adherence: 'given', pairedFoodName: 'chicken', vehicleIntake: 'finished' });
    const view = render(<MedicationCompletionCard />);
    view.getByLabelText(`Logged together. Prednisolone · with chicken. ${SAID}`);
  });

  it('says nothing about Undo once Removed: the body is hidden and the announcement is the notice', async () => {
    const { AccessibilityInfo } = jest.requireActual<typeof import('react-native')>('react-native');
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    try {
      seedDose();
      const view = render(<MedicationCompletionCard />);
      announce.mockClear();
      await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this dose')); });
      expect(view.queryByLabelText(/top of the card/)).toBeNull();
      // Non-vacuous: the removal was spoken, and it was the notice, nothing about Undo.
      expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Removed\. /));
      for (const [line] of announce.mock.calls) expect(String(line)).not.toMatch(/Undo/);
    } finally {
      announce.mockRestore();
    }
  });
});
