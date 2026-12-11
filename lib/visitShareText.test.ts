import { visitToPlainText } from './visitShareText';
import type { VetVisitDetail } from './vetVisits';

// R8·6 (CUL-2760). The share text is the record, in the visit screen's own words, and
// addressed to no one. Date-only fields are 'YYYY-MM-DD' strings, so no zone moves them;
// `now` is pinned only for the year stamp `formatVisitDate` adds off this year (C-29).

const NOW = new Date(2026, 10, 15, 12, 0, 0);

function detail(over: Partial<VetVisitDetail['visit']> = {}, rest: Partial<VetVisitDetail> = {}): VetVisitDetail {
  return {
    visit: {
      id: 'v1',
      pet_id: 'p1',
      visited_at: '2026-11-14',
      clinic_name: 'Completely Cat Clinic',
      vet_name: 'Dr Miller',
      reason: null,
      notes: 'Left ear still a little red. Keep cleaning it.',
      next_visit_at: '2026-12-26',
      deleted_at: null,
      ...over,
    },
    links: {} as VetVisitDetail['links'],
    questions: [],
    medications: [
      { id: 'm1', drugName: 'Motozol', doseAmount: '2 drops', status: 'active' },
      { id: 'm2', drugName: 'Prednisolone', doseAmount: null, status: 'completed' },
    ],
    trials: [{ id: 't1', label: 'Hydrolyzed salmon', status: 'active' }],
    documents: [],
    ...rest,
  };
}

describe('visitToPlainText', () => {
  it('carries the notes, the plan and the recheck, in that order', () => {
    const text = visitToPlainText(detail(), 'Nyx', NOW);
    expect(text).toBe(
      [
        'Nyx · vet visit · Saturday, Nov 14 · Completely Cat Clinic · Dr Miller',
        'Notes: Left ear still a little red. Keep cleaning it.',
        [
          'The plan:',
          '• Motozol · 2 drops · still on it',
          '• Prednisolone · ended',
          '• Hydrolyzed salmon · trial running',
          '• Recheck around Dec 26',
        ].join('\n'),
      ].join('\n\n'),
    );
  });

  it('leads with the reason when the visit has one', () => {
    expect(visitToPlainText(detail({ reason: 'Ear recheck' }), 'Nyx', NOW).split('\n')[0]).toBe(
      'Nyx · Ear recheck · Saturday, Nov 14 · Completely Cat Clinic · Dr Miller',
    );
  });

  it('is addressed to no one and claims nothing the record does not hold', () => {
    const text = visitToPlainText(detail(), 'Nyx', NOW);
    expect(text).not.toMatch(/\b(hi|hello|dear|thanks)\b/i);
    expect(text).not.toMatch(/booked/i);
    expect(text).not.toMatch(/!/);
  });

  it('says a bare visit is bare, rather than sharing a date that reads as "nothing decided"', () => {
    const text = visitToPlainText(
      detail({ notes: '  ', next_visit_at: null }, { medications: [], trials: [] }),
      'Nyx',
      NOW,
    );
    expect(text).toBe(
      'Nyx · vet visit · Saturday, Nov 14 · Completely Cat Clinic · Dr Miller\n\nNo notes or plan on this visit yet.',
    );
  });

  it('drops the plan heading when only the notes exist', () => {
    const text = visitToPlainText(detail({ next_visit_at: null }, { medications: [], trials: [] }), 'Nyx', NOW);
    expect(text).not.toMatch(/The plan/);
    expect(text).toMatch(/^Notes: /m);
  });

  // CUL-2791: the notes may be the owner's own prep, carried over from the appointment's
  // draft, so nothing in the share may say the vet said them.
  it('never attributes the notes to the vet', () => {
    const text = visitToPlainText(detail({ notes: 'ask about the itching?' }), 'Nyx', NOW);
    expect(text).toContain('Notes: ask about the itching?');
    expect(text).not.toMatch(/vet said/i);
  });

  it('stamps the year on a recheck in another year', () => {
    expect(visitToPlainText(detail({ next_visit_at: '2027-01-09' }), 'Nyx', NOW)).toMatch('• Recheck around Jan 9, 2027');
  });
});

// Vet contacts PR-06 (CUL-2749): a call shared to a second vet says what it was and "no exam";
// it never travels as "vet visit".
// Row 04 (CUL-2818; CV-04.6): *Share* carries each question's wording and answer.
describe('visitToPlainText — the questions', () => {
  const asked = { id: 'q1', text: 'Is the trial worth continuing?', source: 'owner' as const, asked_at: '2026-11-14T17:05:00.000Z', answer: 'Min 8, recommending 12.' };
  const unasked = { id: 'q2', text: 'Which ear was it last time?', source: 'owner' as const, asked_at: null };

  it('lists each question as written, its answer under it, and says which was not asked', () => {
    const text = visitToPlainText(detail({}, { questions: [asked, unasked] }), 'Nyx', NOW);
    expect(text).toContain(
      ['Raised:', '• Is the trial worth continuing?', '  Answer: Min 8, recommending 12.', '• Which ear was it last time? (not asked)'].join('\n'),
    );
    // After the plan, and no count is stated: the lines are the list.
    expect(text.indexOf('Raised:')).toBeGreaterThan(text.indexOf('The plan:'));
    expect(text).not.toMatch(/\d of \d/);
  });

  it('carries the owner’s questions only, and no heading when there are none', () => {
    const record = { id: 'r1', text: 'Vomiting, weekly', source: 'record' as const, asked_at: null };
    expect(visitToPlainText(detail({}, { questions: [record] }), 'Nyx', NOW)).not.toContain('Raised:');
    const text = visitToPlainText(detail({}, { questions: [record, asked] }), 'Nyx', NOW);
    expect(text).toContain('Raised:');
    expect(text).not.toContain('Vomiting, weekly');
  });

  it('never attributes an answer to the vet in words the record does not hold', () => {
    const text = visitToPlainText(detail({}, { questions: [asked] }), 'Nyx', NOW);
    expect(text).not.toMatch(/vet said/i);
  });
});

describe('visitToPlainText — a call, text or email', () => {
  it('a call names its channel and "no exam" in the heading, and its empty line says "call"', () => {
    const text = visitToPlainText(detail({ reason: null, notes: null, next_visit_at: null }, { medications: [], trials: [] }), 'Nyx', NOW, 'phone');
    expect(text.split('\n')[0]).toMatch(/^Nyx · phone call with the vet · .* · no exam$/);
    expect(text).toContain('No notes or plan on this call yet.');
    expect(text).not.toMatch(/vet visit/);
  });

  it('without a channel the text is the shipped one', () => {
    expect(visitToPlainText(detail(), 'Nyx', NOW, null)).toEqual(visitToPlainText(detail(), 'Nyx', NOW));
  });
});
