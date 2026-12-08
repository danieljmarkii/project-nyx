import {
  HEADLINE_CALL_FILE,
  HEADLINE_CALL_NOTES,
  TALLY_WORDS,
} from '../../constants/visitSummaryCopy';
import type { DrawnSummary, TallyKey } from '../../lib/visitSummaryModel';

// The words the card and the summary screen derive from a drawn summary (CUL-3026). Pure, so the
// card and the screen can never disagree about the headline or a count.

/** A2, C2: the fixed line when there is a call instruction; the server's own headline otherwise. */
export function cardHeadline(summary: Pick<DrawnSummary, 'card' | 'headline'>): string {
  if (!summary.card.callQuote) return summary.card.headline;
  return summary.headline.pointer?.source === 'file' ? HEADLINE_CALL_FILE : HEADLINE_CALL_NOTES;
}

/** What the summary read, from what it drew: the eyebrow's counts (A2). */
export function readCounts(summary: Pick<DrawnSummary, 'notesNotRead' | 'questions' | 'files'>): {
  notes: boolean; questions: number; files: number;
} {
  return { notes: summary.notesNotRead === null, questions: summary.questions.length, files: summary.files.length };
}

function word(key: TallyKey, count: number): string {
  if (key === 'questions') return count === 1 ? TALLY_WORDS.question : TALLY_WORDS.questions;
  return TALLY_WORDS[key];
}

/** "5 found  5 decided  2 questions  3 not written down". A zero is never in the server's tally. */
export function tallyText(tally: DrawnSummary['tally']): string {
  return tally.filter((t) => t.count > 0).map((t) => `${t.count} ${word(t.key, t.count)}`).join('  ·  ');
}

/** The tally as one VoiceOver stop (E13): "5 found, 5 decided, 2 questions, 3 not written down." */
export function tallySpoken(tally: DrawnSummary['tally']): string {
  const parts = tally.filter((t) => t.count > 0).map((t) => `${t.count} ${word(t.key, t.count)}`);
  return parts.length > 0 ? `${parts.join(', ')}.` : '';
}
