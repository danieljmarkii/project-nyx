import { AppState } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useAuthStore } from '../store/authStore';
import { claimSignUpName } from '../lib/profile';
import { useClaimSignUpName } from './useClaimSignUpName';

// When the claim runs (CUL-3440). What it does is lib/profile.test.ts's.
jest.mock('../lib/profile', () => ({ claimSignUpName: jest.fn() }));

const mockClaim = claimSignUpName as jest.Mock;
const ADA = { first_name: 'Ada', last_name: 'Okafor' };
const signIn = (id: string) => useAuthStore.setState({ user: { id, user_metadata: ADA } as never });

let foreground: () => Promise<void>;
beforeEach(() => {
  jest.clearAllMocks();
  mockClaim.mockResolvedValue({ status: 'settled' });
  useAuthStore.setState({ user: null, recoveryInProgress: false });
  const listeners = new Set<(s: string) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_e: string, cb: (s: string) => void) => {
    listeners.add(cb);
    return { remove: () => listeners.delete(cb) };
  }) as never);
  foreground = () => act(async () => { listeners.forEach((cb) => cb('active')); });
});
afterEach(() => jest.restoreAllMocks());

it('claims once a session starts, however it started, and stops once settled', async () => {
  renderHook(() => useClaimSignUpName());
  expect(mockClaim).not.toHaveBeenCalled();
  await act(async () => signIn('u1'));
  expect(mockClaim).toHaveBeenCalledWith('u1', ADA);
  await foreground();
  expect(mockClaim).toHaveBeenCalledTimes(1);
});

it('tries again on the next return after a failure or a throw', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockClaim.mockResolvedValueOnce({ status: 'error' }).mockRejectedValueOnce(new Error('offline'));
  renderHook(() => useClaimSignUpName());
  await act(async () => signIn('u1'));
  await foreground();
  await foreground();
  expect(mockClaim).toHaveBeenCalledTimes(3);
  await foreground();
  expect(mockClaim).toHaveBeenCalledTimes(3);
});

it('waits out a password reset, and claims for the next account', async () => {
  useAuthStore.setState({ recoveryInProgress: true });
  renderHook(() => useClaimSignUpName());
  await act(async () => signIn('u1'));
  expect(mockClaim).not.toHaveBeenCalled();
  await act(async () => useAuthStore.setState({ recoveryInProgress: false }));
  expect(mockClaim).toHaveBeenLastCalledWith('u1', ADA);
  await act(async () => signIn('u2'));
  expect(mockClaim).toHaveBeenLastCalledWith('u2', ADA);
});
