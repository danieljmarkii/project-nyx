// What a plan page says about order, waiting and the finish line, read in CLOSED FORMS
// (CUL-3367). Pure, on the page's text with its link tags already out.
//
// WHY CLOSED. The page is written for a reader, and the first reader here guessed: a sentence
// that also gave leave read as leave, "PR-04 before PR-02" was dropped or turned round, a
// second condition behind a ✓ was freed with the first, "all but 07" put 07 on the path. Each
// one started a row the page held. So each field below reads a few exact forms and calls
// anything else unread, and what is unread HOLDS: a rule the whole page, an After item or a
// merge gate its row, a finish line every new start. The dispatcher rewrites the words once, in
// the form, with the same meaning (dispatch.md step 8), and the row goes.
//
// NEVER AT THE SAME TIME, from its heading or bold line to the next heading of its weight, field,
// table or build note, one rule a line or a sentence:
//   PR-01 → PR-02 → PR-03                     in this order (`, strictly in order` may follow)
//   PR-08, PR-12 and CUL-1390, one at a time  another page's work by its issue id only
//   PR-05, PR-06: both edit `a.ts`            a list with its reason: one at a time too
//   No more than two of this project's rows at once
// A label may lead (`Migrations: `) and a reason may follow in brackets or after a colon; one
// that names any row or issue outside the rule makes it unread, and so does one that restricts
// (`only`, `unless`, `after the cut`), or gives rows that run one at a time an order.
// A line that opens **Allowed, and named** and goes on is leave, and the only one. One that also
// says who waits, when, or who keeps off is unread: that would be dropped with the leave.
//
// AFTER, items between `,` `;` and ` · `: `PR-07`, `07`, `CUL-9 merged`, one thing and a ✓,
// `ruled (a) 2026-10-04`. A question, an action or a gate in other words holds as what it is.
// DONE MEANS (ROWS): row numbers and ranges. MERGE GATE: every one in the note; `none` drops
// only itself.

export type RowId = string; // '12', '14b', '03 + 04', as the page writes it (minus marks)
export const normRow = (id: string) => id.trim().toLowerCase();

export type AfterItem =
  | { kind: 'pr'; row: RowId; text: string }
  | { kind: 'issue-merged'; issue: string; text: string } // `CUL-NNN merged`
  | { kind: 'release'; text: string }
  | { kind: 'ga'; text: string }
  | { kind: 'ruling'; text: string; key: string }
  | { kind: 'pm'; text: string; key: string }
  | { kind: 'partial'; text: string }
  | { kind: 'group'; text: string }
  | { kind: 'satisfied'; text: string } // `PMD-4 ✓ (ruled 9/28)`, `ruled (a) 2026-10-04`
  | { kind: 'unknown'; text: string };

export type OrderRule =
  | { kind: 'chain'; rows: RowId[]; text: string } // strictly in order
  // `issues`: work of other pages the rule names by id. In flight, it holds these rows too.
  | { kind: 'one-at-a-time'; rows: RowId[]; issues: string[]; text: string }
  | { kind: 'at-most'; rows: RowId[]; most: number; text: string } // of the page's rows at once
  | { kind: 'allowed'; rows: RowId[]; text: string }
  | { kind: 'unread'; text: string }; // holds every row that has not started

type Rows = readonly { id: RowId; issues: string[] }[];

// A cell's words without its links' addresses: the house links every issue id, and a slug can
// hold any word (`…/rule-the-second-clinical-ruling-sheet`).
export const unlinked = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
const unbold = (s: string) => unlinked(s).replace(/\*\*|__/g, '');

const ROW = String.raw`\d{2}[a-z]?`;
const one = (re: string) => new RegExp(`^(?:${re})$`, 'i');

// The same text with everything inside brackets and code marks blanked, so a position found in
// it is outside both.
function topLevel(s: string): string {
  let depth = 0;
  let code = false;
  let out = '';
  for (const ch of s.split('')) {
    if (ch === '`') code = !code;
    else if (!code && ch === '(') depth++;
    out += code || depth || ch === '`' ? '\u0000' : ch;
    if (!code && ch === ')') depth = Math.max(0, depth - 1);
  }
  return out;
}
function splitTop(s: string, at: RegExp): string[] {
  const top = topLevel(s);
  const out: string[] = [];
  let from = 0;
  for (const m of top.matchAll(at)) {
    out.push(s.slice(from, m.index));
    from = m.index! + m[0].length;
  }
  return [...out, s.slice(from)].map((x) => x.trim()).filter(Boolean);
}

// ---- never at the same time --------------------------------------------------------------

const HEADING = /^\s*(#{1,6})\s+(.*)$/;
// Its title in any dress (`### Never run at the same time`, `> *Never at the same time:*`), with a
// bracket that names no work (`(files)`).
const SECTION = /^(?:[^\w|]|_|\d+[.)]\s)*Never (?:\w+ ){0,3}at the same time\b(?:\s*\((?:(?!PR|CUL)[^()])*\))?[\s:*_`]*(.*)$/i;
const ALLOWED = /^\s*(?:(?:[*+-]|\d+[.)])\s+)?Allowed, and named\b\W*\w/i;
const BULLET = /^\s*(?:[*+-]|\d+[.)])\s+/;
// What ends the section besides a heading: a table row, a line across the page, the page's own
// fields, and a build note after a blank line. Anything else under it is a rule, read or unread.
const ENDS = /^\s*(?:\||(?:[-*_]\s*){3,}$|(?:Done means|Ship bar|Forecast|Alias|Critical path|Lanes|Reading the table|Written)\b)/i;

const ARROW = /\s*(?:→|->)\s*/;
const COUNTS = ['one', 'two', 'three', 'four', 'five'];
const AT_MOST = /^no more than (one|two|three|four|five|\d+) of (?:(this project['’]s rows|these rows|the rows)|(.+?))(?: (?:run|may run|are open|open))? at once/i;
// A reason is words about why, a label words about what. One that says who else must keep off, or
// when the rule counts, is a rule of its own; so is an order, where the rule only keeps apart.
const RESTRICTS = /^[(:]?\s*(?:after|before|from|till)\s|\b(?:never|not|no (?:other|longer)|only|except|but|unless|until|or|if|once|when|alone|any other|nothing else|wait(?:s|ing)?|allowed|lifted)\b/i;
const ORDERS = /\b(?:first|last|before|after|then)\b(?!-)/i;
// Inside a line of leave: an order, a wait, a ban. `At once` is no wait, `not a file` no ban.
const WAITS_TOO = new RegExp(
  [
    ARROW.source,
    ORDERS.source,
    String.raw`(?<!\bat )\bonce\b`,
    String.raw`\b(?:until|unless|if|when|while|as soon as|only|except|never|no more|no other|alone|one at a time|wait(?:s|ing)?|(?:follows?|needs?) PR-)\b`,
    String.raw`(?:\b(?:can)?not|n['’]t)\b(?! (?:a|the|share|touch|edit)\b)`,
  ].join('|'),
  'i',
);
const uncoded = (s: string) => s.replace(/`[^`]*`/g, '');

function linesOf(plain: string, opensNote: (line: string) => boolean): string[] {
  const out: string[] = [];
  let level = 0; // the section's heading level, 7 under its bold line, 0 outside it
  let afterBlank = false;
  for (const raw of plain.split('\n')) {
    const line = unbold(raw);
    const head = HEADING.exec(line);
    const opens = SECTION.exec(head ? head[2].replace(/^\D*?(?=\bnever\b)/i, '') : line);
    if (opens) {
      level = head ? head[1].length : 7;
      if (head ? /\d/.test(opens[1]) : opens[1].trim()) out.push(opens[1]);
    } else if (head) {
      // A heading inside the section labels what is under it.
      if (head[1].length <= level) level = 0;
      else if (level && /\d|^\W*Allowed\b/i.test(head[2])) out.push(head[2]);
    } else if (level && (ENDS.test(line) || (afterBlank && opensNote(raw)))) level = 0;
    else if (level && line.trim()) out.push(line);
    afterBlank = !line.trim();
  }
  return out;
}

export function parseOrder(plain: string, rows: Rows, opensNote: (line: string) => boolean = () => false): OrderRule[] {
  return linesOf(plain, opensNote).flatMap((line): OrderRule[] => {
    const text = line.replace(BULLET, '').trim();
    if (ALLOWED.test(line)) return WAITS_TOO.test(uncoded(text)) ? [{ kind: 'unread', text }] : [{ kind: 'allowed', rows: tokens(text), text }];
    const rules = splitTop(text, /;|\.(?=\s|$)/g).map((x) => readRule(x, rows));
    const unread = rules.filter((r) => r.kind === 'unread').map((r) => r.text);
    return [...rules.filter((r) => r.kind !== 'unread'), ...(unread.length ? [{ kind: 'unread' as const, text: unread.join('. ') }] : [])];
  });
}

export const tokens = (text: string): RowId[] => [...text.matchAll(new RegExp(`\\bPR-(${ROW})\\b`, 'g'))].map((m) => normRow(m[1]));

function readRule(text: string, rows: Rows): OrderRule {
  const unread: OrderRule = { kind: 'unread', text };
  const ids = new Set(rows.flatMap((r) => r.id.split(' + ')).filter(Boolean));
  const ownRows = (issue: string) => rows.filter((r) => r.id && r.issues.includes(issue)).flatMap((r) => r.id.split(' + '));
  // Every row and issue a stretch of words names, however it is written.
  const names = (s: string) => [...s.matchAll(new RegExp(`\\bPR[- ]?(\\d{1,2}[a-z]?)\\b|\\b(CUL-\\d+)\\b|(?<![\\w.#/-])(${ROW})(?![\\w.%/-]|\\s*(?:minutes?|hours?|days?|pt|px)\\b)`, 'gi'))].flatMap((m) =>
    m[2] ? [m[2].toUpperCase()] : m[1] ? [normRow(m[1]).replace(/^\d(?!\d)/, '0$&')] : ids.has(normRow(m[3])) ? [normRow(m[3])] : [],
  );
  type Named = { rows: RowId[]; issues: string[] };
  const item = (s: string): Named | undefined => {
    const joined = one(`(?:PR-)?${ROW}(?:\\s*\\+\\s*(?:PR-)?${ROW})+`).test(s) ? names(s) : undefined;
    if (joined) return joined.every((x) => ids.has(x)) ? { rows: joined, issues: [] } : undefined;
    const m = one(`(.*?)(?:PR-)?(${ROW})(?:\\s*\\((CUL-\\d+)\\))?`).exec(s);
    // What leads `PR-03 (CUL-900)` is its project's name, never `then` or `not`.
    if (m && (!m[1] || (m[3] && /^[A-Z].*\s$/.test(m[1]) && !RESTRICTS.test(m[1]) && !names(m[1]).length))) {
      const row = normRow(m[2]);
      const mine = m[3] ? ownRows(m[3]) : [];
      if (m[3] && !mine.length) return { rows: [], issues: [m[3]] }; // another page's row, by its issue
      return ids.has(row) && (!m[3] || mine.includes(row)) ? { rows: [row], issues: [] } : undefined;
    }
    const issue = one(`(CUL-\\d+)(?:['’]s (?:row|migration|PR))?`).exec(s)?.[1];
    if (!issue) return undefined;
    return ownRows(issue).length ? { rows: ownRows(issue), issues: [] } : { rows: [], issues: [issue] };
  };
  const list = (s: string, between: RegExp): Named | undefined => {
    const all = splitTop(s, between).map(item);
    if (all.some((x) => !x)) return undefined;
    return { rows: [...new Set(all.flatMap((x) => x!.rows))], issues: [...new Set(all.flatMap((x) => x!.issues))] };
  };
  // Nothing, a bracket, or a colon and words: why the rule stands, and nothing more.
  const isReason = (s: string, own: Named, inOrder = false) => {
    const why = s.trim();
    if (why && !/^[(:]/.test(why)) return false;
    if (why.startsWith('(') && topLevel(why).replace(/\u0000/g, '').trim().replace(/^:.*$/, '')) return false;
    if (RESTRICTS.test(uncoded(why)) || (!inOrder && ORDERS.test(uncoded(why)))) return false;
    return names(why).every((x) => own.rows.includes(x) || own.issues.includes(x) || ownRows(x).some((r) => own.rows.includes(r)));
  };

  let t = text.trim();
  for (;;) {
    const colon = topLevel(t).search(/:(?=\s)/);
    if (colon < 0 || names(t.slice(0, colon)).length) break;
    if (RESTRICTS.test(uncoded(t.slice(0, colon)))) return unread;
    t = t.slice(colon + 1).trim();
  }
  const top = topLevel(t);

  const most = AT_MOST.exec(t);
  if (most) {
    const some = most[2] ? { rows: [], issues: [] } : list(most[3], /,\s*(?:and\s+)?|\s+and\s+/g);
    if (!some || some.issues.length || !isReason(t.slice(most[0].length), some)) return unread;
    return { kind: 'at-most', rows: some.rows, most: COUNTS.indexOf(most[1].toLowerCase()) + 1 || Number(most[1]), text };
  }
  const apart = /,?\s*\bone at a time\b/i.exec(top);
  if (apart) {
    const of = list(t.slice(0, apart.index), /,\s*(?:and\s+)?|\s+and\s+/g);
    if (!of || of.rows.length + of.issues.length < 2 || !isReason(t.slice(apart.index + apart[0].length), of)) return unread;
    return { kind: 'one-at-a-time', ...of, text };
  }
  if (ARROW.test(top)) {
    // The chain ends at `, strictly in order`, a colon, or the bracket after its last row.
    const end = /,\s*(?:strictly )?in order\b|:(?=\s)|\s*\u0000|$/i.exec(top)!;
    const of = list(t.slice(0, end.index), /\s*(?:→|->)\s*/g);
    const rest = t.slice(end.index + (end[0].startsWith(',') ? end[0].length : 0));
    if (!of || of.issues.length || of.rows.length < 2 || !isReason(rest, of, true)) return unread;
    return { kind: 'chain', rows: of.rows, text };
  }
  // Under this heading a list of rows with its reason is a rule by itself.
  const colon = top.search(/:(?=\s)/);
  const end = colon >= 0 ? colon : /(?:\s*\u0000)?$/.exec(top.replace(/\u0000[^]*$/, '\u0000'))!.index;
  const of = list(t.slice(0, end), /,\s*(?:and\s+)?|\s+and\s+/g);
  if (!of || of.rows.length + of.issues.length < 2 || !isReason(t.slice(end), of)) return unread;
  return { kind: 'one-at-a-time', ...of, text };
}

// ---- after -------------------------------------------------------------------------------

const RELEASE = /rides the first build after|before the [\w. ]*cut\b|App Review/i;
const GA = /before GA\b|goes live|go-live|live only after/i;
// A word beside a tick that joins a second thing to the first, or takes it back.
const TURNS = /\b(?:and|or|if|but|then|not|only|except|unless|until)\b/i;

// `ids`: the page's rows, so a bare `03a` is read as the row it names (Siri's nine all were).
export function classifyAfter(item: string, ids: ReadonlySet<RowId> = new Set()): AfterItem {
  const text = item.trim();
  const words = unbold(text).trim();
  // A tick settles the one thing beside it, with the bracket that names it (`Q-3 ruled
  // (CUL-3323) ✓`). Two things, or a bracket after it that names more work, and nobody can say
  // which half it settles. A row's own number is read from its merge, never from a tick.
  const ticked = /^([^✓]+?)\s*✓(?:\s*\(([^()]*)\))?$/.exec(words);
  const settles = !!ticked && !TURNS.test(`${ticked[1]} ${ticked[2] ?? ''}`) && !/[/&+]/.test(ticked[1]) && (ticked[1].match(/\b(?:CUL|PR)[- ]?\d+/gi) ?? []).length <= 1 && !/\b(?:PR|CUL|PMD|Q|D|K|E)[- ]?\d/i.test(ticked[2] ?? '');
  const pr = one(`(PR-)?(${ROW})(?: \\(CUL-\\d+\\))?`).exec(settles ? ticked![1] : words);
  if (pr && (pr[1] || ids.has(normRow(pr[2])))) return { kind: 'pr', row: normRow(pr[2]), text };
  const opens = /^(PR[- ]?)?(\d+[a-z]?)\b/i.exec(words);
  const ofRow = !!opens && (!!opens[1] || ids.has(normRow(opens[2])));
  if ((settles && !ofRow) || one(String.raw`(?:[A-Z]+-?\d+ )?ruled \([a-z]\) \d{4}-\d{2}-\d{2}`).test(words)) return { kind: 'satisfied', text };
  const merged = one(String.raw`(CUL-\d+) merged`).exec(words);
  if (merged) return { kind: 'issue-merged', issue: merged[1], text };
  if (RELEASE.test(words)) return { kind: 'release', text };
  if (GA.test(words)) return { kind: 'ga', text };
  if (/'s |\bpt \d+ live\b|\(.*\bcan be\b.*\)/.test(words)) return { kind: 'partial', text };
  if (/^Lane [A-Z]\b|^EN-\d+$|^W\d+ to W\d+/.test(words)) return { kind: 'group', text };
  if (/\bPR[- ]?\d|\bmerged\b|✓/i.test(words)) return { kind: 'unknown', text };
  // Two questions in one item: an answer to the first would read as an answer to both.
  if ([/\bCUL-\d+/g, /\b(?:PMD-|D|K|E-)\d+\b/g, /\b(?:Q-?|ruling )\d+\b/gi].some((re) => new Set(words.match(re)).size > 1)) return { kind: 'unknown', text };
  const named = /\b(PMD-\d+|D\d+|K\d+|E-\d+|CUL-\d+)\b/.exec(words)?.[1];
  // One issue can hold many questions (`Q-3 ruled (CUL-3323)`, `CUL-1795 Q2`, `CUL-1807 ruling 5`):
  // each is its own hold, so an answer to one never reads as an answer to the rest.
  const which = named?.startsWith('CUL-') ? /\bQ-?\d+\b|\bruling \d+\b/i.exec(words)?.[0] : undefined;
  const key = which ? `${named} ${which}` : named;
  if (/\*\*/.test(text) || /\byour\b|\byou\b|\bPM\b/.test(words) || (key?.startsWith('CUL-') && !/ruled|ruling/.test(words)))
    return { kind: 'pm', text, key: key ?? text };
  if (/\bruled?\b|\bruling\b|\bPMD-\d+|\bD\d+\b|\bsheet\b|\bS1\b|\binterim rule\b|\bnumber\b/.test(words))
    return { kind: 'ruling', text, key: key ?? text };
  return { kind: 'unknown', text };
}

export function parseAfter(cell: string, ids: ReadonlySet<RowId>): AfterItem[] {
  if (/^[\s—–-]*$/.test(cell)) return [];
  const parsed = splitTop(cell, /,|;| · /g).map((x) => classifyAfter(x, ids));
  // `EN-8, EN-9, EN-10` names a group of work, not a PR: one hold, not three.
  if (parsed.length > 1 && parsed.every((p) => p.kind === 'group')) return [{ kind: 'group', text: cell.trim() }];
  return parsed;
}

// ---- the finish line and the merge gate -----------------------------------------------------

// `Done means (rows): 11b, 09, 13a, 41`: row numbers, `03 + 04`, and ranges (`01 to 05`, in the
// page's own order). `order` is every row on the page. Any other word and the line is unread:
// "all but 07" names 07.
export function parseDoneMeans(plain: string, order: readonly RowId[] = []): { doneMeans?: RowId[]; doneMeansUnread?: string } {
  const lines = plain.split('\n').map((l) => unbold(l).trim());
  const [says, ...more] = lines.flatMap((l) => /^Done means \(rows\):\s*(.*)$/i.exec(l)?.[1] ?? []);
  if (says === undefined) {
    const lost = lines.map((l) => l.replace(/`[^`]*`/g, '')).find((l) => /Done means \(rows\):/i.test(l));
    return lost ? { doneMeans: [], doneMeansUnread: lost.slice(0, 90) } : {};
  }
  const flat = order.flatMap((id) => id.split(' + ').map(normRow));
  const rows: RowId[] = [];
  // A second line that says something else, or one that breaks off after a comma.
  let lost = more.find((x) => x !== says) ?? /[^,;·]*[,;·]$/.exec(says)?.[0].trim();
  for (const t of says.replace(/\.$/, '').split(/[,;·]|\s+and\s+|\s\+\s/).map((x) => x.trim()).filter(Boolean)) {
    const range = one(`(?:PR-)?(${ROW})\\s*(?:to|through|–|—|-|…)\\s*(?:PR-)?(${ROW})`).exec(t);
    const [from, to] = range ? [flat.indexOf(normRow(range[1])), flat.indexOf(normRow(range[2]))] : [-1, -1];
    const single = one(`(?:PR-)?(${ROW})`).exec(t)?.[1];
    if (range && from >= 0 && to >= from) rows.push(...flat.slice(from, to + 1));
    else if (single && (!flat.length || flat.includes(normRow(single)))) rows.push(normRow(single));
    else lost ??= t;
  }
  if (!rows.length) lost ??= says || 'nothing';
  return { doneMeans: rows, ...(lost ? { doneMeansUnread: lost } : {}) };
}

// Every gate a note states, joined. `Merge gate: none; the reaction gates PR-06` states none,
// `none, once the cut tag is pushed` states one, and a gate in other words ("merge gated on the
// PM's look") is kept as one.
const NO_GATE = /^[*_`]*(?:none|n\/a|[-—])[*_`]*\s*(?:$|[;,(](?!.*\b(?:once|until|unless|except|but|before|after|when|if|only|or|not)\b))/i;
export function mergeGateOf(note: string): string | undefined {
  const t = unbold(note);
  const gates = [...t.matchAll(/\b(no )?merge[- ]gat(?:e|es|ed)\b\s*:?\s*(.*?)(?=\.(?:\s|$)|\bmerge[- ]gate:|$)/gi)].filter((m) => !(m[1] && !m[2].trim()) && !NO_GATE.test(m[2].trim()));
  return gates.length ? gates.map((m) => m[2].trim() || 'a gate it does not name').join('; ') : undefined;
}
