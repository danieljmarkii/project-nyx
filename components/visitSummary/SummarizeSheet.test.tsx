// The Summarize sheet (CUL-3026; round 6: B2, B3; R1; build rule 2; the PM's reaction to round 6:
// an over-limit file is drawn unticked with its reason in the same VoiceOver stop).

import { fireEvent, render } from '@testing-library/react-native';
import { SummarizeSheet } from './SummarizeSheet';
import { rowHistory, tickRowsFor, type LocalVisitFile, type PdfPlan, type SummaryPrevious } from '../../lib/visitSummaryModel';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const file = (groupId: string, title: string, extra: Partial<LocalVisitFile> = {}): LocalVisitFile => ({
  groupId, title, ids: [`${groupId}-1`], pages: 1, kind: 'photo', uploaded: true, ...extra,
});

function renderSheet(files: LocalVisitFile[], onSummarize = jest.fn(), pdfPlans?: ReadonlyMap<string, PdfPlan>) {
  const rows = tickRowsFor({ notes: 'x'.repeat(2290), questionCount: 2, files, pdfPlans });
  const utils = render(
    <SummarizeSheet
      visible
      title="Summarize Sep 16"
      rows={rows}
      notesLength={2290}
      questions={{ total: 2, asked: 2 }}
      onSummarize={onSummarize}
      onCancel={jest.fn()}
    />,
  );
  return { ...utils, onSummarize };
}

describe('SummarizeSheet', () => {
  it('B2: every row ticked, each one checkbox stop, and the foot names exactly what is sent', () => {
    const { getByTestId } = renderSheet([file('g1', 'Nyx - Invoice')]);
    const notes = getByTestId('tick-notes');
    expect(notes.props.accessibilityRole).toBe('checkbox');
    expect(notes.props.accessibilityState).toEqual({ checked: true, disabled: false });
    expect(notes.props.accessibilityLabel).toBe('Your notes, About 2,300 characters, ticked');
    expect(getByTestId('tick-questions').props.accessibilityLabel).toBe('Your 2 questions, Both marked asked, ticked');
    expect(getByTestId('tick-file:g1').props.accessibilityLabel).toBe('Nyx - Invoice, Photo · 1 page, ticked');
    expect(getByTestId('summarize-sheet-foot').props.children).toBe(
      "Sent to Anthropic's AI to write the summary: your notes, your questions and Nyx - Invoice. Paperwork can name the people who wrote it.",
    );
  });

  it('a PDF the plan has not answered is drawn unticked and dimmed, "Checking", and left out of the foot', () => {
    const { getByTestId } = renderSheet([file('g1', 'Lab results', { kind: 'pdf' })]);
    const row = getByTestId('tick-file:g1');
    expect(row.props.accessibilityState).toEqual({ checked: false, disabled: true });
    expect(row.props.accessibilityLabel).toBe('Lab results, Checking this PDF., dimmed');
    expect(getByTestId('summarize-sheet-foot').props.children).not.toContain('Lab results');
  });

  it('B3: a long PDF says pages 1 to 10 of N before the tap, in its row and in the foot (CUL-3029)', () => {
    const plans = new Map<string, PdfPlan>([['g1-1', { pictures: 10, pageCount: 14, pagesRead: 10 }]]);
    const { getByTestId } = renderSheet([file('g1', 'Lab results', { kind: 'pdf' })], jest.fn(), plans);
    expect(getByTestId('tick-file:g1').props.accessibilityLabel).toBe('Lab results, PDF · pages 1 to 10 of 14, ticked');
    expect(getByTestId('summarize-sheet-foot').props.children).toContain('Lab results pages 1 to 10');
  });

  it('B3: a locked PDF is held back with its reason, sent nowhere', () => {
    const plans = new Map<string, PdfPlan>([['g1-1', { refusal: 'pdf_locked' }]]);
    const { getByTestId, onSummarize } = renderSheet([file('g1', 'X-ray report', { kind: 'pdf' })], jest.fn(), plans);
    expect(getByTestId('tick-file:g1').props.accessibilityLabel).toBe("X-ray report, Can't be read: it's locked with a password., dimmed");
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(onSummarize.mock.calls[0][0].document_ids).toEqual([]);
  });

  it('unticking a row takes it out of the foot and out of what Summarize sends', () => {
    const { getByTestId, onSummarize } = renderSheet([file('g1', 'Nyx - Invoice')]);
    fireEvent.press(getByTestId('tick-file:g1'));
    expect(getByTestId('summarize-sheet-foot').props.children).not.toContain('Nyx - Invoice');
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(onSummarize).toHaveBeenCalledWith({ notes: true, questions: true, document_ids: [], fileTitles: [], leftOut: { notes: false, questions: false, document_ids: ['g1-1'] } });
  });

  it('untick everything: Summarize is disabled and the foot says why', () => {
    const { getByTestId, onSummarize } = renderSheet([]);
    fireEvent.press(getByTestId('tick-notes'));
    fireEvent.press(getByTestId('tick-questions'));
    expect(getByTestId('summarize-sheet-foot').props.children).toBe('Tick at least one thing to read.');
    expect(getByTestId('summarize-sheet-go').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(onSummarize).not.toHaveBeenCalled();
  });

  it('a reason takes no line limit (build rule 3)', () => {
    const { getByText } = renderSheet([file('g1', 'Lab results', { kind: 'pdf' })], jest.fn(), new Map([['g1-1', { refusal: 'pdf_unsupported' }]]));
    expect(getByText("Can't be read: this kind of PDF form isn't supported.").props.numberOfLines).toBeUndefined();
  });
});

describe('SummarizeSheet · Update (B4, CUL-3027)', () => {
  function renderUpdate(files: LocalVisitFile[], previous: SummaryPrevious | undefined, onSummarize = jest.fn()) {
    const rows = tickRowsFor({ notes: 'x'.repeat(2290), questionCount: 2, files });
    const utils = render(
      <SummarizeSheet
        visible
        title="Update Sep 16"
        rows={rows}
        notesLength={2290}
        questions={{ total: 2, asked: 2 }}
        history={rowHistory(rows, previous)}
        onSummarize={onSummarize}
        onCancel={jest.fn()}
      />,
    );
    return { ...utils, onSummarize };
  }

  const files = [file('g1', 'Nyx - Invoice'), file('g2', 'Nyx - Lab results')];

  it('opens with last time\'s ticks: a left out file stays out, a new one is marked and ticked', () => {
    const { getByTestId, getByText, onSummarize } = renderUpdate(files, { notes: 'read', questions: 'read', read: [], left_out: ['g1-1'] });
    expect(getByTestId('tick-file:g1').props.accessibilityLabel).toBe('Nyx - Invoice, Photo · 1 page · left out last time, not ticked');
    expect(getByTestId('tick-file:g2').props.accessibilityLabel).toBe('Nyx - Lab results, New, Photo · 1 page, ticked');
    expect(getByText('New')).toBeTruthy();
    expect(getByTestId('summarize-sheet-update-foot').props.children)
      .toBe("The earlier summary stays until this one is written. Counts toward today's summaries.");
    expect(getByText('Update')).toBeTruthy();
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(onSummarize).toHaveBeenCalledWith({ notes: true, questions: true, document_ids: ['g2-1'], fileTitles: ['Nyx - Lab results'], leftOut: { notes: false, questions: false, document_ids: ['g1-1'] } });
  });

  it('a left out row can be ticked back in', () => {
    const { getByTestId, onSummarize } = renderUpdate(files, { notes: 'left_out', questions: 'read', read: ['g2-1'], left_out: ['g1-1'] });
    expect(getByTestId('tick-notes').props.accessibilityLabel).toBe('Your notes, About 2,300 characters · left out last time, not ticked');
    fireEvent.press(getByTestId('tick-notes'));
    fireEvent.press(getByTestId('tick-file:g1'));
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(onSummarize).toHaveBeenCalledWith({ notes: true, questions: true, document_ids: ['g1-1', 'g2-1'], fileTitles: ['Nyx - Invoice', 'Nyx - Lab results'], leftOut: { notes: false, questions: false, document_ids: [] } });
  });

  it('notes that were empty when it was written are new, never left out', () => {
    const { getByTestId } = renderUpdate([], { notes: 'none', questions: 'read', read: [], left_out: [] });
    expect(getByTestId('tick-notes').props.accessibilityLabel).toBe('Your notes, New, About 2,300 characters, ticked');
  });

  it('with no record of last time, everything is ticked, as a first summary', () => {
    const { getByTestId } = renderUpdate(files, undefined);
    expect(getByTestId('tick-file:g1').props.accessibilityState.checked).toBe(true);
    expect(getByTestId('tick-notes').props.accessibilityState.checked).toBe(true);
  });

  it('the first summary\'s sheet carries no update foot and says Summarize', () => {
    const { queryByTestId, getByText } = renderSheet(files);
    expect(queryByTestId('summarize-sheet-update-foot')).toBeNull();
    expect(getByText('Summarize')).toBeTruthy();
  });
});

describe('SummarizeSheet · the owner\'s taps survive a reload (adversarial pass 1, residual 1)', () => {
  it('rows rebuilt while open keep a tick the owner changed, and a late row opens by the rule', () => {
    const onSummarize = jest.fn();
    const first = tickRowsFor({ notes: 'x'.repeat(2290), questionCount: 2, files: [file('g1', 'Nyx - Invoice')] });
    const props = {
      visible: true, title: 'Update Sep 16', notesLength: 2290, questions: { total: 2, asked: 2 },
      onSummarize, onCancel: jest.fn(),
    };
    const { getByTestId, rerender } = render(
      <SummarizeSheet {...props} rows={first} history={rowHistory(first, { notes: 'read', questions: 'read', read: [], left_out: ['g1-1'] })} />,
    );
    fireEvent.press(getByTestId('tick-file:g1'));
    expect(getByTestId('tick-file:g1').props.accessibilityState.checked).toBe(true);
    // The visit page's focus re-reads the files: a new array, and a file that has since arrived.
    const second = tickRowsFor({ notes: 'x'.repeat(2290), questionCount: 2, files: [file('g1', 'Nyx - Invoice'), file('g2', 'Nyx - Lab results')] });
    rerender(<SummarizeSheet {...props} rows={second} history={rowHistory(second, { notes: 'read', questions: 'read', read: [], left_out: ['g1-1'] })} />);
    expect(getByTestId('tick-file:g1').props.accessibilityState.checked).toBe(true);
    expect(getByTestId('tick-file:g2').props.accessibilityState.checked).toBe(true);
  });
});

describe('SummarizeSheet · only the owner\'s own untick is left out (adversarial pass 1, blocking 1)', () => {
  it('a file still uploading is never sent as left out', () => {
    const { getByTestId, onSummarize } = renderSheet([file('g1', 'Nyx - Invoice'), file('g2', 'Discharge sheet', { uploaded: false })]);
    fireEvent.press(getByTestId('summarize-sheet-go'));
    expect(onSummarize.mock.calls[0][0].leftOut).toEqual({ notes: false, questions: false, document_ids: [] });
  });
});
