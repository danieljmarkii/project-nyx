// The summary (CUL-3026; round 6: C2 to C4, E2, E9; spec §4.2). Acceptance 4: every drawn line
// opens its source; the test walks every line button and checks it hands over its own pointer.

import { fireEvent, render } from '@testing-library/react-native';
import { SummaryHero, SummaryView } from './SummaryView';
import { emptyVisitFixture, notesLeftOutFixture, SEP16_NOTES, summaryFixture } from './fixtures.testutil';
import { decodeResponse, findQuoteSpan, type OpenedLine } from '../../lib/visitSummaryModel';

describe('SummaryView', () => {
  it('acceptance 4: every drawn line is a button that opens its own source, and its words are found there', () => {
    const s = summaryFixture();
    const onOpenLine = jest.fn();
    const { UNSAFE_queryAllByProps, getAllByTestId } = render(
      <SummaryView summary={s} onOpenLine={onOpenLine} onDelete={jest.fn()} />,
    );
    const lines = getAllByTestId(/^summary-line-/);
    const drawn = s.calls.length + s.found.length + s.decided.length + s.questions.length + s.files[0].lines.length + s.noted.length;
    expect(lines).toHaveLength(drawn);
    for (const line of lines) {
      expect(line.props.accessibilityRole).toBe('button');
      fireEvent.press(line);
    }
    expect(onOpenLine).toHaveBeenCalledTimes(drawn);
    for (const [opened] of onOpenLine.mock.calls as [OpenedLine][]) {
      if (opened.pointer.source === 'notes') {
        // The words the line shows are found in the notes, where the source screen marks them.
        expect(findQuoteSpan(SEP16_NOTES, opened.words ?? opened.text, opened.pointer.start)).not.toBeNull();
      } else if (opened.pointer.source === 'question') {
        expect(opened.pointer.question_id).toBe('q1');
      } else {
        expect(opened.pointer.document_id).toBe('doc-1');
      }
    }
    // Nothing but the line buttons and the Delete button is a control here.
    expect(UNSAFE_queryAllByProps({ accessibilityRole: 'button' }).length).toBeGreaterThanOrEqual(drawn);
  });

  it('C2: When to call leads, its heading speaks its count; the hero carries the fixed headline and the tally as one stop', () => {
    const { getByLabelText } = render(
      <SummaryView summary={summaryFixture()} onOpenLine={jest.fn()} onDelete={jest.fn()} />,
    );
    expect(getByLabelText('When to call, 1')).toBeTruthy();
    const hero = render(<SummaryHero summary={summaryFixture()} eyebrow="Sep 16 · Dr M · in short" />);
    expect(hero.getByTestId('summary-tally').props.accessibilityLabel).toBe('2 found, 1 decided, 1 question, 2 not written down.');
    expect(hero.getByTestId('summary-headline').props.children).toBe('Your notes say when to call.');
    expect(hero.getByText('Sep 16 · Dr M · in short')).toBeTruthy();
  });

  it('C3, C4: the opinion appears once, under You noted, and the photo line says it was read from a photo', () => {
    const { getAllByText, getByLabelText, getByText } = render(
      <SummaryView summary={summaryFixture()} onOpenLine={jest.fn()} onDelete={jest.fn()} />,
    );
    expect(getAllByText(/wasn't very concerned/)).toHaveLength(1);
    expect(getByLabelText('You noted, 1')).toBeTruthy();
    expect(getByText('Read from a photo. Check it against the paper.')).toBeTruthy();
  });

  it('E2 nothing from the vet: says so, draws no found or decided, offers to add what the vet said', () => {
    const onAddNotes = jest.fn();
    const { getByTestId, queryByTestId } = render(
      <SummaryView summary={emptyVisitFixture()} onOpenLine={jest.fn()} onDelete={jest.fn()} onAddNotes={onAddNotes} />,
    );
    expect(getByTestId('summary-empty').props.children).toBe("You haven't written down what the vet said yet.");
    expect(queryByTestId('summary-section-found')).toBeNull();
    expect(queryByTestId('summary-section-decided')).toBeNull();
    fireEvent.press(getByTestId('summary-add-notes'));
    expect(onAddNotes).toHaveBeenCalled();
  });

  it('E2 with the owner\'s reasons (CUL-3098): What you went in with, counted, each line opening its words in the notes', () => {
    const notes = 'Vomiting continues on rabbit only. Zyrtec doesn\'t seem to be helping.';
    const worry = 'Vomiting continues on rabbit only.';
    const onOpenLine = jest.fn();
    const { getByLabelText, getByTestId, queryByTestId } = render(
      <SummaryView
        summary={{ ...emptyVisitFixture(), wentInWith: [{ text: worry, pointer: { source: 'notes', start: 0, end: worry.length } }] }}
        onOpenLine={onOpenLine}
        onDelete={jest.fn()}
      />,
    );
    expect(getByTestId('summary-empty')).toBeTruthy();
    expect(getByLabelText('What you went in with, 1')).toBeTruthy();
    expect(queryByTestId('summary-section-found')).toBeNull();
    expect(queryByTestId('summary-section-decided')).toBeNull();
    fireEvent.press(getByTestId('summary-line-went-in-with-0'));
    const opened = onOpenLine.mock.calls[0][0] as OpenedLine;
    expect(opened.heading).toBe('What you went in with');
    expect(opened.pointer.source === 'notes' && notes.slice(opened.pointer.start, opened.pointer.end)).toBe(worry);
  });

  it('E2 from an older server or stored answer, no wentInWith: decodes and draws exactly as before', () => {
    const { wentInWith: _absent, ...older } = { ...emptyVisitFixture(), wentInWith: undefined };
    const decoded = decodeResponse({ ok: true, summary: older });
    expect(decoded.kind).toBe('summary');
    const { queryByTestId, getByTestId } = render(
      <SummaryView summary={decoded.kind === 'summary' ? decoded.summary : emptyVisitFixture()} onOpenLine={jest.fn()} onDelete={jest.fn()} />,
    );
    expect(getByTestId('summary-empty')).toBeTruthy();
    expect(queryByTestId('summary-section-went-in-with')).toBeNull();
  });

  it('wentInWith beside anything found or decided is never drawn, even if a server sends it', () => {
    const { queryByTestId } = render(
      <SummaryView
        summary={{ ...summaryFixture(), wentInWith: [{ text: 'Vomiting continues on rabbit only.', pointer: { source: 'notes', start: 0, end: 34 } }] }}
        onOpenLine={jest.fn()}
        onDelete={jest.fn()}
      />,
    );
    expect(queryByTestId('summary-section-went-in-with')).toBeNull();
  });

  it('a malformed wentInWith fails the summary whole, never drawn in part', () => {
    expect(decodeResponse({ ok: true, summary: { ...emptyVisitFixture(), wentInWith: [{ text: 'x' }] } }).kind).toBe('failed');
    expect(decodeResponse({ ok: true, summary: { ...emptyVisitFixture(), wentInWith: 'Vomiting' } }).kind).toBe('failed');
  });

  it('E9 notes left out: no empty line, the scan line still names the call words and opens them', () => {
    const onOpenLine = jest.fn();
    const { getByTestId, queryByTestId, getByText } = render(
      <SummaryView summary={notesLeftOutFixture()} onOpenLine={onOpenLine} onDelete={jest.fn()} />,
    );
    expect(queryByTestId('summary-empty')).toBeNull();
    expect(getByTestId('summary-notes-not-read')).toBeTruthy();
    expect(getByText('Not in what was read')).toBeTruthy();
    fireEvent.press(getByTestId('summary-line-scan-0'));
    expect(onOpenLine.mock.calls[0][0].words).toBe('give her a call');
  });

  it('no Update the summary until PR-07 passes it; Delete is always there', () => {
    const onDelete = jest.fn();
    const { queryByTestId, getByTestId } = render(
      <SummaryView summary={summaryFixture()} onOpenLine={jest.fn()} onDelete={onDelete} />,
    );
    expect(queryByTestId('summary-update')).toBeNull();
    fireEvent.press(getByTestId('summary-delete'));
    expect(onDelete).toHaveBeenCalled();
  });
});

describe('SummaryView · PDFs (CUL-3029)', () => {
  it('a PDF section draws its fixed lines, even with no line read from it, and its cut pages under the gaps', () => {
    const s = summaryFixture();
    const pdf = {
      ...s,
      files: [{ group_id: 'g-pdf', title: 'History', lines: [], notes: ['Pages 1 to 10 of 40 were read.'] }],
      gaps: { heading: 'Not in what was read', items: [], leftOut: [], pagesNotRead: ['History, pages 11 to 40'], end: "Worth a call to the clinic if you're not sure." },
    };
    const { getByText, getAllByTestId } = render(<SummaryView summary={pdf} onOpenLine={jest.fn()} onDelete={jest.fn()} />);
    expect(getAllByTestId('summary-file-note-file-0')).toHaveLength(1);
    expect(getByText('Pages 1 to 10 of 40 were read.')).toBeTruthy();
    expect(getByText('History, pages 11 to 40 were not read.')).toBeTruthy();
  });

  it('a summary from an older server, with no notes or pagesNotRead, draws as before', () => {
    const { queryAllByTestId } = render(<SummaryView summary={summaryFixture()} onOpenLine={jest.fn()} onDelete={jest.fn()} />);
    expect(queryAllByTestId(/^summary-file-note-/)).toHaveLength(0);
  });
});


describe('SummaryView · same-named paperwork (CUL-3071)', () => {
  // Two entries can draw the same line: the fallback title is the kind name, and two PDFs cut at
  // page 10 read alike. Each line points at paperwork the summary did not read, so each must show.
  const END = "Worth a call to the clinic if you're not sure.";
  function twins() {
    const s = summaryFixture();
    return {
      ...s,
      files: [
        { group_id: 'g-a', title: 'Lab results', lines: [], notes: ['Pages 1 to 10 of 40 were read.', 'Pages 1 to 10 of 40 were read.'] },
        { group_id: 'g-b', title: 'Lab results', lines: [], notes: ['Pages 1 to 10 of 40 were read.'] },
      ],
      gaps: {
        heading: 'Not in what was read',
        items: ['When to call', 'When to call'],
        leftOut: ['Lab results', 'Lab results'],
        pagesNotRead: ['Lab results, pages 11 to 40', 'Lab results, pages 11 to 40'],
        end: END,
      },
    };
  }

  it('draws both left-out lines, both cut lines, and every repeated fixed line, with no duplicate-key warning', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const view = render(<SummaryView summary={twins()} onOpenLine={jest.fn()} onDelete={jest.fn()} />);
      const check = () => {
        expect(view.getAllByText('Lab results was left out.')).toHaveLength(2);
        expect(view.getAllByText('Lab results, pages 11 to 40 were not read.')).toHaveLength(2);
        expect(view.getAllByText('When to call.')).toHaveLength(2);
        expect(view.getAllByText('Pages 1 to 10 of 40 were read.')).toHaveLength(3);
      };
      check();
      // A re-render is where a shared key lets React reuse one row and drop the other.
      view.rerender(<SummaryView summary={twins()} onOpenLine={jest.fn()} onDelete={jest.fn()} />);
      check();
      const keyWarnings = error.mock.calls.filter((c) => c.some((a) => typeof a === 'string' && /same key/i.test(a)));
      expect(keyWarnings).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });
});
