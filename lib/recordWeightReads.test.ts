// The clock on the one question Record asks the server (CUL-3353, CUL-3452). What each answer draws is held
// over the real reads in components/record/RecordScreen.test.tsx.
jest.mock('./db', () => ({
  getWatermark: jest.fn(async () => '2027-01-01T00:00:00Z'),
  getDb: () => ({ getFirstAsync: async () => null }),
}));
const mockGetSession = jest.fn();
jest.mock('./supabase', () => ({ supabase: { auth: { getSession: () => mockGetSession() } } }));

import { ASK_TIMEOUT_MS, readWeighInsHere } from './recordWeightReads';

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.useRealTimers());

it('a session that never answers is given up on once the clock runs out', async () => {
  jest.useFakeTimers();
  mockGetSession.mockReturnValue(new Promise(() => {}));
  const is = readWeighInsHere('p', null, 'u');
  await jest.advanceTimersByTimeAsync(ASK_TIMEOUT_MS);
  await expect(is).resolves.toBe('none');
});

it('a session that throws leaves what this phone has read', async () => {
  mockGetSession.mockRejectedValue(new Error('no signal'));
  await expect(readWeighInsHere('p', null, 'u')).resolves.toBe('none');
});

it('with a weight on the profile the server is not asked at all', async () => {
  mockGetSession.mockClear();
  await expect(readWeighInsHere('p', 5, 'u')).resolves.toBe('none');
  expect(mockGetSession).not.toHaveBeenCalled();
});
