// The *Add to which log?* route (Links PR-15, CUL-3224; spec docs/nyx-links-requirements.md
// §3.3, ruling D-V2). A transparent modal with no native transition: the sheet rises over
// whatever opened it (Home today; Share to Culprit, PR-11, next) on the app's own motion.
//
// WHY A ROUTE. Home's offer only navigates here, so Home's write bound
// (`guards/homeWrites.test.ts`) never meets the sheet's one write (Team call, Engineer, on
// CUL-3224), and Share to Culprit opens the same screen by URL.
//
// The address arrives through `lib/pastedLink.ts`, taken once on mount; it never rides in the
// route's params (an address can be the key to a private clip, §6).
//
// SHARE TO CULPRIT (PR-11, CUL-3195): the share extension opens `nyx:///add-link?src=share`,
// with no address in it. The address waits in the App Group (`lib/sharedLink.ts`), bound to
// the sharing account, and is taken once here, after the session decision (a cold open from
// the share sheet must know who is signed in before it judges whose share it is). Until then
// no sheet is raised. A cold open has nothing under this route, so leaving goes to the tabs.
//
// LOG IT NOW (CUL-3247): the sheet goes down first, then the address is handed to
// `lib/logItNow.ts` and the app's own log flow opens on the sheet's pet. The hold is made at
// the navigation, never at the tap, so a sheet closed any other way leaves nothing behind.

import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AddToLogSheet } from '../components/links/AddToLogSheet';
import { SheetPresence } from '../components/motion/RisingSheet';
import { holdLogItNow, LOG_IT_NOW_AFTER_MODAL_MS } from '../lib/logItNow';
import { olderLogsHistoryHref } from '../lib/linkTargets';
import { takePastedLink } from '../lib/pastedLink';
import { takeSharedLink, type SharedLinkTake } from '../lib/sharedLink';
import { useAuthStore } from '../store/authStore';
import { usePetStore } from '../store/petStore';
import { useSnackbarStore } from '../store/snackbarStore';

/** How long a shared link waits for the pet list before the sheet opens anyway. */
export const SHARE_PETS_WAIT_MS = 8000;
/** *Older logs* on a shared link: the link goes nowhere, and the owner is told. */
export const SHARED_LINK_NOT_ADDED = 'The link you shared wasn’t added to a log.';

export default function AddLinkRoute() {
  const router = useRouter();
  const { src, n } = useLocalSearchParams<{ src?: string; n?: string }>();
  const shared = src === 'share';
  const [pasted] = useState<string | null>(() => (shared ? null : takePastedLink()));
  const authLoading = useAuthStore((s) => s.isLoading);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const petsLoaded = usePetStore((s) => s.petsLoaded);
  // Opened cold, nothing is under this route to go back to.
  const [cold] = useState(() => !router.canGoBack());

  // SHARE TO CULPRIT, COLD. The pets load only under the tabs (`usePet` in their layout), so a
  // sheet raised over nothing told a one-pet owner to add a pet (pm-feature-review B1). Once
  // the session decision lands, the tabs go under and the sheet opens again over them; this
  // instance takes nothing.
  const anchoredRef = useRef(false);
  const anchoring = shared && cold;
  useEffect(() => {
    if (!anchoring || authLoading || anchoredRef.current) return;
    anchoredRef.current = true;
    router.replace('/(tabs)');
    router.push({ pathname: '/add-link', params: n ? { src: 'share', n } : { src: 'share' } });
  }, [anchoring, authLoading, router, n]);

  // The pet list must have answered before the sheet judges it, or a one-pet home reads as
  // none. Bounded: a list that never answers (offline) lets the sheet open anyway.
  const [petWaitOver, setPetWaitOver] = useState(false);
  useEffect(() => {
    if (!shared) return undefined;
    const t = setTimeout(() => setPetWaitOver(true), SHARE_PETS_WAIT_MS);
    return () => clearTimeout(t);
  }, [shared]);

  // Taken once per share, in a ref (C-22). Each share carries its own `n` (the extension's
  // nonce), so a second share while this sheet is up re-takes rather than keeping the first
  // clip under the owner's confirm (pm-feature-review B2).
  const takenForRef = useRef<string | null>(null);
  const [take, setTake] = useState<SharedLinkTake | null>(null);
  useEffect(() => {
    if (!shared || anchoring || authLoading || (!petsLoaded && !petWaitOver)) return;
    const key = n ?? '';
    if (takenForRef.current === key) return;
    takenForRef.current = key;
    setTake(takeSharedLink(userId));
  }, [shared, anchoring, authLoading, petsLoaded, petWaitOver, userId, n]);
  const [open, setOpen] = useState(true);
  const [then, setThen] = useState<
    { kind: 'older'; petId: string } | { kind: 'log'; petId: string; address: string } | null
  >(null);

  const close = useCallback(() => setOpen(false), []);
  const onExited = useCallback(() => {
    // The layer is down before anything it leads to is shown (C-14).
    if (cold) router.replace('/(tabs)');
    else router.back();
    if (then?.kind === 'older') {
      router.navigate(olderLogsHistoryHref(then.petId));
      // A shared link was never on the clipboard, so nothing carries it to the log the owner
      // finds there: say so, where they can see it.
      if (shared) useSnackbarStore.getState().show({ message: SHARED_LINK_NOT_ADDED }, { delayMs: LOG_IT_NOW_AFTER_MODAL_MS });
    }
    if (then?.kind === 'log') {
      holdLogItNow({ petId: then.petId, address: then.address });
      router.push({ pathname: '/log', params: { pet: then.petId } });
    }
  }, [router, then, cold, shared]);

  return (
    <SheetPresence onExited={onExited}>
      {open && !anchoring && (!shared || take !== null) ? (
        <AddToLogSheet
          pasted={shared ? (take?.kind === 'link' ? take.address : null) : pasted}
          source={shared ? 'shared' : 'copied'}
          onClose={close}
          onOlderLogs={(petId) => {
            setThen({ kind: 'older', petId });
            setOpen(false);
          }}
          onLogItNow={(petId, address) => {
            setThen({ kind: 'log', petId, address });
            setOpen(false);
          }}
        />
      ) : null}
    </SheetPresence>
  );
}
