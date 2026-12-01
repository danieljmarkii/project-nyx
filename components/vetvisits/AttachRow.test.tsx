import { View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { owningTouchable } from '../../testUtils/tree';
import { AttachRow } from './AttachRow';

// CUL-2821 (CV-05.1): a row the visit may claim has one control; a row it may not is a
// sentence with its reason and no control at all (C-7).

const glyph = <View />;

describe('AttachRow', () => {
  it('an allowed row draws Attach as a button that names the item and why', () => {
    const onAttach = jest.fn();
    render(<AttachRow glyph={glyph} title="Zyrtec" line="Started Aug 30 · running on Sep 16" onAttach={onAttach} testID="row" />);
    const button = screen.getByTestId('row-attach');
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('Attach Zyrtec, Started Aug 30 · running on Sep 16');
    fireEvent.press(button);
    expect(onAttach).toHaveBeenCalledTimes(1);
  });

  it('a refused row has NO touchable anywhere, and reads as one sentence with the reason', () => {
    render(<AttachRow glyph={glyph} title="Cerenia" line="Started Nov 20, after the Nov 14 visit" testID="row" />);
    expect(screen.queryByText('Attach')).toBeNull();
    // Tappability is proven by walking UP from the text, never by a press (C-6).
    expect(owningTouchable(screen.getByText('Cerenia'))).toBeNull();
    expect(owningTouchable(screen.getByText('Started Nov 20, after the Nov 14 visit'))).toBeNull();
    const row = screen.getByTestId('row');
    expect(row.props.accessible).toBe(true);
    expect(row.props.accessibilityLabel).toBe('Cerenia, Started Nov 20, after the Nov 14 visit');
    // Nothing is "dimmed": there is no control to be unavailable.
    expect(row.props.accessibilityState).toBeUndefined();
  });

  it('is inert while its own write is in flight, and says so', () => {
    const onAttach = jest.fn();
    render(<AttachRow glyph={glyph} title="Zyrtec" line="x" onAttach={onAttach} busy testID="row" />);
    const button = screen.getByTestId('row-attach');
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(button.props.accessibilityLabel).toBe('Saving, Zyrtec');
    fireEvent.press(button);
    expect(onAttach).not.toHaveBeenCalled();
  });

  it('waits while another row is writing', () => {
    const onAttach = jest.fn();
    render(<AttachRow glyph={glyph} title="Zyrtec" line="x" onAttach={onAttach} waiting testID="row" />);
    fireEvent.press(screen.getByTestId('row-attach'));
    expect(onAttach).not.toHaveBeenCalled();
  });

  it('the Attach target holds the 44pt floor', () => {
    render(<AttachRow glyph={glyph} title="Zyrtec" line="x" onAttach={jest.fn()} testID="row" />);
    const style = [screen.getByTestId('row-attach').props.style].flat(Infinity).reduce((a: object, s: object) => ({ ...a, ...s }), {});
    expect(style).toMatchObject({ minHeight: 44, minWidth: 44 });
  });
});
