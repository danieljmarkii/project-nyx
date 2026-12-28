// What the PM typed to this dispatcher, as dated events (CUL-3367). Pure.
//
// Every message a person typed in this session goes through ONE reader (words.ts) and comes
// out as a go, rows to start, rows left out, a pause, a take over, nothing, or NOT READ. An
// event keeps the time it was typed, and the newest one about a row wins, wherever it was typed:
// a `go 07` here never undoes a newer `skip 07` posted from another chat (go.ts folds in what
// the updates carry).
//
// A message that is not read is never dropped. It holds the start, the offer and the next update
// until the dispatcher says what it meant, in `heard`, in the same words the
// PM can type. `heard` can start rows, take them out, pause, or say `nothing`. It can turn a
// message into the project's go only when the message holds those words, and start a row only when
// it says go, start or launch and names no other. Of a message the script read by itself it can
// only take more out: "pause" stays a pause, whatever `heard` makes of it. Where that reading fits
// nothing here (a row the page has not got, a plain "go" away from its list), `heard` says what it
// starts, and its stops stand all the same.
//
// ONE CHAT CAN RUN TWO PROJECTS, and `go 06` is a row of each. From the moment a second one is
// opened there, a row's number counts for the project whose list or brief it stands right under;
// anywhere else it is asked about.
//
// POSTED MEANS SETTLED. Once an update has taken a message in (its `Read to:` line), the update
// is what remembers it, since a machine that is replaced loses the rest. Read again here, such a
// message can still stop something and can start nothing.

import { normRow, type RowId } from './page.ts';
import { projectKey, readOffer, type Offer, type ProjectRef } from './offer.ts';
import type { Turn } from './record.ts';
import { answersIn, inWords, isPlainAnswer, read, readHeard, saysGoProject, type Context, type Read, type Said } from './words.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();

export type Heard = Record<string, string>; // a typed message's id, or a session's (go.ts) → what it means
export type PageRows = { id: RowId; issues: string[] }[];
// `again`: only the PM typing it under a printed list settles it, so it never holds that list back.
// `when`: it holds a condition, which no form of words here does.
export type Unsettled = { id: string; at: string; line: string; again?: true; when?: true };
export type GoTyped = { offer: string; go: string; at: string };
export type Dated = { id: string; at: string };

export type Events = {
  gos: GoTyped[]; // each under its list, oldest first
  pause?: string;
  takeOver?: Dated;
  outs: Map<string, string>; // a row of the page, or a `CUL-NNN` no row carries → when
  picks: Map<string, Dated>;
  starts: Map<string, string>; // the newest start typed for a row here, taken in by an update or not → when
  unread: Unsettled[];
  took: string[]; // what `heard` said, for the PM to see
  carry?: true; // one of them only an update can keep: it stands where another project's words may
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
const partsOf = (text: string): { verb: string; rest: string } | undefined => {
  const tagged = /^\s*<command-/.test(text) ? `${/<command-name>\s*([^<]*?)\s*<\//.exec(text)?.[1] ?? ''} ${/<command-args>([^]*?)<\/command-args>/.exec(text)?.[1] ?? ''}` : text;
  const m = /^\s*\/([\w:-]+)(?:\s+([^]*))?$/.exec(tagged);
  return m ? { verb: m[1].toLowerCase(), rest: (m[2] ?? '').replace(/["'“”‘’`*]/g, '').replace(/\s+/g, ' ').trim().toLowerCase() } : undefined;
};
/** Whether these typed words ask for a project's list: any `/dispatch` but a wake's, or a pause. */
export const asksForList = (text: string) => {
  const c = partsOf(text);
  return c?.verb === 'dispatch' && !/^(?:wake|pause)\b/.test(c.rest);
};
const NO_PROJECT = /^(?:wake|note|progress|fresh|pause)\b/;
const PROJECT_LINK = /https:\/\/linear\.app\/[\w-]+\/project\/[\w/-]+/i;
const bareOf = (rest: string) => rest.replace(/--dry-run\b|--row\s+cul-\d+/g, '').trim();
// `weight food` names "Weight: food and amounts": it opens as the name does, and each word of it
// is one of the name's. "it", or "hold", is a word of some project's name too, and names none.
const names = (words: string, of: string[]) => of.some((n) => wordsOf(n)[0] === wordsOf(words)[0] && wordsOf(words).every((w) => wordsOf(n).includes(w)));
// This project's. Typed whole, a name is that project's, though this one's may begin with it ("Links",
// beside "Links v2: the next ones"); this one's comes first, should the facts list it among the others.
const isMine = (words: string, mine: string[], others: string[]) => {
  const whole = (of: string[]) => of.some((n) => wordsOf(n).join(' ') === wordsOf(words).join(' '));
  return whole(mine) || (names(words, mine) && !whole(others));
};
// What opens a project in this chat, this one or another: a command, or a sentence that asks for it
// by its link (`Dispatch -- [Weight](…)`). What stood above it is no longer what a bare number answers.
const opens = (text: string, project: ProjectRef, known: Known): 'this' | 'other' | undefined => {
  const c = partsOf(text);
  if (c?.verb === 'sweep') return known.sweep ? 'this' : 'other';
  if (c && (c.verb !== 'dispatch' || NO_PROJECT.test(c.rest) || !bareOf(c.rest))) return undefined;
  const link = /\bdispatch\b/i.test(text) ? PROJECT_LINK.exec(text)?.[0] : undefined;
  if (link) return projectKey(link) === projectKey(project.url) ? 'this' : 'other';
  return c && (isMine(bareOf(c.rest), [project.name, project.alias], known.others) ? 'this' : 'other');
};
// `/dispatch pause weight`: whose it is stands in it, whatever else is open here (`command` reads it).
const pausesByName = (text: string): boolean => {
  const c = partsOf(text);
  return c?.verb === 'dispatch' && /^pause\s+\S/.test(c.rest);
};
function command(text: string, project: Pick<ProjectRef, 'name' | 'alias'>, known: Known): Read | undefined {
  const c = partsOf(text);
  if (!c) return undefined;
  const { verb, rest } = c;
  if (verb === 'sweep') return known.sweep ? { said: { start: [], out: [], takeOver: true } } : NOTHING;
  // `/pause`, or `/disptach pause`: a word meant for dispatch, under a name it does not have.
  if (/^(?:(?:pause|stop|hold|halt|skip|park|go|start|launch)\b|dispatch.)/.test(verb) || (verb !== 'dispatch' && /^pause\b/.test(rest))) return { why: `"/${verb}" is no command of dispatch` };
  if (verb !== 'dispatch' || (NO_PROJECT.test(rest) && !/^pause\b/.test(rest))) return NOTHING;
  const mine = [project.name, project.alias];
  const pause = /^pause\b\s*(.*)$/.exec(rest);
  if (pause) {
    if (!pause[1] || isMine(pause[1], mine, known.others)) return { said: { start: [], out: [], pause: true } };
    return names(pause[1], known.others) ? NOTHING : { why: `it pauses "${pause[1]}", which is no project the facts name` };
  }
  const bare = bareOf(rest);
  return !bare || PROJECT_LINK.exec(bare)?.[0] === bare || names(bare, mine) || names(bare, known.others) ? NOTHING : { why: 'the command says more than a project' };
}

// The projects a brief or a digest is about, by the line that heads each (`/dispatch · Weight · 9:30 AM`).
const briefsIn = (text: string) => [...text.matchAll(/^\W*\/dispatch · ([^·\n]+?) ·/gm)].map((m) => m[1]);

// A number that names a row and is no count ("all 4", "3 more"), PR (#1786), version or time.
const NUMBER = /(?<![\w.#:/-])(?:pr-?\s?)?0?(\d{1,2}[a-z]?)(?![\w:/%]|\.\d)(?!\s+(?:more|new|sessions?|slots?|rows?|prs?|pieces?|rounds?|days?|hours?|minutes?|weeks?|of)\b)/gi;
const STARTS = /\b(?:go|start|launch|dispatch|kick|run)\b/i;
const TAKES = /\brecommend(?:ed|ations?)\b/i; // "All four recommended", in reply to the list that recommends them
// Why `heard` cannot start these rows from this message, or nothing.
function whyNotStarted(text: string, starts: RowId[], rows: PageRows, inReply: boolean): string | undefined {
  if (!starts.length) return undefined;
  if (!STARTS.test(text) && !(inReply && TAKES.test(text))) return 'the message says neither go, start nor launch';
  const said = [...text.replace(/\ball\s+\d+/gi, 'all').matchAll(NUMBER)].map((m) => m[1].toLowerCase());
  const named = rows.filter((r) => r.id.split(' + ').some((p) => said.includes(p.replace(/^0/, ''))) || r.issues.some((i) => new RegExp(`(?<!\\d)${i.slice(4)}(?!\\d)`).test(text))).map((r) => r.id);
  const other = named.length ? starts.find((r) => !named.includes(r)) : undefined;
  return other ? `the message names ${named.map((r) => `PR-${r}`).join(', ')}, and not ${other.startsWith('CUL-') ? other : `PR-${other}`}` : undefined;
}

// The one reader, for a message in this record and for the platform's copy of a go. `sure`: what
// the script reads in it is this project's, so `heard` cannot undo it.
export function readTyped(text: string, means: string | undefined, ctx: Context, known: Known, sure = true): Read {
  // An answer to an ask is for the session that asked, and moves nothing here, whatever `heard` says:
  // the "go" in "answer 4812 go" is that session's. One that says more can be a stop here as well, in
  // words no list holds, so it goes to its session and is asked about here.
  const answer = answersIn(text);
  if (answer && 'answers' in answer && answer.answers.every((a) => isPlainAnswer(a.words))) return NOTHING;
  const more: Read | undefined = answer && ('why' in answer ? answer : { why: 'it answers an ask in more than a go or a letter. Its session gets it all the same. Say here whether it also stops something ("nothing" if not), and have anything else it asks of dispatch typed again by itself' });
  const own = more ?? command(text, known.here ?? ctx, known) ?? read(text, ctx);
  if (means === undefined) return own;
  const r = readHeard(means, ctx);
  if ('why' in r) return { why: `\`heard\` says "${means}" for it: ${r.why}` };
  if (answer && (r.said.go || r.said.start.length || r.said.takeOver)) return { why: '`heard` starts something from an answer to an ask, which starts nothing here' };
  if (r.said.go === 'plain') return { why: '`heard` says a plain "go" for it. Write the rows it starts' };
  if (r.said.go && !saysGoProject(text) && !('said' in own && own.said.go === 'project')) return { why: '`heard` calls it the go, and the PM never typed "go project" in it. Print the offer and ask for those words' };
  // Read by itself, a message keeps all it says, and `heard` can only take more out of it.
  if (sure && 'said' in own && !isNothing(own.said)) {
    const out = [...new Set([...own.said.out, ...r.said.out])];
    return { said: { ...own.said, start: own.said.start.filter((x) => !out.includes(x)), out, ...(r.said.pause ? { pause: true as const } : {}) } };
  }
  return r;
}
const isNothing = (s: Said) => !(s.go || s.start.length || s.out.length || s.pause || s.takeOver);

export type HearInput = {
  turns: Turn[];
  project: ProjectRef;
  rows: PageRows;
  known: Known;
  heard?: Heard;
  late?: ReadonlySet<string>; // lists the platform dates after the go that follows them here
  readTo?: { id?: string; at?: string }; // the last message an update took in
  platform?: (id: string) => string | undefined; // when the platform says a message was typed
  dropped?: (id: string) => boolean; // its start cannot be dated, and `heard` drops it (go.ts)
};
type Head = { turn: Turn; ours?: boolean; alias: string };

export function hear(i: HearInput): Events {
  const ev: Events = { gos: [], outs: new Map(), picks: new Map(), starts: new Map(), unread: [], took: [] };
  const key = projectKey(i.project.url);
  let list: { turn: Turn; offer: Offer } | undefined; // the nearest list above, any project's
  // Each list or brief so far, and whether it is this project's: undefined when it names one the
  // facts do not, or two of them, and where a command opened a project after it.
  const heads: Head[] = [];
  const said: Turn[] = []; // what the session said
  let two = false; // a second project has been opened in this chat
  const last = i.turns.findIndex((t) => t.who === 'person' && t.uuid === i.readTo?.id);
  for (const [n, t] of i.turns.entries()) {
    if (t.who === 'session') {
      said.push(t);
      const offer = i.late?.has(t.uuid) ? undefined : readOffer(t.text);
      if (offer) list = { turn: t, offer };
      const about = [...new Set([...(offer ? [offer.alias] : []), ...briefsIn(t.text)])];
      if (about.length) {
        const is = (x: string) => (x === offer?.alias ? offer.project === key : isMine(x, [i.project.name, i.project.alias], i.known.others) || (names(x, i.known.others) ? false : undefined));
        const ours = [...new Set(about.map(is))];
        heads.push({ turn: t, alias: about[0], ours: ours.length === 1 ? ours[0] : undefined });
        two ||= ours.length > 1 || !ours[0];
      }
      continue;
    }
    const opened = opens(t.text, i.project, i.known);
    if (opened) heads.push({ turn: t, alias: i.project.alias });
    two ||= opened === 'other';
    // The nearest above it, by the time it was typed: one that was still being written answers nothing.
    const above = <T>(xs: T[], at: (x: T) => string) => xs.filter((x) => !(ms(at(x)) > ms(t.stamp))).at(-1);
    const head = above(heads, (x) => x.turn.stamp ?? x.turn.at); // a command stands where it was typed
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
    const when = /\b(?:once|when|after|if|as soon as|until|unless)\b/i.test(t.text);
    const unread = (why: string, again?: true) => void (posted || ev.unread.push({ id: t.uuid, at: placed, line: `${quote}: ${why}`, ...(again ? { again } : {}), ...(when ? { when } : {}) }));
    // Under another project's list or brief, its go and its row numbers are that project's. A pause,
    // a take over and an issue of this page still count here, and so does a message nobody can read.
    const ours = head?.ours !== false;
    const named = ours ? i.project : { alias: head!.alias, name: head!.alias };
    const under = list && ours === (list.offer.project === key) ? list : undefined; // the list it can answer
    const means = i.heard?.[t.uuid];
    const ctx = { alias: named.alias, name: named.name, rows: under?.offer.rows.length, asks: under?.offer.asks };
    const before = above(said, (x) => x.at); // the last thing said before it
    const near = head?.ours !== undefined && before === head.turn;
    const known = { ...i.known, here: i.project };
    // `heard` is written for this project's plan, so its rows are this project's.
    const mine = (names: string[]) => (ours || means !== undefined ? names : names.filter((x) => i.rows.some((r) => r.issues.includes(x))));
    const isRow = (x: string) => !!rowsNamed(i.rows, x) || !!under?.offer.rows.some((r) => rowsNamed([{ id: r.row, issues: [] }], x));
    // What in it fits nothing here, as somebody has to settle it.
    const unfit = (x: Said): string | undefined => {
      const [start, out] = [mine(x.start), mine(x.out)];
      const lost = start.find((r) => !rowsNamed(i.rows, r)) ?? out.find((r) => !isRow(r));
      if (lost) return `the page has no PR-${lost}`;
      const shared = start.find((r) => (rowsNamed(i.rows, r)?.length ?? 0) > 1);
      if (shared) return `${shared} is on ${rowsNamed(i.rows, shared)!.map((r) => `PR-${r}`).join(' and ')}, so it names no one row`;
      // `go 3, skip 4` over the row `03 + 04`: one session builds both, so it cannot do the one alone.
      const both = start.flatMap((r) => rowsNamed(i.rows, r) ?? []).find((r) => out.some((o) => rowsNamed(i.rows, o)?.includes(r)));
      return both && `it starts PR-${both} and leaves it out`;
    };
    const plain = (x: Said) => x.go === 'plain' && !(under && before === under.turn && under.offer.last);
    const itself = means === undefined ? undefined : readTyped(t.text, undefined, ctx, known);
    const alone = itself && 'said' in itself ? itself.said : undefined; // what the script reads in it by itself
    const owned = (ours && (!two || near)) || pausesByName(t.text);
    const sure = owned && !(alone && (unfit(alone) || plain(alone)));
    const got = readTyped(t.text, means, ctx, known, sure);
    if ('why' in got) {
      unread(got.why);
      continue;
    }
    const s = got.said;
    if (owned && alone && !sure) {
      s.out = [...new Set([...s.out, ...alone.out.filter(isRow)])];
      s.start = s.start.filter((x) => !s.out.includes(x));
      if (alone.pause) s.pause = true;
    }
    if (i.dropped?.(t.uuid)) Object.assign(s, { start: [], takeOver: undefined });
    const [start, out] = [mine(s.start), mine(s.out)];
    if (two && means === undefined && !near && (s.go || [...s.start, ...s.out].some((x) => !x.startsWith('CUL-')))) {
      unread('two projects have been open in this chat, and it stands under neither one\'s list or brief');
      continue;
    }
    // And once an update has taken in a word that may be another's, that update carries what it was settled as.
    if (posted && !owned && means === undefined) continue;
    const guessed = !!itself && (!sure || !alone || isNothing(alone)); // only `heard` says what it moves here
    const bad = guessed ? whyNotStarted(t.text, start.flatMap((x) => rowsNamed(i.rows, x) ?? [x]), i.rows, ours && near) : undefined;
    if (bad) {
      unread(`\`heard\` says "${means}" for it, and ${bad}. Ask for "go ${start.join(' ')}"`);
      continue;
    }
    const misfit = unfit(s);
    if (misfit) {
      unread(misfit);
      continue;
    }
    for (const x of out) for (const r of rowsNamed(i.rows, x) ?? []) ev.outs.set(r, later(ev.outs.get(r), at));
    if (s.pause) ev.pause = later(ev.pause, at);
    for (const x of start) for (const r of rowsNamed(i.rows, x)!) ev.starts.set(r, later(ev.starts.get(r), at));
    if (posted) continue;
    for (const x of start) for (const r of rowsNamed(i.rows, x)!) if (!(ms(ev.picks.get(r)?.at) > ms(at))) ev.picks.set(r, { id: t.uuid, at });
    if (s.takeOver && !(ms(ev.takeOver?.at) > ms(at))) ev.takeOver = { id: t.uuid, at };
    if (means !== undefined && !owned) ev.carry = true;
    if (means !== undefined) ev.took.push(`${quote} as ${inWords(s)}${s.go && !ours ? `, for ${named.alias}: it starts nothing here` : ''}`);
    if (!s.go || !ours) continue;
    if (plain(s)) unread(`${under ? 'something was said after the list' : 'no list was printed above it'}, so a plain "go" could answer that. Say which rows it starts`);
    else if (!under) unread("no list of this project's rows was printed above it", true);
    else ev.gos.push({ offer: under.turn.uuid, go: t.uuid, at });
  }
  return ev;
}
