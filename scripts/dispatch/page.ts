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
//   - A build note is the text after a bold `**PR-NN:**` (or `**PR-NN to PR-MM:**`, or
//     `**PR-NN** (CUL-NNN …):`) up to the next marker, joined with the lines below it until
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
//     marks the note tangled (`noteTangled`), which the preflight reads as unready. A marker
//     in a fence, an HTML comment, an indented code line, a quote, a heading or a table row
//     opens no list (CUL-2926). A list that is the page's own, straight under a note with no
//     heading between, reads as that note's, as Markdown and a reader take it: its words gate
//     the row, and a `Done when` in it reads as the row's. A Merge gate or GA gate with no closing period
//     can run onto the next line.
//   - "Never at the same time" is read only from bullets under a heading with that name.

export type RowId = string; // '12', '14b', '03 + 04', as the page writes it (minus marks)

export type AfterItem =
  | { kind: 'pr'; row: RowId; text: string }
  | { kind: 'issue-merged'; issue: string; text: string } // `CUL-NNN merged (…)`
  | { kind: 'release'; text: string }
  | { kind: 'ga'; text: string }
  | { kind: 'ruling'; text: string; key: string }
  | { kind: 'pm'; text: string; key: string }
  | { kind: 'partial'; text: string }
  | { kind: 'group'; text: string }
  | { kind: 'satisfied'; text: string } // `PMD-4 ✓ (ruled 9/28)`, `ruled (a) 2026-10-04`
  | { kind: 'unknown'; text: string };

export type PageRow = {
  id: RowId; // '' for a row with no PR number (`—`, `PM`, `parked`)
  cell: string; // the PR cell, plain
  rawLine: string;
  wave: string;
  auto: boolean;
  bundle: boolean;
  shippedTitle?: string; // `✓ <pull-request>title</pull-request>`
  shippedNumber?: number; // `✓ #<n>`
  unreadable?: string; // why the PR cell could not be read
  issues: string[]; // the row's own issue(s), never a parent
  parents: string[];
  what: string;
  after: AfterItem[];
  afterText: string;
  lane: string;
  note: string; // the build note, plain ('' when none)
  noteTangled?: string; // the line that tangles its note with another row's (CUL-2926)
  noteUnread?: string; // a line that names the row in a shape no marker reads, when no note was read (CUL-3041)
  hotspots: string[];
  mergeGate?: string;
  gaGate?: string;
  migration: boolean;
};

export type OrderRule =
  | { kind: 'chain'; rows: RowId[]; text: string } // strictly in order
  | { kind: 'one-at-a-time'; rows: RowId[]; text: string }
  | { kind: 'allowed'; rows: RowId[]; text: string };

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
  boardRaw?: { from: string; to: string }; // anchors of `## Board` .. next `## `
  hasBoard: boolean;
  alias?: string;
  // The `Done means (rows):` line (§ The sort rule 6): the rows on the path, by PR number.
  // Absent means the page has no path, so every row is off it (Unblock kind g).
  doneMeans?: RowId[];
  // The `Ship bar:` line (§ The sort 1b and rule 6): when hardening ends. Absent → Unblock kind g.
  shipBar?: string;
  plain: string; // the page minus its Board, tags stripped: what "covered" reads
};

const TAG = /<(issue|pull-request)\b[^>]*>([\s\S]*?)<\/\1>/g;
export const stripTags = (s: string) => s.replace(TAG, (_m, _k, inner: string) => inner);

const ROW_ID = /\d{2}[a-z]?/;
const PR_TOKEN = /\bPR-(\d{2}[a-z]?)\b/g;

// Linear escapes Markdown punctuation in stored text (`analyze-\\*`); a PR title does not.
export const unescapeMd = (s: string) => s.replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1');

export const normRow = (id: string) => id.trim().toLowerCase();

function cells(line: string): string[] {
  const t = line.trim();
  if (!t.startsWith('|')) return [];
  // A pipe inside a link tag never splits a cell, so blank the tags' inner pipes first.
  return t
    .slice(1, t.endsWith('|') ? -1 : undefined)
    .split('|')
    .map((c) => c.trim());
}

function parsePrCell(rawCell: string): Pick<PageRow, 'id' | 'auto' | 'bundle' | 'shippedTitle' | 'shippedNumber' | 'unreadable'> {
  const tagTitle = /<pull-request\b[^>]*>([\s\S]*?)<\/pull-request>/.exec(rawCell)?.[1];
  const plain = stripTags(rawCell).trim();
  const base = { auto: false, bundle: false };
  if (/^(—|-|PM|parked|)$/i.test(plain) || plain.startsWith('**')) return { ...base, id: '' };
  const m = new RegExp(`^(${ROW_ID.source}(?: \\+ ${ROW_ID.source})?)((?: ⧉)?)((?: auto)?)(?: ✓(?: #(\\d+))?(.*))?$`).exec(plain);
  if (!m) return { ...base, id: '', unreadable: `PR cell unreadable: "${plain}"` };
  const out: ReturnType<typeof parsePrCell> = { id: normRow(m[1]), auto: m[3] === ' auto', bundle: m[2] === ' ⧉' };
  if (m[4]) out.shippedNumber = Number(m[4]);
  else if (plain.includes('✓')) {
    if (tagTitle) out.shippedTitle = unescapeMd(stripTags(tagTitle).trim());
    else if (m[5]?.trim()) out.shippedTitle = m[5].trim();
    else out.unreadable = `PR cell has ✓ with no evidence: "${plain}"`;
  }
  return out;
}

function parseIssues(cell: string): { issues: string[]; parents: string[] } {
  const parents = [...cell.matchAll(/\(of (CUL-\d+)\)/g)].map((m) => m[1]);
  // `CUL-1133 (+ CUL-819, CUL-531)` and `CUL-1217 (CUL-1568)`: a parenthetical that is
  // not `(of …)` annotates the row and is not its issue.
  const own = cell.replace(/\([^)]*\)/g, ' ');
  return { issues: [...own.matchAll(/CUL-\d+/g)].map((m) => m[0]), parents };
}

const RELEASE = /rides the first build after|before the [\w. ]*cut\b|App Review/i;
const GA = /before GA\b|goes live|go-live|live only after/i;

export function classifyAfter(item: string): AfterItem {
  const text = item.trim();
  const pr = /^PR-(\d{2}[a-z]?)( ✓)?(?: \(.*\))?$/.exec(text);
  if (pr) return { kind: 'pr', row: normRow(pr[1]), text };
  if (/✓/.test(text) || /\bruled \([a-z]\) \d{4}-\d{2}-\d{2}/i.test(text)) return { kind: 'satisfied', text };
  const merged = /^(CUL-\d+) merged\b/.exec(text);
  if (merged) return { kind: 'issue-merged', issue: merged[1], text };
  if (RELEASE.test(text)) return { kind: 'release', text };
  if (GA.test(text)) return { kind: 'ga', text };
  if (/'s |\bpt \d+ live\b|\(.*\bcan be\b.*\)/.test(text)) return { kind: 'partial', text };
  if (/^Lane [A-Z]\b|^EN-\d+$|^W\d+ to W\d+/.test(text)) return { kind: 'group', text };
  const key = /\b(PMD-\d+|D\d+|K\d+|E-\d+|CUL-\d+)\b/.exec(text)?.[1];
  if (/\*\*|\byour\b|\byou\b/.test(text) || (key?.startsWith('CUL-') && !/ruled|ruling/.test(text)))
    return { kind: 'pm', text, key: key ?? text };
  if (/\bruled?\b|\bruling\b|\bPMD-\d+|\bD\d+\b|\bsheet\b|\bS1\b|\binterim rule\b|\bnumber\b/.test(text))
    return { kind: 'ruling', text, key: key ?? text };
  return { kind: 'unknown', text };
}

function parseAfter(cell: string): AfterItem[] {
  const t = cell.trim();
  if (t === '' || /^—/.test(t)) return [];
  // Split on top-level `,` and ` · ` only: `PR-11a's corpus format (null scenarios can be
  // written now)` stays one item, and so does `EN-8, EN-9, EN-10` read as one group below.
  const items: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ',' || t.startsWith(' · ', i))) {
      items.push(cur);
      cur = '';
      if (ch !== ',') i += 2;
      continue;
    }
    cur += ch;
  }
  items.push(cur);
  const parsed = items.map((s) => s.trim()).filter(Boolean).map(classifyAfter);
  // `EN-8, EN-9, EN-10` names a group of work, not a PR: one hold, not three.
  if (parsed.length > 1 && parsed.every((p) => p.kind === 'group')) return [{ kind: 'group', text: t }];
  return parsed;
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
      if (line[j + 1] === ':') return { index, len: j + 2 - index, from: m[2], span: j + 2 };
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
// each and tangles each: whose words they are is a reader's call, and no line is dropped.
function titledMarkerOf(line: string): (LeadMarker & { title: string; to?: string; also: string[] }) | undefined {
  const m = TITLED_PR.exec(line);
  if (!m || !m[4].trim()) return undefined;
  const index = m.index + m[0].length - m[1].length;
  const title = m[4].trim();
  const also = [...title.matchAll(/\bPR-(\d{2}[a-z]?)\b/gi)].map((x) => x[1]);
  return { index, len: m[1].length, from: m[2], to: m[3], span: index + m[1].length, title: /[.;:!?]$/.test(title) ? title : `${title}.`, also };
}
// A line that opens by naming one row, heading marks included: where an unread note sits.
const UNREAD_LEAD = /^\s*(?:>\s*)?(?:(?:[*+-]|\d+[.)])\s+)?[#*_`(\[\s]*PR[-\s]?(\d+[a-z]?)\b(?!\s*(?:,|→|->|and\s+PR))/i;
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
      const marked = !!leadMarkerOf(line) || !!titledMarkerOf(line) || /\*\*PR-\d{2}[a-z]?(?: to PR-\d{2}[a-z]?)?:\*\*/.test(line);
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
    const lead = leadMarkerOf(line) ?? titledMarkerOf(line);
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

function parseOrder(plain: string): OrderRule[] {
  const sec = /^#{2,3} Never at the same time\s*$([\s\S]*?)(?=^#{2,3} )/m.exec(plain + '\n## ')?.[1] ?? '';
  const rules: OrderRule[] = [];
  for (const bullet of sec.split('\n').filter((l) => /^\s*[*-] /.test(l))) {
    const text = bullet.replace(/^\s*[*-] /, '').trim();
    if (/Allowed, and named/i.test(text)) {
      rules.push({ kind: 'allowed', rows: tokens(text), text });
      continue;
    }
    // `A → B → C`, `A then B`, `Lane C (A → B), then C, D, one at a time`.
    const segments = text.split(/,?\s+then\s+/);
    const chainOrder: RowId[] = [];
    for (const seg of segments) {
      const toks = tokens(seg, true);
      if (!toks.length) continue;
      if (/one at a time/i.test(seg) && !/→/.test(seg)) rules.push({ kind: 'one-at-a-time', rows: toks, text });
      chainOrder.push(...toks);
    }
    if (segments.length > 1 || /→/.test(text)) rules.push({ kind: 'chain', rows: chainOrder, text });
  }
  return rules;
}

// `PR-14 → 14b → 14c` names 14b without its prefix: after an arrow a bare id counts.
function tokens(text: string, bareAfterArrow = false): RowId[] {
  const re = bareAfterArrow ? /(?:\bPR-|→\s*)(\d{2}[a-z]?)\b/g : PR_TOKEN;
  return [...text.matchAll(re)].map((m) => normRow(m[1]));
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
  for (const rawLine of withoutBoard(rawLines)) {
    const c = cells(rawLine).map((x) => x);
    const p = c.map((x) => stripTags(x).trim());
    if (p.length >= 5 && p[0] === 'PR' && /^Issue/.test(p[1]) && p[2] === 'What it is' && p[3] === 'After' && p[4] === 'Lane') {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    if (!rawLine.trim().startsWith('|')) {
      inTable = false;
      continue;
    }
    if (/^\|\s*-/.test(rawLine.trim())) continue;
    if (/^\*\*.*\*\*$/.test(p[0])) {
      wave = p[0].replace(/\*\*/g, '');
      continue;
    }
    const pr = parsePrCell(c[0]);
    const { issues, parents } = parseIssues(p[1] ?? '');
    rows.push({
      ...pr,
      cell: p[0],
      rawLine,
      wave,
      issues,
      parents,
      what: p[2] ?? '',
      after: parseAfter(p[3] ?? ''),
      afterText: p[3] ?? '',
      lane: p[4] ?? '',
      note: '',
      hotspots: [],
      migration: false,
    });
  }
  const tangled = new Map<RowId, string>();
  const notes = buildNotes(plain, rows.map((r) => r.id).filter(Boolean), tangled);
  for (const r of rows) {
    const ids = r.id.split(' + ').map(normRow);
    const tangle = ids.map((i) => tangled.get(i)).find(Boolean);
    if (tangle) r.noteTangled = tangle;
    const pieces = ids.flatMap((i) => notes.get(i) ?? []);
    r.note = pieces.join(' ');
    // No note read, yet a line outside the table opens by naming the row: the page has a
    // note the parser cannot read. Said as that, never as "no Done when" (CUL-3041).
    if (!r.note.trim() && r.id) {
      const named = plain.split('\n').find((l) => !/^\s*\|/.test(l) && ids.includes(normRow((UNREAD_LEAD.exec(l)?.[1] ?? '').replace(/^(\d)(?!\d)/, '0$1'))));
      if (named) r.noteUnread = named.trim().slice(0, 60);
    }
    r.hotspots = [...new Set([...hotspotsOf(r.note), ...pieces.flatMap(hotspotsOf)])];
    // `Merge gate: none; the reaction gates PR-06` names no gate.
    const gate = /Merge gate:\s*(.*?)(?:\.(?=\s|$)|$)/.exec(r.note)?.[1]?.trim();
    r.mergeGate = gate && !/^(?:none|n\/a|[-—])\s*(?:$|[;,(])/i.test(gate) ? gate : undefined;
    r.gaGate = /GA gate:\s*(.*?)(?:\.(?=\s|$)|$)/.exec(r.note)?.[1]?.trim();
    // A `schema` lane or a note saying `plan-gated: migration` is a migration too: Correct the
    // visit's PR-03 said both and read as no migration, so only its file name held its go (CUL-2995).
    r.migration = /\bmigration\b/i.test(r.what) || /supabase\/migrations\//.test(r.note) || /^Migration\b|\bMigration;|\bMigration,/.test(r.note) || /\bschema\b/i.test(r.lane) || /\bplan-gated:\s*migration\b/i.test(r.note);
  }
  const boardStart = rawLines.find((l) => /^## Board\s*$/.test(l));
  let boardRaw: Page['boardRaw'];
  if (boardStart) {
    const i = rawLines.indexOf(boardStart);
    const next = rawLines.slice(i + 1).find((l) => /^## /.test(l));
    if (next) boardRaw = { from: boardStart, to: next };
  }
  return {
    rows,
    order: parseOrder(plain),
    paths: parsePaths(plain),
    pathLines: plain
      .split('\n')
      .map((l) => /^\*\*(Critical path[^:]*):\*\*\s*(.*)$/.exec(l.trim()))
      .filter((x): x is RegExpExecArray => !!x)
      .map((x) => ({ label: x[1], text: x[2].trim() })),
    boardRaw,
    hasBoard: !!boardStart,
    alias: /^Alias:\s*(.+)$/m.exec(plain)?.[1]?.trim(),
    doneMeans: parseDoneMeans(plain),
    shipBar: parseShipBar(plain),
    plain,
  };
}

// `Done means (rows): 11b, 09, 13a, 41` (bold or not). Each token is a PR number; a
// `PR-` prefix and a combined `03 + 04` are read as the page writes them elsewhere.
export function parseDoneMeans(plain: string): RowId[] | undefined {
  const m = /^\**Done means \(rows\):\**\s*(.*)$/m.exec(plain.split('\n').map((l) => l.trim()).join('\n'));
  if (!m) return undefined;
  return m[1]
    .replace(/\*\*/g, '')
    .split(/[,;·]|\s+and\s+/)
    .flatMap((t) => t.split(' + '))
    .map((t) => /(?:PR-)?(\d{2}[a-z]?)\b/.exec(t.trim())?.[1])
    .filter((x): x is string => !!x)
    .map(normRow);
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
