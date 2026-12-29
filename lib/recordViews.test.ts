jest.mock('./supabase', () => ({ supabase: {} }));

import { SYMPTOM_TYPES } from '../constants/eventTypes';
import { at, factsOf, fixtureFacts, row, TODAY } from './__fixtures__/recordPage';
import { shiftDay } from './historyDays';
import { symptomViewsIn, recordViewsOf, viewFiltersOf } from './recordViews';

const keys = (rows: Parameters<typeof factsOf>[0], looks: string[] = []) => recordViewsOf(factsOf(rows, TODAY, looks), TODAY).map((v) => v.key);
const n = (type: string, count: number, day: string) => Array.from({ length: count }, (_, i) => row(`${type}-${day}-${i}`, type, at(day, 8 + i)));

describe('§9 criterion 2 — the icon row', () => {
  it('the fixture: earned symptoms in first logged order, then the fixed four', () => {
    expect(recordViewsOf(fixtureFacts(), TODAY).map((v) => [v.key, v.label])).toEqual([
      ['all', 'All'], ['vomit', 'Vomiting'], ['diarrhea', 'Loose stools'], ['cough_sneeze', 'Coughs and sneezes'], ['lethargy', 'Lethargy'],
      ['noticed', 'Noticed'], ['weight', 'Weight'], ['eating', 'Eating'], ['medicine', 'Medicine'],
    ]);
  });

  it.each([
    ['two long ago', n('vomit', 2, '2026-06-01'), false],
    ['three long ago', n('vomit', 3, '2026-06-01'), true],
    ['one on the 14th day back, today counted', n('vomit', 1, shiftDay(TODAY, -13)), true],
    ['one on the 15th', n('vomit', 1, shiftDay(TODAY, -14)), false],
    ['one today', n('vomit', 1, TODAY), true],
    ['one dated tomorrow', n('vomit', 1, shiftDay(TODAY, 1)), false],
    ['three dated tomorrow', n('vomit', 3, shiftDay(TODAY, 1)), false],
  ])('%s', (_, rows, earned) => {
    expect(keys(rows).includes('vomit')).toBe(earned);
  });

  it('a day after today earns nothing even when the read reaches past it', () => {
    const wide = factsOf(n('vomit', 3, shiftDay(TODAY, 1)), shiftDay(TODAY, 2));
    expect(recordViewsOf(wide, TODAY).map((v) => v.key)).toEqual(['all', 'weight']);
  });

  it('never moves when counts do: thirty itches after one vomit leave the vomit first', () => {
    const base = [...n('vomit', 3, '2026-06-01'), ...n('itch', 3, '2026-06-02')];
    expect(keys(base)).toEqual(['all', 'vomit', 'itch', 'weight']);
    const more = Array.from({ length: 30 }, (_, i) => row(`x${i}`, 'itch', at(shiftDay('2026-07-01', i), 9)));
    expect(keys([...more, ...base])).toEqual(['all', 'vomit', 'itch', 'weight']);
  });

  it('orders two spellings of an instant by the instant, not the text (C-40)', () => {
    const early = at('2026-06-01', 8);
    const rows = [
      ...n('vomit', 3, '2026-06-02'), row('v0', 'vomit', early, { occurredAt: new Date(early.getTime() + 500).toISOString() }),
      ...n('itch', 3, '2026-06-02'), row('i0', 'itch', early, { occurredAt: early.toISOString().replace(/\.\d{3}Z$/, '+00:00') }),
    ];
    expect(keys(rows).slice(1, 3)).toEqual(['itch', 'vomit']);
  });

  it('Weight is there with nothing logged at all, as a dashed ring (R-8)', () => {
    const views = recordViewsOf(factsOf([], TODAY), TODAY);
    expect(views.map((v) => v.key)).toEqual(['all', 'weight']);
    expect(views[1].hasEntry).toBe(false);
    expect(recordViewsOf(factsOf(n('weight_check', 1, TODAY), TODAY), TODAY)[1].hasEntry).toBe(true);
  });

  it('Noticed, Eating and Medicine appear at their first entry', () => {
    expect(keys(n('meal', 1, '2026-06-01'), ['2026-06-03'])).toEqual(['all', 'noticed', 'weight', 'eating']);
    expect(keys(n('medication', 1, '2026-06-01'))).toEqual(['all', 'weight', 'medicine']);
  });

  it('Noticed is there when every look came before the first entry, and not for one ahead (CUL-3428)', () => {
    expect(keys(n('meal', 1, '2026-06-01'), ['2026-05-20'])).toEqual(['all', 'noticed', 'weight', 'eating']);
    expect(keys([], ['2026-05-20'])).toEqual(['all', 'noticed', 'weight']);
    expect(keys(n('meal', 1, '2026-06-01'), [shiftDay(TODAY, 1)])).toEqual(['all', 'weight', 'eating']);
  });

  it('coughs and sneezes share a view and earn it together; one kind alone is named alone', () => {
    const both = [...n('cough', 1, '2026-06-01'), ...n('sneeze', 2, '2026-06-02')];
    expect(recordViewsOf(factsOf(both, TODAY), TODAY)[1]).toMatchObject({ key: 'cough_sneeze', types: ['cough', 'sneeze'], label: 'Coughs and sneezes' });
    expect(recordViewsOf(factsOf(n('sneeze', 3, '2026-06-01'), TODAY), TODAY)[1]).toMatchObject({ key: 'cough_sneeze', types: ['sneeze'], label: 'Sneezing' });
  });

  it('every symptom type has a view, so a new one is never invisible (C-11)', () => {
    const rows = [...SYMPTOM_TYPES].flatMap((type) => n(type, 3, '2026-06-01'));
    const shown = recordViewsOf(factsOf(rows, TODAY), TODAY).filter((v) => v.kind === 'symptom').flatMap((v) => v.types);
    expect([...shown].sort()).toEqual([...SYMPTOM_TYPES].sort());
  });
});

it('filters, and the symptoms All names', () => {
  const views = recordViewsOf(fixtureFacts(), TODAY);
  const by = (key: string) => views.find((v) => v.key === key)!;
  expect(viewFiltersOf(by('all'))).toEqual([{ kind: 'all' }]);
  expect(viewFiltersOf(by('noticed'))).toEqual([{ kind: 'noticed' }]);
  expect(viewFiltersOf(by('cough_sneeze'))).toEqual([{ kind: 'type', type: 'cough' }, { kind: 'type', type: 'sneeze' }]);
  // Earned first, in the row's order, then the itch no icon was earned for; sneeze and cough once.
  expect(symptomViewsIn(views).map((v) => v.key)).toEqual(['vomit', 'diarrhea', 'cough_sneeze', 'lethargy', 'itch']);
  expect(symptomViewsIn([views[0]]).flatMap((v) => v.types).sort()).toEqual([...SYMPTOM_TYPES].sort());
});
