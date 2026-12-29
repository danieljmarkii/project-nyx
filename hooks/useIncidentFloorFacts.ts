// The record's floor facts for one incident (Engines v3 PR-27b, CUL-1510): read once on
// open and again whenever the read row moves (`refreshKey`), because the server's re-run
// raises a read when a neighbouring log lands, and the words under it should count that log.
//
// Null until the read answers, and null on a failed read: every line this feeds is additive
// (the watch-for list, "What to tell them"), so an unanswered read draws none of them rather
// than lines built over rows nobody read (C-12's spirit: never an empty record standing in
// for an unanswered one).
import { useEffect, useState } from 'react';
import { loadIncidentFloorFacts, type IncidentFloorFacts } from '../lib/incidentFloorFacts';

/** How often the open record re-reads the phone's rows, so a log synced from another device
 *  or an edit to a neighbouring event reaches the words without a reopen. */
export const FLOOR_FACTS_REFRESH_MS = 5 * 60_000;

export function useIncidentFloorFacts(
  eventId: string,
  petId: string,
  refreshKey: string | null | undefined,
): IncidentFloorFacts | null {
  const [facts, setFacts] = useState<IncidentFloorFacts | null>(null);
  useEffect(() => {
    let live = true;
    void loadIncidentFloorFacts(eventId, petId).then((f) => {
      if (live) setFacts(f);
    });
    return () => {
      live = false;
    };
  }, [eventId, petId, refreshKey]);
  return facts;
}

/** The one minute clock: calls `tick` each minute until the returned stop. For a surface that must
 *  do nothing when the minute changed nothing; one that just draws takes `useMinuteNow`. */
export function onMinute(tick: () => void): () => void {
  const id = setInterval(tick, 60_000);
  return () => clearInterval(id);
}

/** The clock the floor's words resolve against, ticked once a minute while the screen is
 *  up, so a "by 9 PM" clause leaves the list when 9 PM passes rather than when the row
 *  next moves. */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => onMinute(() => setNow(Date.now())), []);
  return now;
}
