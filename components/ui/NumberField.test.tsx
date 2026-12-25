import { render, fireEvent } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet, TextInput } from 'react-native';
import { NumberField } from './NumberField';

describe('NumberField (CUL-1908 F2)', () => {
  it('takes the number, shows its unit, and announces a real name', () => {
    const onChangeText = jest.fn();
    const { getByLabelText, getByText } = render(
      <NumberField value="42.6" onChangeText={onChangeText} unit="lbs" accessibilityLabel="Weight in pounds" />,
    );
    expect(getByText('lbs')).toBeTruthy();
    fireEvent.changeText(getByLabelText('Weight in pounds'), '43');
    expect(onChangeText).toHaveBeenCalledWith('43');
  });

  it('draws the caption only when there is one', () => {
    const { queryByText, rerender } = render(
      <NumberField value="" onChangeText={jest.fn()} unit="lbs" accessibilityLabel="Weight in pounds" />,
    );
    expect(queryByText(/Last weighed/)).toBeNull();
    rerender(
      <NumberField
        value="42.6"
        onChangeText={jest.fn()}
        unit="lbs"
        accessibilityLabel="Weight in pounds"
        caption="Last weighed Oct 2: 42.6 lbs"
      />,
    );
    expect(queryByText('Last weighed Oct 2: 42.6 lbs')).toBeTruthy();
  });

  // CUL-3352 — with the pad down, only the sliver beside the unit took the tap.
  it('the whole row focuses the field, and is a 44pt target', () => {
    const { getByTestId, UNSAFE_getByType } = render(
      <NumberField value="" onChangeText={jest.fn()} unit="lb" accessibilityLabel="Weight in pounds" />,
    );
    const focus = jest.spyOn(UNSAFE_getByType(TextInput).instance as { focus: () => void }, 'focus');
    fireEvent.press(getByTestId('number-field-row'));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(StyleSheet.flatten(getByTestId('number-field-row').props.style).minHeight).toBeGreaterThanOrEqual(44);
  });

  it('the caption is the field’s hint, and only an alert caption is spoken as it lands', () => {
    const say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    const field = (caption: string, captionAlert: boolean) => (
      <NumberField value="81" onChangeText={jest.fn()} unit="lb" accessibilityLabel="Weight in pounds" caption={caption} captionAlert={captionAlert} />
    );
    const { getByLabelText, rerender } = render(field('Last: 8.1 lb', false));
    expect(getByLabelText('Weight in pounds').props.accessibilityHint).toBe('Last: 8.1 lb');
    expect(say).not.toHaveBeenCalled();
    rerender(field('That’s a long way', true));
    rerender(field('That’s a long way', true));
    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith('That’s a long way');
    say.mockRestore();
  });
});
