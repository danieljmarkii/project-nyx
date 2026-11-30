import { fireEvent, render, screen } from '@testing-library/react-native';
import { CareAnswerRow, SHOW_ON_HOME_AGAIN } from './CareAnswerRow';

// Correct the visit row 02 (CUL-2817, CV-02.4, CV-02.10).

describe('CareAnswerRow', () => {
  it('says the sign and its day as one element, and offers Show on Home again', () => {
    const onShowAgain = jest.fn();
    render(<CareAnswerRow title="Vomit" detail="Marked talked about on Sep 16. Home counts it as discussed with your vet." onShowAgain={onShowAgain} />);
    expect(screen.getByLabelText('Vomit, Marked talked about on Sep 16. Home counts it as discussed with your vet.')).toBeTruthy();
    expect(SHOW_ON_HOME_AGAIN).toBe('Show on Home again');
    const action = screen.getByRole('button', { name: 'Show on Home again, Vomit' });
    fireEvent.press(action);
    expect(onShowAgain).toHaveBeenCalledTimes(1);
  });

  it('while its write is in flight the control says why, and does not fire twice (C-7)', () => {
    const onShowAgain = jest.fn();
    render(<CareAnswerRow title="Vomit" detail="Marked talked about on Sep 16. Home counts it as discussed with your vet." onShowAgain={onShowAgain} busy />);
    const action = screen.getByRole('button', { name: 'Saving, Vomit' });
    expect(action.props.accessibilityState).toEqual({ disabled: true });
    fireEvent.press(action);
    expect(onShowAgain).not.toHaveBeenCalled();
  });

  it('carries no exclamation mark and no count the answer does not hold', () => {
    render(<CareAnswerRow title="Vomit" detail="Marked talked about on Sep 16. Home counts it as discussed with your vet." onShowAgain={jest.fn()} />);
    const words = screen.getAllByText(/./).map((n) => String(n.props.children)).join(' ');
    expect(words).not.toContain('!');
    expect(words).not.toMatch(/times|this week/);
  });
});
