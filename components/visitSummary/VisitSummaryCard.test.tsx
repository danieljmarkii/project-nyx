// The visit card (CUL-3026; round 6: A2 to A4, E3, E12; spec §4.1 step 5, §4.5, I8; build
// rules 7 and 8). Each state the card can be in has its test here.

import { fireEvent, render } from '@testing-library/react-native';
import { VisitSummaryCard } from './VisitSummaryCard';
import { emptyVisitFixture, notesLeftOutFixture, summaryFixture } from './fixtures.testutil';
import { CARD_LOAD_FAILED, HEADLINE_CALL_NOTES, cardFooter } from '../../constants/visitSummaryCopy';

const base = { petName: 'Nyx', onRead: jest.fn(), onOpenQuote: jest.fn() };

describe('VisitSummaryCard', () => {
  it('E3 loading: holds the card\'s place, hidden from assistive tech', () => {
    const { getByTestId, queryByText } = render(<VisitSummaryCard state={{ kind: 'loading' }} />);
    expect(getByTestId('summary-card-loading', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
    expect(queryByText('Summarize this visit')).toBeNull();
  });

  it('load failed (build rule 8): keeps the card\'s place with Try again, never the Summarize row', () => {
    const onRetry = jest.fn();
    const { getByText, getByTestId, queryByText } = render(<VisitSummaryCard state={{ kind: 'failed', onRetry }} />);
    expect(getByText(CARD_LOAD_FAILED)).toBeTruthy();
    expect(queryByText('Summarize this visit')).toBeNull();
    fireEvent.press(getByTestId('summary-card-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('A2 done: the fixed headline, the call quote in full that opens the notes, the counts, Read', () => {
    const s = summaryFixture();
    const { getByText, getByTestId } = render(<VisitSummaryCard state={{ kind: 'summary', summary: s, ...base }} />);
    expect(getByText(HEADLINE_CALL_NOTES)).toBeTruthy();
    const quote = getByTestId('summary-card-quote');
    expect(getByText(`“${s.card.callQuote}”`).props.numberOfLines).toBeUndefined();
    fireEvent.press(quote);
    expect(base.onOpenQuote).toHaveBeenCalled();
    expect(getByTestId('summary-card-tally').props.accessibilityLabel).toBe('2 found, 1 decided, 1 question, 2 not written down.');
    fireEvent.press(getByTestId('summary-card-read'));
    expect(base.onRead).toHaveBeenCalled();
    expect(getByText('Summary · from your notes, 1 question, 1 file')).toBeTruthy();
  });

  it('I8: no opinion is on the card, and Not written down and the AI line sit under it (R5, E12)', () => {
    const s = summaryFixture();
    const { queryByText, getByTestId, getByText } = render(<VisitSummaryCard state={{ kind: 'summary', summary: s, ...base }} />);
    expect(queryByText(/wasn't very concerned/)).toBeNull();
    expect(getByTestId('summary-card-gaps')).toBeTruthy();
    expect(getByText('A date to come back.')).toBeTruthy();
    expect(getByTestId('summary-card-footer').props.children).toBe(cardFooter('Nyx', { notes: true, questions: 1, files: 1 }));
  });

  it('a visit with nothing from the vet: the server\'s headline, no quote', () => {
    const s = emptyVisitFixture();
    const { getByText, queryByTestId } = render(<VisitSummaryCard state={{ kind: 'summary', summary: s, ...base }} />);
    expect(getByText('Your visit on November 14, 2026')).toBeTruthy();
    expect(queryByTestId('summary-card-quote')).toBeNull();
  });

  it('A3 out of date by a file: both sentences, above the buttons; Update only when PR-07 passes it', () => {
    const s = summaryFixture({ stale: { kind: 'file', title: 'Nyx - Lab results' } });
    const { getByTestId, queryByTestId, getByText, rerender } = render(
      <VisitSummaryCard state={{ kind: 'summary', summary: s, ...base }} />,
    );
    expect(getByTestId('summary-card-stale').props.children).toBe(
      'Nyx - Lab results was added after this was written. The summary here is the earlier one.',
    );
    expect(queryByTestId('summary-card-update')).toBeNull();
    expect(getByText('Read the earlier one')).toBeTruthy();
    const onUpdate = jest.fn();
    rerender(<VisitSummaryCard state={{ kind: 'summary', summary: s, ...base, onUpdate }} />);
    fireEvent.press(getByTestId('summary-card-update'));
    expect(onUpdate).toHaveBeenCalled();
  });

  it('A4 out of date by the notes: the quote and the counts stay', () => {
    const s = summaryFixture({ stale: { kind: 'notes' } });
    const { getByTestId } = render(<VisitSummaryCard state={{ kind: 'summary', summary: s, ...base }} />);
    expect(getByTestId('summary-card-stale').props.children).toBe(
      'Your notes changed after this was written. The summary here is the earlier one.',
    );
    expect(getByTestId('summary-card-quote')).toBeTruthy();
    expect(getByTestId('summary-card-tally')).toBeTruthy();
  });

  it('I4 on the card (pm-feature-review blocking 1): with no model call line, every scan line is drawn and opens its words', () => {
    const onOpenQuote = jest.fn();
    const s = notesLeftOutFixture();
    const { getByTestId, getByText } = render(
      <VisitSummaryCard state={{ kind: 'summary', summary: s, petName: 'Nyx', onRead: jest.fn(), onOpenQuote }} />,
    );
    expect(getByText(s.scan[0].text)).toBeTruthy();
    fireEvent.press(getByTestId('summary-card-scan-0'));
    expect(onOpenQuote).toHaveBeenCalledWith(expect.objectContaining({ words: 'give her a call', pointer: s.scan[0].pointer }));
  });

  it('a card with a call quote draws no scan door beside it', () => {
    const s = summaryFixture({ scan: [{ text: 'Your notes mention “ER”. Check what they say about when to call.', pointer: { source: 'notes', start: 0, end: 2 } }] });
    const { queryByTestId } = render(<VisitSummaryCard state={{ kind: 'summary', summary: s, ...base }} />);
    expect(queryByTestId('summary-card-scan-0')).toBeNull();
  });

  it('the AI line names only what was read: notes left out are not claimed', () => {
    const { getByTestId } = render(
      <VisitSummaryCard state={{ kind: 'summary', summary: notesLeftOutFixture(), ...base }} />,
    );
    expect(getByTestId('summary-card-footer').props.children).toBe("Written by AI. It sorts what was written down. It can't tell you how Nyx is doing.");
  });
});
