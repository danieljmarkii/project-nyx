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
// LOG IT NOW (CUL-3247): the sheet goes down first, then the address is handed to
// `lib/logItNow.ts` and the app's own log flow opens on the sheet's pet. The hold is made at
// the navigation, never at the tap, so a sheet closed any other way leaves nothing behind.

import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { AddToLogSheet } from '../components/links/AddToLogSheet';
import { SheetPresence } from '../components/motion/RisingSheet';
import { holdLogItNow } from '../lib/logItNow';
import { olderLogsHistoryHref } from '../lib/linkTargets';
import { takePastedLink } from '../lib/pastedLink';

export default function AddLinkRoute() {
  const router = useRouter();
  const [pasted] = useState<string | null>(() => takePastedLink());
  const [open, setOpen] = useState(true);
  const [then, setThen] = useState<
    { kind: 'older'; petId: string } | { kind: 'log'; petId: string; address: string } | null
  >(null);

  const close = useCallback(() => setOpen(false), []);
  const onExited = useCallback(() => {
    // The layer is down before anything it leads to is shown (C-14).
    router.back();
    if (then?.kind === 'older') router.navigate(olderLogsHistoryHref(then.petId));
    if (then?.kind === 'log') {
      holdLogItNow({ petId: then.petId, address: then.address });
      router.push({ pathname: '/log', params: { pet: then.petId } });
    }
  }, [router, then]);

  return (
    <SheetPresence onExited={onExited}>
      {open ? (
        <AddToLogSheet
          pasted={pasted}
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
