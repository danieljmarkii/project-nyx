import { fireEvent, render, screen } from '@testing-library/react-native';
import { ToggleRow } from './ToggleRow';

// Correct the visit row 04 (CUL-2818; CV-04.7): the labelled on/off row.

describe('ToggleRow', () => {
  it('is one switch named by its label, saying its state', () => {
    render(<ToggleRow label="Asked at the visit" value onValueChange={jest.fn()} testID="t" />);
    const sw = screen.getByRole('switch', { name: 'Asked at the visit' });
    expect(sw.props.accessibilityState).toEqual({ checked: true });
    // The visible label is not a second element for a screen reader: the switch carries it.
    expect(screen.getByText('Asked at the visit').props.accessible).toBe(false);
  });

  it('hands back the new value', () => {
    const onValueChange = jest.fn();
    render(<ToggleRow label="Asked at the visit" value={false} onValueChange={onValueChange} testID="t" />);
    fireEvent(screen.getByTestId('t'), 'valueChange', true);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });
});
