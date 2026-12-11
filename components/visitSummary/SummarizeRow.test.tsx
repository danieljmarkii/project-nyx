// The visit page's row in every state (CUL-3026; round 6: A1, E5 to E8; spec §4.5). Only the
// ready row is a button; the rest are read as text (C-7), Settings its own button.

import { fireEvent, render } from '@testing-library/react-native';
import { SummarizeRow } from './SummarizeRow';
import { rowDetail } from '../../constants/visitSummaryCopy';

function isButton(node: { props: { accessibilityRole?: string } }): boolean {
  return node.props.accessibilityRole === 'button';
}

describe('SummarizeRow', () => {
  it('A1 ready: one door, its detail saying what the sheet offers', () => {
    const onPress = jest.fn();
    const detail = rowDetail({ notes: true, questions: 2, files: 1 });
    expect(detail).toBe('Your notes, 2 questions and 1 file');
    const { getByTestId } = render(<SummarizeRow state={{ kind: 'ready', detail, onPress }} />);
    const row = getByTestId('summarize-row');
    expect(isButton(row)).toBe(true);
    expect(row.props.accessibilityLabel).toBe('Summarize this visit. Your notes, 2 questions and 1 file');
    fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('rowDetail reads naturally with one kind of thing', () => {
    expect(rowDetail({ notes: false, questions: 1, files: 0 })).toBe('Your 1 question');
    expect(rowDetail({ notes: false, questions: 0, files: 2 })).toBe('Your 2 files');
  });

  it.each([
    ['offline', 'Needs a connection. Your notes are saved on this phone.'],
    ['writing', "Started on this phone. It shows here when it's done."],
    ['cap', 'More tomorrow. Your notes are here as you wrote them.'],
    ['not_entitled', 'Your notes, questions and files are all here, as you wrote them.'],
  ] as const)('%s: text, not a button, and nothing offers to pay', (kind, detail) => {
    const { getByTestId, getByText, queryByText, UNSAFE_queryAllByProps } = render(<SummarizeRow state={{ kind }} />);
    expect(getByTestId(`summarize-row-${kind}`)).toBeTruthy();
    expect(getByText(detail)).toBeTruthy();
    expect(UNSAFE_queryAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
    expect(queryByText(/upgrade|premium|\$/i)).toBeNull();
  });

  it('E6 AI reads off: text, with Settings as its own button', () => {
    const onSettings = jest.fn();
    const { getByText, getByTestId } = render(<SummarizeRow state={{ kind: 'off', onSettings }} />);
    expect(getByText('Summaries are off')).toBeTruthy();
    expect(getByText('A summary written before you turned it off stays here, and you can still delete it.')).toBeTruthy();
    fireEvent.press(getByTestId('summarize-row-settings'));
    expect(onSettings).toHaveBeenCalled();
  });

  it('never asked the shipped AI permission: points at Settings (team call)', () => {
    const onSettings = jest.fn();
    const { getByText, getByTestId } = render(<SummarizeRow state={{ kind: 'not_asked', onSettings }} />);
    expect(getByText('Turn on AI reading in Settings first.')).toBeTruthy();
    fireEvent.press(getByTestId('summarize-row-settings'));
    expect(onSettings).toHaveBeenCalled();
  });
});
