import { useEffect } from 'react';
import { router } from 'expo-router';
import { supabase } from '../lib/supabase';
import { usePetStore, loadPersistedActivePetId } from '../store/petStore';
import { useAuthStore } from '../store/authStore';
import { decideOnboarding } from '../lib/onboarding';
import { currentSignOutEpoch } from '../lib/signOutEpoch';
import { showOwedProfileWeights } from '../lib/weight';

export function usePet() {
  const { user } = useAuthStore();
  const { pets, activePet, isOnboarded, setPets, setOnboarded, markPetsLoaded } = usePetStore();

  useEffect(() => {
    if (!user) return;
    const userId = user.id;
    let cancelled = false;
    // The sign-out epoch this effect runs under, read once: a retry timer that fires after a
    // sign-out began must not capture the new epoch (adversarial pass 2, CUL-2542).
    const effectEpoch = currentSignOutEpoch();

    // Decide onboarding from the DURABLE flag (user_profiles.onboarding_completed_at,
    // migration 027) instead of inferring it from "has >=1 pet" (B-251 PR 4 / §6,
    // D12). The old inference silently treated a mid-flow quit as complete; the
    // flag distinguishes a genuinely-new account from one that finished the flow.
    // The §6 decision itself lives in the pure, unit-tested decideOnboarding seam
    // (lib/onboarding.test.ts); this hook owns only the reads and the cold-start
    // retry/error plumbing around it.
    //
    // Both reads run together. Active pets are still loaded (multi-pet spec §2) and
    // the device-local selection restored; the flag + active-pet count drive the
    // gate, with the §6 legacy rule folded into decideOnboarding (null flag + a
    // pet = a pre-flag account, treated complete — never re-onboarded).
    //
    // The retry/onboarding guard mirrors the previous hook: never onboard on a read
    // error, and retry once to absorb the cold-start token-attach race (RLS returns
    // empty-with-no-error before the token is attached) before trusting an
    // empty-and-uncompleted result — a false onboarding bounce risks a duplicate pet.
    async function loadArchivedPetIds(): Promise<void> {
      // Fenced on the sign-out epoch, not only `cancelled`: the wipe resets the pet store
      // and only later clears the session, so `cancelled` stays false through it, and a
      // read answering in that gap would put this account's ids into the next one's store
      // (the add is a union, so they would stay). rls-privacy-reviewer, CUL-2542.
      if (currentSignOutEpoch() !== effectEpoch) return;
      try {
        const { data, error } = await supabase
          .from('pets')
          .select('id')
          .eq('user_id', userId)
          .eq('is_active', false);
        if (cancelled || currentSignOutEpoch() !== effectEpoch) return;
        if (error) {
          console.warn('[usePet] archived pet ids fetch failed:', error.message);
          return;
        }
        const ids = ((data ?? []) as { id: string }[]).map((p) => p.id);
        usePetStore.getState().addArchivedPetIds(ids);
      } catch (e) {
        console.warn('[usePet] archived pet ids fetch threw:', e);
      }
    }

    async function loadState(attempt: number): Promise<void> {
      const persistedId = await loadPersistedActivePetId();

      // A genuine THROW (not a resolved {data, error}) — e.g. a network-layer
      // failure on a zero-connectivity cold start — would otherwise reject
      // loadState unhandled and skip the retry/never-bounce machinery below.
      // Catch it here and fold it into the same blocking-error path: retry once,
      // else leave state as-is. Never onboard on a throw (a false bounce risks a
      // duplicate pet) — the no-silent-failure rule for API calls.
      const reads = await Promise.all([
        supabase
          .from('user_profiles')
          .select('onboarding_completed_at')
          .eq('id', userId)
          .maybeSingle(),
        supabase
          .from('pets')
          .select('*')
          .eq('user_id', userId)
          .eq('is_active', true)
          .order('created_at', { ascending: true }),
      ]).catch((e: unknown) => {
        console.warn('[usePet] state fetch threw:', e);
        return null;
      });
      if (cancelled) return;

      if (!reads) {
        if (attempt === 0) {
          setTimeout(() => {
            if (!cancelled) loadState(1);
          }, 600);
        }
        return;
      }

      // CUL-2542: the account's archived pet ids, for the widget capture inbox only (a
      // capture for a pet archived before the app took it in is still the owner's). Off the
      // gate's critical path on purpose: a failure here leaves the list as it was and never
      // blocks or bounces the launch; the inbox then treats that pet as unknown, as before.
      void loadArchivedPetIds();

      const [profileRes, petsRes] = reads;
      const { data: profile, error: profileError } = profileRes;
      const { data: petData, error: petsError } = petsRes;

      // Hydrate the store with whatever active pets we read (multi-pet §2),
      // independent of the gate decision, so per-pet surfaces populate as soon as
      // the rows are visible.
      if (petData && petData.length > 0) {
        setPets(petData, persistedId);
        // CUL-3379: a weigh-in's profile weight the server has not been told yet.
        void showOwedProfileWeights();
      }

      const petCount = petData?.length ?? 0;

      // The durable flag only decides the gate when there are ZERO pets — with a
      // pet, petCount > 0 makes the account onboarded regardless of the flag (§6
      // legacy/completed rule). So a profile-read error only BLOCKS the decision in
      // the petless case; a pets-read error always blocks it (we can't trust an
      // empty list we failed to read). Never decide the gate from a blocking read
      // error — retry once, then leave state as-is so a later auth refresh / screen
      // focus re-fetch recovers, rather than false-onboarding (which risks a
      // duplicate pet).
      const blockingError = petsError || (petCount === 0 && profileError);
      if (blockingError) {
        if (attempt === 0) {
          if (petsError) console.warn('[usePet] pets fetch failed, retrying:', petsError.message);
          if (profileError) console.warn('[usePet] profile fetch failed, retrying:', profileError.message);
          setTimeout(() => {
            if (!cancelled) loadState(1);
          }, 600);
          return;
        }
        if (petsError) console.warn('[usePet] pets fetch failed after retry:', petsError.message);
        if (profileError) console.warn('[usePet] profile fetch failed after retry:', profileError.message);
        return;
      }

      // Reads sufficient to decide. The durable flag + active-pet count drive §6.
      const decision = decideOnboarding({
        onboardingCompletedAt: profile?.onboarding_completed_at ?? null,
        petCount,
      });

      if (decision.onboarded) {
        // CUL-1336: the pet list has answered, including an onboarded account whose
        // every pet is archived — which `setPets` above is deliberately never handed, so
        // without this a screen keyed on the list could not tell that account from a
        // cold start. Safe on the first pass: a readable completion flag means the token
        // was attached, so the empty pets read is not the token race.
        markPetsLoaded();
        setOnboarded(true);
        return;
      }

      // Not onboarded (no pet, no completion flag). Absorb the cold-start
      // token-attach race — a first read can succeed with zero rows before the
      // token is attached — by retrying once before trusting the empty result.
      if (attempt === 0) {
        setTimeout(() => {
          if (!cancelled) loadState(1);
        }, 600);
        return;
      }

      // Second clean pass: the empty list is an answer now (CUL-1336).
      markPetsLoaded();

      // Second clean pass still says "not onboarded". If the store already holds a
      // pet — onboarding/add-pet created one while this retry was in flight and the
      // row isn't visible to this read yet — trust the store and don't bounce:
      // re-onboarding an owner who just created a pet risks a duplicate pet.
      // (Adversarial-review find, multi-pet PR 2.)
      if (usePetStore.getState().pets.length > 0) return;

      // Genuinely a new, petless account that never completed onboarding. Enter
      // at the disclaimer acknowledgment (B-270), not pet-type: a mid-flow quit
      // that never acknowledged must pass the acceptance point on resume. An
      // account that already acknowledged just re-taps — the write maps a PK
      // conflict to already-recorded, and the first acceptance stands.
      setOnboarded(false);
      router.replace('/onboarding/disclaimer');
    }

    loadState(0);
    return () => {
      cancelled = true;
    };
  }, [user]);

  return { pets, activePet, isOnboarded };
}
