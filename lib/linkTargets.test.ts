// Links PR-15 (CUL-3224): the logs *Add to which log?* lists. Spec
// docs/nyx-links-requirements.md §3.3, criterion 15. Fixtures are built from LOCAL
// components (C-29), so the seven-day edge is local midnight in every CI zone.

// The row words borrow the visit block's day and intake words; its module reaches the client.
jest.mock('./supabase', () => ({ supabase: {} }));

import { LINK_TARGET_DAYS, linkTargetOf, linkTargetsOf, olderLogsHistoryHref, type LinkTargetRow } from './linkTargets';

const NOW = new Date(2026, 11, 17, 15, 30); // Thu 17 Dec, 3:30 PM local

function row(id: string, at: Date, over: Partial<LinkTargetRow> = {}): LinkTargetRow {
  return { id, pet_id: 'p1', event_type: 'cough', occurred_at: at.toISOString(), intake_rating: null, food_type: null, ...over };
}

describe('the window: today and the six local days before it', () => {
  it('keeps 00:00 of the seventh day back and drops 23:59 of the eighth', () => {
    const first = new Date(2026, 11, 17 - (LINK_TARGET_DAYS - 1), 0, 0);
    const before = new Date(2026, 11, 17 - LINK_TARGET_DAYS, 23, 59);
    const ids = linkTargetsOf([row('in', first), row('out', before)], NOW).map((t) => t.id);
    expect(ids).toEqual(['in']);
  });

  it('lists only the types that carry the section, newest first', () => {
    const rows = [
      row('dose', new Date(2026, 11, 17, 9), { event_type: 'medication' }),
      row('meal', new Date(2026, 11, 16, 18), { event_type: 'meal', intake_rating: 'refused' }),
      row('cough', new Date(2026, 11, 17, 15)),
      row('other', new Date(2026, 11, 15, 7), { event_type: 'other' }),
      row('weight', new Date(2026, 11, 17, 8), { event_type: 'weight_check' }),
    ];
    expect(linkTargetsOf(rows, NOW).map((t) => t.id)).toEqual(['cough', 'meal', 'other']);
  });

  it('compares instants, not text: a +00:00 spelling at the edge is kept (C-40)', () => {
    const first = new Date(2026, 11, 17 - (LINK_TARGET_DAYS - 1), 0, 0);
    const spelled = first.toISOString().replace('.000Z', '+00:00');
    expect(spelled).not.toEqual(first.toISOString());
    expect(linkTargetsOf([{ ...row('in', first), occurred_at: spelled }], NOW).map((t) => t.id)).toEqual(['in']);
  });
});

describe('the row’s words', () => {
  it('a log today says Today with its time', () => {
    const t = linkTargetOf(row('c', new Date(2026, 11, 17, 15, 12)), NOW);
    expect(t).toMatchObject({ name: 'Cough', title: 'Cough', when: 'Today, 3:12 PM', today: true });
  });

  it('today is the local day: 00:00 today is today, 23:59 yesterday is not (CUL-3247’s pre-pick)', () => {
    expect(linkTargetOf(row('a', new Date(2026, 11, 17, 0, 0)), NOW).today).toBe(true);
    expect(linkTargetOf(row('b', new Date(2026, 11, 16, 23, 59)), NOW).today).toBe(false);
  });

  it('a meal carries its recorded intake word and History’s name', () => {
    const t = linkTargetOf(row('m', new Date(2026, 11, 11, 18, 40), { event_type: 'meal', intake_rating: 'refused' }), NOW);
    expect(t).toMatchObject({ name: 'Meal', title: 'Meal · Refused', when: 'Fri 11 Dec, 6:40 PM' });
  });

  it('a picked-at meal says Picked at, never a preference word', () => {
    const t = linkTargetOf(row('m', new Date(2026, 11, 16, 8), { event_type: 'meal', intake_rating: 'picked' }), NOW);
    expect(t.title).toBe('Meal · Picked at');
    expect(t.title).not.toMatch(/picky|fussy|didn.t like/i);
  });

  it('a treat is called a Treat', () => {
    const t = linkTargetOf(row('m', new Date(2026, 11, 16, 8), { event_type: 'meal', food_type: 'treat' }), NOW);
    expect(t.name).toBe('Treat');
  });
});

describe('Older logs', () => {
  it('opens History on the sheet’s pet, with a fresh nonce', () => {
    expect(olderLogsHistoryHref('p2', 42)).toEqual({ pathname: '/(tabs)/history', params: { pet: 'p2', ts: '42' } });
  });
});
