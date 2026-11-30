import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { theme } from '../../constants/theme';
import { QuestionRow } from './QuestionRow';
import { VISIT_FACES } from './FaceLine';
import type { AppointmentQuestion } from '../../lib/vetVisits';

// Correct the visit row 04 (CUL-2818; CV-04.1, CV-04.7): one question, on any face.

const ASKED: AppointmentQuestion = {
  id: 'q1', text: 'Is the congestion linked to the vomiting?', source: 'owner', source_ref: null,
  asked_at: '2026-11-14T17:05:00.000Z', answer: 'Probably not. Watch for a week.',
};
const UNASKED: AppointmentQuestion = { ...ASKED, id: 'q2', asked_at: null, answer: undefined };

// C-6: a press can reach a handler by descending, so tappability is asserted by walking UP
// to the nearest responder host and comparing identity.
function responderOf(node: ReturnType<typeof screen.getByText>) {
  let cur: typeof node | null = node;
  while (cur) {
    if (cur.props && typeof cur.props.onStartShouldSetResponder === 'function') return cur;
    cur = cur.parent;
  }
  return null;
}

describe('QuestionRow', () => {
  it.each(['today', 'visited'] as const)('on the %s face the tick and the row are two controls', (face) => {
    const onOpen = jest.fn();
    const onToggleAsked = jest.fn();
    render(<QuestionRow question={ASKED} face={face} onOpen={onOpen} onToggleAsked={onToggleAsked} testID="row" />);

    const tick = screen.getByRole('checkbox', { name: `Asked: ${ASKED.text}` });
    expect(tick.props.accessibilityState).toEqual({ checked: true });
    const open = screen.getByRole('button', { name: `${ASKED.text}. The vet said: ${ASKED.answer}. Change this question` });

    // The words belong to the row's door and never to the tick.
    expect(responderOf(screen.getByText(ASKED.text))?.props.testID).toBe('row-open');
    expect(responderOf(screen.getByText(ASKED.text))?.props.testID).not.toBe(tick.props.testID);

    fireEvent.press(tick);
    expect(onToggleAsked).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.press(open);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggleAsked).toHaveBeenCalledTimes(1);
  });

  it('shows the answer under the wording, and names an unasked question', () => {
    render(<QuestionRow question={ASKED} face="visited" onOpen={jest.fn()} onToggleAsked={jest.fn()} testID="a" />);
    expect(screen.getByTestId('a-sub').props.children).toBe('Probably not. Watch for a week.');
    screen.unmount();
    render(<QuestionRow question={UNASKED} face="visited" onOpen={jest.fn()} onToggleAsked={jest.fn()} testID="b" />);
    expect(screen.getByTestId('b-sub').props.children).toBe('Not asked');
    expect(screen.getByRole('checkbox').props.accessibilityState).toEqual({ checked: false });
  });

  it('on the Booked face draws no tick at all, and says nothing about asking', () => {
    render(<QuestionRow question={UNASKED} face="booked" onOpen={jest.fn()} onToggleAsked={jest.fn()} testID="row" />);
    // Absent, never dimmed (C-7): nothing has been asked before the day.
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText('Not asked')).toBeNull();
    expect(screen.getByRole('button', { name: `${UNASKED.text}. Change this question` })).toBeTruthy();
  });

  it('a row with no door is text with a tick: no button, nothing dimmed', () => {
    const onToggleAsked = jest.fn();
    render(<QuestionRow question={{ ...UNASKED, source: 'record' }} face="today" onToggleAsked={onToggleAsked} testID="row" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(responderOf(screen.getByText(UNASKED.text))).toBeNull();
    fireEvent.press(screen.getByRole('checkbox'));
    expect(onToggleAsked).toHaveBeenCalledTimes(1);
  });

  it('every face that draws it keeps both targets at the 44pt floor, flush, with no hitSlop (C-5)', () => {
    for (const { face } of VISIT_FACES) {
      render(<QuestionRow question={ASKED} face={face} onOpen={jest.fn()} onToggleAsked={jest.fn()} testID="row" />);
      const open = screen.getByTestId('row-open');
      expect(StyleSheet.flatten(open.props.style).minHeight).toBeGreaterThanOrEqual(theme.hitTarget);
      expect(open.props.hitSlop).toBeUndefined();
      const tick = screen.queryByTestId('row-tick');
      if (tick) {
        const box = StyleSheet.flatten(tick.props.style);
        expect(box.width).toBeGreaterThanOrEqual(theme.hitTarget);
        expect(box.minHeight).toBeGreaterThanOrEqual(theme.hitTarget);
        expect(tick.props.hitSlop).toBeUndefined();
      }
      screen.unmount();
    }
  });
});
