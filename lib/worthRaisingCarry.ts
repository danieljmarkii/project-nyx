import type { WorthRaising, WorthRaisingRow } from './getReady';
import { intakeSentenceAt } from './signalCopy';
import { worthRaisingChangesAtMs } from './visitClock';

// What a rebuild may NOT take off the page (CUL-2952). The list is rebuilt whenever the
// owner comes back to it, and a rebuild can fail two ways: it throws, or it answers with a
// read missing (the Signal's cache is a network read; unlocked on a clinic's Wi-Fi it often
// does not answer). Either way the rows that read produced last time are gone from the new
// answer, and committing it would withdraw a warning the owner has already read, for a
// generic line. So those rows are carried, and each says it was read earlier: on the page
// through its source label, and in *Copy as text*, which prints that label.
//
// Carried, never re-judged on the record: a carried row is the sentence as it was built,
// marked instead of drawn as current. ONE exception, and only toward the louder side
// (CUL-2954, adversarial pass 1): the CLOCK. An intake card's softer ask is the floor ask
// once the cat passes 24 hours without a good meal, and that needs no read, only the time.
// So a carried Signal row is re-timed through `intakeSentenceAt`, the predicate Home and the
// build ask, at the rebuild's clock. It can only firm the ask (the function returns the
// sentence unchanged unless the floor is met), so no reassurance comes back this way. And the
// carried findings' own next instant goes into `changesAtMs`, so a page left open still wakes
// for a mark that only a carried row knows.

/** Added to a carried row's source label: "from the Signal, read earlier". */
export const READ_EARLIER = ', read earlier';

/** The rebuild's clock and the RECORD's pet name, for re-timing a carried row (CUL-2954). */
export interface CarryClock {
  petName: string;
  nowMs: number;
}

function carried(row: WorthRaisingRow, clock: CarryClock | undefined): WorthRaisingRow {
  const text = clock && row.finding ? intakeSentenceAt(row.finding, clock.petName, row.text, clock.nowMs) : row.text;
  if (row.fromBefore) return text === row.text ? row : { ...row, text };
  return { ...row, text, id: `before-${row.id}`, sourceLabel: `${row.sourceLabel}${READ_EARLIER}`, fromBefore: true };
}

/** The earliest future instant among `own` and the carried rows' findings (CUL-2954). */
function changesAt(own: number | null | undefined, rows: readonly WorthRaisingRow[], clock: CarryClock | undefined): number | null {
  if (!clock) return own ?? null;
  const fromRows = worthRaisingChangesAtMs(
    rows.flatMap((r) => (r.fromBefore && r.finding ? [r.finding] : [])),
    clock.nowMs,
  );
  const mine = typeof own === 'number' && own > clock.nowMs ? own : null;
  if (mine === null) return fromRows;
  if (fromRows === null) return mine;
  return Math.min(mine, fromRows);
}

/** A rebuild that threw: every row of the last answer stays, each marked as read earlier. */
export function allFromBefore(previous: WorthRaising, clock?: CarryClock): WorthRaising {
  const rows = previous.rows.map((r) => carried(r, clock));
  return { ...previous, rows, changesAtMs: changesAt(previous.changesAtMs, rows, clock) };
}

/**
 * A rebuild that answered: `next`, plus the last answer's SAFETY rows from any read that did
 * not answer this time (the Signal's, the device's eating check), marked as read earlier. A
 * read that answered replaces its rows, with nothing or otherwise: an answer is the record.
 * `previous` must be the last answer for the SAME booking and pet; the caller decides that
 * (C-9).
 *
 * SAFETY ROWS ONLY (adversarial pass 2). The point of carrying is that a warning is never
 * withdrawn over a read error. An optional row can be a sentence that reassures (a falling
 * vomiting pair, a stood-down line), and the build withholds those from a cat that is not
 * eating (`withholdFallingVomit`, B-789): carried, one would come back past that rule, over
 * the very decline that withheld it. An optional row that goes missing is named by the gap
 * line, which is the louder side.
 *
 * Carried rows sit AFTER the new answer's own safety rows and before its optional ones: what
 * the record says now leads, and an earlier sentence never outranks a current one.
 */
export function carryUnanswered(previous: WorthRaising | null, next: WorthRaising, clock?: CarryClock): WorthRaising {
  if (!previous) return next;
  const said = new Set(next.rows.map((r) => r.text));
  const kept = previous.rows.filter(
    (r) =>
      r.isSafety &&
      ((r.source === 'signal' && next.signalUnavailable) || (r.source === 'intake' && next.intakeUnavailable)) &&
      !said.has(r.text),
  );
  if (kept.length === 0) return next;
  const carriedRows = kept.map((r) => carried(r, clock));
  return {
    ...next,
    rows: [...next.rows.filter((r) => r.isSafety), ...carriedRows, ...next.rows.filter((r) => !r.isSafety)],
    changesAtMs: changesAt(next.changesAtMs, carriedRows, clock),
  };
}
