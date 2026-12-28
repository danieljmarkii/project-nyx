// The list of rows the PM says go to (CUL-3367 R6): how it is printed, and how it is read back
// from what a session said. Pure. The dispatcher prints it whole and unchanged, last in its
// message; typed.ts reads the answer, and go.ts proves both from the platform's copies.
//
// STATED BLIND SPOT (C-38): a go covers a row's title, not its build note. Words added at the
// END of a title keep it covered, by design (pages gather them), unless they say the row waits or
// is over (go.ts), which is not seen on a title too long for the list; words that change its
// beginning do not.

import { normRow, type RowId } from './page.ts';

export type OfferRow = { row: RowId; what: string };
export type ProjectRef = { name: string; alias: string; url?: string };

// The end of a project's link, which a rename never changes; two projects never share one.
export function projectKey(url?: string): string | undefined {
  return /linear\.app\/[^/\s]+\/project\/[\w-]*?([0-9a-f]{12})(?![\w-])/i.exec(url ?? '')?.[1].toLowerCase();
}

const WIDTH = 80;
// Marks go, and so do angle brackets: a page's `<NNN>` would vanish when the offer is drawn.
const shown = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`~<>]/g, '').replace(/\s+/g, ' ').trim();
export function clipWhat(what: string): string {
  const t = shown(what);
  if (t.length <= WIDTH) return t;
  return `${t.slice(0, WIDTH).replace(/\s+\S*$/, '')}…`;
}
const bare = (s: string) => shown(s).replace(/[_\\]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim().toLowerCase();
export const stillReads = (offered: string, now: string) => {
  const o = bare(offered).replace(/\s*…$/, '');
  // The words, whole: "Drop the row" is not "Drop the rows". Only one word wider than the list is cut inside.
  return o.length > 0 && bare(now).startsWith(o) && (o.length >= WIDTH || !/^[\p{L}\p{N}]/u.test(bare(now).slice(o.length)));
};

// The words a title has gained at its end since the list was printed. Of one that was cut to fit
// the list nobody can say.
export const addedTo = (offered: string, now: string) => (/…$/.test(offered.trim()) ? '' : shown(now).slice(shown(offered).length).replace(/^[\s,.:;·(—-]+|[\s)]+$/g, ''));

export type OfferInput = {
  project: ProjectRef;
  rows: OfferRow[];
  comesBack: { what: string; rows: RowId[] }[]; // what the PM will be asked once its rows have started
  waitsOn: { what: string; rows: RowId[] }[]; // what only the PM can settle, in the page's words
  outside?: { what: string; rows: RowId[] }[]; // what is neither on this list nor the PM's to settle
  notYet: RowId[]; // rows whose entry on the page dispatch puts right first
  rules?: number; // lines about order nobody can read yet, which hold every row
  behind?: { row: RowId; on: RowId; once?: string; closed?: string }[]; // rows that wait for one this go does not start, and what that one waits for, or that its issue is closed
  again?: RowId[]; // rows an earlier session started and ended without landing
  partly?: { row: RowId; by: string }[]; // rows with a part merged already, and the pull requests that did it
  undone?: { row: RowId; why: string }[]; // rows whose merge was rolled back, which only `go <row>` starts
  leftOut?: RowId[]; // rows the PM took out, which stay out until they type `go <row>`
  finished?: { row: RowId; why: string }[]; // rows whose issue is closed with nothing merged, or with a part of it
  wave?: number; // how many fixes follow the core before dispatch asks (wave.ts)
  forecast?: { said: number; now: number }; // the page's own number of rows, once its path has passed it
  queueOver?: string; // the 30 question limit, when it is passed and the project has not started
};

const HEAD = 'Go project';
const ASKS = "These wait for you first. Answer here, or say when it's done:";
const CLOSE = 'Type "go project"';
const label = (r: RowId) => `PR-${r}`;
// The page's or an issue's words, on one line: a break in them could open a line that reads as a row.
const inLine = (s: string) => s.replace(/\s+/g, ' ').replace(/ · /g, ', ');

// Printed whole and unchanged by the dispatcher, last in its message. The reader below takes
// back the header, the rows, the names of the questions and the last line; the rest is for the PM.
export function offerBlock(o: OfferInput): string[] {
  const n = o.rows.length;
  const say = [
    `Each starts by itself once what it waits on has merged, 7 AM to 10 PM. A merge the rules hold still comes to you. "pause" here, or "/dispatch pause ${o.project.alias}" in any other chat, stops new ones.`,
    ...(o.wave ? [`When the core has merged, dispatch says so, tries once to break it, then fixes up to ${o.wave} of the things an owner would run into, with no word from you. Past ${o.wave} it asks you once. A fix for something harmful always goes in.`] : []),
    ...(o.comesBack.length ? [['Some start, then come back to you:', ...o.comesBack.map((x) => `* ${inLine(x.what)}: ${x.rows.map(label).join(', ')}`)].join('\n')] : []),
    ...(o.waitsOn.length ? [[ASKS, ...o.waitsOn.map((x) => `* ${inLine(x.what)}: ${x.rows.map(label).join(', ')}`)].join('\n')] : []),
    ...(o.outside?.length ? [['These also wait for something that is not on this list:', ...o.outside.map((x) => `* ${inLine(x.what)}: ${x.rows.map(label).join(', ')}`)].join('\n')] : []),
    ...(o.rules ? [`Dispatch first rewords ${o.rules === 1 ? 'one line' : `${o.rules} lines`} of the page about order, with the same meaning, so it can follow ${o.rules === 1 ? 'it' : 'them'}. That needs nothing from you.`] : []),
    ...(o.notYet.length ? [`Dispatch finishes the page's notes for ${o.notYet.length === n && n > 1 ? `all ${n}` : o.notYet.map(label).join(', ')} first. That needs nothing from you.`] : []),
    ...(o.again?.length ? [`${o.again.map(label).join(', ')} started before and ended with nothing merged. This starts ${o.again.length === 1 ? 'it' : 'them'} again.`] : []),
    ...(o.partly ?? []).map((x) => `A part of ${label(x.row)} has merged already (${x.by}). This builds the rest.`),
    ...(o.behind ?? []).map((x) => (x.closed ? `${label(x.row)} waits for ${label(x.on)}, and ${x.closed}, so dispatch puts its line on the page right first.` : `${label(x.row)} waits for ${label(x.on)}, which this does not start. "go ${x.on.split(' + ')[0]}" does${x.once ? `, once ${x.once}` : ''}.`)),
    ...(o.undone ?? []).map((x) => `${label(x.row)} was undone after it merged (${inLine(x.why)}), so this does not start it. "go ${x.row.split(' + ')[0]}" does.`),
    ...(o.leftOut?.length ? [`${o.leftOut.map(label).join(', ')} ${o.leftOut.length === 1 ? 'stays' : 'stay'} out, as you asked. "go ${o.leftOut[0].split(' + ')[0]}" starts ${o.leftOut.length === 1 ? 'it' : 'one'}.`] : []),
    ...(o.finished ?? []).map((x) => `${label(x.row)}: ${x.why}, so dispatch puts its line on the page right first. That needs nothing from you.`),
    ...(o.forecast ? [`The page's forecast is ${o.forecast.said} row${o.forecast.said === 1 ? '' : 's'}, and it holds ${o.forecast.now} now. "go project" is your yes to that.`] : []),
    ...(o.queueOver ? [o.queueOver] : []),
  ].flatMap((l) => l.split('\n'));
  return [
    `**${HEAD} · ${o.project.alias}** · ${o.project.url}`,
    '',
    ...o.rows.map((r) => `* ${label(r.row)} · ${clipWhat(r.what)}`),
    '',
    ...say.flatMap((l, i) => (l.startsWith('* ') && say[i + 1]?.startsWith('* ') ? [l] : [l, ''])),
    `**${CLOSE} to start ${n === 1 ? 'it' : n === 2 ? 'both' : `all ${n}`}**${n > 1 ? `, or "go project except ${o.rows[n - 1].row}" to leave one out` : ''}.`,
  ];
}

// `asks`: the names of the questions printed beside the rows (`CUL-3323`, `Q-3`).
export type Offer = { project: string; alias: string; rows: OfferRow[]; asks: string[]; last: boolean };
const NAME = /\b(?!PR-)(?:CUL-\d+|[A-Z]{1,4}-?\d+[a-z]?|ruling \d+)\b/g;
const LEAD = /^[\s*_`#-]*/;
const CLOSES = /^[\s*_`#-]*Type ["“'‘]?go project\b/i;
const ROW = /^PR-(\d{2}[a-z]?(?: \+ \d{2}[a-z]?)*) · (.+?)[\s*_`]*$/;

// The newest list in a message. Marks a session may add around a line (a bullet, bold, a
// code fence) are read past; a line that is not a row is not a row, and a list quoted with `>`
// is one that was printed somewhere else.
export function readOffer(text: string): Offer | undefined {
  const lines = text.split('\n');
  const isHead = (l: string) => l.replace(LEAD, '').startsWith(`${HEAD} ·`) && !!projectKey(l);
  const at = lines.map(isHead).lastIndexOf(true);
  if (at < 0) return undefined;
  const rows: OfferRow[] = [];
  const asks: string[] = [];
  let asking = false;
  let closed = -1;
  for (let i = at + 1; i < lines.length; i++) {
    if (CLOSES.test(lines[i])) {
      closed = i;
      break;
    }
    const line = lines[i].replace(LEAD, '');
    const m = ROW.exec(line);
    if (m) rows.push({ row: normRow(m[1]), what: m[2] });
    // The questions run on over a blank line; the first line that is no bullet ends them.
    if (line.startsWith(ASKS)) asking = true;
    else if (asking && line.trim()) asking = /^\s*[*-]\s/.test(lines[i]);
    if (asking) asks.push(...(line.match(NAME) ?? []));
  }
  if (!rows.length || closed < 0) return undefined;
  const alias = lines[at].replace(LEAD, '').split(' · ')[1].replace(/[*_`]+$/, '').trim();
  const last = lines.slice(closed + 1).every((l) => !l.replace(/[`\s]/g, ''));
  return { project: projectKey(lines[at])!, alias, rows, asks: [...new Set(asks)], last };
}
