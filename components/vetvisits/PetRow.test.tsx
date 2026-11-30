import { fireEvent, render, screen } from '@testing-library/react-native';
import { PetRow } from './PetRow';

// CUL-2824 (spec §4.5 CV-08.4; mock D3) — one pet on one row.

describe('PetRow', () => {
  it('names the pet and the action, as one labelled button at the 44pt floor', () => {
    const onPress = jest.fn();
    render(<PetRow petName="Nyx" actionLabel="Change" onPress={onPress} accessibilityLabel="Nyx. Move this appointment to another pet" testID="who" />);
    expect(screen.getByText('Nyx')).toBeTruthy();
    expect(screen.getByText('Change')).toBeTruthy();
    const row = screen.getByTestId('who');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityLabel).toBe('Nyx. Move this appointment to another pet');
    expect(row.props.style.minHeight).toBeGreaterThanOrEqual(44);
    fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('with no action word the row is the choice itself', () => {
    render(<PetRow petName="Miso" onPress={() => undefined} accessibilityLabel="Move this appointment to Miso" />);
    expect(screen.getByLabelText('Move this appointment to Miso')).toBeTruthy();
    expect(screen.queryByText('Change')).toBeNull();
  });
});
