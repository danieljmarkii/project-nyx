import * as RN from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BookedFace, reminderStateLine, REMINDERS_OFF_LINE, type BookedFaceProps } from './BookedFace';
import { REMIND_ME_DENIED, REMIND_ME_TOO_SOON_ON } from './RemindMeRow';
import type { WorthRaising } from '../../lib/getReady';

// Correct the visit row 12 (CUL-2930; spec §4.5, CV-12.1 and CV-12.4): the drawing of the
// Booked face. The face writes and routes nowhere, so every assertion here is about what is
// drawn and which callback a control reports to. The reads, the autosave and the doors'
// destinations are driven through the route in `app/vet-visits/[id].booked.test.tsx`.

jest.mock('../../hooks/useVetReminders', () => ({}));

const HIDDEN = { includeHiddenElements: true };
const SAFETY = 'Nyx has had vomiting on 4 of the last 7 days, up from 1 the week before — worth booking a vet visit soon.';
const RAISED: WorthRaising = {
  rows: [
    { id: 'signal-0', text: SAFETY, detail: null, sourceLabel: 'from the Signal' },
    { id: 'trial', text: 'Day 49 of 56 on Royal Canin Selected Protein.', detail: null, sourceLabel: 'from the trial' },
  ] as WorthRaising['rows'],
  signalUnavailable: false,
  intakeUnavailable: false, trialUnavailable: false,
};
const QUIET: WorthRaising = { rows: [], signalUnavailable: false, intakeUnavailable: false, trialUnavailable: false };
const Q = [
  { id: 'q1', text: 'Is the trial worth continuing?', source: 'owner' as const, source_ref: null, asked_at: null },
  { id: 'q2', text: 'Which ear was it last time?', source: 'owner' as const, source_ref: null, asked_at: null },
];

function props(over: Partial<BookedFaceProps> = {}): BookedFaceProps {
  return {
    petName: 'Nyx',
    eyebrow: 'Wednesday · 3:00 pm',
    spoken: 'Booked, Wednesday, 3:00 pm',
    subtitle: 'Completely Cat Clinic · Dr Miller · recheck',
    worthRaising: RAISED,
    recordState: 'ready',
    onRetryRecord: jest.fn(),
    questions: Q,
    onAddQuestion: jest.fn(),
    onOpenQuestion: jest.fn(),
    draft: '',
    onChangeDraft: jest.fn(),
    reminderStatus: 'on',
    reminderTimes: ['Sunday at 6:00 pm', 'Wednesday at 8:00 am'],
    onOpenReminderSettings: jest.fn(),
    onOpenSystemSettings: jest.fn(),
    onOpenRundown: jest.fn(),
    onSendReport: jest.fn(),
    ...over,
  };
}
const order = (ids: string[]) => {
  const json = JSON.stringify(screen.toJSON());
  return ids.map((id) => json.indexOf(id));
};

afterEach(() => jest.restoreAllMocks());

describe('BookedFace (CV-12.1)', () => {
  it('draws To raise, Notes, the reminder, the rundown link and the one primary, in that order', () => {
    render(<BookedFace {...props()} />);
    const at = order([
      '"testID":"booked-section-raise"', '"testID":"booked-section-notes"', '"testID":"booked-reminder"',
      '"testID":"booked-rundown"', '"testID":"booked-send-report"',
    ]);
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).toBe(
      'Booked, Wednesday, 3:00 pm. Nyx’s vet visit. Completely Cat Clinic, Dr Miller, recheck',
    );
    // ONE primary. Nothing here saves a visit: that is the Today face's.
    expect(screen.getAllByText('Send the vet report')).toHaveLength(1);
    expect(screen.queryByText(/Save Nyx’s visit/)).toBeNull();
  });

  it('heads the list *To raise* on every record, quiet or not, and never announces an absence', () => {
    const r = render(<BookedFace {...props()} />);
    expect(screen.getByText('To raise')).toBeTruthy();
    expect(screen.queryByText('Worth raising')).toBeNull();
    r.rerender(<BookedFace {...props({ worthRaising: QUIET, questions: [] })} />);
    expect(screen.getByText('To raise')).toBeTruthy();
    expect(screen.queryByText('Your questions')).toBeNull();
    expect(screen.queryByText(/nothing to raise/i)).toBeNull();
    expect(screen.getByText('Add a question')).toBeTruthy();
  });

  it('the record’s rows lead with the safety sentence verbatim, and the owner’s questions follow (call A, AC 5)', () => {
    render(<BookedFace {...props()} />);
    expect(screen.getByText(SAFETY)).toBeTruthy();
    const at = order([SAFETY, 'Day 49 of 56', Q[0].text, Q[1].text]);
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('draws no tick anywhere: nothing has been asked or raised before the day (call B)', () => {
    render(<BookedFace {...props()} />);
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(screen.queryByText('Not asked')).toBeNull();
    expect(screen.queryByText(/I raised this/)).toBeNull();
  });

  it('an owner’s row opens its sheet; the record’s row has no door (C-7)', () => {
    const onOpenQuestion = jest.fn();
    render(<BookedFace {...props({ onOpenQuestion })} />);
    fireEvent.press(screen.getByRole('button', { name: `${Q[0].text}. added by you. Change this question` }));
    expect(onOpenQuestion).toHaveBeenCalledWith(Q[0]);
    expect(screen.queryByRole('button', { name: new RegExp('worth booking a vet visit soon') })).toBeNull();
  });

  it('notes are a field that reports every keystroke, never a capped preview', () => {
    const onChangeDraft = jest.fn();
    const onDraftBlur = jest.fn();
    render(<BookedFace {...props({ draft: 'Ear: tipping it down since Saturday.', onChangeDraft, onDraftBlur })} />);
    const field = screen.getByTestId('booked-notes');
    expect(field.props.value).toBe('Ear: tipping it down since Saturday.');
    expect(field.props.numberOfLines).toBeUndefined();
    expect(field.props.accessibilityLabel).toBe('Notes for Nyx’s visit');
    fireEvent.changeText(field, 'Ear');
    fireEvent(field, 'blur');
    expect(onChangeDraft).toHaveBeenCalledWith('Ear');
    expect(onDraftBlur).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('booked-notes-status').props.children).toBe('Saved as you type · kept with this visit');
  });

  it('withdraws "Saved as you type" while the draft is not saving', () => {
    render(<BookedFace {...props({ draftFailing: true })} />);
    expect(screen.getByTestId('booked-notes-status').props.children).toBe('Not saving right now. Copy what you’ve typed.');
  });
});

describe('BookedFace: the record has not answered (C-12)', () => {
  it('while the build is in flight the list says so, and is never the quiet record', () => {
    render(<BookedFace {...props({ worthRaising: QUIET, recordState: 'loading' })} />);
    expect(screen.getByTestId('worth-raising-loading', HIDDEN)).toBeTruthy();
    // The owner's own questions are local and already there.
    expect(screen.getByText(Q[0].text)).toBeTruthy();
  });

  it('a build that threw is named with a way to try again, over the owner’s questions', () => {
    const onRetryRecord = jest.fn();
    render(<BookedFace {...props({ worthRaising: QUIET, recordState: 'failed', onRetryRecord })} />);
    expect(screen.getByText(/Nyx’s record couldn’t be read just now, so anything it would raise isn’t\s+in this list\./)).toBeTruthy();
    fireEvent.press(screen.getByTestId('worth-raising-retry'));
    expect(onRetryRecord).toHaveBeenCalledTimes(1);
    expect(screen.getByText(Q[1].text)).toBeTruthy();
  });

  it('once it answers, neither line is drawn', () => {
    render(<BookedFace {...props()} />);
    expect(screen.queryByTestId('worth-raising-loading', HIDDEN)).toBeNull();
    expect(screen.queryByTestId('worth-raising-failed')).toBeNull();
  });

  it('a Signal or an eating check that did not answer is named in the list', () => {
    render(<BookedFace {...props({ worthRaising: { rows: [], signalUnavailable: true, intakeUnavailable: true, trialUnavailable: false } })} />);
    expect(screen.getByText(/Signal couldn’t be read on this device/)).toBeTruthy();
    expect(screen.getByText(/couldn’t check how Nyx has been eating/)).toBeTruthy();
  });

  // CUL-3545: the trial's gap has its own line, and nothing beside it calls the page complete.
  it.each([
    ['no trial row', [], /couldn’t check for a diet trial. If Nyx is on one/],
    ['today’s row alone', [{}], /diet trial couldn’t be read in full on this device, so this list may be missing/],
    ['a carried row', [{ fromBefore: true }, {}], /line from it marked “read earlier” may be out of date/],
  ])('a trial that could not be read, over %s', (_name, given, line) => {
    const rows = given.map((over, i) => ({ id: `trial-${i}`, text: 'Rabbit trial', detail: null, source: 'trial', sourceLabel: 'from the trial', ...over })) as WorthRaising['rows'];
    render(<BookedFace {...props({ worthRaising: { rows, signalUnavailable: true, intakeUnavailable: false, trialUnavailable: true } })} />);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(/is complete/)).toBeNull();
  });

  // CUL-3471: read in part, a current row is never called an earlier one, whatever is carried beside it.
  it.each([
    ['a current row', [{}], /couldn’t be read in full on this device, so this list may be missing something/],
    ['a current row and a carried one', [{}, { fromBefore: true }], /couldn’t be read in full on this device/],
    ['a carried row alone', [{ fromBefore: true }], /were read earlier/],
  ])('a Signal that could not be read, over %s', (_name, given, line) => {
    const rows = given.map((over, i) => ({ id: `signal-${i}`, text: `${SAFETY} ${i}`, detail: null, source: 'signal', sourceLabel: 'from the Signal', ...over })) as WorthRaising['rows'];
    render(<BookedFace {...props({ worthRaising: { rows, signalUnavailable: true, intakeUnavailable: false, trialUnavailable: false } })} />);
    expect(screen.getByText(line)).toBeTruthy();
    if (!given.every((r) => 'fromBefore' in r)) expect(screen.queryByText(/isn’t in this list|read earlier/)).toBeNull();
  });
});

describe('BookedFace: the reminder’s state and its door (CV-12.1)', () => {
  it('on: the times this booking will get, and the row opens notification settings', () => {
    const onOpenReminderSettings = jest.fn();
    render(<BookedFace {...props({ onOpenReminderSettings })} />);
    expect(screen.getByTestId('booked-reminder-state').props.children).toBe(
      'You’ll get reminders Sunday at 6:00 pm and Wednesday at 8:00 am.',
    );
    const row = screen.getByTestId('booked-reminder');
    expect(row.props.accessibilityLabel).toBe(
      'Remind me. You’ll get reminders Sunday at 6:00 pm and Wednesday at 8:00 am. Opens notification settings',
    );
    fireEvent.press(row);
    expect(onOpenReminderSettings).toHaveBeenCalledTimes(1);
  });

  it('on, with none left to fire: says this visit is too soon, never that it is covered', () => {
    render(<BookedFace {...props({ reminderTimes: [] })} />);
    expect(screen.getByTestId('booked-reminder-state').props.children).toBe(REMIND_ME_TOO_SOON_ON);
  });

  it('off: says so and where to turn it on; the row is still the door', () => {
    const onOpenReminderSettings = jest.fn();
    render(<BookedFace {...props({ reminderStatus: 'off', onOpenReminderSettings })} />);
    expect(screen.getByTestId('booked-reminder-state').props.children).toBe(REMINDERS_OFF_LINE);
    fireEvent.press(screen.getByTestId('booked-reminder'));
    expect(onOpenReminderSettings).toHaveBeenCalledTimes(1);
  });

  it('unread: the row claims no state at all', () => {
    render(<BookedFace {...props({ reminderStatus: 'loading' })} />);
    expect(screen.queryByTestId('booked-reminder-state')).toBeNull();
    expect(reminderStateLine('loading', ['x'])).toBeNull();
  });

  it('denied: the shipped inert line and the one door out, never a dimmed control (C-7)', () => {
    const onOpenSystemSettings = jest.fn();
    const onOpenReminderSettings = jest.fn();
    render(<BookedFace {...props({ reminderStatus: 'denied', onOpenSystemSettings, onOpenReminderSettings })} />);
    expect(screen.getByText(REMIND_ME_DENIED)).toBeTruthy();
    expect(screen.queryByTestId('booked-reminder')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Open Settings' }));
    expect(onOpenSystemSettings).toHaveBeenCalledTimes(1);
    expect(onOpenReminderSettings).not.toHaveBeenCalled();
    expect(
      screen.UNSAFE_root.findAll((n: { props?: Record<string, unknown> }) => n.props?.disabled === true),
    ).toEqual([]);
    // The rundown link is still there under it.
    expect(screen.getByTestId('booked-rundown')).toBeTruthy();
  });
});

describe('BookedFace: the doors', () => {
  it('the rundown link and the primary report to their callbacks, and name the record’s pet', () => {
    const onOpenRundown = jest.fn();
    const onSendReport = jest.fn();
    render(<BookedFace {...props({ onOpenRundown, onSendReport })} />);
    fireEvent.press(screen.getByRole('button', { name: 'See Nyx’s 30-day rundown' }));
    fireEvent.press(screen.getByTestId('booked-send-report'));
    expect(onOpenRundown).toHaveBeenCalledTimes(1);
    expect(onSendReport).toHaveBeenCalledTimes(1);
  });

  it('the two door rows are flush boxes at the 44pt floor with no hitSlop (C-5)', () => {
    render(<BookedFace {...props()} />);
    for (const id of ['booked-reminder', 'booked-rundown']) {
      const row = screen.getByTestId(id);
      expect(row.props.hitSlop).toBeUndefined();
      expect(RN.StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(44);
    }
  });

  it('reports sit between the doors and the primary when the host hands them over', () => {
    render(<BookedFace {...props({ reports: <RN.View testID="reports-slot" /> })} />);
    const at = order(['"testID":"booked-rundown"', '"testID":"reports-slot"', '"testID":"booked-send-report"']);
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});

describe('BookedFace: small and large (CV-12.4)', () => {
  it('nothing on the face truncates, so 320pt wraps instead of cutting', () => {
    render(
      <BookedFace
        {...props({
          subtitle: 'Completely Cat Clinic of Greater Northampton · Dr Miller-Hernandez · recheck of the left ear',
          reminderTimes: ['Dec 11 at 6:00 pm', 'Dec 14 at 8:00 am'],
        })}
      />,
    );
    const capped = screen.UNSAFE_root.findAll((n: { props?: Record<string, unknown> }) => typeof n.props?.numberOfLines === 'number');
    expect(capped).toEqual([]);
  });

  it('at the largest text sizes the face line leaves and the header still says when', () => {
    jest.spyOn(RN.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
    render(<BookedFace {...props()} />);
    expect(screen.queryByTestId('face-line', HIDDEN)).toBeNull();
    expect(screen.getByText('Wednesday · 3:00 pm')).toBeTruthy();
    expect(screen.getByText('Completely Cat Clinic · Dr Miller · recheck')).toBeTruthy();
    expect(screen.UNSAFE_root.findAll((n: { props?: Record<string, unknown> }) => n.props?.allowFontScaling === false)).toEqual([]);
  });

  // CUL-2793's stopgap: a recheck the owner may not have booked reads *Not booked yet*.
  it('a recheck that may not be booked draws no face line, so nothing says Booked over it', () => {
    render(<BookedFace {...props({ unbooked: true, eyebrow: 'Recheck around Dec 11', spoken: 'Recheck around Dec 11', subtitle: 'Not booked yet · Completely Cat Clinic' })} />);
    expect(screen.queryByTestId('face-line', HIDDEN)).toBeNull();
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).not.toMatch(/Booked,/);
    expect(JSON.stringify(screen.toJSON())).not.toContain('"Booked"');
  });

  it('at an ordinary size the face line marks Booked', () => {
    render(<BookedFace {...props()} />);
    expect(screen.getByTestId('face-line', HIDDEN)).toBeTruthy();
  });
});
