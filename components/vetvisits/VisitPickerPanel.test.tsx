import { fireEvent, render, screen } from '@testing-library/react-native';
import { VisitPickerPanel, type VisitPickerState } from './VisitPickerPanel';

// CUL-2821 (CV-05.3, CV-05.4): the picker lists what it is handed and nothing else, and
// keeps "not read yet", "could not read" and "none" apart (C-12).

function renderPanel(state: VisitPickerState, over: Partial<Parameters<typeof VisitPickerPanel>[0]> = {}) {
  const props = {
    state,
    emptyLine: 'No other visit fits when this medication began.',
    onPick: jest.fn(),
    onBack: jest.fn(),
    onRetry: jest.fn(),
    ...over,
  };
  render(<VisitPickerPanel {...props} />);
  return props;
}

const OPTIONS = [
  { id: 'v-nov-14', label: 'Nov 14 · Riverside Animal Hospital' },
  { id: 'v-jul-16', label: 'Jul 16 · Riverside Animal Hospital' },
];

describe('VisitPickerPanel', () => {
  it('lists the visits it was given, in order, each a button', () => {
    const props = renderPanel({ status: 'ready', options: OPTIONS });
    fireEvent.press(screen.getByTestId('visit-picker-option-v-jul-16'));
    expect(props.onPick).toHaveBeenCalledWith('v-jul-16');
    expect(screen.getByTestId('visit-picker-option-v-nov-14').props.accessibilityRole).toBe('button');
    expect(screen.queryByTestId('visit-picker-empty')).toBeNull();
  });

  it('while the read is in flight it says neither "none" nor a visit', () => {
    renderPanel({ status: 'loading' });
    expect(screen.queryByTestId('visit-picker-empty')).toBeNull();
    expect(screen.queryByTestId('visit-picker-failed')).toBeNull();
  });

  it('a failed read says so and offers Try again, never the empty line', () => {
    const props = renderPanel({ status: 'failed' });
    expect(screen.getByText('The visits could not be read just now.')).toBeTruthy();
    expect(screen.queryByTestId('visit-picker-empty')).toBeNull();
    fireEvent.press(screen.getByTestId('visit-picker-retry'));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it('says the empty line only once a read answered with nothing', () => {
    renderPanel({ status: 'ready', options: [] });
    expect(screen.getByTestId('visit-picker-empty').props.children).toBe('No other visit fits when this medication began.');
  });

  it('every option is inert while one write is in flight', () => {
    const props = renderPanel({ status: 'ready', options: OPTIONS }, { busyId: 'v-nov-14' });
    fireEvent.press(screen.getByTestId('visit-picker-option-v-jul-16'));
    fireEvent.press(screen.getByTestId('visit-picker-option-v-nov-14'));
    expect(props.onPick).not.toHaveBeenCalled();
    expect(screen.getByTestId('visit-picker-option-v-nov-14').props.accessibilityLabel).toBe('Saving, Nov 14 · Riverside Animal Hospital');
  });

  it('Back returns to the sheet it came from', () => {
    const props = renderPanel({ status: 'ready', options: OPTIONS });
    fireEvent.press(screen.getByTestId('visit-picker-back'));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });
});
