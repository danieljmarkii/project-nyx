// The dispatcher's memory: its `**/dispatch run**` status updates (CUL-1615, scope items
// 1, 3, 4 and 5). Writes the closing lines from facts, reads them back, refuses an update that
// would lie, and compares what the updates remember with what GitHub says. Pure.
//
// WHY. The retro (CUL-1606 F2) found the memory drifting in a dispatcher that never
// compacted: merged rows carried forward for a day, six launches recorded with no session id,
// 49 composed timestamps in the future. Each of those is a line this module either writes
// from a fact or refuses.
//
// AS LINEAR STORES THEM (CUL-3367). Linear turns an id into a link, a list into bullets, and a
// session bolds what it likes; 40 of 552 launch lines in the project's own history were passed
// over for that, and a row whose launch is not seen starts a second time. So every line is read
// with its marks off, in parts, and one that opens like a launch and cannot be read is named.
//
// WHAT A CLOSING LINE CARRIES is a word the PM typed and when. Each entry has its own time, so
// the newest word about a row wins across sessions (go.ts), and an entry nobody can date takes
// the time of the update that carries it, never none.

import type { Pointer } from './go.ts';
import { normRow } from './page.ts';
import type { Launch, PrFact, SessionBucket } from './plan.ts';
import { utc, type Created } from './record.ts';

// 400K, as it was until 2026-10-08 (CUL-3367 R2, the PM's yes on its merge). At 150K the
// check ran first and refused a typed go (2026-12-24), and it saved nothing: a fresh
// dispatcher held 279K before its first brief. The platform shortens a session the PM opened
// at about 367K, so this mostly serves one another session opened (left alone to about 784K).
export const HANDOFF_TOKENS = 400_000;

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
const HOUR = 3600_000;
const ISO = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z\b/g;
// A line with its marks off: links, issue tags, bold, code, a bullet or a number, an escape.
const plain = (s: string) =>
  s
    .replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/<\/?issue\b[^>]*>/gi, '')
    .replace(/[*`]/g, '')
    .replace(/\\([^A-Za-z0-9\s])/g, '$1')
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/, '')
    .trim();

export type LaunchLine = { row: string; issue?: string; session?: string; branch?: string; at?: string; how?: string; raw: string };
const ROW = String.raw`\d{2}[a-z]?(?:\s*\+\s*(?:PR-)?\d{2}[a-z]?)*`;
const rowName = (s: string) => s.replace(/PR-/g, '').split('+').map((x) => normRow(x.trim())).join(' + ');

// `PR-23a · CUL-1538 · session session_… · branch claude/… · 2026-10-05T23:27:10Z · picked`
// (`adhoc` or a `CUL-NNN` stands in for `PR-NN` on a `--row` launch; `PR-03 + 04` is one row).
export function parseLaunchLines(text: string): LaunchLine[] {
  return text.split('\n').flatMap((raw) => {
    const items = plain(raw).split(/\s+·\s+/);
    const row = new RegExp(`^PR-(${ROW})$`).exec(items[0])?.[1];
    if (!row && !/^(?:adhoc|CUL-\d+)$/.test(items[0])) return [];
    const first = (re: RegExp) => items.map((x) => re.exec(x)?.[1]).find(Boolean);
    const session = first(/^session (session_\w+)/);
    const branch = first(/^branch (claude\/\S+)/);
    if (!session && !branch) return [];
    const how = /^(picked|queued|auto|adhoc|go)$/.exec(items.at(-1)!)?.[1];
    return [{ row: row ? rowName(row) : items[0], issue: first(/^(CUL-\d+)\b/), session, branch, at: first(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z)\b/), how, raw }];
  });
}

// Lines that tell of a launch in no form this reads, and name none of the sessions or branches
// already known: one that opens like a launch, or that names a session beside a branch (three of
// 974 real updates told a start inside a sentence, and each named both).
export function unreadLaunches(text: string, known: Set<string>): string[] {
  const read = new Set(parseLaunchLines(text).map((l) => l.raw));
  const opens = /^(?:\|\s*)?(?:(?:re)?(?:launch|start)(?:ed|ing)\b|PR-\d|adhoc\b|CUL-\d)/i;
  return text.split('\n').filter((raw) => {
    const names = raw.match(/\bsession_\w+|\bclaude\/[\w-]+/g) ?? [];
    const both = names.some((n) => n.startsWith('session_')) && names.some((n) => n.startsWith('claude/'));
    return !read.has(raw) && names.length > 0 && !names.some((n) => known.has(n)) && (both || opens.test(plain(raw)));
  }).map((raw) => plain(raw).slice(0, 120));
}

// The last line that opens with the key: a digest above may use the same word.
export function closingLine(text: string, key: string): string | undefined {
  return text.split('\n').map(plain).filter((l) => l.startsWith(`${key}:`)).at(-1)?.slice(key.length + 1).trim();
}
const isNone = (line: string) => /^(?:none|nothing)\b/i.test(line) || /^[—–-]?$/.test(line);

// A row's title as an entry carries it: its first words, with no mark a line is split at.
export const titleOf = (what: string) => what.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').slice(0, 6).join(' ');

// `PR-07 (2026-12-26T05:00:00Z), CUL-3247`: a row or an issue, and when the PM typed it, then for
// a row that is queued its title's first words. `odd` is an entry with words of its own ("after
// PR-10 merges"), which no form holds.
type Item = { name: string; at?: string; what?: string };
function itemsIn(line?: string): { items: Item[]; odd: string[] } {
  const out: { items: Item[]; odd: string[] } = { items: [], odd: [] };
  if (!line || isNone(line)) return out;
  for (const part of line.split(/,(?![^(]*\))/).map((x) => x.trim())) {
    const m = new RegExp(`^(?:(CUL-\\d+)|(?:PR-)?(${ROW}))(?:\\s*\\(([^()]*)\\))?$`).exec(part);
    const [when, what] = m?.[3]?.split(' · ') ?? [];
    const at = utc(when);
    if (!m || (when !== undefined && !at)) out.odd.push(part);
    else out.items.push({ name: m[1] ?? rowName(m[2]), ...(at ? { at } : {}), ...(what ? { what } : {}) });
  }
  return out;
}

// The `Check-in:` time, read from the routines list, never remembered: the earliest
// future routine that wakes this session with this project's check-in, or with its weekday
// update. One set in a chat that ran the project before wakes that chat, not this one.
export type Trigger = { prompt?: string; nextRunAt?: string | null; enabled?: boolean; session?: string };
export function checkInFrom(triggers: Trigger[], alias: string, now: string, self?: string, which: 'check-in' | 'progress' = 'check-in'): string | undefined {
  const t = triggers
    .filter((x) => x.enabled !== false && x.nextRunAt && new Date(x.nextRunAt).getTime() > new Date(now).getTime())
    .filter((x) => !self || !x.session || x.session === self)
    .filter((x) => (x.prompt ?? '').startsWith(`/dispatch wake · ${alias} · ${which}`))
    .map((x) => x.nextRunAt!)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime()); // never lexical (C-40)
  return t[0];
}

// A project's posted updates, newest first, each dated by Linear's own `createdAt`: a session
// writes the time in the body, and one written an hour early would put a pause before the go it
// stops.
export type Post = { body: string; at: string };
export type RawPost = { body: string; createdAt: string };
// By their first line: a run's, and a pause's (`/dispatch pause`, posted by whichever session
// the PM typed it in). A run's closing lines carry the pause on, so it outlives the 14 days of
// updates a run reads and the session that heard it.
export const runPosts = (posts: Post[]) => posts.filter((p) => /^\*\*\/dispatch run\*\*/.test(p.body.trim()));
export const isMemory = (body: string) => /^\*\*\/dispatch (?:run|pause)\*\*/.test(body.trim());

const POINTER = /^(session_\w+) · offer ([0-9a-f-]{36}) · go ([0-9a-f-]{36})(?: · (\S+))?$/;
export function parseGoLine(line?: string): Pointer | undefined {
  const m = POINTER.exec(plain(line ?? ''));
  const at = utc(m?.[4]);
  return m ? { session: m[1], offer: m[2], go: m[3], ...(at ? { at } : {}) } : undefined;
}
export const goLine = (p?: Pointer) => `Go: ${p ? `${p.session} · offer ${p.offer} · go ${p.go}${p.at ? ` · ${p.at}` : ''}` : 'none'}`;

export type Entry = { name: string; at: string; what?: string };
export type Carried = {
  go: Pointer[]; // every update's, newest first: one posted before its reads were made may say none
  pauses: string[];
  out: (Entry & { posted: string })[]; // `posted`: when the update that lists it was
  queued: Entry[]; // the newest run's alone: a row that left the queue left it
  // A session → the last message typed in it that an update took in, and when that was posted.
  readTo: Map<string, { id?: string; at?: string; posted: string }>;
  notes: string[];
};

// What the updates remember. A `none` in a newer one takes nothing back, since every entry is
// dated and only a newer word does (two sessions can post close together).
export function carriedIn(posts: Post[]): Carried {
  const runs = runPosts(posts);
  const out: Carried = { go: [], pauses: posts.filter((p) => /^\*\*\/dispatch pause\*\*/.test(p.body.trim())).map((p) => p.at), out: [], queued: [], readTo: new Map(), notes: [] };
  // A time nobody can read, or one later than the update that says it, is that update's own.
  const dated = (p: Post, at?: string) => (at && !(ms(at) > ms(p.at)) ? at : p.at);
  for (const p of runs) {
    const go = parseGoLine(closingLine(p.body, 'Go'));
    if (go) out.go.push(go);
    const paused = closingLine(p.body, 'Paused');
    if (paused !== undefined && !isNone(paused)) out.pauses.push(dated(p, utc(paused)));
    const left = itemsIn(closingLine(p.body, 'Left out'));
    for (const x of left.items) out.out.push({ name: x.name, at: dated(p, x.at), posted: p.at });
    for (const x of left.odd.flatMap((o) => o.match(new RegExp(`CUL-\\d+|PR-${ROW}`, 'g')) ?? [])) out.out.push({ name: x.startsWith('CUL-') ? x : rowName(x), at: p.at, posted: p.at });
    // One from before this line existed took in everything typed until it was posted. One that
    // names no session read nobody: a chat can post for a project another one runs.
    const [who, id, at] = closingLine(p.body, 'Read to')?.split(' · ') ?? [];
    const by = sessionIn(who ?? closingLine(p.body, 'Dispatcher'));
    if (by && !out.readTo.has(by)) out.readTo.set(by, who === undefined ? { at: p.at, posted: p.at } : { ...(at && { id, at: utc(at) }), posted: p.at });
  }
  const queued = itemsIn(closingLine(runs[0]?.body ?? '', 'Queued'));
  // One with no time of its own has waited since the oldest update in a row that carries it so.
  const since = (name: string) => {
    let at = runs[0].at;
    for (const p of runs) {
      if (!itemsIn(closingLine(p.body, 'Queued')).items.some((x) => x.name === name && !x.at)) break;
      at = p.at;
    }
    return at;
  };
  out.queued = queued.items.map((x) => ({ ...x, at: x.at ? dated(runs[0], x.at) : since(x.name) }));
  out.notes = queued.odd.map((o) => `"${o}" on the last \`Queued:\` line is not carried on. Ask for "go <row>", and write what it waits for in that issue's \`waits\``);
  return out;
}

// Which session runs the project now: the one the newest update that names one hands it to or
// was posted by. This one takes it over on the PM's typed "take over" (a typed `/sweep`, on
// Loose ends) or when that session is gone, failed, or two days silent.
const sessionIn = (line?: string) => /\bsession_\w+/.exec(line ?? '')?.[0];
const SILENT = 48 * HOUR;
export type Owner =
  // `from`: the session it was taken from, whose last words nobody has read. `unread`: whether the
  // one that handed it over is still there to pass on what is typed in it.
  | { mine: true; from?: string; unread?: string }
  | { mine: false; session?: string; at?: string; unread?: string };
export function whoRuns(i: { posts: Post[]; self?: string; sessions: Record<string, SessionBucket>; takeOver?: string; now: string }): Owner {
  const last = runPosts(i.posts).flatMap((p) => {
    const by = sessionIn(closingLine(p.body, 'Dispatcher'));
    const session = sessionIn(closingLine(p.body, 'Successor')) ?? by;
    return session ? [{ named: { session, at: p.at }, by }] : [];
  })[0];
  const named = last?.named;
  const dead = (s: string) => i.sessions[s] === 'gone' || i.sessions[s] === 'failed';
  if (!named) return { mine: true };
  // Handed to this one: a word typed on in the chat it came from is that chat's to post while it
  // is there, and once it is not, nobody's.
  if (named.session === i.self) {
    const by = last.by !== i.self ? last.by : undefined;
    return { mine: true, ...(!by ? {} : dead(by) ? { from: by } : i.sessions[by] ? {} : { unread: `whether ${by}, which handed this over, is still there (get_session, into \`sessions\`; "gone" when there is none or it is archived)` }) };
  }
  if (!i.self) return { mine: false, ...named, unread: "this session's own id (get_session with no id, into `dispatcher`)" };
  if (ms(i.takeOver) > ms(named.at)) return { mine: true, from: named.session };
  const bucket = i.sessions[named.session];
  if (!bucket) return { mine: false, ...named, unread: `whether ${named.session} still runs this project (get_session, into \`sessions\`; "gone" when there is none or it is archived)` };
  if (dead(named.session) || ms(i.now) - ms(named.at) > SILENT) return { mine: true, from: named.session };
  return { mine: false, ...named };
}

export type Closing = {
  dispatcher: string;
  teach?: string; // a row id, or none
  checkIn?: string; // from checkInFrom
  go?: Pointer; // the newest one known; go.ts proves it again wherever it is read
  pausedAt?: string; // a pause that stands
  out: Entry[]; // what the PM took out
  queued: Entry[]; // what the PM picked, and has not started
  readTo?: { session: string; id?: string; at?: string }; // this session, and the last message typed here that these lines take in
  successor?: string; // hand-off: the fresh dispatcher's session id
};

const nameOf = (n: string) => (n.startsWith('CUL-') ? n : `PR-${n}`);
const entries = (xs: Entry[]) => xs.map((x) => `${nameOf(x.name)} (${x.at}${x.what ? ` · ${x.what}` : ''})`).join(', ') || 'none';
export function closingLines(c: Closing): string[] {
  return [
    `Dispatcher: ${c.dispatcher}`,
    ...(c.successor ? [`Successor: ${c.successor}`] : []),
    `Teach: ${c.teach ? `PR-${c.teach}` : 'none'}`,
    `Check-in: ${c.checkIn ?? 'none'}`,
    goLine(c.go),
    `Paused: ${c.pausedAt ?? 'none'}`,
    `Left out: ${entries(c.out)}`,
    `Queued: ${entries(c.queued)}`,
    `Read to: ${c.readTo ? [c.readTo.session, ...(c.readTo.id && c.readTo.at ? [c.readTo.id, c.readTo.at] : ['none'])].join(' · ') : 'none'}`,
  ];
}

// The lines that hold what the PM said, where the newest update says something else: one is due
// at once, since a machine that is replaced keeps only what was posted.
export function due(newest: Post | undefined, c: Closing): string[] {
  const line = (key: string) => closingLine(newest?.body ?? '', key);
  // A hand over has said who runs it from here.
  const was = (key: string) => (key === 'Dispatcher' ? sessionIn(line('Successor')) : undefined) ?? line(key) ?? 'none';
  return closingLines(c)
    .map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)])
    .filter(([key, now]) => ['Dispatcher', 'Go', 'Paused', 'Left out', 'Queued'].includes(key) && now !== was(key) && !(key === 'Dispatcher' && !newest))
    .map(([key]) => key);
}

export function launchLine(l: Launch): string {
  const head = /^CUL-\d+$/.test(l.row) ? 'adhoc' : `PR-${l.row}`;
  return `* ${head} · ${l.issue} · session ${l.session} · branch ${l.branch} · ${l.at} · ${l.how ?? 'picked'}`;
}

// Scope item 3: the update is refused, whole, when any of these fails.
// `now` is the machine's clock: the launches it lists were made after the facts were read.
// `closing`: what this run worked out. The next dispatcher reads who runs the project, the go,
// the pause and the rows picked or taken out from these lines alone, so each one is the line
// `plan` printed or nothing is. `started`: the sessions this one started for the project that no
// update lists yet; `made`: every session it started, the only ones it can hand over to;
// `known`: those and the ones the facts name, the only ones a launch line can be about; and
// `open`: typed messages nobody has settled.
export function validateStatusUpdate(text: string, facts: { now: string; closing: Closing; started?: Created[]; made?: string[]; known?: string[]; open?: string[] }): string[] {
  const errors: string[] = [...(facts.open ?? []).map((x) => `not settled: ${x}`)];
  if (!/^\*\*\/dispatch run\*\*/.test(text.trim())) errors.push('the first line is not **/dispatch run**');
  const lines = parseLaunchLines(text);
  for (const l of lines) {
    if (!l.session) errors.push(`a launch line with no session id: "${plain(l.raw)}"`);
    else if (facts.known && !facts.known.includes(l.session)) errors.push(`the launch line for ${l.session}: nothing here says that session was started (one that was goes into \`launches\` first)`);
    if (!l.branch) errors.push(`a launch line with no branch: "${plain(l.raw)}"`);
    if (!l.at) errors.push(`a launch line with no UTC time: "${plain(l.raw)}"`);
    if (!l.issue) errors.push(`a launch line with no issue: "${plain(l.raw)}"`);
  }
  for (const s of facts.started ?? []) {
    const l = lines.find((x) => x.session === s.session);
    const row = s.row && normRow(s.row);
    if (!l) errors.push(`no launch line for ${s.session}, started here at ${s.at}${row ? ` for PR-${row}` : s.issue ? ` for ${s.issue}` : ''}`);
    else if ((row && !l.row.split(' + ').includes(row)) || (!row && s.issue && l.issue !== s.issue) || (s.branch && l.branch !== s.branch))
      errors.push(`the launch line for ${s.session} says ${/^\d/.test(l.row) ? `PR-${l.row}` : l.issue} on ${l.branch}, and it was started for ${row ? `PR-${row}` : s.issue}${s.branch ? ` on ${s.branch}` : ''}`);
  }
  const printed = closingLines(facts.closing);
  for (const line of text.split('\n')) {
    if (printed.includes(plain(line)) || /^(Check-in|Successor):/.test(plain(line))) continue; // plan's own lines, and a check-in is in the future by design
    for (const t of line.match(ISO) ?? []) if (ms(t) > ms(facts.now) + 60_000) errors.push(`${t} is ahead of the clock (${facts.now})`);
  }
  for (const line of printed) {
    const key = line.slice(0, line.indexOf(':'));
    const said = closingLine(text, key);
    if (said === undefined) errors.push(`no ${key}: line`);
    else if (`${key}: ${said}` !== line) errors.push(`${key}: is not the line plan printed ("${line}")`);
    else if (key === 'Dispatcher' && !sessionIn(said)) errors.push('Dispatcher: names no session. Put this session\'s own id (get_session with no id) into `dispatcher`, and run plan again');
  }
  // A hand off names the session this one started for it, never a blank or itself.
  const successor = closingLine(text, 'Successor');
  if (successor !== undefined && (!/^session_\w+$/.test(successor) || successor === facts.closing.dispatcher || (facts.made && !facts.made.includes(successor))))
    errors.push(`Successor: "${successor}" is no session started here`);
  return errors;
}

// Scope item 4: what the updates remember, against GitHub. Every disagreement is a
// line in the digest; none of them is fixed silently.
export type MemoryInput = {
  slugs: string[]; // the alias's slug, and the full name's for pages whose branches predate the alias
  updates: string[]; // the `**/dispatch run**` bodies, newest first
  branches: string[]; // remote branches, `claude/<slug>-pr*` and `claude/<slug>-adhoc-*`
  prs: PrFact[];
  mergedRows: Map<string, number>; // row → merged PR number
  now: string;
  since: string; // the oldest update read: a closed PR opened before it has no line to check against
};

export function memoryCheck(input: MemoryInput): string[] {
  const out: string[] = [];
  const launches = input.updates.flatMap(parseLaunchLines);
  const known = new Set(launches.map((l) => l.branch).filter(Boolean));
  const own = new RegExp(`^claude/(?:${input.slugs.join('|')})-(?:pr(\\d{2}[a-z]?)|adhoc)-\\d{8}[a-z0-9]*$`);
  const seen = new Set<string>();
  const heads = [...input.branches, ...input.prs.filter((p) => p.state === 'open' || ms(p.createdAt) >= ms(input.since)).map((p) => p.headRef)];
  for (const b of heads) {
    if (seen.has(b) || !own.test(b)) continue;
    seen.add(b);
    if (!known.has(b)) {
      const pr = input.prs.find((p) => p.headRef === b);
      out.push(`${b}${pr ? ` (#${pr.number}, ${pr.state})` : ''} has no launch line: a launch never recorded`);
    }
  }
  for (const l of launches) {
    const name = nameOf(l.row);
    if (!l.session) out.push(`the launch of ${name} (${l.at ?? 'no time'}) names no session`);
    const b = l.branch && own.exec(l.branch)?.[1];
    if (b && !l.row.split(' + ').includes(normRow(b))) out.push(`the launch line says ${name}, its branch ${l.branch} says PR-${b}`);
    const age = Math.floor((ms(input.now) - ms(l.at)) / HOUR);
    if (l.branch && age >= 2 && !heads.includes(l.branch)) out.push(`${name}'s branch ${l.branch} is not on the remote, ${age}h after its launch`);
  }
  const newest = input.updates[0] ?? '';
  for (const { name } of itemsIn(closingLine(newest, 'Queued')).items) {
    const n = input.mergedRows.get(name);
    if (n) out.push(`Queued: still names PR-${name}, merged as #${n}`);
  }
  const checkIn = utc(closingLine(newest, 'Check-in'));
  if (checkIn && ms(checkIn) > ms(input.now) + 26 * HOUR) out.push(`Check-in: ${checkIn} is more than a day ahead, so it was composed, not read`);
  return out;
}

// Scope item 5: a session past HANDOFF_TOKENS finishes this run, then hands over. Nothing
// here refuses (R2): the lines are printed last, after everything the run is for, and a size
// that could not be read says so and stops nothing.
export function handoffLines(tokens: number | undefined, project: string, alias: string, closing: Closing): string[] {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens)) return ['Size: not read, and it holds nothing.'];
  if (tokens < HANDOFF_TOKENS) return [];
  return [
    `Hand over after this run: this session holds ${tokens} tokens, past ${HANDOFF_TOKENS}. Finish everything above first, launches and the status update included. Then:`,
    `  1. create_session in this session's environment, prompt \`/dispatch ${project}\`.`,
    '  2. Post one **/dispatch run** status update ending in these lines, the new id filled in (check-update first):',
    ...closingLines({ ...closing, successor: '<the new session id>' }).map((l) => `       ${l}`),
    `  3. Delete this session's \`/dispatch progress · ${alias}\` trigger; the successor arms its own.`,
    `  4. Tell the PM in one line that ${alias} carries on in the new session, that a go, a skip, a pause, an apply and a merge are typed there from now on, and to leave this chat open until the rows it started have landed: they report here. Then stop. Step 0 forwards every later wake.`,
  ];
}

// An issue id in a PR's title or body closes that issue when the PR merges (CLAUDE.md,
// CUL-1397, measured), and a closing word makes no difference: #1082's pasted dry run said
// "close CUL-1247" and its merge closed CUL-1247. Text bound for a PR body therefore breaks
// every id except the ones the PR finishes (`keep`) with a non-breaking hyphen, so no parser
// reads it as a reference and a reader still does.
const ISSUE_ID = /\b(CUL)-(\d+)\b/gi;
export function prSafe(text: string, keep: string[] = []): string {
  return text.replace(ISSUE_ID, (m: string, k: string, n: string) => (keep.includes(m.toUpperCase()) ? m : `${k}\u2011${n}`));
}
