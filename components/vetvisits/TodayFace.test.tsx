import { fireEvent, render, screen, within } from '@testing-library/react-native';
import * as RN from 'react-native';
import { TodayFace, toRaiseLabel, type TodayFaceProps } from './TodayFace';
import type { AppointmentQuestion } from '../../lib/vetVisits';

// Correct the visit row 11 (CUL-2929; spec §4.5, CV-11.1, CV-11.4, CV-11.5): the Today
// face's drawing, from props alone. The reads, the draft and Save are
// `app/vet-visits/[id].today.test.tsx`, against a real database.

jest.mock('@react-native-community/datetimepicker', () => ({ __esModule: true, default: () => null }));

const Q: AppointmentQuestion[] = [
  { id: 'q1', text: 'Coming up on 8 weeks of the trial. Is it worth continuing?', source: 'owner', source_ref: null, asked_at: '2026-09-16T15:00:00.000Z', answer: 'Min 8, recommending 12.' },
  { id: 'q2', text: 'When she’s had ear infections in the past, which ear?', source: 'owner', source_ref: null, asked_at: null },
  { id: 'r1', text: 'Day 44 of 56 on Royal Canin Selected Protein.', source: 'record', source_ref: 't-1', asked_at: null },
];
// A window with room to extend: day 44 of 56.
const TRIAL = {
  id: 't-1', label: 'Royal Canin Selected Protein', dayLine: 'Day 44 of 56',
  window: { startDayKey: '2026-08-04', currentTargetDays: 56, dayCounter: 44 },
};

function props(over: Partial<TodayFaceProps> = {}): TodayFaceProps {
  return {
    petName: 'Nyx', eyebrow: 'Today', spoken: 'Today', subtitle: 'Completely Cat Clinic · Dr Miller · recheck',
    draft: '', onChangeDraft: jest.fn(), questions: Q, onToggleQuestion: jest.fn(), onOpenQuestion: jest.fn(),
    onAddQuestion: jest.fn(), paperworkCount: 0, onAddPaperwork: jest.fn(), trial: TRIAL, verdict: null,
    planLine: null, onVerdict: jest.fn(), onExtend: jest.fn(), onSave: jest.fn(), ...over,
  };
}
const HIDDEN = { includeHiddenElements: true } as const;

afterEach(() => jest.restoreAllMocks());

describe('TodayFace (CV-11.1)', () => {
  it('names the record’s pet on the title, the notes field and Save', () => {
    render(<TodayFace {...props()} />);
    expect(screen.getByText('Nyx’s vet visit')).toBeTruthy();
    expect(screen.getByLabelText('Notes from Nyx’s visit')).toBeTruthy();
    expect(screen.getByText('Save Nyx’s visit')).toBeTruthy();
    // The header is one element for VoiceOver, and says the face in words.
    expect(screen.getByTestId('visit-header').props.accessibilityLabel).toBe(
      'Today. Nyx’s vet visit. Completely Cat Clinic, Dr Miller, recheck',
    );
    expect(screen.getByTestId('face-today', HIDDEN)).toBeTruthy();
  });

  it('notes are a field that reports every keystroke, never a capped preview', () => {
    const onChangeDraft = jest.fn();
    render(<TodayFace {...props({ draft: 'x'.repeat(1817), onChangeDraft })} />);
    const field = screen.getByTestId('today-notes');
    expect(field.props.multiline).toBe(true);
    expect(field.props.numberOfLines).toBeUndefined();
    fireEvent.changeText(field, 'more');
    expect(onChangeDraft).toHaveBeenCalledWith('more');
    expect(screen.getByText('Saved as you type')).toBeTruthy();
  });

  it('withdraws "Saved as you type" while the draft is not saving, and locks the field during Save', () => {
    const r = render(<TodayFace {...props({ draftFailing: true })} />);
    expect(screen.queryByText('Saved as you type')).toBeNull();
    expect(screen.getByText('Not saving right now. Copy what you’ve typed.')).toBeTruthy();
    expect(screen.getByTestId('today-notes').props.editable).toBe(true);
    r.rerender(<TodayFace {...props({ saving: true })} />);
    expect(screen.getByTestId('today-notes').props.editable).toBe(false);
  });

  it('says where a new medicine or food goes, since there is no visit to add to yet (call C)', () => {
    render(<TodayFace {...props()} />);
    expect(screen.getByText('A new medicine or food from the vet? Add it to the visit after you save.')).toBeTruthy();
  });

  it('counts the owner’s questions only, with the same summary every face uses (CV-02.3)', () => {
    render(<TodayFace {...props()} />);
    // Two owner questions, one asked; the record's row is not a question and is not counted.
    expect(screen.getByText('To raise · 1 of 2 asked')).toBeTruthy();
    expect(toRaiseLabel(null)).toBe('To raise');
    // The answer shows under the wording.
    expect(screen.getByText('Min 8, recommending 12.')).toBeTruthy();
  });

  it('a tick is one tap, an owner’s row opens its sheet, and the record’s row has no door', () => {
    const onToggleQuestion = jest.fn();
    const onOpenQuestion = jest.fn();
    render(<TodayFace {...props({ onToggleQuestion, onOpenQuestion })} />);
    fireEvent.press(screen.getByTestId('today-question-q2-tick'));
    expect(onToggleQuestion).toHaveBeenCalledWith(Q[1]);
    expect(onOpenQuestion).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('today-question-q2-open'));
    expect(onOpenQuestion).toHaveBeenCalledWith(Q[1]);
    expect(screen.queryByTestId('today-question-r1-open')).toBeNull();
    expect(screen.getByTestId('today-question-r1-tick')).toBeTruthy();
  });

  it('with no questions the section is the add row alone, never a heading over nothing', () => {
    render(<TodayFace {...props({ questions: [] })} />);
    expect(screen.queryByText(/^To raise/)).toBeNull();
    expect(screen.getByLabelText('Add — Add a question')).toBeTruthy();
  });

  it('paperwork says where it goes, then how many are there', () => {
    const onAddPaperwork = jest.fn();
    const r = render(<TodayFace {...props({ onAddPaperwork })} />);
    expect(screen.getByText('A photo of what you’re handed, for Nyx’s Vet Files')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Add — Paperwork'));
    expect(onAddPaperwork).toHaveBeenCalledTimes(1);
    r.rerender(<TodayFace {...props({ paperworkCount: 2 })} />);
    expect(screen.getByText('2 added, in Nyx’s Vet Files')).toBeTruthy();
    r.rerender(<TodayFace {...props({ paperworkCount: 1, capturing: true })} />);
    // A true `disabled`: the control exists and is busy, and the label says so (C-7).
    expect(screen.getByLabelText('Saving — Paperwork').props.accessibilityState).toEqual({ disabled: true });
  });
});

describe('TodayFace: the plan (CV-11.4)', () => {
  it('offers Keep, Extended, Ended and Switched over the running trial, and nothing to add', () => {
    render(<TodayFace {...props()} />);
    for (const label of ['Keep', 'Extended', 'Ended', 'Switched']) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText('Day 44 of 56')).toBeTruthy();
    expect(screen.getByLabelText('What the vet decided about Royal Canin Selected Protein')).toBeTruthy();
    // Call C: the Visited face carries *Add to this visit*. And no course chips (§4.4 R3).
    expect(screen.queryByText('Add to this visit')).toBeNull();
    expect(screen.queryByText('Changed')).toBeNull();
    expect(screen.queryByText('Stopped')).toBeNull();
  });

  it('a chip reports the verdict and writes nothing itself', () => {
    const onVerdict = jest.fn();
    render(<TodayFace {...props({ onVerdict })} />);
    fireEvent.press(screen.getByText('Ended'));
    expect(onVerdict).toHaveBeenCalledWith('ended');
  });

  it('says what Save will write under the chips, in the future tense', () => {
    render(<TodayFace {...props({ verdict: 'keep', planLine: 'Keeps going. Written when you save the visit.' })} />);
    expect(screen.getByTestId('today-plan-line').props.children).toBe('Keeps going. Written when you save the visit.');
  });

  it('Extended opens the inline panel, and is absent when the record has no window to extend', () => {
    const onExtend = jest.fn();
    const r = render(<TodayFace {...props({ verdict: 'extended', onExtend })} />);
    const panel = screen.getByTestId('extend-trial-panel');
    // Held mode: no button of its own, and each length chosen is reported as the answer.
    expect(screen.queryByText('Extend the trial')).toBeNull();
    expect(onExtend).toHaveBeenLastCalledWith(null);
    fireEvent.press(within(panel).getAllByRole('radio')[0]);
    expect(onExtend).toHaveBeenLastCalledWith(expect.any(Number));
    expect(onExtend.mock.calls.at(-1)?.[0]).toBeGreaterThan(56);
    r.rerender(<TodayFace {...props({ trial: { ...TRIAL, window: null } })} />);
    expect(screen.queryByText('Extended')).toBeNull();
    expect(screen.queryByTestId('extend-trial-panel')).toBeNull();
    expect(screen.getByText('Keep')).toBeTruthy();
  });

  it('with no trial running the face has no plan section and still saves', () => {
    const onSave = jest.fn();
    render(<TodayFace {...props({ trial: null, onSave })} />);
    expect(screen.queryByTestId('today-section-plan')).toBeNull();
    fireEvent.press(screen.getByTestId('today-save'));
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe('TodayFace: small and large (CV-11.5)', () => {
  it('nothing on the face truncates, so 320pt wraps instead of cutting', () => {
    render(
      <TodayFace
        {...props({
          trial: { ...TRIAL, label: 'Royal Canin Veterinary Diet Selected Protein Adult PR Dry' },
          planLine: 'Extended · ends Oct 26. Written when you save the visit.',
          verdict: 'keep',
        })}
      />,
    );
    const capped = screen.UNSAFE_root.findAll((n: { props?: Record<string, unknown> }) => typeof n.props?.numberOfLines === 'number');
    expect(capped).toEqual([]);
  });

  it('at the largest text sizes the face line leaves and the header still says Today', () => {
    jest.spyOn(RN.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 3.1 });
    render(<TodayFace {...props()} />);
    expect(screen.queryByTestId('face-line', HIDDEN)).toBeNull();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Completely Cat Clinic · Dr Miller · recheck')).toBeTruthy();
    // No node opts out of scaling.
    expect(screen.UNSAFE_root.findAll((n: { props?: Record<string, unknown> }) => n.props?.allowFontScaling === false)).toEqual([]);
  });
});
