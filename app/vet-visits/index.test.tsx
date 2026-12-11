import { Alert } from 'react-native';
import { useSnackbarStore } from '../../store/snackbarStore';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import VetVisitsScreen from './index';
import type { VetVisitsHome } from '../../lib/vetVisits';

// CUL-900 VV-2 — the list screen's own wiring.
//
// The centrepiece is AC 11, and it is a claim about a BUG THAT SHIPPED: the
// old `app/vet-visit.tsx` (retired at GA, CUL-905) read `activePet` at save time,
// so the store moving between opening a screen and saving on it wrote the row under
// the wrong pet. Spec §2 names that shape as the one this track must not inherit, and
// this file drives the store mid-flight to prove it did not.

// Typed by their real signatures so `mock.calls[0][0]` is the input object rather
// than an empty tuple — the assertions below are ABOUT that object's `petId`.
type BookArgs = { petId: string; scheduledAt: string };
type LogArgs = {
  petId: string;
  visitedAt: string;
  channel?: string;
  contactedAt?: string | null;
  alsoForPetIds?: readonly string[];
};
const mockBook = jest.fn(async (_input: BookArgs) => 'new-appointment');
const mockLog = jest.fn(async (_input: LogArgs) => 'new-visit');
const mockCancel = jest.fn(async (_id: string) => undefined);
const mockRestore = jest.fn(async (_id: string) => undefined);
const mockChanged = new Set<() => void>();
let mockCancelled: Array<{ id: string; petId: string; scheduledAt: string; title: string; date: string; kept: string | null }> = [];
let mockHome: VetVisitsHome = { next: null, later: [], awaiting: [], visits: [] };
// The prep columns a remove confirm reads off the row at press time (CUL-987 D2).
let mockDetail: { questions: string | null; notes_draft: string | null } | null = null;

jest.mock('expo-router', () => ({
  Redirect: () => null,
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true), setParams: jest.fn() },
  // The screen reloads on focus; in the test environment the callback is run once
  // on mount, which is the lifecycle this file cares about.
  useFocusEffect: (cb: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => cb(), []);
  },
  useLocalSearchParams: () => mockParams,
}));
let mockParams: { add?: string; on?: string; reason?: string } = {};

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});

jest.mock('../../lib/sync', () => ({
  syncPendingVetAppointments: jest.fn(async () => undefined),
  syncPendingVetVisits: jest.fn(async () => undefined),
}));

// Vet contacts (CUL-2749 PR-06): off here, so these suites run the shipped screen.
// PR-04 (CUL-2766) flips it on for the logging door's wiring tests below.
let mockContactsOn = false;
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => mockContactsOn }));
jest.mock('../../lib/vetVisits', () => {
  // `resolveRecordPetName` and the formatters are PURE, and the screen's whole job
  // here is to route the right id into them — so the real module is used for
  // everything except the two writes and the two reads (C-34: a mock standing in
  // for a pure function uses requireActual; the READ is what needs stubbing).
  const actual = jest.requireActual('../../lib/vetVisits');
  return {
    ...actual,
    readVetVisitsHome: jest.fn(async () => mockHome),
    readVisitPrefill: jest.fn(async () => ({
      clinicName: 'Riverside Animal Hospital',
      vetName: 'Dr. Chen',
      suggestedDate: null,
    })),
    // Wrapped rather than passed directly: a `jest.mock` factory is hoisted above
    // the `const` declarations and runs on the first require of the mocked module,
    // which happens while `mockBook` is still in its temporal dead zone. The arrow
    // defers the reference to call time, which is the only time it is defined.
    bookVetAppointment: (input: BookArgs) => mockBook(input),
    logVetVisit: (input: LogArgs) => mockLog(input),
    cancelVetAppointment: (id: string) => mockCancel(id),
    restoreVetAppointment: (id: string) => mockRestore(id),
    readCancelledAppointments: jest.fn(async () => mockCancelled),
    // Captured, so a test can stand in for a write made from another screen.
    onAppointmentsChanged: (listener: () => void) => {
      mockChanged.add(listener);
      return () => mockChanged.delete(listener);
    },
  };
});

// The vet page's own reads (CV-09.2): the pet's documents and whether a report was sent.
type MockDoc = { id: string; groupId: string; title: string; vetVisitId: string | null };
let mockDocsByPet: Record<string, MockDoc[]> = {};
const mockReadLibrary = jest.fn(async (petId: string) => mockDocsByPet[petId] ?? []);
jest.mock('../../lib/vetDocumentLibrary', () => ({ readVetLibrary: (petId: string) => mockReadLibrary(petId) }));
let mockHasSavedReports = false;
jest.mock('../../hooks/useHasSavedReports', () => ({ useHasSavedReports: () => mockHasSavedReports }));

// Engines v3 PR-36: EN-14's gate and the call read. Off by default, so every test above the
// calls block runs the flag-off screen, which reads no call.
let mockEn14 = false;
const mockReadCalls = jest.fn();
jest.mock('../../hooks/useFollowUps', () => ({ useEn14: () => mockEn14 }));
jest.mock('../../lib/vetCallReads', () => {
  const actual = jest.requireActual('../../lib/vetCallState');
  const visits = jest.requireActual('../../lib/vetVisits');
  return {
    readCallsForPet: (petId: string) => mockReadCalls(petId),
    // The real row builder, inlined here because the module's own import of the DB is what
    // this mock replaces.
    callListRowOf: (v: { call: { id: string; petId: string; calledOn: string; note: string | null }; followUp: { kind: string; answer?: string } }, p: string) => ({
      id: v.call.id,
      petId: v.call.petId,
      visitedAt: v.call.calledOn,
      stamp: visits.dayStampFromDate(v.call.calledOn),
      title: 'Called the vet about the vomiting',
      where: v.followUp.kind === 'due' ? actual.FOLLOW_UP_TITLE : '',
      tags: [],
    }),
  };
});

// A real store, so switching the active pet exercises the real mutator rather
// than a hand-rolled stand-in that cannot reproduce the hydration path.
const PET_A = { id: 'pet-a', name: 'Nyx' };
const PET_B = { id: 'pet-b', name: 'Juniper' };
let mockStoreState: { pets: Array<{ id: string; name: string }>; activePet: { id: string; name: string } | null };

jest.mock('../../store/petStore', () => ({
  usePetStore: Object.assign((sel: (s: unknown) => unknown) => sel(mockStoreState), {
    getState: () => mockStoreState,
  }),
  resolveRecordPetName: (pets: Array<{ id: string; name: string }>, id: string | null) =>
    (id ? pets.find((p) => p.id === id)?.name : null) || 'your pet',
}));

beforeEach(() => {
  jest.clearAllMocks();
  // `clearAllMocks` clears CALLS but not implementations, so a per-test
  // `mockImplementation` would leak into the next file-order-dependent test.
  mockBook.mockImplementation(async () => 'new-appointment');
  mockLog.mockImplementation(async () => 'new-visit');
  mockContactsOn = false;
  mockParams = {};
  mockHome = { next: null, later: [], awaiting: [], visits: [] };
  mockCancelled = [];
  mockDocsByPet = {};
  mockHasSavedReports = false;
  mockChanged.clear();
  useSnackbarStore.getState().hide();
  useSnackbarStore.setState({ payload: null });
  mockStoreState = { pets: [PET_A, PET_B], activePet: PET_A };
  mockEn14 = false;
  mockReadCalls.mockImplementation(async () => []);
});

describe('Engines v3 PR-36 — the call record in Vet visits', () => {
  const call = {
    call: { id: 'call-1', petId: 'pet-a', calledOn: '2026-10-03', eventId: 'v1', note: null, withdrawn: false },
    followUp: { kind: 'due', dueAt: '2026-10-05T15:00:00.000Z', expiresAt: '2026-10-10T15:00:00.000Z' },
    eventType: 'vomit',
  };

  it('flag off: reads no call and lists none', async () => {
    mockReadCalls.mockImplementation(async () => [call]);
    render(<VetVisitsScreen />);
    await screen.findByText('Add the next visit');
    expect(mockReadCalls).not.toHaveBeenCalled();
    expect(screen.queryByTestId('vet-visits-calls')).toBeNull();
  });

  it('flag on: lists the pet\'s calls under their own heading, each a door to its record', async () => {
    mockEn14 = true;
    mockReadCalls.mockImplementation(async () => [call]);
    render(<VetVisitsScreen />);
    await screen.findByTestId('vet-visits-calls');
    expect(mockReadCalls).toHaveBeenCalledWith('pet-a');
    expect(screen.getByText('Called the vet about the vomiting')).toBeTruthy();
    expect(screen.getByText('What did the vet say?')).toBeTruthy();
  });
});

describe('AC 11 — the screen writes under the pet it was opened for', () => {
  it('books under pet A even after the store\'s active pet moves to B', async () => {
    const { rerender } = render(<VetVisitsScreen />);
    await screen.findByText('Add the next visit');

    fireEvent.press(screen.getByText('Add the next visit'));
    await screen.findByText('Add the appointment');

    // The store moves under the open sheet — a pull landing mid-booking, which is
    // exactly what `setPets` does on hydration.
    await act(async () => {
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      rerender(<VetVisitsScreen />);
    });

    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
    expect(mockBook.mock.calls[0][0]).toMatchObject({ petId: 'pet-a' });
  });

  it('logs a past visit under pet A on the same switch', async () => {
    const { rerender } = render(<VetVisitsScreen />);
    await screen.findByText('Log a visit that already happened');
    fireEvent.press(screen.getByText('Log a visit that already happened'));
    await screen.findByText(/Save .*’s visit/);

    await act(async () => {
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      rerender(<VetVisitsScreen />);
    });

    fireEvent.press(screen.getByText(/Save .*’s visit/));
    await waitFor(() => expect(mockLog).toHaveBeenCalledTimes(1));
    expect(mockLog.mock.calls[0][0]).toMatchObject({ petId: 'pet-a' });
  });

  it('keeps naming pet A after the switch, rather than following the store', async () => {
    const { rerender } = render(<VetVisitsScreen />);
    await screen.findByText('Nyx’s visits, in one place');

    await act(async () => {
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      rerender(<VetVisitsScreen />);
    });

    // Still Nyx. A screen that renamed itself here would be telling the owner the
    // rows belong to a pet they do not.
    expect(screen.getByText('Nyx’s visits, in one place')).toBeTruthy();
    expect(screen.queryByText('Juniper’s visits, in one place')).toBeNull();
  });
});

describe('AC 2 — booking', () => {
  it('offers "Also for" only for the OTHER pets, and books a row for each chosen one', async () => {
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));

    expect(screen.getByText('Also for Juniper')).toBeTruthy();
    // Never the pet whose sheet this is.
    expect(screen.queryByText('Also for Nyx')).toBeNull();

    fireEvent(screen.getByLabelText('Also book this appointment for Juniper'), 'valueChange', true);
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(2));
    // A row EACH (the Vet Files D13 duplicate-on-add shape), not one shared row.
    expect(mockBook.mock.calls.map((c) => c[0].petId)).toEqual(['pet-a', 'pet-b']);
  });

  it('does not offer "Also for" in a one-pet account', async () => {
    mockStoreState = { pets: [PET_A], activePet: PET_A };
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    expect(screen.queryByText(/Also for/)).toBeNull();
  });

  it('needs only a date: submitting straight away books with the clinic prefilled', async () => {
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
    expect(mockBook.mock.calls[0][0]).toMatchObject({
      clinicName: 'Riverside Animal Hospital',
      vetName: 'Dr. Chen',
    });
  });

  it('books no second row for a pet whose toggle was switched back off', async () => {
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    const toggle = screen.getByLabelText('Also book this appointment for Juniper');
    fireEvent(toggle, 'valueChange', true);
    fireEvent(toggle, 'valueChange', false);
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
  });
});

describe('the two doors are gated SEPARATELY (CUL-966)', () => {
  function nextAppt(isToday: boolean) {
    return {
      id: 'a-next',
      petId: 'pet-a',
      // A REAL instant, and one the caller could actually hand over: the confirm
      // copy re-derives "has this day passed" from it, so a fixture carrying a
      // placeholder would be green over a branch production never takes (C-35).
      // Anchored to `Date.now()` rather than pinned to a literal date, because a
      // fixture judged against a rolling window fails on a calendar boundary
      // instead of on a change (C-29).
      scheduledAt: instantDaysOut(isToday ? 0 : 42),
      stamp: { day: '28', month: 'Oct' },
      when: 'Wed, Oct 28',
      day: 'Wed, Oct 28',
      where: 'Riverside Animal Hospital · recheck',
      isToday,
      hasNotes: false,
    };
  }

  it('offers both doors on the day', async () => {
    mockHome = { next: nextAppt(true), later: [], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Take notes')).toBeTruthy();
    expect(screen.getByText('How did it go?')).toBeTruthy();
  });

  it('on the day both doors open the one page at its Today face (CUL-2929, CV-11.1)', async () => {
    const appt = nextAppt(true);
    mockHome = { next: appt, later: [], awaiting: [], visits: [] };
    const { router } = jest.requireMock('expo-router');
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('How did it go?'));
    expect(router.push).toHaveBeenLastCalledWith(`/vet-visits/${appt.id}`);
    fireEvent.press(screen.getByText('Take notes'));
    expect(router.push).toHaveBeenLastCalledWith(`/vet-visits/${appt.id}`);
  });

  it('offers the NOTES on a booking weeks out — that is the whole of CUL-966', async () => {
    // The PM's device report: "Notes needs to open WHEN THE VISIT IS SCHEDULED."
    // Before this, a visit booked six weeks out had no notes field anywhere in the
    // app until the morning of — which is the moment people have stopped preparing,
    // not started.
    mockHome = { next: nextAppt(false), later: [], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);
    await screen.findByText('Wed, Oct 28');
    expect(screen.getByText('Take notes')).toBeTruthy();
  });

  it('withholds "How did it go?" on a booking weeks out — the mis-tap consumes the booking', async () => {
    // THE HALF OF THE OLD GATE THAT MUST SURVIVE, and the reason the gate split
    // rather than went. "How did it go?" on a recheck six weeks away is a question
    // about a thing that has not happened, and answering it writes a `vet_visits`
    // row, marks the appointment attended and moves the vet report's window — with
    // no way back before VV-6's delete (CUL-939). Proven by mutation: drop the
    // `isToday` condition on `onHowDidItGo` in index.tsx and this reds while the
    // notes test above stays green, which is the asymmetry in one line.
    mockHome = { next: nextAppt(false), later: [], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);
    await screen.findByText('Wed, Oct 28');
    expect(screen.queryByText('How did it go?')).toBeNull();
  });

  it('still renders the appointment itself — the gate is on the actions, not the row', async () => {
    mockHome = { next: nextAppt(false), later: [], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Wed, Oct 28')).toBeTruthy();
    expect(screen.getByText('Next')).toBeTruthy();
  });
});

// ── CUL-952 — the appointment can be changed, and a passed one answered ────────

describe('changing a booked appointment (CUL-952)', () => {
  function nextIn(days: number) {
    return {
      id: 'a-next',
      petId: 'pet-a',
      scheduledAt: instantDaysOut(days),
      stamp: { day: '28', month: 'Oct' },
      when: 'Wed, Oct 28',
      day: 'Wed, Oct 28',
      where: 'Riverside Animal Hospital · recheck',
      isToday: days === 0,
      hasNotes: false,
    };
  }

  it('offers Change under Next, pointed at the APPOINTMENT and not the list', async () => {
    const { router } = require('expo-router');
    mockHome = { next: nextIn(42), later: [], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);

    fireEvent.press(await screen.findByText('Change'));
    // The whole defect in one assertion: this used to reach `/vet-visits`, where
    // the only control is *Add*, so following the app's own instruction booked a
    // SECOND appointment beside the one the owner meant to move.
    expect(router.push).toHaveBeenCalledWith('/vet-visits/edit-appointment?appointment=a-next');
  });

  it('does NOT offer "It didn’t happen" on a booking still ahead', async () => {
    mockHome = { next: nextIn(42), later: [], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);
    await screen.findByText('Wed, Oct 28');
    // The app has not asked anything yet, so there is no question to answer. The
    // door for a future booking is *Change*.
    expect(screen.queryByText('It didn’t happen')).toBeNull();
  });

  it('a passed booking’s doors and a booking weeks out both open the one page, which picks the face (CV-11.0, CV-12.1)', async () => {
    mockHome = { next: nextIn(42), later: [], awaiting: [{ ...nextIn(-7), id: 'a-late' }], visits: [] };
    const { router } = jest.requireMock('expo-router');
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('How did it go?'));
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/a-late');
    const notes = screen.getAllByText('Take notes');
    fireEvent.press(notes[0]);
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/a-next');
    fireEvent.press(notes[1]);
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/a-late');
  });

  it('offers BOTH answers on a booking whose day has passed', async () => {
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    render(<VetVisitsScreen />);
    await screen.findByText('Wed, Oct 28');

    // The section asked a two-answer question and offered one answer; the other
    // lived on Home, and only for five days.
    expect(screen.getByText('How did it go?')).toBeTruthy();
    expect(screen.getByText('It didn’t happen')).toBeTruthy();
    // And a way to correct it, because the commonest reason a booking lands here
    // is that the visit MOVED and nobody told the app.
    expect(screen.getByText('Change')).toBeTruthy();
  });

  it('says so in the note under the bucket, not only in the buttons', async () => {
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    render(<VetVisitsScreen />);
    await screen.findByText('Wed, Oct 28');
    expect(screen.getByText(/or\s+say it didn’t happen/)).toBeTruthy();
  });

  it('acts at once: no confirm, one write, and Undo in the snackbar (CUL-2823 CV-07.1)', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockHome = { next: null, later: [], awaiting: [{ ...nextIn(-7), reason: 'Recheck' }], visits: [] };
    render(<VetVisitsScreen />);

    fireEvent.press(await screen.findByText('It didn’t happen'));

    await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('a-next'));
    // C-21: exactly one safety net, and it is the way back, not a confirm before.
    expect(spy).not.toHaveBeenCalled();
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    const payload = useSnackbarStore.getState().payload;
    expect(payload?.message).toMatch(/^Didn’t happen · .+ recheck$/);
    expect(payload?.actionLabel).toBe('Undo');
    expect(mockRestore).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('Undo puts that booking back, and nothing else', async () => {
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('It didn’t happen'));
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));

    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    await waitFor(() => expect(mockRestore.mock.calls).toEqual([['a-next']]));
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it('says it plainly when the remove fails, leaves the row on screen and offers no Undo', async () => {
    mockCancel.mockRejectedValueOnce(new Error('offline'));
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    render(<VetVisitsScreen />);

    fireEvent.press(await screen.findByText('It didn’t happen'));

    // Never a silent failure, and no string lifted off the exception (the copy guard).
    await waitFor(() => expect(spy.mock.calls.length).toBe(1));
    const [failTitle, failBody] = spy.mock.calls[0];
    expect(failTitle).toBe('Couldn’t remove it');
    expect(failBody).not.toMatch(/offline/);
    expect(screen.getByText('Wed, Oct 28')).toBeTruthy();
    // An Undo over a cancel that did not happen would restore nothing.
    expect(useSnackbarStore.getState().visible).toBe(false);
    spy.mockRestore();
  });

  it('a double tap cancels once (no confirm stands between the taps now)', async () => {
    let release!: () => void;
    mockCancel.mockImplementationOnce(() => new Promise<undefined>((r) => { release = () => r(undefined); }));
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    render(<VetVisitsScreen />);
    const button = await screen.findByText('It didn’t happen');
    fireEvent.press(button);
    fireEvent.press(button);
    await act(async () => {
      release();
    });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it('Undo after Put it back already restored it says nothing: the booking is back', async () => {
    // The bar and the row can both reach one booking. The second restore matches no
    // cancelled row; the record says it is live, so there is no failure to report.
    mockRestore.mockRejectedValueOnce(new Error('restore matched no cancelled row'));
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    mockCancelled = [];
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('It didn’t happen'));
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('says so when Undo fails, and names where the booking still is', async () => {
    mockRestore.mockRejectedValueOnce(new Error('gone'));
    // Still cancelled on the record: a real failure, so it is said.
    mockCancelled = [{ id: 'a-next', petId: 'pet-a', scheduledAt: instantDaysOut(-7), title: 'Recheck', date: 'Oct 28', kept: null }];
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockHome = { next: null, later: [], awaiting: [nextIn(-7)], visits: [] };
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('It didn’t happen'));
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    await act(async () => {
      useSnackbarStore.getState().runAction();
    });
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][0]).toBe('Couldn’t put it back');
    expect(spy.mock.calls[0][1]).toBe('Try again from Didn’t happen on Nyx’s vet page.');
    expect(spy.mock.calls[0][1]).not.toMatch(/gone/);
    spy.mockRestore();
  });
});

/**
 * An instant `days` from now at 3pm local, for a fixture that needs a real
 * `scheduled_at`. Local components, never a UTC literal (C-29).
 */
function instantDaysOut(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(15, 0, 0, 0);
  return d.toISOString();
}

describe('a booking whose day has passed', () => {
  it('is rendered, not hidden — with the day it needs and what to do about it', async () => {
    mockHome = {
      next: null,
      later: [],
      awaiting: [
        {
          id: 'a-past',
          petId: 'pet-a',
          scheduledAt: instantDaysOut(-7),
          stamp: { day: '8', month: 'Sep' },
          when: 'Mon, Sep 8',
          day: 'Mon, Sep 8',
          where: 'Riverside Animal Hospital · recheck',
          isToday: false,
          hasNotes: false,
        },
      ],
      visits: [],
    };
    render(<VetVisitsScreen />);

    // The row the owner created is on screen. Hiding it was the first draft's
    // answer, and it made re-typing the only recovery — which mints a SECOND row
    // and orphans the original, since nothing can cancel an appointment yet.
    expect(await screen.findByText('Mon, Sep 8')).toBeTruthy();
    expect(screen.getByText('Waiting on you')).toBeTruthy();
    expect(screen.getByText(/This day has passed/)).toBeTruthy();
  });

  it('does not count as the empty state, so the two doors do not replace it', async () => {
    mockHome = {
      next: null,
      later: [],
      awaiting: [
        { id: 'a-past', petId: 'pet-a', scheduledAt: instantDaysOut(-7), stamp: null, when: 'Mon, Sep 8', day: 'Mon, Sep 8', where: '', isToday: false, hasNotes: false },
      ],
      visits: [],
    };
    render(<VetVisitsScreen />);
    await screen.findByText('Mon, Sep 8');
    expect(screen.queryByText('Nyx’s visits, in one place')).toBeNull();
  });
});

describe('an "Also for" success (CUL-953 item 4)', () => {
  it('confirms the second pet BY NAME — the list it returns to cannot show it', async () => {
    // The asymmetry this closes: the failure path named the pet, the success path
    // said nothing at all. And nothing is the one outcome the owner cannot verify
    // for themselves here — the sheet closes onto a list scoped to the OTHER pet,
    // where the new appointment is invisible by definition. An owner who flipped a
    // switch promising a second booking was shown no evidence it happened.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockBook.mockImplementation(async () => 'new-appointment');

    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    fireEvent(screen.getByLabelText('Also book this appointment for Juniper'), 'valueChange', true);
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(alert.mock.calls[0][0]).toBe('Saved');
    // The NAME, not a count: in a two-pet household it is the only cue that says
    // which booking this was.
    expect(String(alert.mock.calls[0][1])).toContain('Juniper');
    alert.mockRestore();
  });

  it('stays silent when no second pet was asked for', async () => {
    // The other direction, and it matters as much: a confirmation on every ordinary
    // single-pet booking would be a dialog between the owner and the thing they
    // just did. The alert exists for the invisible half only.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockBook.mockImplementation(async () => 'new-appointment');

    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(screen.queryByText('Add the appointment')).toBeNull());
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});

describe('a partial "Also for" failure', () => {
  it('reports what did NOT save, and does not re-offer the row that did', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    // The second pet's write fails; the first has already committed.
    mockBook.mockImplementation(async (input) => {
      if (input.petId === 'pet-b') throw new Error('offline');
      return 'new-appointment';
    });

    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    fireEvent(screen.getByLabelText('Also book this appointment for Juniper'), 'valueChange', true);
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(alert).toHaveBeenCalled());
    // Named, and honest that the rest of the save stood.
    expect(alert.mock.calls[0][0]).toBe('Saved, apart from one');
    expect(String(alert.mock.calls[0][1])).toContain('Juniper');

    // The sheet is CLOSED. Leaving it open is what turned the obvious retry into a
    // duplicate of the appointment that had already been written.
    await waitFor(() => expect(screen.queryByText('Add the appointment')).toBeNull());
    expect(mockBook.mock.calls.filter((c) => c[0].petId === 'pet-a')).toHaveLength(1);
    alert.mockRestore();
  });

  it('keeps the sheet open when the owner\'s OWN pet failed — nothing was written', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockBook.mockImplementation(async () => {
      throw new Error('offline');
    });

    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the next visit'));
    fireEvent.press(screen.getByText('Add the appointment'));

    await waitFor(() => expect(alert).toHaveBeenCalledWith('That didn’t save', expect.any(String)));
    // Still open, with the owner's input — retrying is safe because nothing landed.
    expect(screen.getByText('Add the appointment')).toBeTruthy();
    alert.mockRestore();
  });
});

describe('the three states below "has rows" (C-12)', () => {
  it('does not flash the designed empty state before the read answers', async () => {
    render(<VetVisitsScreen />);
    // First frame: `visits=[]` is true and means nothing yet. An owner with twelve
    // visits must not see "Nyx's visits, in one place" on the way in.
    expect(screen.queryByText('Nyx’s visits, in one place')).toBeNull();
    // Let the read land before the test ends, so the state update it causes is not
    // reported as an un-acted update by whichever test happens to run next.
    await screen.findByText('Nyx’s visits, in one place');
  });

  it('renders the empty state once the read has answered with nothing', async () => {
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Nyx’s visits, in one place')).toBeTruthy();
  });
});

// ── CUL-970 — a second upcoming booking is on screen ────────────────────────────

describe('every upcoming booking renders under Next (CUL-970)', () => {
  // Built through the REAL view builder from rows shaped like the local table, so
  // the labels are the ones production composes rather than hand-typed stand-ins
  // (C-35). Anchored to `Date.now()` so the fixture never ages into the past (C-29).
  const { buildAppointmentView } = jest.requireActual('../../lib/vetVisits');
  function booking(id: string, days: number, reason: string) {
    return buildAppointmentView({
      id,
      pet_id: 'pet-a',
      scheduled_at: instantDaysOut(days),
      clinic_name: 'Riverside Animal Hospital',
      vet_name: null,
      reason,
      vet_visit_id: null,
      cancelled_at: null,
      deleted_at: null,
    });
  }

  it('shows the recheck AND the annual — the second is no longer on no screen at all', async () => {
    mockHome = {
      next: booking('recheck', 21, 'ear recheck'),
      later: [booking('annual', 180, 'annual exam')],
      awaiting: [],
      visits: [],
    };
    render(<VetVisitsScreen />);

    expect(await screen.findByText('Riverside Animal Hospital · ear recheck')).toBeTruthy();
    expect(screen.getByText('Riverside Animal Hospital · annual exam')).toBeTruthy();
    // Under ONE Next label — "what else is booked" is part of "what is next", not a
    // section of its own.
    expect(screen.getAllByText('Next')).toHaveLength(1);
  });

  it('gives the later booking its own notes door and its own Change, pointed at ITS id', async () => {
    const { router } = require('expo-router');
    mockHome = {
      next: booking('recheck', 21, 'ear recheck'),
      later: [booking('annual', 180, 'annual exam')],
      awaiting: [],
      visits: [],
    };
    render(<VetVisitsScreen />);
    await screen.findByText('Riverside Animal Hospital · annual exam');

    const notes = screen.getAllByText('Take notes');
    const change = screen.getAllByText('Change');
    expect(notes).toHaveLength(2);
    expect(change).toHaveLength(2);

    fireEvent.press(notes[1]);
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/annual');
    fireEvent.press(change[1]);
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/edit-appointment?appointment=annual');
  });

  it('gives each booking’s doors a label a screen reader can tell apart (the date)', async () => {
    // With more than one booking under Next, "Take notes for Nyx’s visit" read out
    // identically per row (pm-feature-review) — the label now carries the booking's
    // own `when`, the same string the block beside it shows.
    const lead = booking('recheck', 21, 'ear recheck');
    const later = booking('annual', 180, 'annual exam');
    mockHome = { next: lead, later: [later], awaiting: [], visits: [] };
    render(<VetVisitsScreen />);
    await screen.findByText('Riverside Animal Hospital · annual exam');

    expect(screen.getByLabelText(`Take notes for Nyx’s visit, ${lead.when}`)).toBeTruthy();
    expect(screen.getByLabelText(`Take notes for Nyx’s visit, ${later.when}`)).toBeTruthy();
    expect(screen.getByLabelText(`Change Nyx’s appointment, ${later.when}`)).toBeTruthy();
    expect(lead.when).not.toBe(later.when);
  });

  it('keeps *How did it go?* off a later booking that is not today', async () => {
    mockHome = {
      next: booking('recheck', 21, 'ear recheck'),
      later: [booking('annual', 180, 'annual exam')],
      awaiting: [],
      visits: [],
    };
    render(<VetVisitsScreen />);
    await screen.findByText('Riverside Animal Hospital · annual exam');
    expect(screen.queryByText('How did it go?')).toBeNull();
  });
});

// ── CUL-987 — the block is a door, and the remove confirm names the prep ─────────

// Row 12 (CUL-2930): the block's door is the one page, which draws Get ready's content on
// its Booked face ahead of the day and the Today face on or past it.
describe('the appointment block opens the one page, in every bucket (CUL-987 D1, CV-12.1)', () => {
  const { buildAppointmentView } = jest.requireActual('../../lib/vetVisits');
  function booking(id: string, days: number, reason: string) {
    return buildAppointmentView({
      id,
      pet_id: 'pet-a',
      scheduled_at: instantDaysOut(days),
      clinic_name: 'Riverside Animal Hospital',
      vet_name: null,
      reason,
      vet_visit_id: null,
      cancelled_at: null,
      deleted_at: null,
    });
  }

  it.each([
    ['the lead under Next', 'recheck', 'Riverside Animal Hospital · ear recheck'],
    ['a later booking', 'annual', 'Riverside Animal Hospital · annual exam'],
    ['a passed day waiting on an answer', 'passed', 'Riverside Animal Hospital · dental'],
  ])('%s', async (_label, id, where) => {
    const { router } = require('expo-router');
    mockHome = {
      next: booking('recheck', 21, 'ear recheck'),
      later: [booking('annual', 180, 'annual exam')],
      awaiting: [booking('passed', -7, 'dental')],
      visits: [],
    };
    render(<VetVisitsScreen />);
    await screen.findByText(where);

    fireEvent.press(screen.getByLabelText(new RegExp(`${where}$`)));
    expect(router.push).toHaveBeenLastCalledWith(`/vet-visits/${id}`);
  });
});

describe('Didn’t happen: the cancelled bookings and their way back (CUL-2823 CV-07.2)', () => {
  const gone = (over: Partial<(typeof mockCancelled)[number]> = {}) => ({
    id: 'c1', petId: 'pet-a', scheduledAt: instantDaysOut(-8), title: 'Recheck', date: 'Nov 6',
    kept: '2 questions and your notes kept', ...over,
  });

  it('renders no section when nothing is cancelled', async () => {
    mockHome = {
      next: null, later: [], visits: [],
      awaiting: [{
        id: 'a-past', petId: 'pet-a', scheduledAt: instantDaysOut(-7), stamp: { day: '15', month: 'Sep' },
        when: 'Tue, Sep 15', day: 'Tue, Sep 15', where: 'Riverside Animal Hospital', isToday: false, hasNotes: false,
      }],
    };
    render(<VetVisitsScreen />);
    await screen.findByText('Waiting on you');
    expect(screen.queryByTestId('vet-visits-didnt-happen')).toBeNull();
    expect(screen.queryByText(/Didn’t happen ·/)).toBeNull();
  });

  it('names each row’s reason, date and what was kept, with the count in the label', async () => {
    mockCancelled = [gone(), gone({ id: 'c2', title: 'Appointment', date: 'Oct 2', kept: null })];
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Didn’t happen · 2')).toBeTruthy();
    expect(screen.getByText('Recheck')).toBeTruthy();
    expect(screen.getByText('Nov 6 · 2 questions and your notes kept')).toBeTruthy();
    // Nothing prepared: the date alone, and no mention of notes.
    expect(screen.getByText('Oct 2')).toBeTruthy();
    expect(screen.getAllByText('Put it back')).toHaveLength(2);
  });

  it('a record holding only a cancelled booking is not the empty state', async () => {
    // The designed empty state would bury the one row with a way back.
    mockCancelled = [gone()];
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Put it back')).toBeTruthy();
  });

  it('Put it back restores THAT row, with no confirm', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockCancelled = [gone(), gone({ id: 'c2', title: 'Annual', date: 'Oct 2', kept: null })];
    render(<VetVisitsScreen />);
    await screen.findByText('Didn’t happen · 2');
    fireEvent.press(screen.getByLabelText('Put it back — Annual'));
    await waitFor(() => expect(mockRestore.mock.calls).toEqual([['c2']]));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('re-reads when an appointment changes from another screen (Change’s Undo lands here)', async () => {
    render(<VetVisitsScreen />);
    await waitFor(() => expect(mockChanged.size).toBe(1));
    expect(screen.queryByText('Put it back')).toBeNull();
    mockCancelled = [gone()];
    await act(async () => {
      for (const l of mockChanged) l();
    });
    expect(await screen.findByText('Didn’t happen · 1')).toBeTruthy();
  });

  it('with two pets, shows only the screen pet’s cancelled rows', async () => {
    const { readCancelledAppointments } = jest.requireMock('../../lib/vetVisits');
    mockCancelled = [gone()];
    render(<VetVisitsScreen />);
    await screen.findByText('Didn’t happen · 1');
    expect(readCancelledAppointments).toHaveBeenCalledWith('pet-a');
    expect(readCancelledAppointments).not.toHaveBeenCalledWith('pet-b');
  });
});

// §4.4 R2: the after-visit recheck's *Book it* carries its date (`on`), which seeds the
// sheet in place of the last visit's.
describe('a door that carries the recheck date seeds the booking with it', () => {
  function dayKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  it('books on the carried day when submitted untouched', async () => {
    const target = new Date();
    target.setDate(target.getDate() + 30);
    mockParams = { add: 'booked', reason: 'recheck', on: dayKey(target) };
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the appointment'));
    await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
    expect(dayKey(new Date(mockBook.mock.calls[0][0].scheduledAt))).toBe(dayKey(target));
  });

  it('drops a malformed day rather than parsing it loosely', async () => {
    mockParams = { add: 'booked', on: 'next tuesday' };
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Add the appointment'));
    await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
    expect(dayKey(new Date(mockBook.mock.calls[0][0].scheduledAt))).toBe(dayKey(new Date()));
  });
});

// ── Vet contacts PR-04 (CUL-2766): the host carries what the sheet picked ───────────
// The sheet's tests prove what it SENDS; these prove the screen hands it to the write. Without
// them, dropping `channel` here would write every logged call as an exam with every test green
// (the adversarial pass's mutation).
describe('the logging door’s write', () => {
  it('flag off: the shipped write, an exam for this pet alone', async () => {
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Log a visit that already happened'));
    fireEvent.press(await screen.findByText(/Save .*’s visit/));
    await waitFor(() => expect(mockLog).toHaveBeenCalledTimes(1));
    expect(mockLog.mock.calls[0][0]).toMatchObject({ channel: 'in_clinic', contactedAt: null, alsoForPetIds: [] });
  });

  it('flag on: Phone with Also about writes the call for both pets', async () => {
    mockContactsOn = true;
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Log a visit, call, text or email'));
    fireEvent.press(await screen.findByText('Phone'));
    fireEvent.press(screen.getByText('Juniper'));
    fireEvent.press(screen.getByText('Save for Nyx and Juniper'));
    await waitFor(() => expect(mockLog).toHaveBeenCalledTimes(1));
    expect(mockLog.mock.calls[0][0]).toMatchObject({ petId: 'pet-a', channel: 'phone', alsoForPetIds: ['pet-b'] });
  });

  it('a second tap while the first save is in flight writes nothing more', async () => {
    let release: (v: string) => void = () => undefined;
    mockLog.mockImplementation(() => new Promise<string>((r) => { release = r; }));
    mockContactsOn = true;
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByText('Log a visit, call, text or email'));
    fireEvent.press(await screen.findByText('Phone'));
    const save = screen.getByText('Save Nyx’s call');
    fireEvent.press(save);
    fireEvent.press(save);
    await act(async () => release('new-visit'));
    expect(mockLog).toHaveBeenCalledTimes(1);
  });
});

// CUL-2830 (PM ruling 2026-11-20): the RECORD decides the list row's words. A call logged on
// another phone keeps its tag and "No exam" here though this phone's switch is off; a clinic
// visit keeps the shipped row (no tag) while the switch is off.
describe('CUL-2830 — a call reads as a call on a phone whose switch is off', () => {
  const row = (id: string, channel: 'in_clinic' | 'phone', title: string) => ({
    id, petId: 'pet-a', visitedAt: '2026-11-09', stamp: null, title, where: '', tags: [], channel,
    ...(channel === 'phone' ? { contactTitle: 'Call on Nov 9' } : {}),
  });
  it('the call shows "Phone" and "No exam"; the clinic visit shows no tag', async () => {
    mockContactsOn = false;
    mockHome = {
      next: null, later: [], awaiting: [],
      visits: [row('v-call', 'phone', 'Visit on Nov 9'), row('v-exam', 'in_clinic', 'Recheck')],
    };
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Call on Nov 9')).toBeTruthy();
    expect(screen.getByText('Phone')).toBeTruthy();
    expect(screen.getAllByText('No exam')).toHaveLength(1);
    expect(screen.queryByText('Visit on Nov 9')).toBeNull();
    expect(screen.queryByText('Visit')).toBeNull();
    expect(screen.getByText('Recheck')).toBeTruthy();
  });
});

// ── Correct the visit row 09 (CUL-2928): the one vet page (CV-09; round 6 §B2, §B3) ──

describe('the vet page (CV-09)', () => {
  const { router } = jest.requireMock('expo-router') as { router: { push: jest.Mock } };
  const daysOut = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  const appt = (id: string, n: number) => ({
    id, petId: 'pet-a', scheduledAt: daysOut(n), stamp: { day: '16', month: 'Sep' },
    when: `when-${id}`, day: `day-${id}`, where: 'Completely Cat Clinic', isToday: false, hasNotes: false,
  });
  const visitRow = (id: string, visitedAt: string, title: string) => ({
    id, petId: 'pet-a', visitedAt, stamp: { day: '16', month: 'Jul' }, title, where: 'Completely Cat Clinic',
    tags: [], channel: 'in_clinic' as const,
  });
  const doc = (id: string, title: string, vetVisitId: string | null): MockDoc => ({ id, groupId: id, title, vetVisitId });
  const year = new Date().getFullYear();

  function fullRecord() {
    mockHome = {
      next: appt('next', 4),
      later: [],
      awaiting: [appt('passed', -7)],
      visits: [visitRow('v-jul', `${year}-07-16`, 'Ear infection')],
    };
    mockCancelled = [{ id: 'c1', petId: 'pet-a', scheduledAt: daysOut(-8), title: 'Recheck', date: 'Nov 6', kept: null }];
    mockDocsByPet = {
      'pet-a': [doc('d1', 'Discharge sheet', 'v-jul'), doc('d2', 'Vaccination certificate', null), doc('d3', 'Insurance letter', null)],
      'pet-b': [doc('d9', 'Juniper bloodwork', null)],
    };
  }

  it('CV-09.2: orders what is next, the report, Waiting on you, the visits, the files, Didn’t happen', async () => {
    fullRecord();
    render(<VetVisitsScreen />);
    await screen.findByText('Waiting on you');
    const tree = JSON.stringify(screen.toJSON());
    const at = [
      '"Next"', 'vet-page-report-row', '"Waiting on you"', '"Past"', 'vet-page-files', 'vet-visits-didnt-happen',
    ].map((marker) => tree.indexOf(marker));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('is titled Vet and names its pet', async () => {
    fullRecord();
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Vet')).toBeTruthy();
    expect(screen.queryByText('Vet visits')).toBeNull();
    expect(screen.getByText('Nyx')).toBeTruthy();
  });

  it('the report row opens the report for THIS page’s pet; All reports only once one was sent', async () => {
    fullRecord();
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByTestId('vet-page-report-row'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/report', params: { pet: 'pet-a' } });
    expect(screen.queryByTestId('vet-page-all-reports')).toBeNull();
  });

  it('All reports renders once a copy was sent, and names the pet on its route', async () => {
    fullRecord();
    mockHasSavedReports = true;
    render(<VetVisitsScreen />);
    fireEvent.press(await screen.findByTestId('vet-page-all-reports'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/reports', params: { pet: 'pet-a' } });
  });

  it('groups the files by the visit they came from, then the ones from no visit', async () => {
    fullRecord();
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Files · 3')).toBeTruthy();
    expect(screen.getByText('Jul 16 · Ear infection')).toBeTruthy();
    expect(screen.getByText('Discharge sheet')).toBeTruthy();
    expect(screen.getByText('Not from a visit')).toBeTruthy();
    expect(screen.getByText('Vaccination certificate · Insurance letter')).toBeTruthy();
    expect(screen.getByText('Shared one at a time. Not sent with the vet report.')).toBeTruthy();

    // A visit's group opens the visit; the unfiled group opens the library.
    fireEvent.press(screen.getByTestId('vet-page-files-v-jul'));
    expect(router.push).toHaveBeenLastCalledWith('/vet-visits/v-jul');
    fireEvent.press(screen.getByTestId('vet-page-files-unfiled'));
    expect(router.push).toHaveBeenLastCalledWith('/vet-files');
  });

  it('renders no Files section when the pet has no documents', async () => {
    fullRecord();
    mockDocsByPet = {};
    render(<VetVisitsScreen />);
    await screen.findByText('Waiting on you');
    expect(screen.queryByTestId('vet-page-files')).toBeNull();
  });

  it('a record holding only a document is not the empty state', async () => {
    mockDocsByPet = { 'pet-a': [doc('d2', 'Vaccination certificate', null)] };
    render(<VetVisitsScreen />);
    expect(await screen.findByText('Files · 1')).toBeTruthy();
    expect(screen.queryByText('Nyx’s visits, in one place')).toBeNull();
  });

  it('the empty page keeps the report door: the report needs no visit', async () => {
    render(<VetVisitsScreen />);
    await screen.findByText('Nyx’s visits, in one place');
    fireEvent.press(screen.getByTestId('vet-page-report-row'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/report', params: { pet: 'pet-a' } });
  });

  it('while the add’s question is up, the page behind it leaves the accessibility tree (Android)', async () => {
    fullRecord();
    render(<VetVisitsScreen />);
    const body = () => screen.getByTestId('vet-page-body', { includeHiddenElements: true });
    await screen.findByText('Waiting on you');
    expect(body().props.importantForAccessibility).toBe('auto');
    fireEvent.press(screen.getByLabelText('Add to Nyx’s vet record'));
    expect(body().props.importantForAccessibility).toBe('no-hide-descendants');
    fireEvent.press(screen.getByTestId('vet-add-done', { includeHiddenElements: true }));
    expect(body().props.importantForAccessibility).toBe('auto');
  });

  describe('CV-09.4: one add, which asks first', () => {
    it('Add asks the question and opens no booking sheet until it is answered', async () => {
      fullRecord();
      render(<VetVisitsScreen />);
      fireEvent.press(await screen.findByLabelText('Add to Nyx’s vet record'));
      expect(screen.getByText('Add to Nyx’s vet record')).toBeTruthy();
      expect(screen.getByText('The next visit')).toBeTruthy();
      expect(screen.getByText('A visit that already happened')).toBeTruthy();
      expect(screen.getByText('A document')).toBeTruthy();
      expect(mockBook).not.toHaveBeenCalled();
      expect(screen.queryByText('Add visit')).toBeNull();
    });

    it('The next visit books, under this page’s pet', async () => {
      fullRecord();
      render(<VetVisitsScreen />);
      fireEvent.press(await screen.findByLabelText('Add to Nyx’s vet record'));
      fireEvent.press(screen.getByTestId('vet-add-booked'));
      // The question leaves before the sheet rises: never two layers (C-14).
      expect(screen.queryByTestId('vet-add-layer')).toBeNull();
      fireEvent.press(await screen.findByText('Add the appointment'));
      await waitFor(() => expect(mockBook).toHaveBeenCalledTimes(1));
      expect(mockBook.mock.calls[0][0].petId).toBe('pet-a');
      expect(mockLog).not.toHaveBeenCalled();
    });

    it('A visit that already happened logs one', async () => {
      fullRecord();
      render(<VetVisitsScreen />);
      fireEvent.press(await screen.findByLabelText('Add to Nyx’s vet record'));
      fireEvent.press(screen.getByTestId('vet-add-happened'));
      fireEvent.press(await screen.findByText(/Save .*’s visit/));
      await waitFor(() => expect(mockLog).toHaveBeenCalledTimes(1));
      expect(mockLog.mock.calls[0][0].petId).toBe('pet-a');
      expect(mockBook).not.toHaveBeenCalled();
    });

    it('A document opens Vet Files’ own add, and closes the question', async () => {
      fullRecord();
      render(<VetVisitsScreen />);
      fireEvent.press(await screen.findByLabelText('Add to Nyx’s vet record'));
      fireEvent.press(screen.getByTestId('vet-add-document'));
      expect(router.push).toHaveBeenLastCalledWith('/vet-files');
      expect(screen.queryByTestId('vet-add-layer')).toBeNull();
    });

    it('Done closes it and writes nothing', async () => {
      fullRecord();
      render(<VetVisitsScreen />);
      fireEvent.press(await screen.findByLabelText('Add to Nyx’s vet record'));
      fireEvent.press(screen.getByTestId('vet-add-done'));
      expect(screen.queryByTestId('vet-add-layer')).toBeNull();
      expect(mockBook).not.toHaveBeenCalled();
      expect(mockLog).not.toHaveBeenCalled();
    });
  });

  describe('CV-09.5: with two pets the page shows only its own pet’s rows', () => {
    it('reads the documents for the page’s pet and lists none of the other pet’s', async () => {
      fullRecord();
      render(<VetVisitsScreen />);
      await screen.findByText('Files · 3');
      expect(mockReadLibrary.mock.calls.every(([petId]) => petId === 'pet-a')).toBe(true);
      expect(screen.queryByText(/Juniper bloodwork/)).toBeNull();
    });

    it('opened for the other pet, it shows that pet’s rows and none of the first’s', async () => {
      fullRecord();
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      mockHome = { next: null, later: [], awaiting: [], visits: [] };
      mockCancelled = [];
      render(<VetVisitsScreen />);
      expect(await screen.findByText('Files · 1')).toBeTruthy();
      expect(screen.getByText('Juniper bloodwork')).toBeTruthy();
      expect(screen.queryByText(/Discharge sheet|Vaccination certificate/)).toBeNull();
      expect(mockReadLibrary.mock.calls.every(([petId]) => petId === 'pet-b')).toBe(true);
    });

    it('keeps its pet when the store moves, and then offers no door into the ACTIVE pet’s library', async () => {
      fullRecord();
      const view = render(<VetVisitsScreen />);
      await screen.findByText('Files · 3');

      // Vet Files reads the active pet. Once that is Juniper, a library door on Nyx's page
      // would open Juniper's files under Nyx's name.
      mockStoreState = { pets: [PET_A, PET_B], activePet: PET_B };
      view.rerender(<VetVisitsScreen />);

      expect(screen.getByText('Nyx')).toBeTruthy();
      expect(screen.getByText('Vaccination certificate · Insurance letter')).toBeTruthy();
      expect(screen.queryByTestId('vet-page-files-unfiled')).toBeNull();
      expect(screen.queryByTestId('vet-page-files-all')).toBeNull();
      expect(screen.getByTestId('vet-page-files-unfiled-inert')).toBeTruthy();
      // The visit's group is scoped by the visit's own id, so it stays a door.
      expect(screen.getByTestId('vet-page-files-v-jul')).toBeTruthy();
      // And the one add offers no document.
      fireEvent.press(screen.getByLabelText('Add to Nyx’s vet record'));
      expect(screen.queryByTestId('vet-add-document')).toBeNull();
      expect(router.push).not.toHaveBeenCalledWith('/vet-files');
    });
  });
});
