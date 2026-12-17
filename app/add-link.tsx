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

import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { AddToLogSheet } from '../components/links/AddToLogSheet';
import { SheetPresence } from '../components/motion/RisingSheet';
import { olderLogsHistoryHref } from '../lib/linkTargets';
import { takePastedLink } from '../lib/pastedLink';

export default function AddLinkRoute() {
  const router = useRouter();
  const [pasted] = useState<string | null>(() => takePastedLink());
  const [open, setOpen] = useState(true);
  const [then, setThen] = useState<{ petId: string } | null>(null);

  const close = useCallback(() => setOpen(false), []);
  const onExited = useCallback(() => {
    // The layer is down before anything it leads to is shown (C-14).
    router.back();
    if (then) router.navigate(olderLogsHistoryHref(then.petId));
  }, [router, then]);

  return (
    <SheetPresence onExited={onExited}>
      {open ? (
        <AddToLogSheet
          pasted={pasted}
          onClose={close}
          onOlderLogs={(petId) => {
            setThen({ petId });
            setOpen(false);
          }}
        />
      ) : null}
    </SheetPresence>
  );
}
