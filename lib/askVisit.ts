// An Ask visit quote opens its source (CUL-3033; visit summary spec §5, R4; Ask spec §6.6).
//
// THE SAME SOURCE SCREEN, THE SAME HANDOFF. PR-06's source screen (`app/vet-visits/summary/
// source.tsx`) reads an `OpenedLine` stashed in memory under an opaque key, never words from the
// URL (rls-privacy-reviewer B1). Ask hands it the same shape: the quote is the line and the words
// to mark, and the heading is the summary's own section heading for that kind of line, so the
// screen reads "The summary says When to call:" exactly as it does from the summary.
//
// THE OFFSET ONLY BREAKS A TIE. The source screen finds the words again by their text in the notes
// as the phone holds them now; the server's start is the tie breaker. When the server sent none,
// start 0 picks the first place the words appear, which is what no tie breaker does anyway.

import { SUMMARY_SECTION } from '../constants/visitSummaryCopy';
import type { AskVisitLineKind, AskVisitQuote } from './ask';
import type { OpenedLine } from './visitSummaryModel';
import { stashLine } from './visitSummaryHandoff';
import { VISIT_PAGE_ROUTE } from './visitPageDoors';

const HEADING: Record<AskVisitLineKind, string> = {
  call: SUMMARY_SECTION.call,
  found: SUMMARY_SECTION.found,
  decided: SUMMARY_SECTION.decided,
  question: SUMMARY_SECTION.questions,
};

/** The line PR-06's source screen opens for this quote, or null when it has no source to open. */
export function openedLineForAskQuote(q: AskVisitQuote): { visitId: string; line: OpenedLine } | null {
  const p = q.pointer;
  if (!p) return null;
  if (p.source === 'question') {
    return { visitId: p.visit_id, line: { heading: HEADING[q.kind], text: q.quote, pointer: { source: 'question', question_id: p.question_id } } };
  }
  // An end with no start is never trusted: the span is the quote's own length from the start.
  const start = p.start ?? 0;
  const end = typeof p.start === 'number' && typeof p.end === 'number' ? p.end : start + q.quote.length;
  return { visitId: p.visit_id, line: { heading: HEADING[q.kind], text: q.quote, pointer: { source: 'notes', start, end } } };
}

/** Where a quote came from, under its words: "Sep 16 · Your notes". */
export function askQuoteFrom(q: AskVisitQuote, notesLabel: string, questionLabel: string): string {
  const where = q.pointer?.source === 'question' ? questionLabel : notesLabel;
  return q.visitedLabel ? `${q.visitedLabel} · ${where}` : where;
}

/** The route a call pointer opens (CUL-3064): that visit's summary, read only, the route the visit
 *  page pushes. The id is the only thing in the URL; the screen reads the summary under RLS. */
export function askVisitSummaryHref(visitId: string): { pathname: '/vet-visits/summary/[id]'; params: { id: string; mode: 'read' } } {
  return { pathname: '/vet-visits/summary/[id]', params: { id: visitId, mode: 'read' } };
}

/** The route a call line from a visit with no summary opens (CUL-3082): the visit's page, which
 *  is where its notes and noted answers are. The id is the only thing in the URL. */
export function askVisitPageHref(visitId: string): { pathname: typeof VISIT_PAGE_ROUTE; params: { id: string } } {
  return { pathname: VISIT_PAGE_ROUTE, params: { id: visitId } };
}

/** The route that opens this quote's source: the line stashed in memory, only its opaque key in
 *  the URL (the source screen's B1 rule). Null when the quote has no source to open. */
export function askQuoteSourceHref(q: AskVisitQuote): { pathname: '/vet-visits/summary/source'; params: { h: string } } | null {
  const opened = openedLineForAskQuote(q);
  if (!opened) return null;
  return { pathname: '/vet-visits/summary/source', params: { h: stashLine(opened.visitId, opened.line, false) } };
}
