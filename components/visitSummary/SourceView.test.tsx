// Where a line came from (CUL-3026; round 6: D1 to D3; build rule 1).

import { fireEvent, render } from '@testing-library/react-native';
import { markedParagraphs, SourceView } from './SourceView';

const NOTES = 'Steroid for coughing.\nif she is still coughing give us a call\nRecheck ears.';
const WORDS = 'if she is still coughing give us a call';

describe('SourceView', () => {
  it('D1: the summary\'s line on top, the notes below with exactly those words marked', () => {
    const { getByTestId, getAllByTestId } = render(
      <SourceView kind="notes" heading="When to call" says={WORDS} notes={NOTES} words={WORDS} />,
    );
    expect(getByTestId('source-says')).toBeTruthy();
    const marks = getAllByTestId('source-mark');
    expect(marks).toHaveLength(1);
    expect(marks[0].props.children).toBe(WORDS);
  });

  it('an insert before the words: still marked, found by their text', () => {
    const { getAllByTestId, queryByTestId } = render(
      <SourceView kind="notes" heading="When to call" says={WORDS} notes={`Weight 8.2.\n${NOTES}`} words={WORDS} near={22} />,
    );
    expect(getAllByTestId('source-mark')[0].props.children).toBe(WORDS);
    expect(queryByTestId('source-removed')).toBeNull();
  });

  it('D3 words gone: says they were removed and shows the notes unmarked', () => {
    const { getByTestId, queryAllByTestId, getByText } = render(
      <SourceView kind="notes" heading="When to call" says={WORDS} notes="Recheck ears." words={WORDS} />,
    );
    expect(getByTestId('source-removed').props.children).toBe('These words were removed.');
    expect(queryAllByTestId('source-mark')).toHaveLength(0);
    expect(getByText('Recheck ears.')).toBeTruthy();
  });

  it('a question line shows the question and the noted answer, or says none was noted', () => {
    const { getByText, rerender } = render(
      <SourceView kind="question" heading="Your questions" says="Which ear?" question="Which ear?" answer="Both ears" />,
    );
    expect(getByText('Both ears')).toBeTruthy();
    rerender(<SourceView kind="question" heading="Your questions" says="Which ear?" question="Which ear?" answer={null} />);
    expect(getByText('No answer noted')).toBeTruthy();
  });

  it('a file line says it was read from a photo and opens the file through the seam', () => {
    const onOpenFile = jest.fn();
    const { getByText, getByTestId } = render(
      <SourceView kind="file" heading="From Nyx - Invoice" says="Prednisolone 5 mg tab · 15" onOpenFile={onOpenFile} />,
    );
    expect(getByText('Read from a photo. Check it against the paper.')).toBeTruthy();
    fireEvent.press(getByTestId('source-open-file'));
    expect(onOpenFile).toHaveBeenCalled();
  });

  it('markedParagraphs cuts a span across a paragraph break into both paragraphs', () => {
    const out = markedParagraphs('ab\ncd', { start: 1, end: 4 });
    expect(out).toEqual([
      { pieces: [{ text: 'a', marked: false }, { text: 'b', marked: true }], hasMark: true },
      { pieces: [{ text: 'c', marked: true }, { text: 'd', marked: false }], hasMark: true },
    ]);
  });
});

describe('SourceView · a line from a PDF (D2, CUL-3029)', () => {
  it('names its page and opens the PDF there', () => {
    const onOpenFile = jest.fn();
    const { getByText, getByTestId } = render(
      <SourceView kind="file" heading="From Lab results" says="T4 2.1 µg/dL" page={3} onOpenFile={onOpenFile} />,
    );
    expect(getByText('Read from a picture of page 3. Check it against the paper.')).toBeTruthy();
    const open = getByTestId('source-open-file');
    expect(open.props.accessibilityLabel ?? '').not.toBe('Open the file');
    fireEvent.press(open);
    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(getByText('Open the PDF at page 3')).toBeTruthy();
  });
});

