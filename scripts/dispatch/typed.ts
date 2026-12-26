// What the PM typed to this dispatcher, as dated events (CUL-3367). Pure.
//
// Every message a person typed in this session goes through ONE reader (words.ts) and comes
// out as a go, rows to start, rows left out, a pause, a take over, nothing, or NOT READ. An
// event keeps the time it was typed, and the newest one about a row wins, wherever it was typed:
// a `go 07` here never undoes a newer `skip 07` posted from another chat (go.ts folds in what
// the updates carry).
//
// A message that is not read is never dropped. It holds the start (go.ts says when), the offer
// and the next update until the dispatcher says what it meant, in `heard`, in the same words the
// PM can type. `heard` can start rows, take them out, pause, or say `nothing`. It can turn a
// message into the project's go only when the message holds those words.
//
// POSTED MEANS SETTLED. Once an update has taken a message in (its `Read to:` line), the update
// is what remembers it, since a machine that is replaced loses the rest. Read again here, such a
// message can still stop something and can start nothing.

import { normRow, type RowId } from './page.ts';
import { projectKey, readOffer, type Offer, type ProjectRef } from './offer.ts';
import type { Turn } from './record.ts';
import { inWords, read, readHeard, saysGoProject, type Context, type Read } from './words.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();

export type Heard = Record<string, string>; // a typed message's id, or a session's (go.ts) → what it means
export type PageRows = { id: RowId; issues: string[] }[];
// `again`: only the PM typing it under a printed list settles it, so it never holds that list back.
export type Unsettled = { id: string; at: string; line: string; again?: true };
export type GoTyped = { offer: string; go: string; at: string };
export type Dated = { id: string; at: string };

export type Events = {
  gos: GoTyped[]; // each under its list, oldest first
  pause?: string;
  takeOver?: Dated;
  outs: Map<string, string>; // a row of the page, or a `CUL-NNN` no row carries → when
  picks: Map<string, Dated>;
  unread: Unsettled[];
  took: string[]; // what `heard` said, for the PM to see
  newest?: Dated; // the last message a person typed here
};

const later = (a: string | undefined, b: string) => (a && ms(a) > ms(b) ? a : b);
const quoted = (text: string, at: string) => `"${text.trim().replace(/\s+/g, ' ').slice(0, 80)}" (${at})`;

// The rows a name stands for: `03` is the row `03 + 04`, and an id every row that carries it.
export function rowsNamed(rows: PageRows, name: string): string[] | undefined {
  if (/^CUL-/.test(name)) {
    const on = rows.filter((r) => r.issues.includes(name)).map((r) => r.id);
    return on.length ? on : [name];
  }
  const on = rows.find((r) => r.id === name || r.id.split(' + ').map(normRow).includes(name));
  return on ? [on.id] : undefined;
}

// A command the PM typed, as its text or in the tags the app keeps it in. Two of them say
// something about what starts: a pause, and on Loose ends a sweep.
// `others`: the other projects' names. `sweep`: this one is Loose ends. `here`: this one, when the
// list a message stands under is another's.
export type Known = { others: string[]; sweep?: boolean; here?: Pick<ProjectRef, 'name' | 'alias'> };
const NOTHING: Read = { said: { start: [], out: [] } };
const wordsOf = (s: string) => s.toLowerCase().replace(/["'“”‘’`*]/g, '').split(/[\s:,.·—]+/).filter(Boolean);
function command(text: string, project: Pick<ProjectRef, 'name' | 'alias'>, known: Known): Read | undefined {
  const tagged = /^\s*<command-/.test(text) ? `${/<command-name>\s*([^<]*?)\s*<\//.exec(text)?.[1] ?? ''} ${/<command-args>([^]*?)<\/command-args>/.exec(text)?.[1] ?? ''}` : text;
  const m = /^\s*\/([\w:-]+)(?:\s+([^]*))?$/.exec(tagged);
  if (!m) return undefined;
  const [verb, rest] = [m[1].toLowerCase(), (m[2] ?? '').replace(/["'“”‘’`*]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()];
  if (verb === 'sweep') return known.sweep ? { said: { start: [], out: [], takeOver: true } } : NOTHING;
  // `/pause`, or `/disptach pause`: a word meant for dispatch, under a name it does not have.
  if (/^(?:(?:pause|stop|hold|halt|skip|park|go|start|launch)\b|dispatch.)/.test(verb) || (verb !== 'dispatch' && /^pause\b/.test(rest))) return { why: `"/${verb}" is no command of dispatch` };
  if (verb !== 'dispatch' || /^(?:wake|note|progress|fresh)\b/.test(rest)) return NOTHING;
  // `weight food` names "Weight: food and amounts": it opens as the name does, and each word of it
  // is one of the name's. "it", or "hold", is a word of some project's name too, and names none.
  const names = (words: string, of: string[]) => of.some((n) => wordsOf(n)[0] === wordsOf(words)[0] && wordsOf(words).every((w) => wordsOf(n).includes(w)));
  const whole = (words: string, of: string[]) => of.some((n) => wordsOf(n).join(' ') === wordsOf(words).join(' '));
  const mine = [project.name, project.alias];
  const here = (words: string) => names(words, mine);
  const pause = /^pause\b\s*(.*)$/.exec(rest);
  if (pause) {
    // Typed whole, a name is that project's: this one's first, should the facts list it among the others.
    if (!pause[1] || whole(pause[1], mine) || (here(pause[1]) && !whole(pause[1], known.others))) return { said: { start: [], out: [], pause: true } };
    return names(pause[1], known.others) ? NOTHING : { why: `it pauses "${pause[1]}", which is no project the facts name` };
  }
  const bare = rest.replace(/--dry-run\b|--row\s+cul-\d+/g, '').trim();
  return !bare || here(bare) || names(bare, known.others) ? NOTHING : { why: 'the command says more than a project' };
}

// The one reader, for a message in this record and for the platform's copy of a go.
export function readTyped(text: string, means: string | undefined, ctx: Context, known: Known): Read {
  const own = command(text, known.here ?? ctx, known) ?? read(text, ctx);
  if (means === undefined) return own;
  const r = readHeard(means, ctx);
  if ('why' in r) return { why: `\`heard\` says "${means}" for it: ${r.why}` };
  if (r.said.go === 'plain') return { why: '`heard` says a plain "go" for it. Write the rows it starts' };
  if (r.said.go && !saysGoProject(text) && !('said' in own && own.said.go === 'project')) return { why: '`heard` calls it the go, and the PM never typed "go project" in it. Print the offer and ask for those words' };
  return r;
}

export type HearInput = {
  turns: Turn[];
  project: ProjectRef;
  rows: PageRows;
  known: Known;
  heard?: Heard;
  late?: ReadonlySet<string>; // lists the platform dates after the go that follows them here
  readTo?: { id?: string; at?: string }; // the last message an update took in
  platform?: (id: string) => string | undefined; // when the platform says a message was typed
};

export function hear(i: HearInput): Events {
  const ev: Events = { gos: [], outs: new Map(), picks: new Map(), unread: [], took: [] };
  const key = projectKey(i.project.url);
  let list: { turn: Turn; offer: Offer } | undefined; // the nearest list above, any project's
  let said: Turn | undefined; // the last thing the session said
  const last = i.turns.findIndex((t) => t.who === 'person' && t.uuid === i.readTo?.id);
  for (const [n, t] of i.turns.entries()) {
    if (t.who === 'session') {
      said = t;
      const offer = i.late?.has(t.uuid) ? undefined : readOffer(t.text);
      if (offer) list = { turn: t, offer };
      continue;
    }
    // A new machine is handed the last message again and stamps it anew: the update that took it
    // in, or the platform, says when it was typed. `placed` is its place in this record.
    const was = n === last ? i.readTo?.at : undefined;
    const from = i.platform?.(t.uuid);
    const own = t.stamp ?? t.at;
    const at = was ?? (from && ms(from) < ms(own) ? from : own);
    const placed = was ?? t.at;
    const posted = last >= 0 ? n <= last : ms(t.at) <= ms(i.readTo?.at);
    ev.newest = { id: t.uuid, at: placed };
    const quote = quoted(t.text, at);
    const unread = (why: string, again?: true) => void (posted || ev.unread.push({ id: t.uuid, at: placed, line: `${quote}: ${why}`, ...(again ? { again } : {}) }));
    // Under another project's list, its go and its row numbers are that project's. A pause, a
    // take over and an issue of this page still count here, and so does a message nobody can read.
    const ours = !list || list.offer.project === key;
    const named = ours ? i.project : { alias: list!.offer.alias, name: list!.offer.alias };
    const means = i.heard?.[t.uuid];
    const got = readTyped(t.text, means, { alias: named.alias, name: named.name, rows: list?.offer.rows.length, asks: list?.offer.asks }, { ...i.known, here: i.project });
    if ('why' in got) {
      unread(got.why);
      continue;
    }
    const s = got.said;
    const mine = (names: string[]) => (ours ? names : names.filter((x) => i.rows.some((r) => r.issues.includes(x))));
    const [start, out] = [mine(s.start), mine(s.out)];
    const lost = [...start, ...out].find((x) => !rowsNamed(i.rows, x) && !(out.includes(x) && list?.offer.rows.some((r) => rowsNamed([{ id: r.row, issues: [] }], x))));
    const shared = start.find((x) => (rowsNamed(i.rows, x)?.length ?? 0) > 1);
    // `go 3, skip 4` over the row `03 + 04`: one session builds both, so it cannot do the one alone.
    const both = start.flatMap((x) => rowsNamed(i.rows, x) ?? []).find((r) => out.some((x) => rowsNamed(i.rows, x)?.includes(r)));
    if (lost || shared || both) {
      unread(lost ? `the page has no PR-${lost}` : shared ? `${shared} is on ${rowsNamed(i.rows, shared)!.map((r) => `PR-${r}`).join(' and ')}, so it names no one row` : `it starts PR-${both} and leaves it out`);
      continue;
    }
    for (const x of out) for (const r of rowsNamed(i.rows, x) ?? []) ev.outs.set(r, later(ev.outs.get(r), at));
    if (s.pause) ev.pause = later(ev.pause, at);
    if (posted) continue;
    for (const x of start) for (const r of rowsNamed(i.rows, x)!) if (!(ms(ev.picks.get(r)?.at) > ms(at))) ev.picks.set(r, { id: t.uuid, at });
    if (s.takeOver && !(ms(ev.takeOver?.at) > ms(at))) ev.takeOver = { id: t.uuid, at };
    if (means !== undefined) ev.took.push(`${quote} as ${inWords(s)}${s.go && !ours ? `, for ${named.alias}: it starts nothing here` : ''}`);
    if (!s.go || !ours) continue;
    if (s.go === 'plain' && !(list && said === list.turn && list.offer.last)) unread(`${list ? 'something was said after the list' : 'no list was printed above it'}, so a plain "go" could answer that. Say which rows it starts`);
    else if (!list) unread("no list of this project's rows was printed above it", true);
    else ev.gos.push({ offer: list.turn.uuid, go: t.uuid, at });
  }
  return ev;
}
