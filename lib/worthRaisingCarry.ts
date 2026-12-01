import type { WorthRaising, WorthRaisingRow } from './getReady';

// What a rebuild may NOT take off the page (CUL-2952). The list is rebuilt whenever the
// owner comes back to it, and a rebuild can fail two ways: it throws, or it answers with a
// read missing (the Signal's cache is a network read; unlocked on a clinic's Wi-Fi it often
// does not answer). Either way the rows that read produced last time are gone from the new
// answer, and committing it would withdraw a warning the owner has already read, for a
// generic line. So those rows are carried, and each says it was read earlier: on the page
// through its source label, and in *Copy as text*, which prints that label.
//
// Carried, never re-judged: a carried row is the sentence as it was built. It is not
// re-timed against the clock, which is why it is marked instead of drawn as current.

/** Added to a carried row's source label: "from the Signal, read earlier". */
export const READ_EARLIER = ', read earlier';

function carried(row: WorthRaisingRow): WorthRaisingRow {
  if (row.fromBefore) return row;
  return { ...row, id: `before-${row.id}`, sourceLabel: `${row.sourceLabel}${READ_EARLIER}`, fromBefore: true };
}

/** A rebuild that threw: every row of the last answer stays, each marked as read earlier. */
export function allFromBefore(previous: WorthRaising): WorthRaising {
  return { ...previous, rows: previous.rows.map(carried) };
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
export function carryUnanswered(previous: WorthRaising | null, next: WorthRaising): WorthRaising {
  if (!previous) return next;
  const said = new Set(next.rows.map((r) => r.text));
  const kept = previous.rows.filter(
    (r) =>
      r.isSafety &&
      ((r.source === 'signal' && next.signalUnavailable) || (r.source === 'intake' && next.intakeUnavailable)) &&
      !said.has(r.text),
  );
  if (kept.length === 0) return next;
  return {
    ...next,
    rows: [...next.rows.filter((r) => r.isSafety), ...kept.map(carried), ...next.rows.filter((r) => !r.isSafety)],
  };
}
