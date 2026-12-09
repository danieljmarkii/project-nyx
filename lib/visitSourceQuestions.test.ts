// A question line's source (CUL-3063): the phone reads a visit's questions the way the summary did.

const mockGetAll = jest.fn();
jest.mock('./db', () => ({ getDb: () => ({ getAllAsync: (...a: unknown[]) => mockGetAll(...a) }) }));

import { assembleSourceQuestions, readSourceQuestions } from './visitSourceQuestions';

describe('CUL-3063: a quoted question is found in every list the summary read', () => {
  const list = (...qs: Array<[string, string]>) => JSON.stringify(qs.map(([id, text]) => ({ id, text })));

  it('reads bookings by id ascending, then the visit\'s own list, the first occurrence of an id kept', () => {
    const out = assembleSourceQuestions(
      [
        { id: 'b2', questions: list(['q2', 'Second booking'], ['q1', 'A copy']) },
        { id: 'b1', questions: list(['q1', 'First booking']) },
      ],
      list(['q3', 'The visit\'s own'], ['q2', 'Another copy']),
    );
    expect(out.map((q) => [q.id, q.text])).toEqual([
      ['q1', 'First booking'],
      ['q2', 'Second booking'],
      ['q3', 'The visit\'s own'],
    ]);
  });

  it('a second booking\'s question is found; nothing at all is an empty list', () => {
    expect(assembleSourceQuestions([{ id: 'a', questions: null }, { id: 'b', questions: list(['q9', 'Which ear?']) }], null)
      .map((q) => q.id)).toEqual(['q9']);
    expect(assembleSourceQuestions([], undefined)).toEqual([]);
  });

  it('reads live bookings and the visit on this pet only', async () => {
    mockGetAll.mockReset();
    mockGetAll
      .mockResolvedValueOnce([{ id: 'b2', questions: list(['q2', 'Which ear?']) }])
      .mockResolvedValueOnce([{ questions: list(['q3', 'Diet?']) }]);
    const out = await readSourceQuestions('v1', 'nyx');
    expect(out.map((q) => q.id)).toEqual(['q2', 'q3']);
    const [bookingSql, bookingArgs] = mockGetAll.mock.calls[0];
    expect(bookingSql).toMatch(/vet_appointments[\s\S]*vet_visit_id = \?[\s\S]*pet_id = \?[\s\S]*deleted_at IS NULL/);
    expect(bookingArgs).toEqual(['v1', 'nyx']);
    const [visitSql, visitArgs] = mockGetAll.mock.calls[1];
    expect(visitSql).toMatch(/FROM vet_visits WHERE id = \? AND pet_id = \? AND deleted_at IS NULL/);
    expect(visitArgs).toEqual(['v1', 'nyx']);
  });
});
