import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { PopulationRow } from '../lib/historyDays';
import { behindLine, readArriving, shortWarningsOf } from '../lib/recordBehind';
import { lastAnsweredSignal, onSignalAnswered, signalThatCounts } from '../lib/signal';

export interface BehindWarnings {
  /** A live warning counts more than this phone holds: no absence on the page may deny it. */
  behind: boolean;
  /** What the page says of it, once the phone has said whether the entries can be on their way. */
  lines: readonly string[];
}

const NOT_BEHIND: BehindWarnings = { behind: false, lines: [] };

/**
 * Whether a live warning counts more than `population` holds, from the row the warning strip draws
 * (CUL-3609). Not behind before the record has been read.
 */
export function useBehindWarnings(petId: string | null, population: readonly PopulationRow[] | null): BehindWarnings {
  const inHand = useSyncExternalStore(onSignalAnswered, () => (petId === null ? undefined : lastAnsweredSignal(petId)));
  // Its warnings count whether or not it is the server's last word: the strip draws them either way.
  const row = useMemo(() => (inHand === undefined ? null : signalThatCounts(inHand)), [inHand]);
  const short = useMemo(() => (population === null ? [] : shortWarningsOf(row, population, Date.now())), [row, population]);
  // The record is read again on every sync, and mostly finds the same warnings short. The last answer
  // stands until the next is in, so the line does not change its words and back each time.
  const about = `${petId}|${short.map((w) => [w.noun, w.one, w.builtMs]).join('|')}`;
  const [read, setRead] = useState<{ about: string; arriving: readonly boolean[] } | null>(null);
  useEffect(() => {
    if (petId === null || short.length === 0) return undefined;
    let cancelled = false;
    // Never rejects: a check that failed claims nothing is on its way.
    void readArriving(petId, short).then((arriving) => {
      if (!cancelled) setRead({ about, arriving });
    });
    return () => {
      cancelled = true;
    };
  }, [petId, short, about]);
  const arriving = read?.about === about ? read.arriving : null;
  return useMemo(() => {
    if (short.length === 0) return NOT_BEHIND;
    return { behind: true, lines: arriving === null ? [] : [...new Set(short.map((w, i) => behindLine(w, arriving[i] === true)))] };
  }, [short, arriving]);
}
