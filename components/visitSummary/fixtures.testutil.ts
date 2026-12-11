// Drawn summaries shaped as summarize-visit's draw.ts returns them, for the screens' tests
// (CUL-3026). The Sep 16 fixture is the real visit's words (ground truth §2); the Nov 14 one is
// the owner's worries only (§3). Every pointer is one the server could hand over.

import type { DrawnSummary } from '../../lib/visitSummaryModel';

// The gaps' closing line is the server's (draw.ts COPY.gapEnd); the phone draws whatever it is
// handed, so the fixture uses its own words.
const GAP_END = 'Check with the clinic if you are not sure.';

export const SEP16_NOTES =
  '8.22 lbs. Dr M wasn\'t very concerned about this loss. No fever. Treat left ear. Motozol. Once a day. ' +
  'Steroid for coughing. if after the 10d "full strength" dose of pred she\'s still coughing then we should give her a call. ' +
  'Her last ear infection was "both ears".';

const CALL = 'if after the 10d "full strength" dose of pred she\'s still coughing then we should give her a call';

function at(quote: string): { source: 'notes'; start: number; end: number } {
  const start = SEP16_NOTES.indexOf(quote);
  if (start < 0) throw new Error(`fixture quote not in the notes: ${quote}`);
  return { source: 'notes', start, end: start + quote.length };
}

export function summaryFixture(over: Partial<DrawnSummary> = {}): DrawnSummary {
  const tally: DrawnSummary['tally'] = [
    { key: 'found', count: 2 },
    { key: 'decided', count: 1 },
    { key: 'questions', count: 1 },
    { key: 'not_written_down', count: 2 },
  ];
  return {
    headline: { text: CALL, pointer: at(CALL) },
    calls: [{ text: CALL, pointer: at(CALL) }],
    scan: [],
    tally,
    found: [
      { text: '8.22 lbs', pointer: at('8.22 lbs'), label: 'Weight' },
      { text: 'No fever', pointer: at('No fever') },
    ],
    decided: [{ text: 'Treat left ear. Motozol. Once a day.', pointer: at('Treat left ear. Motozol. Once a day.'), label: 'Ears' }],
    empty: null,
    notesNotRead: null,
    questions: [{
      question_id: 'q1',
      text: 'When she\'s had ear infections in the past, which ear has it been in?',
      answer: 'Her last ear infection was "both ears".',
      pointer: { source: 'question', question_id: 'q1' },
    }],
    files: [{
      group_id: 'g1',
      title: 'Nyx - Invoice',
      lines: [{ text: 'Prednisolone 5 mg tab · 15', pointer: { source: 'file', document_id: 'doc-1' }, note: 'Read from a photo. Check it against the paper.' }],
    }],
    noted: [{ text: 'Dr M wasn\'t very concerned about this loss.', pointer: at('Dr M wasn\'t very concerned about this loss.') }],
    gaps: {
      heading: 'Not written down',
      items: ['A date to come back', 'Motozol: the dose'],
      leftOut: [],
      end: GAP_END,
    },
    footer: 'Written by AI from your notes, questions and files. It sorts what was written down and can\'t tell how Nyx is doing.',
    card: { headline: CALL, callQuote: CALL, tally },
    ...over,
  };
}

/** Nov 14: nothing from the vet. No findings, no decisions, no call. */
export function emptyVisitFixture(): DrawnSummary {
  return summaryFixture({
    headline: { text: 'Your visit on November 14, 2026', reason: 'Vomiting and congestion' },
    calls: [],
    found: [],
    decided: [],
    noted: [],
    questions: [],
    files: [],
    tally: [{ key: 'not_written_down', count: 2 }],
    empty: 'You haven\'t written down what the vet said yet.',
    gaps: { heading: 'Not written down', items: ['When to call', 'A date to come back'], leftOut: [], end: GAP_END },
    card: { headline: 'Your visit on November 14, 2026', callQuote: null, tally: [{ key: 'not_written_down', count: 2 }] },
  });
}

/** E9: the notes left out; the scan still names the call words it found in them. */
export function notesLeftOutFixture(): DrawnSummary {
  return summaryFixture({
    headline: { text: 'Your visit on September 16, 2026' },
    calls: [],
    found: [],
    decided: [],
    noted: [],
    files: [],
    questions: [],
    empty: null,
    notesNotRead: 'Your notes were not read.',
    scan: [{ text: 'Your notes mention “give her a call”. Check what they say about when to call.', pointer: at(CALL) }],
    tally: [{ key: 'not_written_down', count: 2 }],
    gaps: { heading: 'Not in what was read', items: ['When to call', 'A date to come back'], leftOut: [], end: GAP_END },
    card: { headline: 'Your visit on September 16, 2026', callQuote: null, tally: [{ key: 'not_written_down', count: 2 }] },
  });
}
