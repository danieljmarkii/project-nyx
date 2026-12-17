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
import { holdLogItNow } from '../lib/logItNow';
import { olderLogsHistoryHref } from '../lib/linkTargets';
import { takePastedLink } from '../lib/pastedLink';
import { takeSharedLink, type SharedLinkTake } from '../lib/sharedLink';
import { useAuthStore } from '../store/authStore';

export default function AddLinkRoute() {
  const router = useRouter();
  const { src } = useLocalSearchParams<{ src?: string }>();
  const shared = src === 'share';
  const [pasted] = useState<string | null>(() => (shared ? null : takePastedLink()));
  // Share to Culprit: taken once, in a ref (C-22), when the session decision has landed.
  const authLoading = useAuthStore((s) => s.isLoading);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const takenRef = useRef(false);
  const [take, setTake] = useState<SharedLinkTake | null>(null);
  useEffect(() => {
    if (!shared || authLoading || takenRef.current) return;
    takenRef.current = true;
    setTake(takeSharedLink(userId));
  }, [shared, authLoading, userId]);
  // Opened cold by the share sheet, nothing is under this route to go back to.
  const [cold] = useState(() => !router.canGoBack());
  const [open, setOpen] = useState(true);
  const [then, setThen] = useState<
    { kind: 'older'; petId: string } | { kind: 'log'; petId: string; address: string } | null
  >(null);

  const close = useCallback(() => setOpen(false), []);
  const onExited = useCallback(() => {
    // The layer is down before anything it leads to is shown (C-14).
    if (cold) router.replace('/(tabs)');
    else router.back();
    if (then?.kind === 'older') router.navigate(olderLogsHistoryHref(then.petId));
    if (then?.kind === 'log') {
      holdLogItNow({ petId: then.petId, address: then.address });
      router.push({ pathname: '/log', params: { pet: then.petId } });
    }
  }, [router, then, cold]);

  return (
    <SheetPresence onExited={onExited}>
      {open && (!shared || take !== null) ? (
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
