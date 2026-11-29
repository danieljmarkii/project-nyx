import { CARE_SIGNS } from './careState';
import { careSignName, shownOnHomeAgainMessage, visitCareAnswerLine } from './visitCareAnswers';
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
    expect(line).toEqual({ id: 'a1', title: 'Vomit', detail: 'Talked about · Sep 16' });
    expect(`${line.title} ${line.detail}`).not.toMatch(/\d+ times|this week/);
  });

  it('carries the year when the answer is from another one', () => {
    expect(visitCareAnswerLine(answer({ anchorOn: '2025-12-30' }), NOW).detail).toBe('Talked about · Dec 30, 2025');
  });
});

describe('shownOnHomeAgainMessage', () => {
  it('names the sign and the record’s pet, with no exclamation mark', () => {
    const msg = shownOnHomeAgainMessage(answer(), 'Nyx');
    expect(msg).toBe('Vomit will show on Nyx’s Home again.');
    expect(msg).not.toContain('!');
  });
});
