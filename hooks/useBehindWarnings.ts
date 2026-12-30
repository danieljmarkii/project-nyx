import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { PopulationRow } from '../lib/historyDays';
import { behindLine, readArriving, shortWarningsOf, type ShortWarning } from '../lib/recordBehind';
import { lastAnsweredSignal, onSignalAnswered, signalThatCounts } from '../lib/signal';

const NONE: readonly string[] = [];

/**
 * The lines Record says while a live warning counts more than `population` holds, from the row the
 * warning strip draws (CUL-3609). None when nothing is short, or before the record has been read.
 */
export function useBehindWarnings(petId: string | null, population: readonly PopulationRow[] | null): readonly string[] {
  const inHand = useSyncExternalStore(onSignalAnswered, () => (petId === null ? undefined : lastAnsweredSignal(petId)));
  // Its warnings count whether or not it is the server's last word: the strip draws them either way.
  const row = useMemo(() => (inHand === undefined ? null : signalThatCounts(inHand)), [inHand]);
  const short = useMemo(() => (population === null ? [] : shortWarningsOf(row, population, Date.now())), [row, population]);
  const [read, setRead] = useState<{ of: readonly ShortWarning[]; arriving: readonly boolean[] } | null>(null);
  useEffect(() => {
    if (petId === null || short.length === 0) return undefined;
    let cancelled = false;
    // Never rejects: a check that failed claims nothing is on its way.
    void readArriving(petId, short).then((arriving) => {
      if (!cancelled) setRead({ of: short, arriving });
    });
    return () => {
      cancelled = true;
    };
  }, [petId, short]);
  return useMemo(
    () => (short.length === 0 ? NONE : [...new Set(short.map((w, i) => behindLine(w, read?.of === short && read.arriving[i] === true)))]),
    [short, read],
  );
}
