// The clock on the one question Record asks the server (CUL-3353). What each answer draws is held
// over the real reads in components/record/RecordScreen.test.tsx.
jest.mock('./db', () => ({
  getWatermark: jest.fn(async (key: string) => (key === 'events' ? '2027-01-01T00:00:00Z' : null)),
  setWatermark: jest.fn(),
  getDb: () => ({ getFirstAsync: async () => null }),
}));
const mockGetSession = jest.fn();
jest.mock('./supabase', () => ({ supabase: { auth: { getSession: () => mockGetSession() } } }));

import { ASK_TIMEOUT_MS, readProfileWeightIs } from './recordWeightReads';

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.useRealTimers());

it('a session that never answers is "not known" once the clock runs out', async () => {
  jest.useFakeTimers();
  mockGetSession.mockReturnValue(new Promise(() => {}));
  const is = readProfileWeightIs('p', 5, 'u');
  await jest.advanceTimersByTimeAsync(ASK_TIMEOUT_MS);
  await expect(is).resolves.toBe('unread');
});

it('a session that throws is "not known"', async () => {
  mockGetSession.mockRejectedValue(new Error('no signal'));
  await expect(readProfileWeightIs('p', 5, 'u')).resolves.toBe('unread');
});
