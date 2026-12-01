import { fireEvent, render, screen } from '@testing-library/react-native';
// The rendered node, typed off the query that returns one.
type ReactTestInstance = ReturnType<typeof screen.getByText>;
import { VetVisitsCard } from './VetVisitsCard';
import {
  buildAppointmentView,
  buildVetVisitsCardModel,
  buildVisitListRow,
  composeScheduledAt,
  type AppointmentDetail,
  type LocalVetVisit,
} from '../../lib/vetVisits';

// Vet contacts (CUL-2766): the allowlist AND the opt-in, as one switch the test flips.
let mockContactsOn = false;
jest.mock('../../hooks/useVetContacts', () => ({ useVetContactsOn: () => mockContactsOn }));
beforeEach(() => {
  mockContactsOn = false;
});

// CUL-900 VV-2 — the Pet-tab card (mock A1), including its zero state.
//
// The model is contract-tested in lib/vetVisits.test.ts; what is pinned here is
// the card's own wiring, which is where the two states diverge.

const NOW = new Date(2026, 8, 14);

const visit: LocalVetVisit = {
  id: 'v1',
  pet_id: 'pet-a',
  visited_at: '2026-07-30',
  clinic_name: 'Riverside Animal Hospital',
  vet_name: 'Dr. Chen',
  reason: 'GI follow-up',
  notes: null,
  next_visit_at: null,
  deleted_at: null,
  channel: 'in_clinic',
  contacted_at: null,
};

const appointment: AppointmentDetail = {
  id: 'a1',
  pet_id: 'pet-a',
  scheduled_at: composeScheduledAt(new Date(2026, 8, 16), new Date(2026, 8, 16, 15, 0)),
  clinic_name: 'Riverside Animal Hospital',
  vet_name: 'Dr. Chen',
  reason: 'ear recheck',
  notes_draft: null,
  questions: null,
  vet_visit_id: null,
  cancelled_at: null,
  deleted_at: null,
};

const NO_LINKS = { medicationNames: [], trialCount: 0, documentCount: 0, hasNextVisit: false };

function renderCard(model: ReturnType<typeof buildVetVisitsCardModel> | null, handlers = {}) {
  const props = {
    onOpen: jest.fn(),
    onOpenVisit: jest.fn(),
    onOpenReport: jest.fn(),
    onOpenFiles: jest.fn(),
    onBook: jest.fn(),
    onLogPast: jest.fn(),
    onAddDocument: jest.fn(),
    ...handlers,
  };
  render(<VetVisitsCard model={model} petName="Nyx" {...props} />);
  return props;
}

const EMPTY_HOME = { next: null, later: [], awaiting: [], visits: [] };

describe('the zero state', () => {
  const empty = buildVetVisitsCardModel(EMPTY_HOME, NOW);

  it('renders the add doors in place of the appointment, a document among them (B1)', () => {
    const props = renderCard(empty);
    fireEvent.press(screen.getByText('Add the next visit'));
    fireEvent.press(screen.getByText('Log a visit that already happened'));
    fireEvent.press(screen.getByText('Add a document'));
    expect(props.onBook).toHaveBeenCalledTimes(1);
    expect(props.onLogPast).toHaveBeenCalledTimes(1);
    expect(props.onAddDocument).toHaveBeenCalledTimes(1);
  });

  it('keeps the vet report door: the report card it replaced never needed a record', () => {
    const props = renderCard(empty);
    fireEvent.press(screen.getByTestId('vet-card-report'));
    expect(props.onOpenReport).toHaveBeenCalledTimes(1);
  });

  it('names the pet, and never calls the state empty at the owner', () => {
    renderCard(empty);
    expect(screen.getByText(/Nyx’s next appointment/)).toBeTruthy();
    expect(screen.queryByText(/no visits|nothing|empty/i)).toBeNull();
  });
});

describe('one Vet card (CV-09.1; round 6 §B1)', () => {
  const full = buildVetVisitsCardModel(
    {
      next: buildAppointmentView(appointment, NOW),
      later: [],
      awaiting: [],
      visits: [buildVisitListRow(visit, { ...NO_LINKS, medicationNames: ['Cerenia'] }, NOW)],
    },
    NOW,
    3,
  );

  it('is titled Vet and counts the visits and the documents in one label', () => {
    renderCard(full);
    expect(screen.getByText('Vet')).toBeTruthy();
    expect(screen.getByText('1 visit · 3 documents')).toBeTruthy();
    expect(screen.queryByText('Vet visits')).toBeNull();
    expect(screen.queryByText('Vet Files')).toBeNull();
  });

  it('the head opens the vet page, and is a real button that says where it goes', () => {
    const props = renderCard(full);
    const head = screen.getByTestId('vet-card-open');
    expect(head.props.accessibilityRole).toBe('button');
    expect(head.props.accessibilityLabel).toBe('Nyx’s vet page, 1 visit · 3 documents');
    fireEvent.press(head);
    expect(props.onOpen).toHaveBeenCalledTimes(1);
    expect(props.onOpenVisit).not.toHaveBeenCalled();
  });

  it('leads with the appointment and summarises the last visit', () => {
    renderCard(full);
    expect(screen.getByText('Wednesday · 3:00 pm')).toBeTruthy();
    expect(screen.getByText('Last visit Jul 30 — GI follow-up. Plan: Cerenia.')).toBeTruthy();
  });

  it('the block and Open Nyx’s visit both open the one page for the NEXT booking’s own id', () => {
    const props = renderCard(full);
    // The hint says where it goes: the one page, no longer Get ready.
    expect(screen.getByLabelText(/Riverside/).props.accessibilityHint).toBe('Opens this visit');
    fireEvent.press(screen.getByLabelText(/Riverside/));
    fireEvent.press(screen.getByText('Open Nyx’s visit'));
    expect(props.onOpenVisit).toHaveBeenCalledTimes(2);
    expect(props.onOpenVisit).toHaveBeenNthCalledWith(1, 'a1');
    expect(props.onOpenVisit).toHaveBeenNthCalledWith(2, 'a1');
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('carries the report and the files as two rows, each its own door', () => {
    const props = renderCard(full);
    fireEvent.press(screen.getByTestId('vet-card-report'));
    expect(props.onOpenReport).toHaveBeenCalledTimes(1);
    expect(props.onOpenFiles).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('vet-card-files'));
    expect(props.onOpenFiles).toHaveBeenCalledTimes(1);
  });

  it('the Files row says a saved document does not go with the report (D14)', () => {
    renderCard(full);
    expect(screen.getByText('3 documents, shared one at a time. Not sent with the report.')).toBeTruthy();
  });

  it('offers no visit door when nothing is booked, and none of the retired doors', () => {
    const pastOnly = buildVetVisitsCardModel(
      { ...EMPTY_HOME, visits: [buildVisitListRow(visit, NO_LINKS, NOW)] },
      NOW,
    );
    const props = renderCard(pastOnly);
    expect(screen.queryByText(/Open Nyx’s visit/)).toBeNull();
    expect(screen.queryByText('Take notes')).toBeNull();
    expect(screen.queryByText('Open visits')).toBeNull();
    expect(screen.queryByText('How did it go?')).toBeNull();
    expect(props.onOpenVisit).not.toHaveBeenCalled();
  });

  it('shows a first booking without the zero state, and with no count or plan line', () => {
    const model = buildVetVisitsCardModel(
      { ...EMPTY_HOME, next: buildAppointmentView(appointment, NOW) },
      NOW,
    );
    renderCard(model);
    expect(model.isEmpty).toBe(false);
    expect(model.countLabel).toBeNull();
    expect(screen.queryByText('Add the next visit')).toBeNull();
    expect(screen.queryByText(/Last visit/)).toBeNull();
  });
});

describe('CV-09.3: the empty test counts a passed booking', () => {
  const awaitingOnly = buildVetVisitsCardModel(
    { ...EMPTY_HOME, awaiting: [buildAppointmentView({ ...appointment, scheduled_at: composeScheduledAt(new Date(2026, 8, 1), null) }, NOW)] },
    NOW,
  );

  it('a pet whose only row is a booking waiting on an answer is not the empty card', () => {
    renderCard(awaitingOnly);
    expect(awaitingOnly.isEmpty).toBe(false);
    expect(screen.queryByText('Add the next visit')).toBeNull();
    expect(screen.getByText('1 booking is waiting on your answer')).toBeTruthy();
  });

  it('never leads with it: the block is the NEXT booking, and a passed one is not next', () => {
    renderCard(awaitingOnly);
    expect(awaitingOnly.next).toBeNull();
    expect(screen.queryByText(/Open Nyx’s visit/)).toBeNull();
  });

  it('a pet with only a document is not the empty card either', () => {
    const docsOnly = buildVetVisitsCardModel(EMPTY_HOME, NOW, 1);
    renderCard(docsOnly);
    expect(docsOnly.isEmpty).toBe(false);
    expect(screen.getByText('1 document')).toBeTruthy();
    expect(screen.queryByText('Add the next visit')).toBeNull();
  });
});

describe('the unread card (C-12)', () => {
  it('shows no record and no add doors, and keeps the report and files doors', () => {
    const props = renderCard(null);
    expect(screen.queryByText('Add the next visit')).toBeNull();
    expect(screen.queryByText(/document/)).toBeNull();
    expect(screen.getByTestId('vet-card-open').props.accessibilityLabel).toBe('Nyx’s vet page');
    fireEvent.press(screen.getByTestId('vet-card-report'));
    fireEvent.press(screen.getByTestId('vet-card-files'));
    expect(props.onOpenReport).toHaveBeenCalledTimes(1);
    expect(props.onOpenFiles).toHaveBeenCalledTimes(1);
  });
});

// ── Vet contacts PR-04 (CUL-2766): the entry (R7, R10; mock A1, A3, A4) ─────────────

const call: LocalVetVisit = {
  ...visit,
  id: 'c1',
  visited_at: '2026-09-10',
  reason: 'Ear, still shaking her head',
  channel: 'phone',
};

describe('the logging door, flag on', () => {
  beforeEach(() => {
    mockContactsOn = true;
  });

  it('A1: the empty card’s second button names every channel and opens the sheet', () => {
    const props = renderCard(buildVetVisitsCardModel({ next: null, later: [], awaiting: [], visits: [] }, NOW));
    expect(screen.queryByText('Log a visit that already happened')).toBeNull();
    fireEvent.press(screen.getByText('Log a visit, call, text or email'));
    expect(props.onLogPast).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Add the next visit')).toBeTruthy();
  });

  it('A3 (R10): a card with a visit and no booking carries the logging button', () => {
    const model = buildVetVisitsCardModel(
      { next: null, later: [], awaiting: [], visits: [buildVisitListRow(visit, NO_LINKS, NOW)] },
      NOW,
    );
    const props = renderCard(model);
    const labels = screen.UNSAFE_root
      .findAll((n: ReactTestInstance) => typeof n.props.label === 'string' && typeof n.type !== 'string' && n.props.onPress)
      .map((n: ReactTestInstance) => n.props.label as string)
      .filter((l: string, i: number, a: string[]) => a.indexOf(l) === i);
    expect(labels).toEqual(['Log a visit, call, text or email']);
    fireEvent.press(screen.getByText('Log a visit, call, text or email'));
    expect(props.onLogPast).toHaveBeenCalledTimes(1);
    expect(props.onOpen).not.toHaveBeenCalled();
  });

  it('A4 (R10): with a booking too, the appointment and its actions stay and the button sits last', () => {
    const model = buildVetVisitsCardModel(
      {
        next: buildAppointmentView(appointment, NOW),
        later: [],
        awaiting: [],
        visits: [buildVisitListRow(visit, NO_LINKS, NOW)],
      },
      NOW,
    );
    const props = renderCard(model);
    expect(screen.getByText('Wednesday · 3:00 pm')).toBeTruthy();
    fireEvent.press(screen.getByText('Log a visit, call, text or email'));
    expect(props.onLogPast).toHaveBeenCalledTimes(1);
  });
});

describe('the logging door, flag off (R10 is gated)', () => {
  it('a card with a visit carries no logging door', () => {
    const model = buildVetVisitsCardModel(
      { next: null, later: [], awaiting: [], visits: [buildVisitListRow(visit, NO_LINKS, NOW)] },
      NOW,
    );
    renderCard(model);
    expect(screen.getByTestId('vet-card-open')).toBeTruthy();
    expect(screen.queryByText(/call, text or email/)).toBeNull();
    expect(screen.queryByText('Log a visit that already happened')).toBeNull();
  });
});

describe('CUL-2829 instance 3: a call is never the card’s "Last visit", nor counted', () => {
  it('a newer phone contact does not title the line or join the count', () => {
    const later = { ...call, visited_at: '2026-08-20' };
    const model = buildVetVisitsCardModel(
      {
        next: null,
        later: [],
        awaiting: [],
        // Newest first, as the read orders them: the call leads the list.
        visits: [buildVisitListRow(later, NO_LINKS, NOW), buildVisitListRow(visit, NO_LINKS, NOW)],
      },
      NOW,
    );
    expect(model.countLabel).toBe('1 visit');
    expect(model.lastVisitLine).toBe('Last visit Jul 30 — GI follow-up.');
  });

  it('a pet with only contacts has no count and no last-visit line, and is not the empty card', () => {
    const model = buildVetVisitsCardModel(
      { next: null, later: [], awaiting: [], visits: [buildVisitListRow(call, NO_LINKS, NOW)] },
      NOW,
    );
    expect(model).toMatchObject({ countLabel: null, lastVisitLine: null, isEmpty: false });
  });

  it('a row whose channel this phone never learned is not an exam either', () => {
    const unknown = { ...visit, channel: null };
    const model = buildVetVisitsCardModel(
      { next: null, later: [], awaiting: [], visits: [buildVisitListRow(unknown, NO_LINKS, NOW)] },
      NOW,
    );
    expect(model.lastVisitLine).toBeNull();
  });
});
