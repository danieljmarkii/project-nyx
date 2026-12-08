// The source screen's route params, built and read in one place (CUL-3026; R4, spec I3).
// A route param is a string, so the pointer travels flattened and is rebuilt here; anything
// malformed rebuilds to null and the screen says the words were removed, never guesses.

import type { OpenedLine, SummaryPointer } from './visitSummary';

export type SourceParams = Record<string, string>;

export function sourceParams(visitId: string, line: OpenedLine, earlier: boolean): SourceParams {
  const p = line.pointer;
  const base: SourceParams = {
    visitId,
    heading: line.heading,
    says: line.text,
    words: line.words ?? line.text,
    earlier: earlier ? '1' : '0',
    source: p.source,
  };
  if (p.source === 'notes') return { ...base, near: String(p.start), removed: p.removed ? '1' : '0' };
  if (p.source === 'question') return { ...base, questionId: p.question_id };
  return { ...base, documentId: p.document_id, ...(typeof p.page === 'number' ? { page: String(p.page) } : {}) };
}

export interface ParsedSource {
  visitId: string;
  heading: string;
  says: string;
  words: string;
  earlier: boolean;
  pointer: SummaryPointer;
  near?: number;
}

export function parseSourceParams(raw: Record<string, string | string[] | undefined>): ParsedSource | null {
  const s = (k: string): string | null => (typeof raw[k] === 'string' ? (raw[k] as string) : null);
  const visitId = s('visitId');
  const heading = s('heading');
  const says = s('says');
  const source = s('source');
  if (!visitId || heading === null || says === null || !source) return null;
  const words = s('words') ?? says;
  const earlier = s('earlier') === '1';
  if (source === 'notes') {
    const near = Number(s('near'));
    const start = Number.isFinite(near) ? near : 0;
    return { visitId, heading, says, words, earlier, near: Number.isFinite(near) ? near : undefined, pointer: { source: 'notes', start, end: start + words.length } };
  }
  if (source === 'question') {
    const questionId = s('questionId');
    return questionId ? { visitId, heading, says, words, earlier, pointer: { source: 'question', question_id: questionId } } : null;
  }
  if (source === 'file') {
    const documentId = s('documentId');
    const page = Number(s('page'));
    return documentId
      ? { visitId, heading, says, words, earlier, pointer: { source: 'file', document_id: documentId, ...(Number.isFinite(page) && s('page') !== null ? { page } : {}) } }
      : null;
  }
  return null;
}
