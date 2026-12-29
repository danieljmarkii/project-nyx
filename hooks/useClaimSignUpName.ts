import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuthStore } from '../store/authStore';
import { claimSignUpName } from '../lib/profile';

// Moves the name typed at sign up into the owner's profile, whichever way she signed in
// (CUL-3440). It used to be the sign up and confirmation screens' job, so a link opened on
// another device, a failed code exchange or one failed write lost the name, and the vet
// report printed her account email instead.
//
// Runs when a session starts and on each return to the app until it settles, so a write that
// failed offline is tried again. Keyed on the user id, as useSyncTimezone is. It waits out a
// password reset: removing the parked copy emits USER_UPDATED, and the root listener routes
// every session event to the reset form while one is under way.
export function useClaimSignUpName() {
  const userId = useAuthStore((s) => s.user?.id);
  const resetting = useAuthStore((s) => s.recoveryInProgress);

  useEffect(() => {
    if (!userId || resetting) return;
    let over = false;
    let running = false;

    const run = async () => {
      if (over || running) return;
      running = true;
      try {
        const result = await claimSignUpName(userId, useAuthStore.getState().user?.user_metadata);
        if (result.status !== 'error') over = true;
      } catch (e) {
        console.warn('[profile] sign up name claim failed:', e);
      }
      running = false;
    };

    void run();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void run();
    });
    return () => {
      over = true;
      sub.remove();
    };
  }, [userId, resetting]);
}
