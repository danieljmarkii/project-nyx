// Whether a row is written well enough to run alone (CUL-2888, split from preflight.ts for
// CUL-3367). The kickoff check prints it and the planner holds a row on it, so the two can
// never disagree. Pure.
//
// What is missing here is dispatch's to write, from the row's own issue: it is never a
// question for the PM, and the go already covers the row once the note is whole.
//
// STATED BLIND SPOTS (C-38):
//   - `Done when` and the verify line are read by their labels (`Done when:`, or a sentence
//     that opens `Done when` and is no placeholder; `Verify with:` or `Verify:`). A note
//     saying the same thing in other words, or whose `Done when` follows a piece with no
//     closing punctuation, reads as unready: the loud direction. A placeholder in words the
//     list does not hold ("Done when the PM sets it") reads as a line: the quiet one.
//   - After is where a wait goes. One written in the note is seen only when a sentence opens
//     with it ("Starts when …", "Waits on …"), and one in the title only in brackets or struck
//     through; any other holds nothing.
//   - Two rows sharing a file with no order between them are not unready: the planner starts
//     one and holds the other until it lands.

import type { PageRow, RowId } from './page.ts';
import type { Gate } from './plan.ts';

export type Unready = { row: RowId; why: string[] };

// `Done when:` as a label, or `Done when merged.` as the house's pages write it (CUL-2926):
// the sentence form must open a sentence (not after a colon, which quotes), so "No Done when
// yet", "add Done when criteria" or "its note says: Done when …" do not count (adversarial
// passes 1 and 2). After either label, a placeholder (`TBD`, `(tbd)`, `?`, `not yet set`) is
// none, and so is an empty one: a note's lines are joined, so the next field's label follows it.
const FILLED = String.raw`[ \t*_"'“‘\`(\[-]*(?![ \t*_"'“‘\`(\[-])(?!(?:yet|tbd|tbc|todo|unknown|none|pending|later|n\/a|not|to be)(?![a-z0-9]))(?!(?:Done when|Verify(?: with)?|Mode|Merge gate|GA gate|Hotspots?|Files?|Forks?|Migration|Repo|Spec|Legal|Team|Why)[*_]*:)[^\s?.…—–)\]]`;
const DONE_WHEN = new RegExp(String.raw`(?:\bdone when:|(?:^|[.;!?][*_)"'”’]*\s+)[*_]*Done when[*_]*(?=\s))` + FILLED, 'i');
const VERIFY = new RegExp(String.raw`\bVerify(?: with)?:` + FILLED, 'i');

// A wait nothing reads: a sentence of the note (or a lens's line or a bullet in it) that opens
// with one, and a title that says it is held.
const WAITS = /(?:^|[.;!?:][*_)"'”’]*\s+|\s[*+-]\s+|\n\s*)[*_]*((?:waits? (?:on|for|until)|starts? (?:only )?(?:when|once|after)|not (?:before|until)|do not start|don['’]t start|on hold|parked until)\b[^.;\n]*)/i;
const HELD = /~~|[(\[][\s*_]*(?:on hold|parked|held|paused|dropped|cut|cancell?ed|blocked|deferred|postponed|waiting)\b/i;

type Note = Pick<PageRow, 'id' | 'note' | 'noteUnread' | 'noteTangled'> & { what?: string };

export function noteGaps(row: Note, gate: Pick<Gate, 'modeGuessed' | 'modeWhy'>): string[] {
  // An unread note is said as that (CUL-3041): the page has one, in a shape no marker reads.
  if (row.noteUnread) return [`its build note was not read: the page names the row at "${row.noteUnread}", which is no note marker (write \`**PR-${row.id}:**\` or \`**PR-${row.id} · title.**\`)`];
  const why: string[] = [];
  if (!DONE_WHEN.test(row.note)) why.push('no `Done when` line in its build note');
  if (row.noteTangled) why.push(`its build note runs into another row's line ("${row.noteTangled}"), so which lines are its own needs a reader`);
  if (!VERIFY.test(row.note)) why.push('no verify line in its build note');
  const wait = WAITS.exec(row.note.replace(/\]\([^)]*\)/g, ']'))?.[1].trim();
  if (wait) why.push(`its build note says "${wait.slice(0, 80)}", and only After holds a row: name there what ends it, or reword it`);
  if (HELD.test(row.what ?? '')) why.push('its title says it is held or dropped: say in After what it waits for, or take it off Done means');
  if (gate.modeGuessed) why.push(`its mode is a guess (${gate.modeWhy}): write \`Mode: BUILD\` or \`Mode: DISCOVERY\``);
  return why;
}
