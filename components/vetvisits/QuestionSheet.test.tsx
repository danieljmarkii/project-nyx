import { Modal } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  QUESTION_BLANK_LINE,
  QUESTION_FIELD_DEBOUNCE_MS,
  QUESTION_OFFLINE_LINE,
  QUESTION_SAVED_LINE,
  QuestionPanel,
  QuestionSheet,
  type QuestionPanelProps,
} from './QuestionSheet';
import { QuestionRefused } from '../../lib/visitQuestionWrites';
import { ANSWER_MAX_LENGTH } from '../../lib/visitQuestions';
import { QUESTION_MAX_LENGTH, type AppointmentQuestion } from '../../lib/vetVisits';

// Correct the visit row 04 (CUL-2818; CV-04.1, CV-04.7; mock round 2 §B1): the question's
// sheet. The writes themselves are `lib/visitQuestionWrites.test.ts`; here it is what the
// sheet offers on each face, when it writes, and what it says in each state.

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../hooks/useLayoutClass', () => ({ useSheetCap: () => null }));
const mockFocus = jest.fn((_node: unknown) => true);
jest.mock('../../lib/a11yFocus', () => ({ focusAccessibility: (node: unknown) => mockFocus(node), focusAccessibilityOnTap: (node: unknown) => mockFocus(node) }));
// The real copy mapper and refusal class, without the database module behind them.
jest.mock('../../lib/db', () => ({ getDb: () => ({}) }));

const QUESTION: AppointmentQuestion = {
  id: 'q1', text: 'When she’s had ear infections in the past, which ear?', source: 'owner', source_ref: null,
  asked_at: '2026-09-16T15:00:00.000Z',
};

function renderPanel(over: Partial<QuestionPanelProps> = {}) {
  const props: QuestionPanelProps = {
    question: QUESTION,
    face: 'visited',
    online: true,
    onReword: jest.fn(async () => undefined),
    onAnswer: jest.fn(async () => undefined),
    onSetAsked: jest.fn(async () => undefined),
    onRemove: jest.fn(),
    onClose: jest.fn(),
    ...over,
  };
  render(<QuestionPanel {...props} />);
  return props;
}

const settle = async (ms = QUESTION_FIELD_DEBOUNCE_MS) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  mockFocus.mockClear();
});
afterEach(() => jest.useRealTimers());

describe('what the sheet offers on each face (CV-04.1)', () => {
  it.each(['today', 'visited'] as const)('%s: reword, answer, asked on or off, remove', (face) => {
    renderPanel({ face });
    expect(screen.getByTestId('question-field-text').props.value).toBe(QUESTION.text);
    expect(screen.getByTestId('question-field-answer').props.value).toBe('');
    // Empty state: the answer asks for itself.
    expect(screen.getByTestId('question-field-answer').props.placeholder).toBe('Jot the answer');
    expect(screen.getByText('What the vet said')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Asked at the visit' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByRole('button', { name: 'Remove this question' })).toBeTruthy();
  });

  it('booked: the wording and Remove only', () => {
    renderPanel({ face: 'booked', question: { ...QUESTION, asked_at: null } });
    expect(screen.getByTestId('question-field-text')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove this question' })).toBeTruthy();
    expect(screen.queryByTestId('question-field-answer')).toBeNull();
    expect(screen.queryByText('What the vet said')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('bounds both fields at entry', () => {
    renderPanel();
    expect(screen.getByTestId('question-field-text').props.maxLength).toBe(QUESTION_MAX_LENGTH);
    expect(screen.getByTestId('question-field-answer').props.maxLength).toBe(ANSWER_MAX_LENGTH);
  });
});

describe('saves as typed', () => {
  it('writes the answer once the keystrokes settle, not once per keystroke', async () => {
    const props = renderPanel();
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'The le');
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'The left one.');
    expect(props.onAnswer).not.toHaveBeenCalled();
    await settle();
    expect(props.onAnswer).toHaveBeenCalledTimes(1);
    expect(props.onAnswer).toHaveBeenCalledWith('The left one.');
    expect(props.onReword).not.toHaveBeenCalled();
    expect(screen.getByTestId('question-status').props.children).toBe(QUESTION_SAVED_LINE);
  });

  it('Done writes what is still queued, then closes', async () => {
    const props = renderPanel();
    fireEvent.changeText(screen.getByTestId('question-field-text'), 'Which ear was it?');
    await act(async () => {
      fireEvent.press(screen.getByTestId('question-done'));
    });
    expect(props.onReword).toHaveBeenCalledWith('Which ear was it?');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('a blank wording is never sent: the line says the last wording stands', async () => {
    const props = renderPanel();
    fireEvent.changeText(screen.getByTestId('question-field-text'), '   ');
    await settle();
    expect(props.onReword).not.toHaveBeenCalled();
    expect(screen.getByTestId('question-status').props.children).toBe(QUESTION_BLANK_LINE);
    // Announced: it asks something of the owner (C-44's Android half is the live region).
    expect(screen.getByTestId('question-status').props.accessibilityLiveRegion).toBe('polite');
  });

  it('the switch is one write, and shows the record again when the write fails', async () => {
    const onSetAsked = jest.fn(async () => {
      throw new Error('disk');
    });
    renderPanel({ onSetAsked });
    await act(async () => {
      fireEvent(screen.getByRole('switch'), 'valueChange', false);
    });
    expect(onSetAsked).toHaveBeenCalledTimes(1);
    expect(onSetAsked).toHaveBeenCalledWith(false);
    expect(screen.getByRole('switch').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('question-status').props.children).toMatch(/didn’t save/);
  });
});

describe('the states (CV-04.7)', () => {
  it('offline: the line says the write is on this phone and when it travels', () => {
    renderPanel({ online: false });
    expect(screen.getByTestId('question-status').props.children).toBe(QUESTION_OFFLINE_LINE);
  });

  it('failed: says why, STAYS OPEN over the typing, and the next close tries again with all of it', async () => {
    const onAnswer = jest
      .fn<Promise<void>, [string]>()
      .mockRejectedValueOnce(new QuestionRefused('too_long'))
      .mockResolvedValue(undefined);
    const props = renderPanel({ onAnswer });
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'A long answer');
    await act(async () => {
      fireEvent.press(screen.getByTestId('question-done'));
    });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('question-status').props.children).toMatch(/too long to save/);
    expect(screen.getByTestId('question-field-answer').props.value).toBe('A long answer');

    await act(async () => {
      fireEvent.press(screen.getByTestId('question-done'));
    });
    expect(onAnswer).toHaveBeenLastCalledWith('A long answer');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('moves focus to its title when it opens', async () => {
    renderPanel();
    await settle(0);
    expect(mockFocus).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('header', { name: 'Your question' })).toBeTruthy();
  });

  it('a re-read landing mid-typing does not put the stored words back', () => {
    const props = renderPanel();
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'Typed');
    screen.rerender(<QuestionPanel {...props} question={{ ...QUESTION, answer: 'Stored' }} />);
    expect(screen.getByTestId('question-field-answer').props.value).toBe('Typed');
  });
});

describe('Remove (CV-04.2)', () => {
  it('acts at once with no confirm, after writing what was typed', async () => {
    const order: string[] = [];
    const props = renderPanel({
      onAnswer: jest.fn(async () => void order.push('answer')),
      onRemove: jest.fn(() => void order.push('remove')),
    });
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'The left one.');
    await act(async () => {
      fireEvent.press(screen.getByTestId('question-remove'));
    });
    // The last words go to the record first, so Undo brings the question back as it was.
    expect(order).toEqual(['answer', 'remove']);
    expect(props.onRemove).toHaveBeenCalledTimes(1);
  });

  it('a write that keeps failing never blocks the removal, and nothing is written to the removed question after', async () => {
    // "Too long to save… remove a question" must not be the thing Remove waits on.
    const onAnswer = jest.fn<Promise<void>, [string]>().mockRejectedValue(new QuestionRefused('too_long'));
    const props = renderPanel({ onAnswer });
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'A very long answer');
    await act(async () => {
      fireEvent.press(screen.getByTestId('question-remove'));
    });
    expect(props.onRemove).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    // The host unmounts the sheet; the unmount flush has nothing left to send.
    screen.unmount();
    await settle();
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });
});

describe('QuestionSheet, the panel in its own Modal', () => {
  it('is exactly one Modal while open and none presented once closed (C-14), and the layer is modal to VoiceOver', () => {
    const props = renderPanel();
    screen.unmount();
    const { UNSAFE_queryAllByType, rerender } = render(<QuestionSheet visible {...props} />);
    // Since CUL-3176 the sheet's Modal stays mounted between opens and is presented by its
    // `visible`, so "presented" is what is counted.
    const presented = () => UNSAFE_queryAllByType(Modal).filter((m) => m.props.visible);
    expect(presented()).toHaveLength(1);
    expect(screen.getByTestId('question-sheet').props.accessibilityViewIsModal).toBe(true);
    rerender(<QuestionSheet visible={false} {...props} />);
    expect(presented()).toHaveLength(0);
    expect(screen.queryByTestId('question-sheet')).toBeNull();
  });

  it('the scrim writes what is typed before it closes', async () => {
    const props = renderPanel();
    screen.unmount();
    render(<QuestionSheet visible {...props} />);
    fireEvent.changeText(screen.getByTestId('question-field-answer'), 'Both.');
    await act(async () => {
      fireEvent.press(screen.getByTestId('question-sheet-scrim', { includeHiddenElements: true }));
    });
    expect(props.onAnswer).toHaveBeenCalledWith('Both.');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});
