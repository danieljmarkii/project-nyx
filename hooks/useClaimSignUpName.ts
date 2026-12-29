import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuthStore } from '../store/authStore';
import { claimSignUpName } from '../lib/profile';

// Moves the name typed at sign up into the owner's profile, whichever way she signed in
// (CUL-3440). It used to be the sign up and confirmation screens' job, so a link opened on
// another device, a failed code exchange or one failed write lost the name, and the vet
// report printed her account email instead.
//
// Runs when a session starts, then after a growing wait and on each return to the app until it
// settles: the claim ends once she has added a pet, so a failed write is tried again soon. Keyed on the user id, as useSyncTimezone is. It waits out a
// password reset: removing the parked copy emits USER_UPDATED, and the root listener routes
// every session event to the reset form while one is under way.
const FIRST_RETRY_MS = 5_000;
const LAST_RETRY_MS = 5 * 60_000;

export function useClaimSignUpName() {
  const userId = useAuthStore((s) => s.user?.id);
  const resetting = useAuthStore((s) => s.recoveryInProgress);

  useEffect(() => {
    if (!userId || resetting) return;
    let over = false;
    let running = false;
    let wait = FIRST_RETRY_MS;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const run = async () => {
      if (over || running) return;
      clearTimeout(retry);
      running = true;
      try {
        const result = await claimSignUpName(userId, useAuthStore.getState().user);
        if (result.status !== 'error') over = true;
      } catch (e) {
        console.warn('[profile] sign up name claim failed:', e);
      }
      running = false;
      if (over) return;
      retry = setTimeout(() => void run(), wait);
      wait = Math.min(wait * 2, LAST_RETRY_MS);
    };

    void run();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void run();
    });
    return () => {
      over = true;
      clearTimeout(retry);
      sub.remove();
    };
  }, [userId, resetting]);
}
