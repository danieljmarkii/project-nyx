// Reads a /dispatch plan page (a Linear project description) into rows, order rules,
// critical paths and build notes (CUL-1615). Pure: the raw description comes in as a
// string, exactly as `get_project` returns it, link tags and all.
//
// WHY RAW. Linear stores a reference as `<issue …>CUL-NNN</issue>` or
// `<pull-request …>title</pull-request>`. The inner text is what a reader sees, so every
// parse here runs on the plain text, but a `✓ <pull-request>` in a PR cell keeps the
// title as shipped evidence (its href is a Linear review link, never a GitHub number),
// and anchors for page writes must stay raw. The Board the old prose wrote broke on
// exactly this (`| 12 | </pull-request> |`, 2026-10-05): a regex that split a tag in two.
//
// STATED BLIND SPOTS (C-38):
//   - A run-order table is one whose header is exactly `PR | Issue(s) | What it is | After |
//     Lane` (a trailing `Status` column is tolerated). Any other table is not read.
//   - A build note is the text after a bold `**PR-NN:**` (or `**PR-NN · title.**`, `**PR-NN** ·`,
//     `**PR-NN to PR-MM:**` or `**PR-NN** (CUL-NNN …):`) up to the next marker, joined with the lines below it until
//     a blank line, heading, table row, rule, quote, fence, new bullet or bold `**PR-`
//     (CUL-2913). Inside a list item, a blank line followed by a line indented to the item's
//     content column rejoins that item's note, the deepest item the indent reaches (a tab
//     counts four); a note outside a list rejoins any indented paragraph; an unindented one
//     never rejoins (CUL-2915). A list inside a quote is not read. `**PR-NN** (…):` counts
//     only where it leads a line; its parentheses nest to any depth, and a label that does
//     not close cleanly is read whole when a `):` follows on the line (CUL-2915). A note
//     whose marker line is not a list item takes the list at the left margin that follows
//     its lead, with or without a blank line between, until a paragraph at the margin, a
//     new block or a marker. A list item, or a line continuing a note, that opens by naming
//     a row or issue, or a list item holding another row's marker, keeps the list going and
//     marks the note tangled (`noteTangled`), which holds the row. A marker
//     in a fence, an HTML comment, an indented code line, a quote, a heading or a table row
//     opens no list (CUL-2926). A list that is the page's own, straight under a note with no
//     heading between, reads as that note's, as Markdown and a reader take it: its words gate
//     the row, and a `Done when` in it reads as the row's. A Merge gate or GA gate with no closing period
//     can run onto the next line.
//   - Order rules, After items, the finish line and merge gates are read by rules.ts, in
//     closed forms; what is not in one of them is unread, and holds.

import { isSetAside } from './ready.ts';
import { mergeGateOf, normRow, parseAfter, parseDoneMeans, parseOrder, STOPPED, tokens, unlinked, type AfterItem, type OrderRule, type RowId } from './rules.ts';

export { normRow, parseDoneMeans } from './rules.ts';
export type { AfterItem, OrderRule, RowId } from './rules.ts';

export type PageRow = {
  id: RowId; // '' for a row with no PR number (`—`, `PM`, `parked`)
  cell: string; // the PR cell, plain
  rawLine: string;
  wave: string;
  under?: string[]; // every heading its table stands under, the last line all in bold, and the bold words that open the line straight above it
  auto: boolean;
  bundle: boolean;
  shippedTitle?: string; // `✓ <pull-request>title</pull-request>`, or a link with it
  shippedNumber?: number; // `✓ #<n>`, linked or not
  unreadable?: string; // why the PR cell cannot be trusted; it holds the row
  twice?: true; // another row has its number, so a merge under it could be either's
  issues: string[]; // the row's own issue(s), never a parent
  parents: string[];
  named: string[]; // what its Issue cell names in brackets beside them
  what: string;
  after: AfterItem[];
  afterText: string;
  lane: string;
  note: string; // the build note, plain ('' when none)
  noteTangled?: string; // the line that tangles its note with another row's (CUL-2926)
  noteUnread?: string; // a line that names the row in a shape no marker reads (CUL-3041)
  hotspots: string[];
  mergeGate?: string;
  migration: boolean;
};

export type CriticalPath = {
  label: string;
  text: string; // the line after its label, plain
  steps: RowId[]; // in rank order; a labelled sub-chain is its own path, right after
};

export type Page = {
  rows: PageRow[];
  order: OrderRule[];
  paths: CriticalPath[];
  pathLines: { label: string; text: string }[]; // each critical-path line, whole, for the Board
  alias?: string;
  // The `Done means (rows):` line (§ The sort rule 6): the rows on the path, by PR number.
  // Absent means the page has no path, so every row is off it (Unblock kind g).
  doneMeans?: RowId[];
  doneMeansUnread?: string; // the part of that line no row could be read from
  // The `Ship bar:` line (§ The sort 1b and rule 6): when hardening ends. Absent → Unblock kind g.
  shipBar?: string;
  // The `Ships at (row): 13` line (CUL-3386): the row that ships the project, so the core is what
  // comes before it. Absent, wave.ts reads it from the rows' own titles.
  shipsAt?: RowId[];
  shipsAtUnread?: string;
  // The `Forecast: 8 rows` line: how many rows the PM said yes to (D3, CUL-1858).
  forecast?: number;
  forecastUnread?: string; // a line that opens with the word and gives no number of rows
  plain: string; // the page minus its Board, tags stripped: what "covered" reads
};

const TAG = /<(issue|pull-request)\b[^>]*>([\s\S]*?)<\/\1>/g;
export const stripTags = (s: string) => s.replace(TAG, (_m, _k, inner: string) => inner);

const ROW_ID = /\d{2}[a-z]?/;

// Linear escapes Markdown punctuation in stored text (`analyze-\\*`); a PR title does not.
export const unescapeMd = (s: string) => s.replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1');

function cells(line: string): string[] {
  const t = line.trim();
  if (!t.startsWith('|')) return [];
  // A pipe inside a link tag never splits a cell, so blank the tags' inner pipes first.
  return t
    .slice(1, t.endsWith('|') ? -1 : undefined)
    .split('|')
    .map((c) => c.trim());
}

// Behind a tick, a number may have its repository before it: `✓ owner/repo#7`, as Linear links one.
const PR_CELL = new RegExp(`^(${ROW_ID.source}(?: \\+ ${ROW_ID.source})?)((?: ⧉)?)((?: auto)?)(?: ✓(?: (?:[\\w.-]+/[\\w.-]+)?#(\\d+))?(.*))?$`);
function parsePrCell(rawCell: string): Pick<PageRow, 'id' | 'auto' | 'bundle' | 'shippedTitle' | 'shippedNumber' | 'unreadable'> {
  const tagTitle = /<pull-request\b[^>]*>([\s\S]*?)<\/pull-request>/.exec(rawCell)?.[1];
  const plain = unlinked(stripTags(rawCell)).replace(/\*\*/g, '').trim();
  const base = { auto: false, bundle: false };
  if (/^(—|-|PM|parked|)$/i.test(plain)) return { ...base, id: '' };
  const m = PR_CELL.exec(plain);
  if (!m) return { ...base, id: '', unreadable: `PR cell unreadable: "${plain}"` };
  const out: ReturnType<typeof parsePrCell> = { id: normRow(m[1]), auto: m[3] === ' auto', bundle: m[2] === ' ⧉' };
  if (m[4]) out.shippedNumber = Number(m[4]);
  else if (plain.includes('✓')) {
    if (tagTitle) out.shippedTitle = unescapeMd(stripTags(tagTitle).trim());
    else if (m[5]?.trim()) out.shippedTitle = unescapeMd(m[5].trim());
    else out.unreadable = `PR cell has ✓ with no evidence: "${plain}"`;
  }
  return out;
}

function parseIssues(cell: string): Pick<PageRow, 'issues' | 'parents' | 'named'> {
  // Every id on a page is a link, and its address holds the id again, in brackets of its own: that
  // kept `(of [CUL-1217](…))` from being read as a parent.
  const text = unlinked(cell);
  const ids = (t: string) => t.match(/CUL-\d+/g) ?? [];
  const said = [...text.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim());
  return {
    // What an issue cell says in brackets annotates the row and is not its issue. `CUL-1569 (of
    // CUL-1217)`: what it is part of. `CUL-1217 (CUL-1568)`: which part of it the row is, and only
    // when that id stands alone: `(+ CUL-819)`, `(less CUL-819)` and `(CUL-819 shipped)` are notes.
    issues: ids(text.replace(/\([^)]*\)/g, ' ')),
    parents: said.filter((t) => /^of\b/.test(t)).flatMap(ids),
    named: said.filter((t) => /^CUL-\d+$/.test(t)),
  };
}

// Build notes: `**PR-NN:**`, `**PR-NN to PR-MM:**` or `**PR-NN** (CUL-NNN …):` markers,
// plain text. A note runs past its line (CUL-2913): a line that starts no new block
// continues the note above it, so a kept word on a second line still gates the row. A
// blank line, heading, table row, rule, quote mark, fence, new top-level bullet or a line
// that opens with a bold `**PR-` closes it; a marker on a heading or table-row line is read.
// One exception to the blank line (CUL-2915): a note opened in a list item carries across
// it when the next line is indented, since Markdown reads that as the item's next paragraph.
const NOTE_STOP = /^\s*(?:$|#{1,6}\s|\||>|```|~~~|(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$)|^(?:[*+-]|\d+[.)])\s/;
// A line that opens with a bold `**PR-` (after an optional bullet) starts its own block.
const LINE_LEAD = String.raw`^\s*(?:(?:[*+-]|\d+[.)])\s+)?`;
const BOLD_PR_LEAD = new RegExp(`${LINE_LEAD}\\*\\*PR-\\d`);
const ITEM_LEAD = /^\s*(?:[*+-]|\d+[.)])\s+/;
// A list item at the left margin: the shape of a bulleted note's body (CUL-2926).
const TOP_ITEM = /^(?:[*+-]|\d+[.)])\s/;
// A line that opens by naming a row or an issue, however it is dressed (`* PR-02 —`,
// `_PR-03a:_`, `(PR-2)`, a mistyped `**PR 02:**`, `CUL-12 —`): it may be another row's.
const NAMES_ROW = /^\s*(?:(?:[*+-]|\d+[.)])\s+)?[*_`(\[]*\s*(?:PR|CUL)[-\s]?\d+[a-z]?\b/i;
// A line's indent as a width, a tab counted as four (CommonMark's tab stop).
const indentOf = (line: string) => [.../^\s*/.exec(line)![0]].reduce((w, c) => w + (c === '\t' ? 4 : 1), 0);
// `**PR-NN** (…):` leading a line. The parenthetical is scanned, not matched, so a label
// nested to any depth (`(absorbs CUL-1 (see CUL-2))`) still reads. A label that does not
// close cleanly with `):` but has a `):` later on the line is still a marker: its note is
// the text after the first `):`, then the label's own words, so a stray paren never drops
// a kept word and a note that opens `Migration` still opens with it (adversarial
// passes, CUL-2915). `span` is where the label ends: a `**PR-NN:**` inside it is the
// label's prose, never a marker of its own.
const LEAD_PR = new RegExp(`${LINE_LEAD}(\\*\\*PR-(\\d{2}[a-z]?)\\*\\*\\s*)\\(`);
const MAY_WAIT = new RegExp(String.raw`\b(?:until|unless|hold|wait(?:s|ing)?|before|after|once|when|not|never|needs|depends|starts?|last|second|third|alone|by itself|skip|${STOPPED})\b`, 'i');
type LeadMarker = { index: number; len: number; from: string; span: number; label?: string };
function leadMarkerOf(line: string): LeadMarker | undefined {
  const m = LEAD_PR.exec(line);
  if (!m) return undefined;
  const open = m.index + m[0].length - 1;
  const index = open - m[1].length;
  let level = 0;
  for (let j = open; j < line.length; j++) {
    if (line[j] === '(') level++;
    else if (line[j] === ')') level--;
    if (level === 0) {
      // A clean label is the issue and dropped, unless it may say what the row waits for (ready.ts).
      const said = line.slice(open, j + 1);
      if (line[j + 1] === ':') return { index, len: j + 2 - index, from: m[2], span: j + 2, ...(MAY_WAIT.test(said) ? { label: said } : {}) };
      break;
    }
  }
  const k = line.indexOf('):', open);
  return k >= 0 ? { index, len: k + 2 - index, from: m[2], span: k + 2, label: line.slice(open, k + 1) } : undefined;
}
// `**PR-NN · title.**` (or `—`, `–`, `-`, or a bare title) leading a line: the house writes
// a note's heading this way as often as `**PR-NN:**` (CUL-3041: Visit summary's 17 notes
// all did, and none was read). The title is the note's first words. Only at a line's lead,
// like the parenthesised form; a range (`PR-03 to PR-05`) keeps its colon form.
const TITLED_PR = new RegExp(`${LINE_LEAD}(\\*\\*PR-(\\d{2}[a-z]?)(?:\\s+to\\s+PR-(\\d{2}[a-z]?))?(?![\\w:*])(?!\\s+to\\s+PR-)\\s*[·—–-]?\\s*([^*]*?)\\*\\*:?)`, 'i');
// `also`: every other row the bold lead names (`**PR-03 and PR-04**: …`). The line goes to
// each and tangles each: whose words they are is a reader's call, and no line is dropped. Right
// after the first number a bare one names a row too (`**PR-01/02:**`, `**PR-01, 02 · …**`).
function titledMarkerOf(line: string): (LeadMarker & { title: string; to?: string; also: string[] }) | undefined {
  const m = TITLED_PR.exec(line);
  if (!m || !m[4].trim()) return undefined;
  const index = m.index + m[0].length - m[1].length;
  const title = m[4].trim();
  const bare = /^(?:(?:[/,+&]|and\b)\s*(?:PR-)?\d{2}[a-z]?\b\s*)+/i.exec(title)?.[0].match(/\d{2}[a-z]?/gi) ?? [];
  const also = [...bare, ...[...title.matchAll(/\bPR-(\d{2}[a-z]?)\b/gi)].map((x) => x[1])];
  return { index, len: m[1].length, from: m[2], to: m[3], span: index + m[1].length, title: /[.;:!?]$/.test(title) ? title : `${title}.`, also };
}
// `**PR-NN** · words` and `**PR-NN ·** words`: the bold holds only the number. Links wrote its
// 18 notes so and Clinical voice its four, and none was read (CUL-3367).
const PLAIN_PR = new RegExp(`${LINE_LEAD}(\\*\\*PR-(\\d{2}[a-z]?)(?:\\*\\*\\s*[·—–:-]|\\s*[·—–-]\\s*\\*\\*)\\s*)(?=\\S)`, 'i');
function plainMarkerOf(line: string): LeadMarker | undefined {
  const m = PLAIN_PR.exec(line);
  if (!m) return undefined;
  const index = m.index + m[0].length - m[1].length;
  return { index, len: m[1].length, from: m[2], span: index + m[1].length };
}
const opensNote = (line: string) => !!leadMarkerOf(line) || !!titledMarkerOf(line) || !!plainMarkerOf(line) || /\*\*PR-\d{2}[a-z]?(?: to PR-\d{2}[a-z]?)?:\*\*/.test(line);
const NOTE_FIELD = /\bDone when\b|\bVerify(?: with)?:|\bMerge gates?\b[^.:]*:|\bGA gate:|\bHotspot:|\bMode:|\bForks?:|\bplan-gated\b/i;
// A line that opens by naming one row, heading marks included: where an unread note sits.
const UNREAD_LEAD = /^\s*(?:>\s*)?(?:(?:[*+-]|\d+[.)])\s+)?[#*_`(\[\s]*PR[-\s]?(\d+[a-z]?)(?![a-z0-9])(?!\s*(?:,|→|->|and\s+PR))/i;
// With one of a note's fields beside it, a line may name several (`PR-01 and PR-02: Merge gate:`)
// or name them after the field (`Merge gate on PR-01, 02:`), and a heading or a line of merge
// gates may name them anywhere.
const FIELD_LEAD = /^\s*(?:>\s*)?(?:(?:[*+-]|\d+[.)])\s+)?[*_`(\[\s]*(?:Merge gates? (?:on|for|of) )?(PR[-\s]?\d+[a-z]?(?:[\s*_`]*(?:[,/+&]|and|to)[\s*_`]*(?:PR[-\s]?)?\d+[a-z]?)*)[*_`)\]\s]*[:·—–]/i;
const padded = (id: string) => normRow(id).replace(/^(\d)(?!\d)/, '0$1');
const rowsNamed = (line: string): RowId[] => {
  const lead = /^\s*#|^\W*Merge gates\W*:/i.test(line) ? line.match(/\bPR[-\s]?\d+[a-z]?/gi)?.join() : (FIELD_LEAD.exec(line) ?? UNREAD_LEAD.exec(line))?.[1];
  return (lead?.match(/\d+[a-z]?/gi) ?? []).map(padded);
};
// A gate listed for several rows (`Merge gate on PR-01, 05: …`) that the row's own note says too.
const saysToo = (note: string, line: string) => {
  const gate = /\bMerge gates? (?:on|for|of) [^:]*:\s*(.+?)(?:\.(?:\s|$)|$)/i.exec(line)?.[1];
  return !!gate && note.includes(gate);
};
// In the order section a bold line that names several rows and holds no field is a rule, not a note.
const isRule = (line: string) => !NOTE_FIELD.test(line) && /^\W*PR-\d{2}[a-z]?\**\s*(?:→|->|,|and\b|[^:.·—–]*\bPR-\d)/i.test(line);
// Each row's note as the pieces it was read from, one per source line: a Hotspot is read
// per piece as well as over the whole, so a phrase with no closing period never swallows
// the line joined after it (adversarial pass 2).
function buildNotes(plain: string, order: RowId[], tangled: Map<RowId, string>): Map<RowId, string[]> {
  const notes = new Map<RowId, string[]>();
  // A note that runs into a line naming another row, or a list that holds another row's
  // marker, keeps every line (a kept word is never lost) and is marked: which of its lines
  // are its own is the reader's call, so the preflight reads it unready (adversarial pass 2).
  const tangle = (targets: RowId[], line: string) => {
    for (const t of targets) if (!tangled.has(t)) tangled.set(t, line.trim().slice(0, 60));
  };
  // `**PR-NN:**` anywhere in a line; `**PR-NN** (CUL-NNN …):` only where it leads the line,
  // since mid-note it is prose about another row.
  const marker = /\*\*PR-(\d{2}[a-z]?)(?: to PR-(\d{2}[a-z]?))?:\*\*/g;
  const add = (targets: RowId[], text: string) => {
    if (text) for (const t of targets) notes.set(t, [...(notes.get(t) ?? []), text]);
  };
  let open: RowId[] = [];
  // The list items whose notes are open, outermost first, each with its content column: a
  // paragraph after a blank line belongs to the deepest item its indent reaches.
  let items: { targets: RowId[]; col: number }[] = [];
  let afterBlank = false;
  // A note whose marker line is not a list item, while the bullet list under its lead line
  // may still follow (CUL-2926): the targets that list's items join.
  let listOf: RowId[] = [];
  // A fenced block, an HTML comment or an indented code line is an example: its markers read
  // as before, but none opens a list. A fence closes only on its own character, at least as
  // long, so a fence shown inside a longer one stays inside (adversarial pass 2).
  let fence: { ch: string; len: number } | undefined;
  let inComment = false;
  for (const line of plain.split('\n')) {
    const wasHidden = !!fence || inComment;
    const f = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (f && !fence) fence = { ch: f[1][0], len: f[1].length };
    else if (f && fence && f[1][0] === fence.ch && f[1].length >= fence.len && !f[2].trim()) fence = undefined;
    if (!fence && !f) {
      const at = line.lastIndexOf('<!--');
      if (inComment) inComment = !line.includes('-->');
      else if (at >= 0 && !line.includes('-->', at)) inComment = true;
    }
    const hidden = wasHidden || !!fence || !!f || inComment || line.includes('<!--');
    if (/^\s*$/.test(line)) {
      afterBlank = true;
      open = [];
      continue;
    }
    const bareItem = TOP_ITEM.test(line) && !BOLD_PR_LEAD.test(line) && !/^(?:[*_-]\s*){3,}$/.test(line);
    if (afterBlank) {
      afterBlank = false;
      const width = indentOf(line);
      const at = items.map((e) => e.col <= width).lastIndexOf(true);
      if (at >= 0 && !NOTE_STOP.test(line) && !BOLD_PR_LEAD.test(line)) {
        items = items.slice(0, at + 1);
        open = items[at].targets;
      } else {
        items = [];
        // An unindented paragraph after the list is the page again, not the note.
        if (!bareItem) listOf = [];
      }
    }
    // A top-level bullet under a note's lead line is that note's next item; any other new
    // block ends the list. An item that names a row, or holds another row's marker, tangles
    // the note, and the list runs on: its later items stay the note's.
    let keep: RowId[] = [];
    const listItem = listOf.length > 0 && TOP_ITEM.test(line) && !/^(?:[*_-]\s*){3,}$/.test(line) && !hidden;
    if (listItem) {
      const marked = opensNote(line);
      if (marked || NAMES_ROW.test(line)) tangle(listOf, line);
      if (!marked) {
        const item = ITEM_LEAD.exec(line)!;
        add(listOf, line.slice(item[0].length).trim());
        open = listOf;
        items = [{ targets: listOf, col: indentOf(line) + item[0].trimStart().length }];
        continue;
      }
      keep = listOf;
    }
    if (BOLD_PR_LEAD.test(line) || NOTE_STOP.test(line)) listOf = [];
    const hits: { index: number; len: number; from: string; to?: string; label?: string; title?: string; also?: string[] }[] = [];
    const lead = leadMarkerOf(line) ?? titledMarkerOf(line) ?? plainMarkerOf(line);
    if (lead) hits.push(lead);
    for (const h of line.matchAll(marker))
      if (!lead || h.index! >= lead.span) hits.push({ index: h.index!, len: h[0].length, from: h[1], to: h[2] });
    hits.sort((a, b) => a.index - b.index);
    const head = line.slice(0, hits.length ? hits[0].index : line.length).trim();
    const stop = NOTE_STOP.test(line) || BOLD_PR_LEAD.test(line);
    if (stop) open = [];
    // A new block ends every open item; a nested `**PR-` item keeps its parents (below).
    if (NOTE_STOP.test(line)) items = [];
    if (!stop && head && NAMES_ROW.test(line)) tangle(open, line);
    // A `Mode:` field counts only in a row's own plain note: not in an example (a fence, a
    // comment, a quote) and not on a line that goes to more than one row (adversarial pass 2).
    const example = hidden || /^\s*>/.test(line);
    const unMode = (t: string) => t.replace(/\bMode(?=[*_`]*:)/g, 'Mode (not read)');
    if (!stop) add(open, example || open.length > 1 ? unMode(head) : head);
    hits.forEach((h, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : line.length;
      const text = [h.title, line.slice(h.index + h.len, end).trim()].filter(Boolean).join(' ');
      const from = normRow(h.from);
      const targets = h.to
        ? order.slice(order.indexOf(from), order.indexOf(normRow(h.to)) + 1)
        : [...new Set([from, ...(h.also ?? []).map(normRow)])];
      if (h.also?.length) tangle(targets, line);
      add(targets, example || targets.length > 1 ? unMode(text) : text);
      if (h.label) add(targets, h.label);
      open = targets;
    });
    if (hits.length) {
      const item = ITEM_LEAD.exec(line);
      const col = item ? indentOf(line) + item[0].trimStart().length : -1;
      // A note outside a list rejoins any indented paragraph after a blank line (column 1):
      // it errs toward reading too much, never too little (adversarial pass 2).
      items = item ? [...items.filter((e) => e.col < col), { targets: open, col }] : [{ targets: open, col: 1 }];
      listOf = item || hidden || indentOf(line) >= 4 || /^\s*(?:#{1,6}\s|\||>)/.test(line) ? [] : open;
    }
    if (keep.length) listOf = keep;
    // A heading or table row ends at its own line: nothing below continues it.
    if (/^\s*(?:#{1,6}\s|\|)/.test(line)) {
      open = [];
      items = [];
    }
  }
  return notes;
}

// The files a row's note names as shared. Hotspot: lines name paths in backticks or a
// phrase ("the mock page"); the always-shared files are recognised anywhere in the note.
const ALWAYS_SHARED = [/\bCLAUDE\.md\b/, /\bSTATUS\.md\b/, /generate-signal\/pipeline\.ts/, /\bpipeline\.ts\b/];
export function hotspotsOf(note: string): string[] {
  const out = new Set<string>();
  const line = /Hotspot:\s*([^]*?)(?:\.(?:\s|$)|$)/.exec(note)?.[1];
  if (line) {
    const ticks = [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    for (const t of ticks) out.add(canonFile(t));
    if (!ticks.length) out.add(line.replace(/\(.*?\)/g, '').trim());
    else {
      const phrase = line.replace(/`[^`]+`/g, '').replace(/\(.*?\)/g, '').replace(/[,;]|\band\b/g, ' ').trim();
      if (/^the [a-z' ]+$/i.test(phrase)) out.add(phrase);
    }
  }
  for (const re of ALWAYS_SHARED) {
    const m = re.exec(note);
    if (m) out.add(canonFile(m[0]));
  }
  return [...out];
}

export function canonFile(name: string): string {
  const n = name.trim().replace(/^\.\//, '');
  if (n === 'pipeline.ts' || n === 'generate-signal/pipeline.ts') return 'supabase/functions/generate-signal/pipeline.ts';
  return n;
}

function parsePaths(plain: string): CriticalPath[] {
  const paths: CriticalPath[] = [];
  for (const line of plain.split('\n')) {
    const m = /^\*\*(Critical path[^:]*):\*\*\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    // A labelled sub-chain (`Weight: PR-18a → …`, `; PR-14d → …`) is its own path.
    const parts = m[2].split(/\.\s+(?=[A-Z][\w ]*:)|;\s+/);
    parts.forEach((part, i) => {
      const main = part.replace(/\([^)]*\)/g, ' ');
      const beside = [...part.matchAll(/\(([^)]*)\)/g)].map((x) => x[1]).join(' ');
      const steps = [...tokens(main), ...tokens(beside).filter((t) => !tokens(main).includes(t))];
      // `, with PR-31 → PR-34 beside it` is outside parentheses on some pages: tokens()
      // already reads it in order after the main chain.
      if (steps.length) paths.push({ label: i === 0 ? m[1] : `${m[1]} (${i + 1})`, text: part.trim(), steps });
    });
  }
  return paths;
}

export function parsePage(raw: string): Page {
  const rawLines = raw.split('\n');
  // The Board is dispatch's own output: its table, critical-path reprint and wording are
  // never read back as plan (they would rank and gate rows on a copy of themselves).
  const plain = stripTags(withoutBoard(rawLines).join('\n'));
  const rows: PageRow[] = [];
  let inTable = false;
  let wave = '';
  let under: string[] = []; // what the table stands under, as PageRow says it
  let headings: { level: number; text: string }[] = [];
  let title = ''; // a line all in bold, over whatever stands between it and the next table
  let bold = '';
  for (const rawLine of withoutBoard(rawLines)) {
    const line = stripTags(rawLine).trim();
    const above = [title, bold].filter((x, i, all) => x && all.indexOf(x) === i);
    const h = /^(#{1,6})\s+(.+)$/.exec(line);
    if (h) headings = [...headings.filter((x) => x.level < h[1].length), { level: h[1].length, text: h[2].trim() }];
    if (line) bold = /^\*\*([^*]+)\*\*/.exec(line)?.[1].trim() ?? '';
    title = h || line.startsWith('|') ? '' : (/^\*\*([^*]+)\*\*[\s:.]*$/.exec(line)?.[1].trim() ?? title);
    const c = cells(rawLine).map((x) => x);
    const p = c.map((x) => stripTags(x).trim());
    if (p.length >= 5 && p[0] === 'PR' && /^Issue/.test(p[1]) && p[2] === 'What it is' && p[3] === 'After' && p[4] === 'Lane') {
      inTable = true;
      wave = '';
      under = [...headings.map((x) => x.text), ...above];
      continue;
    }
    if (!inTable) continue;
    if (!rawLine.trim().startsWith('|')) {
      inTable = false;
      continue;
    }
    if (/^\|\s*-/.test(rawLine.trim())) continue;
    // A bold cell is a wave's title, unless it holds a row's number or the line names an issue; so is
    // one with nothing beside it, bold in part (`**Not now** (PM, …)`) or not at all.
    const alone = !!p[0] && p.slice(1).every((x) => /^[\s—–-]*$/.test(x));
    if ((alone || (/^\*\*.*\*\*$/.test(p[0]) && !/\bCUL-\d/.test(p[1] ?? ''))) && !PR_CELL.test(p[0].replace(/\*\*/g, '').trim())) {
      wave = p[0].replace(/\*\*/g, '');
      continue;
    }
    const pr = parsePrCell(c[0]);
    // A title with words in another cell keeps its complaint, and the rows it sets aside still stand under
    // it. Any other such line is a row with no number yet, and ends no title above it.
    if (pr.unreadable && /^\W*[a-z]/i.test(p[0]) && !/\w/.test(p[1] ?? '') && isSetAside(p[0])) wave = p[0].replace(/\*\*/g, '');
    const { issues, parents, named } = parseIssues(p[1] ?? '');
    rows.push({
      ...pr,
      cell: p[0],
      rawLine,
      wave,
      under,
      issues,
      parents,
      named,
      what: p[2] ?? '',
      after: [],
      afterText: p[3] ?? '',
      lane: p[4] ?? '',
      note: '',
      hotspots: [],
      migration: false,
    });
  }
  const tangled = new Map<RowId, string>();
  const order = rows.map((r) => r.id).filter(Boolean);
  const partsOf = (r: PageRow) => r.id.split(' + ').filter(Boolean);
  // One number on two rows: a PR, a launch or a go that names it could mean either.
  for (const r of rows) {
    const twice = partsOf(r).find((x) => rows.filter((o) => partsOf(o).includes(x)).length > 1);
    if (twice) Object.assign(r, { twice: true, unreadable: `the page gives PR-${twice} to more than one row` });
  }
  const parts = new Set(order.flatMap((id) => id.split(' + ').map(normRow)));
  const notes = buildNotes(plain, order, tangled);
  // A line that opens by naming a row, in no shape a marker reads, and holds one of a note's
  // fields (a title: on it, or under it as far as the next note, or the next heading of its own
  // weight or that names a row) is a note nobody read, beside another that was: its gate would be
  // lost (CUL-3367). A title is a heading, or a line alone above a paragraph, which no note takes.
  const lines = plain.split('\n');
  const weight = (l: string) => /^\s*(#{1,6})\s/.exec(l)?.[1].length ?? 7;
  const unreadFields = lines.filter((l, n) => {
    const below = lines[n + 1]?.trim() ? '' : (lines[n + 2] ?? '');
    const alone = /^\W*(?:\*\*PR-[^*]*\*\*:?|PR-[^*.]*)\s*$/i.test(l) && /^[^\s|#>]/.test(below) && !TOP_ITEM.test(below);
    if (/^\s*\|/.test(l) || (opensNote(l) && !alone) || !rowsNamed(l).length) return false;
    const under = alone || weight(l) < 7 ? lines.slice(n + 1) : [];
    const end = under.findIndex((x) => opensNote(x) || (weight(x) < 7 && (weight(x) <= weight(l) || rowsNamed(x).length > 0)));
    return NOTE_FIELD.test([l, ...(end < 0 ? under : under.slice(0, end))].join('\n'));
  });
  for (const r of rows) {
    r.after = parseAfter(r.afterText, parts);
    const ids = r.id.split(' + ').map(normRow);
    const tangle = ids.map((i) => tangled.get(i)).find(Boolean);
    if (tangle) r.noteTangled = tangle;
    const pieces = ids.flatMap((i) => notes.get(i) ?? []);
    r.note = pieces.join(' ');
    // No note read, yet a line outside the table opens by naming the row: the page has a
    // note the parser cannot read. Said as that, never as "no Done when" (CUL-3041).
    if (r.id) {
      const named = unreadFields.find((l) => rowsNamed(l).some((x) => ids.includes(x)) && !saysToo(r.note, l)) ?? (r.note.trim() ? undefined : lines.find((l) => !/^\s*\|/.test(l) && ids.includes(padded(UNREAD_LEAD.exec(l)?.[1] ?? ''))));
      if (named) r.noteUnread = named.trim().slice(0, 60);
    }
    r.hotspots = [...new Set([...hotspotsOf(r.note), ...pieces.flatMap(hotspotsOf)])];
    r.mergeGate = mergeGateOf(r.note);
    // A `schema` lane or a note saying `plan-gated: migration` is a migration too: Correct the
    // visit's PR-03 said both and read as no migration, so only its file name held its go (CUL-2995).
    r.migration = /\bmigration\b/i.test(r.what) || /supabase\/migrations\//.test(r.note) || /^Migration\b|\bMigration;|\bMigration,/.test(r.note) || /\bschema\b/i.test(r.lane) || /\bplan-gated:\s*migration\b/i.test(r.note);
  }
  return {
    rows,
    order: parseOrder(plain, rows, (l) => opensNote(l) && !isRule(l)),
    paths: parsePaths(plain),
    pathLines: plain
      .split('\n')
      .map((l) => /^\*\*(Critical path[^:]*):\*\*\s*(.*)$/.exec(l.trim()))
      .filter((x): x is RegExpExecArray => !!x)
      .map((x) => ({ label: x[1], text: x[2].trim() })),
    alias: /^Alias:\s*(.+)$/m.exec(plain)?.[1]?.trim(),
    ...parseDoneMeans(plain, order),
    shipBar: parseShipBar(plain),
    ...parseShipsAt(plain, order),
    ...parseForecast(plain),
    plain,
  };
}

// The first line that opens with `Forecast` and counts rows, or the last `New forecast` on such a
// line or one of its own; what it says of the next stop ("At 11 the plan returns") is no forecast.
// A new one in words nobody can count is asked for, never passed over for the old one.
const DATED = String.raw`(?:\s*\([^()\n]*\)(?=[*_]*:))?`; // `New forecast (PM, 2027-01-02): 22 rows`
const FORECAST = String.raw`forecast\b${DATED}\W*(?:about\s+)?(\d+)\s+(?:[a-z]+\s+)?rows?\b`;
// A line that opens with `New forecast` is one however it goes on; elsewhere its colon or its number says so.
const NEWER = new RegExp(String.raw`(?:^\W*new forecast\b|\bnew forecast\b(?=${DATED}(?:[*_]*:|\W*(?:about\s+)?\d))).*?(?=\bnew forecast\b|$)`, 'gi');
export function parseForecast(plain: string): Pick<Page, 'forecast' | 'forecastUnread'> {
  const lines = plain.split('\n').filter((l) => /^\W*(?:new )?forecast\b/i.test(l));
  const newer = lines.flatMap((l) => [...l.matchAll(NEWER)].map((m) => m[0])).at(-1);
  const line = newer ?? lines.find((l) => new RegExp(`^\\W*${FORECAST}`, 'i').test(l)) ?? lines.find((l) => /^\W*Forecast\b\W*[^\s\W]/i.test(l));
  if (!line) return {};
  const rows = new RegExp(`^\\W*(?:new )?${FORECAST}`, 'i').exec(line)?.[1];
  return rows ? { forecast: Number(rows) } : { forecastUnread: line.trim().slice(0, 80) };
}

// Read as `Done means (rows):` is, by the same reader: numbers and ranges, and anything else unread.
export function parseShipsAt(plain: string, order: readonly RowId[] = []): Pick<Page, 'shipsAt' | 'shipsAtUnread'> {
  const said = plain.split('\n').filter((l) => /^\W*Ships at \(rows?\)/i.test(l)).map((l) => l.replace(/[*_]/g, '').replace(/^\W*Ships at \(rows?\):?/i, 'Done means (rows):'));
  if (!said.length) return {};
  if (said.every((l) => /^Done means \(rows\):\s*none\W*$/i.test(l))) return { shipsAt: [] }; // no step of its own: its last row ends it
  const { doneMeans, doneMeansUnread } = parseDoneMeans(said.join('\n'), order);
  return { ...(doneMeans?.length ? { shipsAt: doneMeans } : {}), ...(doneMeansUnread ? { shipsAtUnread: doneMeansUnread } : {}) };
}

// `Ship bar: <text>`. A placeholder (`TBD`, `none`, a dash) states no bar: the gate stays off.
export function parseShipBar(plain: string): string | undefined {
  const v = /^\**Ship bar:\**\s*(.+)$/m.exec(plain.split('\n').map((l) => l.trim()).join('\n'))?.[1]?.replace(/\*\*/g, '').trim();
  return v && !/^(tbd|todo|none|n\/a|[-—–.?]+)\.?$/i.test(v) ? v : undefined;
}

function withoutBoard(lines: string[]): string[] {
  const i = lines.findIndex((l) => /^## Board\s*$/.test(l));
  if (i < 0) return lines;
  const j = lines.findIndex((l, k) => k > i && /^## /.test(l));
  return [...lines.slice(0, i), ...(j < 0 ? [] : lines.slice(j))];
}

export function slugOf(alias: string): string {
  return alias.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Step 0: the alias is the page's `Alias:` line, else the name up to `:`, ` — ` or ` · `.
export function aliasOf(name: string, page?: Page): string {
  return page?.alias ?? name.split(/:| — | · /)[0].trim();
}
