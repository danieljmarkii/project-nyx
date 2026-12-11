import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { NOTES_LINE_CAP, VISIT_BARE_LINE, VisitPage, shortVisitDay } from './VisitPage';
import { VISIT_FACES } from './FaceLine';
import {
  SEP_16_NOTES,
  SEP_16_NOTES_LENGTH,
  SEP_16_QUESTIONS,
  SEP_16_TRIAL_ID,
  bareVisit,
  sep16Visit,
} from './visitPageFixture';
import { askedSummary, raisedLabel, type VetVisitDetail } from '../../lib/vetVisits';

// Correct the visit row 02 (CUL-2817; spec §4.5 CV-02.1 to CV-02.8; mock round 2 §A, §F).
// Every case renders the Sep 16 fixture, the record the PM opened and read as "only time,
// doctor and notes": 1,817 characters of notes, one ended trial, one document, two asked
// questions.

jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));

// The fixture's dates are 2026's and the page prints a year once a visit is from another
// one, so the suite's clock is pinned (C-29, the time axis): only `Date` is faked.
const SUITE_NOW = new Date(2026, 10, 29, 12, 0, 0);
const REAL_TIMERS = [
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
  'performance', 'hrtime',
] as const;
const pinClock = () => jest.useFakeTimers({ now: SUITE_NOW, doNotFake: [...REAL_TIMERS] });
beforeEach(pinClock);
afterEach(() => jest.useRealTimers());

type PageProps = ComponentProps<typeof VisitPage>;

function renderPage(over: Partial<PageProps> = {}) {
  const props: PageProps = {
    face: 'visited',
    detail: sep16Visit(),
    petName: 'Nyx',
    recheckBooking: null,
    careAnswers: [],
    onShowOnHomeAgain: jest.fn(),
    onEditNotes: jest.fn(),
    onEditFact: jest.fn(),
    onAddToVisit: jest.fn(),
    onOpenRecheck: jest.fn(),
    onBookRecheck: jest.fn(),
    courseDoor: () => null,
    trialDoor: () => null,
    onOpenDocument: jest.fn(),
    onResultsArrived: jest.fn(),
    pdfAvailable: true,
    onOpenQuestion: jest.fn(),
    ...over,
  };
  render(<VisitPage {...props} />);
  return props;
}

// C-6: tappability is asserted by walking up to the nearest responder host.
function owningTouchable(node: ReturnType<typeof screen.getByText>) {
  let cur: typeof node | null = node;
  while (cur) {
    if (cur.props && typeof cur.props.onStartShouldSetResponder === 'function'
      && cur.props.accessibilityRole === 'button') return cur;
    cur = cur.parent;
  }
  return null;
}

/** The page's sections and add cards, top to bottom, by their block ids. */
function blockOrder(): string[] {
  return screen
    .getAllByTestId(/^visit-(block-|section-facts$|reports-slot$)/)
    .map((n) => String(n.props.testID));
}

function measureNotes(lines: number) {
  fireEvent(screen.getByTestId('visit-notes-measure', { includeHiddenElements: true }), 'textLayout', {
    nativeEvent: { lines: Array.from({ length: lines }, () => ({})) },
  });
}

describe('the fixture is the PM’s case', () => {
  it('holds 1,817 characters of notes, one ended trial, one document, two asked questions', () => {
    const d = sep16Visit();
    expect(SEP_16_NOTES).toHaveLength(SEP_16_NOTES_LENGTH);
    expect(SEP_16_NOTES_LENGTH).toBe(1817);
    expect(d.trials).toEqual([expect.objectContaining({ id: SEP_16_TRIAL_ID, status: 'completed' })]);
    expect(d.documents).toHaveLength(1);
    expect(d.questions.map((q) => !!q.asked_at)).toEqual([true, true]);
  });
});

describe('CV-02.1 — the Visited face, in order', () => {
  it('leads with the header: date eyebrow, the pet’s vet visit, clinic · vet · reason, as one element', () => {
    renderPage();
    expect(screen.getByText('Visited · Wed, Sep 16')).toBeTruthy();
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.getByText('Completely Cat Clinic · Dr Miller · Potential ear infection')).toBeTruthy();
    const header = screen.getByTestId('visit-header');
    expect(header.props.accessible).toBe(true);
    expect(header.props.accessibilityLabel).toBe(
      'Visited, Wednesday, Sep 16. Nyx’s vet visit. Completely Cat Clinic, Dr Miller, Potential ear infection',
    );
  });

  it('draws the face line under the header with Visited current, and it is not touchable', () => {
    renderPage();
    for (const f of VISIT_FACES) {
      const word = screen.getByText(f.label, { includeHiddenElements: true });
      let cur: typeof word | null = word;
      let responder = null;
      while (cur) {
        if (cur.props && typeof cur.props.onStartShouldSetResponder === 'function') responder = cur;
        cur = cur.parent;
      }
      expect(responder).toBeNull();
    }
  });

  it('orders the sections: Notes, The plan, Raised, Paperwork, Talked about, Reports, The visit', () => {
    const { View } = require('react-native');
    renderPage({
      careAnswers: [{ id: 'a1', title: 'Vomit', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' }],
      reports: <View testID="visit-reports-slot" />,
    });
    expect(blockOrder()).toEqual([
      'visit-block-notes',
      'visit-block-plan',
      'visit-block-raised',
      'visit-block-paperwork',
      'visit-block-talked',
      'visit-reports-slot',
      'visit-section-facts',
    ]);
    for (const label of ['Notes', 'The plan', 'Raised · 2 of 2', 'Paperwork · in Vet Files', 'Talked about at this visit', 'The visit']) {
      expect(screen.getByText(label).props.accessibilityRole).toBe('header');
    }
  });

  it('shows Read more only once the notes run past four lines, and it expands them', () => {
    renderPage();
    expect(screen.queryByText('Read more')).toBeNull();
    measureNotes(NOTES_LINE_CAP);
    expect(screen.queryByText('Read more')).toBeNull();
    measureNotes(31);
    fireEvent.press(screen.getByText('Read more'));
    expect(screen.getByTestId('visit-notes').props.numberOfLines).toBeUndefined();
    fireEvent.press(screen.getByText('Show less'));
    expect(screen.getByTestId('visit-notes').props.numberOfLines).toBe(NOTES_LINE_CAP);
  });

  it('labels the notes Notes, never as the vet’s words (CUL-2791), and *Edit* opens their sheet', () => {
    const props = renderPage();
    expect(screen.queryByText(/vet said/i)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Edit notes from Nyx’s visit' }));
    expect(props.onEditNotes).toHaveBeenCalledTimes(1);
  });

  it('F1: a visit with nothing shows the shipped line and ONE card of add rows, no empty headings', () => {
    const props = renderPage({ detail: bareVisit() });
    expect(screen.getByText(VISIT_BARE_LINE)).toBeTruthy();
    expect(blockOrder()).toEqual(['visit-block-add-notes-plan-paperwork', 'visit-section-facts']);
    for (const heading of ['Notes', 'The plan', 'Paperwork · in Vet Files', 'Talked about at this visit']) {
      expect(screen.queryByText(heading)).toBeNull();
    }
    expect(screen.queryByText(/^Raised/)).toBeNull();
    fireEvent.press(screen.getByLabelText('Add — What the vet said'));
    expect(props.onEditNotes).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByLabelText('Add — Add to this visit'));
    expect(props.onAddToVisit).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Photograph — Results arrived?')).toBeTruthy();
  });

  it('a section between two empty ones splits the add card, and each add row stays in its place', () => {
    const d = sep16Visit();
    renderPage({ detail: { ...d, visit: { ...d.visit, notes: null }, documents: [] } });
    expect(blockOrder()).toEqual([
      'visit-block-add-notes',
      'visit-block-plan',
      'visit-block-raised',
      'visit-block-add-paperwork',
      'visit-section-facts',
    ]);
    expect(screen.queryByText(VISIT_BARE_LINE)).toBeNull();
  });

  // Both states of the Raised add row (CV-02.1): a visit with no booking has nowhere to
  // keep a question until `vet_visits.questions` exists (row 03).
  it('draws no Add a question row until the record can hold one', () => {
    renderPage({ detail: bareVisit() });
    expect(screen.queryByTestId('visit-add-question')).toBeNull();
    expect(screen.queryByText('Add a question')).toBeNull();
  });

  it('draws the Add a question row once the host can write one, collapsed and under the list', () => {
    const onAddQuestion = jest.fn();
    renderPage({ detail: bareVisit(), onAddQuestion });
    expect(blockOrder()[0]).toBe('visit-block-add-notes-plan-raised-paperwork');
    fireEvent.press(screen.getByLabelText('Add — Add a question'));
    expect(onAddQuestion).toHaveBeenCalledTimes(1);

    screen.unmount();
    renderPage({ onAddQuestion });
    expect(within(screen.getByTestId('visit-section-raised')).getByText('Add a question')).toBeTruthy();
  });
});

describe('the visit’s day carries its year once it is not this year’s', () => {
  it('prints no year inside the year, and the year after it', () => {
    expect(shortVisitDay('2026-09-16', new Date(2026, 10, 29))).toBe('Wed, Sep 16');
    expect(shortVisitDay('2026-09-16', new Date(2027, 0, 5))).toBe('Wed, Sep 16, 2026');
    expect(shortVisitDay('not-a-day')).toBe('');
  });

  it('the eyebrow, the spoken header and the Date row all say the year on an older visit', () => {
    jest.setSystemTime(new Date(2027, 0, 5, 12, 0, 0));
    renderPage();
    expect(screen.getByText('Visited · Wed, Sep 16, 2026')).toBeTruthy();
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).toContain('Visited, Wednesday, Sep 16, 2026.');
    expect(screen.getByRole('button', { name: 'Date, Wed, Sep 16, 2026. Change it' })).toBeTruthy();
  });
});

describe('CV-02.2 — the fold: notes at four lines, then the plan', () => {
  it('pins the notes at numberOfLines={4} on the 1,817-character fixture', () => {
    renderPage();
    expect(NOTES_LINE_CAP).toBe(4);
    const notes = screen.getByTestId('visit-notes');
    expect(notes.props.numberOfLines).toBe(4);
    expect(notes.props.children).toBe(SEP_16_NOTES);
  });

  it('the plan is the very next section after the notes, and holds the trial row', () => {
    renderPage();
    const order = blockOrder();
    expect(order.indexOf('visit-block-plan')).toBe(order.indexOf('visit-block-notes') + 1);
    expect(within(screen.getByTestId('visit-section-plan')).getByText('Royal Canin Selected Protein PR, Dry')).toBeTruthy();
  });

  it('the copy that measures the notes is out of flow and unseen, so it costs the fold nothing', () => {
    renderPage();
    const measure = screen.getByTestId('visit-notes-measure', { includeHiddenElements: true });
    expect(StyleSheet.flatten(measure.props.style)).toMatchObject({ position: 'absolute', opacity: 0 });
    expect(measure.props.accessibilityElementsHidden).toBe(true);
  });

  it('nothing in the plan truncates: the food name may wrap (frame F5)', () => {
    renderPage();
    expect(screen.getByText('Royal Canin Selected Protein PR, Dry').props.numberOfLines).toBeUndefined();
  });
});

describe('CV-02.3 — Raised', () => {
  it('reads "Raised · n of m" from askedSummary and shows each question’s wording', () => {
    renderPage();
    expect(screen.getByText('Raised · 2 of 2')).toBeTruthy();
    expect(screen.getByText('Raised · 2 of 2').props.accessibilityLabel).toBe('Raised, 2 of 2 asked');
    for (const text of SEP_16_QUESTIONS) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Not asked')).toBeNull();
  });

  it('lists an unasked question by name, and counts it in m but not n', () => {
    const d = sep16Visit();
    renderPage({ detail: { ...d, questions: [d.questions[0], { ...d.questions[1], asked_at: null }] } });
    expect(screen.getByText('Raised · 1 of 2')).toBeTruthy();
    expect(within(screen.getByTestId('visit-question-q2')).getByText('Not asked')).toBeTruthy();
    expect(within(screen.getByTestId('visit-question-q1')).queryByText('Not asked')).toBeNull();
  });

  it('counts owner questions only: a record row is listed apart and moves neither number', () => {
    const d = sep16Visit();
    renderPage({
      detail: {
        ...d,
        questions: [...d.questions, { id: 'r1', text: 'Vomiting, weekly', source: 'record', source_ref: null, asked_at: null }],
      },
    });
    expect(screen.getByText('Raised · 2 of 2')).toBeTruthy();
    expect(within(screen.getByTestId('visit-section-raised')).queryByText('Vomiting, weekly')).toBeNull();
    expect(screen.getByLabelText('Not asked: Vomiting, weekly')).toBeTruthy();
  });

  // One fixture, three faces, one m. Booked and Today render in rows 11 and 12; what every
  // face shares already is the label builder, so the total cannot differ between them.
  it('all three faces build the same m from one fixture', () => {
    const d = sep16Visit();
    const fromBuilder = raisedLabel(askedSummary(d.questions));
    const totals = VISIT_FACES.map(({ face }) => {
      renderPage({ face, detail: d });
      const label = String(screen.getByText(/^Raised · /).props.children);
      screen.unmount();
      expect(label).toBe(fromBuilder);
      return Number(label.split(' of ')[1]);
    });
    expect(totals).toEqual([2, 2, 2]);
  });
});

// Row 04 (CUL-2818): the Visited face's questions are corrected where they sit.
describe('CV-04 — a question on the Visited face', () => {
  it('the tick toggles in one tap and the row opens the question, as two controls (CV-04.1)', () => {
    const props = renderPage({ onToggleQuestion: jest.fn() });
    const d = sep16Visit();
    const tick = screen.getByRole('checkbox', { name: `Asked: ${SEP_16_QUESTIONS[0]}` });
    expect(tick.props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(tick);
    expect(props.onToggleQuestion).toHaveBeenCalledWith(d.questions[0]);
    expect(props.onOpenQuestion).not.toHaveBeenCalled();

    // C-6: the words belong to the row's door, a different responder from the tick.
    const door = owningTouchable(screen.getByText(SEP_16_QUESTIONS[1]));
    expect(door?.props.testID).toBe('visit-question-q2-open');
    fireEvent.press(screen.getByTestId('visit-question-q2-open'));
    expect(props.onOpenQuestion).toHaveBeenCalledWith(d.questions[1]);
    expect(props.onToggleQuestion).toHaveBeenCalledTimes(1);
  });

  it('shows an answer under its question (CV-02.3: answers render from row 04)', () => {
    const d = sep16Visit();
    renderPage({ detail: { ...d, questions: [{ ...d.questions[0], answer: 'Min 8, recommending 12.' }, d.questions[1]] } });
    expect(within(screen.getByTestId('visit-question-q1')).getByText('Min 8, recommending 12.')).toBeTruthy();
    expect(screen.getByRole('button', {
      name: `${SEP_16_QUESTIONS[0]}. The vet said: Min 8, recommending 12.. Change this question`,
    })).toBeTruthy();
  });

  it('a host with no tick writer draws rows with no tick (C-7: no control, no claim)', () => {
    renderPage();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByTestId('visit-question-q1-open')).toBeTruthy();
  });

  it('a visit that never had a list offers Add a question as its one Raised row (CV-04.3, mock B2)', () => {
    const onAddQuestion = jest.fn();
    renderPage({ detail: sep16Visit({ questions: [] }), onAddQuestion });
    expect(screen.queryByText(/^Raised/)).toBeNull();
    fireEvent.press(within(screen.getByTestId('visit-add-raised')).getByLabelText('Add — Add a question'));
    expect(onAddQuestion).toHaveBeenCalledTimes(1);
  });
});

describe('CV-02.4 — Talked about at this visit', () => {
  it('lists each standing answer with Show on Home again, and hands back its id', () => {
    const props = renderPage({
      careAnswers: [
        { id: 'a1', title: 'Vomit', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' },
        { id: 'a2', title: 'Cough', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' },
      ],
    });
    fireEvent.press(screen.getByRole('button', { name: 'Show on Home again, Cough' }));
    expect(props.onShowOnHomeAgain).toHaveBeenCalledWith('a2');
    expect(props.onShowOnHomeAgain).toHaveBeenCalledTimes(1);
  });

  it('marks only the row whose write is in flight', () => {
    renderPage({
      careAnswers: [
        { id: 'a1', title: 'Vomit', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' },
        { id: 'a2', title: 'Cough', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' },
      ],
      careBusyId: 'a1',
    });
    expect(screen.getByRole('button', { name: 'Saving, Vomit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show on Home again, Cough' })).toBeTruthy();
  });

  it('is absent, heading and all, when no answer was given here', () => {
    renderPage();
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
  });
});

describe('CV-02.5 — the recheck row and the trial’s door', () => {
  const withRecheck = (): VetVisitDetail => {
    const d = sep16Visit();
    return { ...d, visit: { ...d.visit, next_visit_at: '2026-10-28' } };
  };

  it('reads Booked, in the booking’s own words, when a booking answers the recheck', () => {
    renderPage({
      detail: withRecheck(),
      recheckBooking: { id: 'b1', scheduledAt: '2026-10-30T16:30:00.000Z', when: 'Fri, Oct 30 · 9:30 am', where: 'Completely Cat Clinic' },
    });
    expect(screen.getByLabelText('Next visit, Fri, Oct 30 · 9:30 am · Booked · Completely Cat Clinic')).toBeTruthy();
    expect(screen.queryByText('Not booked yet')).toBeNull();
    expect(screen.queryByText('Book it')).toBeNull();
  });

  it('a date with no booking is a date, never booked: "Recheck around", Not booked yet, Book it', () => {
    const props = renderPage({ detail: withRecheck() });
    expect(screen.getByText(/^Recheck around Oct 28/)).toBeTruthy();
    expect(screen.getByText('Not booked yet')).toBeTruthy();
    expect(screen.queryByText(/Booked/)).toBeNull();
    fireEvent.press(screen.getByText('Book it'));
    expect(props.onBookRecheck).toHaveBeenCalledTimes(1);
  });

  it('a booking with no recheck date answers nothing: the row still says none is set', () => {
    renderPage({
      recheckBooking: { id: 'b1', scheduledAt: '2026-10-30T16:30:00.000Z', when: 'Fri, Oct 30', where: '' },
    });
    expect(screen.getByText('No recheck set')).toBeTruthy();
    expect(screen.queryByText(/Booked/)).toBeNull();
  });

  it('an ended trial’s row opens the trial when the host hands it a door', () => {
    const open = jest.fn();
    const trialDoor = jest.fn(() => open);
    renderPage({ trialDoor });
    expect(trialDoor).toHaveBeenCalledWith(expect.objectContaining({ id: SEP_16_TRIAL_ID, status: 'completed' }));
    const row = screen.getByRole('button', {
      name: 'Royal Canin Selected Protein PR, Dry, Trial ended · linked to this visit',
    });
    fireEvent.press(row);
    expect(open).toHaveBeenCalledTimes(1);
    expect(owningTouchable(screen.getByText('Royal Canin Selected Protein PR, Dry'))).not.toBeNull();
  });

  it('with no door the row is text, never a dimmed button (C-7)', () => {
    renderPage({ trialDoor: () => null });
    expect(owningTouchable(screen.getByText('Royal Canin Selected Protein PR, Dry'))).toBeNull();
    const row = screen.getByLabelText('Royal Canin Selected Protein PR, Dry, Trial ended · linked to this visit');
    expect(row.props.accessibilityRole).toBeUndefined();
    expect(row.props.accessibilityState?.disabled).toBeUndefined();
  });
});

describe('CV-02.6 — corrected where it sits', () => {
  it('each fact row opens the sheet on that one field', () => {
    const props = renderPage();
    fireEvent.press(screen.getByTestId('visit-fact-date'));
    fireEvent.press(screen.getByTestId('visit-fact-where'));
    fireEvent.press(screen.getByTestId('visit-fact-reason'));
    expect((props.onEditFact as jest.Mock).mock.calls.map((c) => c[0])).toEqual(['date', 'where', 'reason']);
    expect(screen.getByRole('button', { name: 'Date, Wed, Sep 16. Change it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Where and who, Completely Cat Clinic · Dr Miller. Change it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reason, Potential ear infection. Change it' })).toBeTruthy();
  });

  it('a fact the record lacks still has its row, so it can be added', () => {
    renderPage({ detail: bareVisit({ clinic_name: null }) });
    expect(screen.getByRole('button', { name: 'Where and who, Not added. Change it' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reason, Not added. Change it' })).toBeTruthy();
  });

  it('holds no Edit of its own beyond the notes’, and no pet change', () => {
    renderPage();
    expect(screen.getAllByText('Edit')).toHaveLength(1);
    expect(screen.queryByText(/change pet|move to/i)).toBeNull();
  });

  // Row 13 (CUL-2825; CV-13.4): the concerns this visit can still answer.
  const OFFER = { sign: 'vomit', title: 'Vomit', detail: 'Home is raising this. Mark it if it came up.' };

  it('answers sit under Talked about; open concerns under their own question, never under that claim', () => {
    const onTalkedAbout = jest.fn();
    const onShowOnHomeAgain = jest.fn();
    renderPage({
      careAnswers: [{ id: 'a1', title: 'Cough', detail: 'Marked talked about on Sep 16.' }],
      concernsToAnswer: [OFFER],
      onTalkedAbout,
      onShowOnHomeAgain,
    });
    expect(screen.getAllByText('Talked about at this visit')).toHaveLength(1);
    expect(screen.getByText('Did this come up at the visit?')).toBeTruthy();
    // The offer is inside the question's block, and the answer is not.
    const cameUp = screen.getByTestId('visit-section-came-up');
    expect(within(cameUp).getByTestId('care-offer-vomit')).toBeTruthy();
    expect(within(cameUp).queryByTestId('care-answer-a1')).toBeNull();
    expect(within(cameUp).queryByText('Talked about at this visit')).toBeNull();
    const section = screen.getByTestId('visit-section-talked');
    expect(within(section).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
      'Show on Home again, Cough',
      'Talked about it, Vomit',
    ]);
    fireEvent.press(screen.getByRole('button', { name: 'Talked about it, Vomit' }));
    expect(onTalkedAbout).toHaveBeenCalledWith('vomit');
    expect(onShowOnHomeAgain).not.toHaveBeenCalled();
  });

  it('with only open concerns the page never prints Talked about; two concerns ask in the plural', () => {
    renderPage({
      concernsToAnswer: [OFFER, { ...OFFER, sign: 'cough', title: 'Cough' }],
      concernBusySign: 'vomit',
      onTalkedAbout: jest.fn(),
    });
    expect(screen.queryByText('Talked about at this visit')).toBeNull();
    expect(screen.getByText('Did these come up at the visit?')).toBeTruthy();
    // A write in flight says so (C-7).
    const action = screen.getByTestId('care-offer-vomit-action');
    expect(action.props.accessibilityLabel).toBe('Saving, Vomit');
    expect(action.props.accessibilityState).toEqual({ disabled: true });
  });

  it('with no handler no concern row is drawn: a row whose press goes nowhere is not a control', () => {
    renderPage({ concernsToAnswer: [OFFER] });
    expect(screen.queryByTestId('care-offer-vomit')).toBeNull();
    expect(screen.queryByTestId('visit-section-talked')).toBeNull();
  });

  // Row 05 (CUL-2821, CV-05): with the host's sheet hooks, each row opens its sheet.
  it('Add opens the page’s sheet and Set the recheck’s: no door is left to How did it go? (CV-13.2)', () => {
    const props = renderPage();
    fireEvent.press(screen.getByLabelText('Add — Add to this visit'));
    expect(props.onAddToVisit).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByLabelText('Set — No recheck set'));
    expect(props.onOpenRecheck).toHaveBeenCalledTimes(1);
    // The prop the old door rode on is gone from the page's contract.
    expect(Object.keys(props)).not.toContain('onOpenPlan');
  });

  it('with onOpenLinkedItem, a plan row is a button for its sheet even when it has no door', () => {
    const onOpenLinkedItem = jest.fn();
    const props = renderPage({ onOpenLinkedItem, trialDoor: jest.fn(() => null) });
    const row = screen.getByTestId(`visit-plan-trial-${SEP_16_TRIAL_ID}`);
    expect(row.props.accessibilityRole).toBe('button');
    fireEvent.press(row);
    expect(onOpenLinkedItem).toHaveBeenCalledWith({
      kind: 'trial', id: SEP_16_TRIAL_ID, title: 'Royal Canin Selected Protein PR, Dry', key: `trial:${SEP_16_TRIAL_ID}`,
    });
    expect(props.onOpenDocument).not.toHaveBeenCalled();
  });

  it('with onOpenPaperwork, a document row opens its sheet, with the title the page shows', () => {
    const onOpenPaperwork = jest.fn();
    const props = renderPage({ onOpenPaperwork });
    fireEvent.press(screen.getByTestId('visit-paperwork-doc-invoice'));
    expect(onOpenPaperwork).toHaveBeenCalledWith({ groupId: 'doc-invoice', title: 'Nyx - Invoice' });
    expect(props.onOpenDocument).not.toHaveBeenCalled();
  });

  it('hands the host each plan and paperwork row’s node, by key', () => {
    const registerLinkRow = jest.fn();
    renderPage({ registerLinkRow, onOpenLinkedItem: jest.fn() });
    const keys = registerLinkRow.mock.calls.filter((c) => c[1] !== null).map((c) => c[0]);
    expect(keys).toEqual(expect.arrayContaining([`trial:${SEP_16_TRIAL_ID}`, 'document:doc-invoice']));
  });

  it('paperwork opens its document, and Results arrived? files a photo or a PDF', () => {
    const props = renderPage();
    fireEvent.press(screen.getByRole('button', { name: /^Nyx - Invoice/ }));
    expect(props.onOpenDocument).toHaveBeenCalledWith('doc-invoice');
    fireEvent.press(screen.getByLabelText('Photograph — Results arrived?'));
    fireEvent.press(screen.getByLabelText('PDF — Results arrived?'));
    expect((props.onResultsArrived as jest.Mock).mock.calls.map((c) => c[0])).toEqual(['camera', 'files']);
  });

  it('drops the PDF button, never dims it, on a binary without the Files picker', () => {
    renderPage({ pdfAvailable: false });
    expect(screen.queryByLabelText('PDF — Results arrived?')).toBeNull();
  });
});

describe('CV-02.7 — the record’s pet', () => {
  it('names the pet it is handed in the title, the header’s label, the add row and the notes’ Edit', () => {
    renderPage({ petName: 'Nyx' });
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.getByText('From Nyx’s record only')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit notes from Nyx’s visit' })).toBeTruthy();
    expect(screen.queryByText(/Miso/)).toBeNull();
  });
});

describe('owner-facing copy', () => {
  it('carries no exclamation mark anywhere on the page', () => {
    renderPage({ careAnswers: [{ id: 'a1', title: 'Vomit', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' }] });
    const words = screen
      .getAllByText(/./, { includeHiddenElements: true })
      .map((n) => (typeof n.props.children === 'string' ? n.props.children : ''))
      .join(' ');
    expect(words.replace(SEP_16_NOTES, '')).not.toContain('!');
  });
});
