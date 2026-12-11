import { CARE_SIGNS } from './careState';
import {
  careSignName, shownOnHomeAgainMessage, TALKED_ABOUT_NOT_WRITTEN, talkedAboutMessage, visitCareAnswerLine, visitConcernLine,
} from './visitCareAnswers';
import type { VisitCareAnswer } from './careAnswers';

// Correct the visit row 02 (CUL-2817, CV-02.4): a Talked about row says the sign and the
// day, which is all the answer row holds.

const answer = (over: Partial<VisitCareAnswer> = {}): VisitCareAnswer => ({
  id: 'a1', petId: 'pet-a', sign: 'vomit', source: 'visit_answer', anchorOn: '2026-09-16', vetVisitId: 'v1', ...over,
});
// Pinned so the year never prints whatever day the suite runs (C-29).
const NOW = new Date(2026, 10, 29);

describe('careSignName', () => {
  it('names every sign a care answer may hold, never as a raw key', () => {
    for (const sign of CARE_SIGNS) {
      const name = careSignName(sign);
      expect(name).not.toBe(sign);
      expect(name).not.toMatch(/_/);
      expect(name).not.toBe('A concern');
    }
    expect(careSignName('vomit')).toBe('Vomit');
    expect(careSignName('scratch')).toBe(careSignName('itch'));
  });

  it('a sign this build does not know reads as a concern, never as another sign', () => {
    expect(careSignName('sneeze_new')).toBe('A concern');
  });
});

describe('visitCareAnswerLine', () => {
  it('says the sign and the answer’s own day, and no count', () => {
    const line = visitCareAnswerLine(answer(), NOW);
    expect(line).toEqual({ id: 'a1', title: 'Vomit', detail: 'Marked talked about on Sep 16. Home counts it as discussed with your vet.' });
    expect(`${line.title} ${line.detail}`).not.toMatch(/\d+ times|this week/);
  });

  it('carries the year when the answer is from another one', () => {
    expect(visitCareAnswerLine(answer({ anchorOn: '2025-12-30' }), NOW).detail).toBe('Marked talked about on Dec 30, 2025. Home counts it as discussed with your vet.');
  });
});

describe('shownOnHomeAgainMessage', () => {
  it('names the sign and the record’s pet, with no exclamation mark', () => {
    const msg = shownOnHomeAgainMessage(answer(), 'Nyx');
    expect(msg).toBe('Home can raise Vomit for Nyx again.');
    expect(msg).not.toContain('!');
  });
});

// Row 13 (CUL-2825; CV-13.4): the *Talked about it* row's words.
describe('the concern a visit can still answer', () => {
  it('names the sign as the answered row will, and asks; no count, no title from today’s Signal (C-3)', () => {
    expect(visitConcernLine('vomit')).toEqual({
      sign: 'vomit', title: careSignName('vomit'), detail: 'Home is raising this. Mark it if it came up, and Home counts it as discussed with your vet.',
    });
  });

  it('every sign an answer may name has words, and none says the concern is closed', () => {
    const closing = /handled|done|all set|resolved|dismissed|acknowledged|!/i;
    for (const sign of CARE_SIGNS) {
      const line = visitConcernLine(sign);
      expect(line.title.length).toBeGreaterThan(0);
      for (const text of [line.title, line.detail, talkedAboutMessage(sign), TALKED_ABOUT_NOT_WRITTEN.title, TALKED_ABOUT_NOT_WRITTEN.body]) {
        expect(text).not.toMatch(closing);
      }
    }
  });

  it('the snackbar says what was recorded, never that Home went quiet (the server decides)', () => {
    expect(talkedAboutMessage('vomit')).toBe(`${careSignName('vomit')} is marked as talked about at this visit.`);
    expect(talkedAboutMessage('vomit')).not.toMatch(/quiet|stop|won’t|no longer/i);
  });
});
