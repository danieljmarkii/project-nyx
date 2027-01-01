// An answer typed in dispatch counts for the session that asked (CUL-3228; PM, 2026-12-24,
// docs/dispatch-retro-2026-12.md § 7, decision 1). Plans and rulings only. Pure.
//
// WHAT IT REPLACES. A plan's go counted only where it was typed, in the session that asked, so
// the PM opened every one that stopped: about eleven times in pilot 2.
//
// HOW. Nobody passes the answer on.
//   the ask      what the session printed: a header, its text, and the words that answer it. Its
//                number is made from all of that, so a changed question has another number.
//   shown        dispatch prints the same block, whole, in its own chat.
//   the answer   the PM types `answer 4812 go` there.
//   the pointer  dispatch sends the session three ids and not a word of the answer.
//   the check    the session reads both messages from the platform, and `prove` below decides.
//
// WHAT STANDS IN FOR THE ANSWER: nothing. The platform stamps who typed a message and no session
// can write that stamp (go.ts, whyNotTyped), so what a session says, posts, relays or seeds is
// refused by it. The number ties the PM's own words to the exact text, and the text dispatch
// showed is compared with the session's own, letter for letter.
//
// A merge and a database change are not answered this way: both stay typed where they run. Nothing
// this proves is the `merge` or the `apply <NNN>` those rules wait for, and that is the rule. The
// words refused in an ask and in an answer are a tripwire before it, and no list of words is whole.
//
// STATED BLIND SPOTS (C-38):
//   - A second thought typed in dispatch after the answer ("wait, not yet") is not in the two
//     messages read. What was typed since is printed beside the pointer, before it goes out and
//     after, and the dispatcher holds it or sends the PM to that session.
//   - An ask can speak of text it does not hold ("the plan I posted above"), and that text can change
//     under the same number. A plan has to hold its files, so a bare reference is refused; a ruling's
//     words are the asker's, told to put the whole question in.
//   - What dispatch says around the block is not checked. It could describe the question badly;
//     the question itself is there whole.
//   - The number has four digits, so two asks can share one, once in nine thousand pairs. The
//     exact text is still compared, and `toShow` prints neither of two that do.
//   - What the words mean is the session's to read, as it would read them typed in its own chat.

import { createHash } from 'node:crypto';

import { platformId, whyNotTyped } from './go.ts';
import { eventKey, textOf, type RawEvent, type SessionRecord, type Turn } from './record.ts';
import { answersIn } from './words.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();

export const KINDS = ['plan', 'ruling'] as const;
export type Kind = (typeof KINDS)[number];
export type Ask = { code: string; alias: string; row: string; kind: Kind; body: string };

// ---- the block ------------------------------------------------------------------------------

const HEAD = /^\*\*Ask (\d{4}) · (.+) · (PR-\d{2}[a-z]?|CUL-\d+) · (plan|ruling)\*\*$/;
const CLOSE = /^\*\*Type "answer (\d{4}) (?:go|a)"/;
const closeOf = (code: string, kind: Kind) => `**Type "answer ${code} ${kind === 'plan' ? 'go' : 'a'}" in dispatch, or answer in this session.** Any words can follow the number.`;
// Space at a line's end, and blank lines around the text, are nobody's meaning.
const tidy = (s: string) => s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').replace(/^\n+|\n+$/g, '');

export function codeOf(a: Omit<Ask, 'code'>): string {
  const sum = createHash('sha256').update(JSON.stringify([a.alias, a.row, a.kind, a.body])).digest();
  return String(1000 + (sum.readUInt32BE(0) % 9000));
}

// A question about a merge or a database change, which no answer here can give.
const NOT_HERE = /\bsquash[- ]?merge|\bmerge now\b|\bship #?\d|\bapply (?:the )?migrations?\b|\b(?:can|may|shall|should|could) (?:I|we) (?:now )?(?:merge|apply|deploy|ship)\b|\bapply migration\b|\brun (?:the )?migration\b|\bapply\s+(?:migration\s+)?\d{3}\b|\bmerge\s+(?:#?\d|it\b|this\b|(?:the |my |this )?(?:PR|pull request)\b)|\bto merge\s*(?:[?.!)]|$)|\bself-merge: held\b/im;

export const blockOf = (a: Ask) => [`**Ask ${a.code} · ${a.alias} · ${a.row} · ${a.kind}**`, '', a.body, '', closeOf(a.code, a.kind)].join('\n');

// What a chat may not draw: a tag, a comment, a picture, a link's title or note, words behind a code
// fence, an invisible character. The PM answers what they saw, so anything that could be one is refused
// and nothing is read past. In code marks a tag is drawn as it stands.
const TAG = /<[a-z!/?]/i;
const outsideCode = (s: string) => s.replace(/\\[^]/g, ' ').replace(/```[^]*?```|`[^`\n]*`/g, ' ');
function hides(body: string): string | undefined {
  const drawn = outsideCode(body);
  if (TAG.test(drawn)) return 'a tag or a comment';
  if (/!\[|\]\([^)]*[\s(]|^[\s>*+\-\d.)]*\[[^\]]+\]:/m.test(drawn)) return "a picture, or a link's title or note";
  if (/^[\s>*+\-\d.)]*(?:```|~~~)[^\n`]*\S[ \t]+\S/m.test(body)) return 'words after a code fence';
  return /\p{Cf}/u.test(body.replace(/(?<=[\p{Extended_Pictographic}\ufe0f])\u200d/gu, '')) ? 'an invisible character' : undefined;
}

export function makeAsk(i: { alias: string; row: string; kind: string; body: string }): { ask: Ask; block: string } | { why: string } {
  const kind = KINDS.find((k) => k === i.kind);
  if (!kind) return { why: `"${i.kind}" is no kind of ask: plan or ruling` };
  const a = { alias: i.alias.trim(), row: i.row.trim(), kind, body: tidy(i.body) };
  if (!a.body) return { why: 'it asks nothing' };
  const lines = a.body.split('\n');
  if (lines.some((l) => HEAD.test(l) || CLOSE.test(l))) return { why: 'its text holds another ask' };
  const unseen = hides(a.body);
  if (unseen) return { why: `part of its text would not show in a chat (${unseen}). Put a tag in code marks, and write a link plainly` };
  if (kind === 'plan' && !/^\s*\*\*Files\.?\*\*/m.test(a.body)) return { why: 'a plan is asked whole, with its **Files.** in it, never by pointing at where it was posted' };
  const no = NOT_HERE.exec(a.body.replace(/`/g, ''));
  if (no) return { why: `it says "${no[0].trim()}", and a merge or a database change is typed where it runs. Take that out of the ask, and ask for it by the rule it has` };
  const ask = { code: codeOf(a), ...a };
  const block = blockOf(ask);
  // Read back, so what is printed is what the check will find.
  const back = readAsks(block);
  return back.length === 1 && same(back[0], ask) ? { ask, block } : { why: 'its project or row is in no form an ask can carry (PR-07 or CUL-123)' };
}

export const same = (a: Ask, b: Ask) => a.code === b.code && a.alias === b.alias && a.row === b.row && a.kind === b.kind && a.body === b.body;

// Every whole ask in a message, in order. One that was cut, quoted or reworded is none: its
// number no longer fits its text.
export function readAsks(text: string): Ask[] {
  const out: Ask[] = [];
  let open: { head: RegExpExecArray; from: number } | undefined;
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd());
  lines.forEach((l, n) => {
    const head = HEAD.exec(l);
    if (head) open = { head, from: n + 1 };
    else if (open && CLOSE.exec(l)?.[1] === open.head[1]) {
      const [, code, alias, row, kind] = open.head;
      const a = { alias, row, kind: kind as Kind, body: tidy(lines.slice(open.from, n).join('\n')) };
      if (a.body && codeOf(a) === code && l === closeOf(code, a.kind)) out.push({ code, ...a });
      open = undefined;
    }
  });
  return out;
}

// Those the PM could see: under a tag that a chat may fold or hide, none is.
export const asksShown = (text: string): Ask[] =>
  readAsks(text).filter((a) => !TAG.test(outsideCode(text.replace(/\r\n?/g, '\n').split(blockOf(a).split('\n')[0])[0])));

// ---- the proof, made by the session that asked --------------------------------------------------

type Own = Pick<SessionRecord, 'turns' | 'whole' | 'from'>;
// What this session asks now: the last ask it printed. An earlier one is over.
export function ownAsk(turns: Turn[]): { ask: Ask; at: string } | undefined {
  for (const t of [...turns].reverse()) {
    const ask = t.who === 'session' ? readAsks(t.text).at(-1) : undefined;
    if (ask) return { ask, at: t.stamp ?? t.at };
  }
  return undefined;
}

export type Pointer = { session: string; shown: string; answer: string };
export type Reader = (session: string, uuid: string) => RawEvent | 'missing' | undefined;
export type Proof = { words: string; ask: Ask; at: string } | { reads: string[] } | { why: string };

export function prove(p: Pointer, own: Own, read: Reader, now: string): Proof {
  const mine = ownAsk(own.turns);
  if (!mine) return { why: `this session's record holds no ask${own.whole ? '' : `, and begins at ${own.from ?? 'a time it does not say'}`}` };
  const { ask } = mine;
  const [shown, typed] = [read(p.session, p.shown), read(p.session, p.answer)];
  const reads = [...(shown ? [] : [p.shown]), ...(typed ? [] : [p.answer])].map((id) => `get_event · session_id ${p.session} · event_uuid ${id}`);
  if (reads.length) return { reads };
  if (shown === 'missing') return { why: `${p.session} holds no message ${p.shown}` };
  if (typed === 'missing') return { why: `${p.session} holds no message ${p.answer}` };
  const [s, t] = [shown as RawEvent, typed as RawEvent];

  const untyped = whyNotTyped(t, p.session);
  if (untyped) return { why: `the answer ${untyped}` };
  const said = s.assistant?.internal_anthropic_catchall;
  if (!said || said.message?.role !== 'assistant' || said.parent_tool_use_id) return { why: 'what it points at as shown is nothing that session said' };
  if (!asksShown(textOf(said.message.content)).some((x) => same(x, ask))) return { why: `ask ${ask.code} was not shown there as it stands here, whole and unchanged` };

  const text = textOf(t.user!.internal_anthropic_catchall!.message!.content);
  const got = answersIn(text);
  if (!got) return { why: 'what was typed there is no "answer" to a number' };
  if ('why' in got) return { why: `what was typed there does not read as an answer: ${got.why}` };
  const words = got.answers.find((a) => a.code === ask.code)?.words;
  if (!words) return { why: `it answers ${got.answers.map((a) => a.code).join(' and ')}, and this session asks ${ask.code}` };

  // Asked, shown, typed, now: in that order. An answer to the same words asked once before is not one
  // to this ask. A time nobody can read fails every comparison, so it is refused.
  const [asked, showed, at] = [ms(mine.at), ms(s.created_at), ms(t.created_at)];
  if (!(asked <= showed)) return { why: 'it was shown there before this session asked it' };
  if (!(showed <= at)) return { why: 'it was typed before the ask was shown there' };
  if (!(at <= ms(now))) return { why: 'it carries no time before now' };
  const since = own.turns.find((x) => x.who === 'person' && !(ms(x.stamp ?? x.at) <= at));
  if (since) return { why: `the PM typed in this session after it ("${clip(since.text)}"), and the newest word is the one that counts` };
  return { words, ask, at: t.created_at! };
}

const clip = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, 80);

// ---- dispatch's half ---------------------------------------------------------------------------

export type Asked = { session: string; at: string; ask: Ask };

// The newest ask of each other session, from what the platform gave of it here.
export function asksRead(rec: Pick<SessionRecord, 'events'>, self: string): Asked[] {
  const newest = new Map<string, Asked>();
  for (const [key, ev] of rec.events) {
    const session = key.split(' ')[0];
    const said = ev.assistant?.internal_anthropic_catchall;
    if (session === self || !said || said.parent_tool_use_id || !ev.created_at) continue;
    const ask = readAsks(textOf(said.message?.content)).at(-1);
    if (ask && !(ms(newest.get(session)?.at) > ms(ev.created_at))) newest.set(session, { session, at: ev.created_at, ask });
  }
  return [...newest.values()];
}

// An ask a session made and never said (CUL-3703): `answerCli.ts ask` prints the block for it to say, and
// four times on Record it stayed in the command's output, which the PM is not shown and nobody can answer.
// The platform keeps the command and not what it answered, so it is found by that, and what is said of it
// is only that: a refused one looks the same. `at`: when it ran. `on`: the session has gone on since, so
// the block is not simply the next thing it says.
const ASK_RUN = /(?:^|[\n;&|(])\s*(?:node\s[^\n;&|]*?)?["']?(?:[\w.$~{}-]*\/)*answerCli\.ts["']?\s+ask\s+(?:plan|ruling)\s+(?:"[^"]*"|'[^']*'|\S+)\s+["']?(PR-\d{2}[a-z]?|CUL-\d+)?/;
export type Unsaid = { session: string; at: string; row?: string; on: boolean };
export function asksUnsaid(rec: Pick<SessionRecord, 'events'>, self: string): Unsaid[] {
  const newest = new Map<string, Unsaid>();
  for (const [key, ev] of rec.events) {
    const session = key.split(' ')[0];
    const said = ev.assistant?.internal_anthropic_catchall;
    if (!said || session === self || said.parent_tool_use_id || !ev.created_at || !Array.isArray(said.message?.content)) continue;
    for (const b of said.message.content as { type?: string; name?: string; input?: { command?: unknown } }[]) {
      const m = b?.type === 'tool_use' && b.name === 'Bash' ? ASK_RUN.exec(String(b.input?.command ?? '')) : null;
      if (m && !(ms(newest.get(session)?.at) >= ms(ev.created_at))) newest.set(session, { session, at: ev.created_at, on: false, ...(m[1] ? { row: m[1] } : {}) });
    }
  }
  for (const [key, ev] of rec.events) {
    const u = newest.get(key.split(' ')[0]);
    const said = ev.assistant?.internal_anthropic_catchall;
    const did = Array.isArray(said?.message?.content) && (said.message.content as { type?: string }[]).some((b) => b?.type === 'tool_use');
    if (u && said && !said.parent_tool_use_id && ms(ev.created_at) > ms(u.at) && (did || textOf(said.message?.content).trim())) u.on = true;
  }
  const asked = asksRead(rec, self);
  return [...newest.values()].filter((u) => !asked.some((a) => a.session === u.session && ms(a.at) >= ms(u.at)));
}
// Facts only: the relay form refuses any word that could be an answer (guards/productionGate.test.ts).
export const unsaidNote = (row: string) => `/dispatch note · ${row} · answerCli.ts ask ran here and no whole ask block followed it in this chat, so nobody can answer one`;

export const noteOf = (row: string, code: string, p?: Pointer) => `/dispatch note · ${row} · answer ${code}: ${p ? `${p.session} ${p.shown} ${p.answer}` : ''}`;

export type ToPass = Asked & { state: 'shared' | 'show' | 'waits' | 'unclear' | 'read' | 'lost' | 'send' | 'sent'; answer?: string; why?: string; words?: string; note?: string; since?: string[]; again?: true; out?: 'yes' | 'maybe'; slip?: true };

// Where each ask stands here: to be shown, waiting for the PM, or answered and to be passed on.
export function toPass(rec: SessionRecord, self: string): ToPass[] {
  const asked = asksRead(rec, self);
  return asked.map((x): ToPass => {
    if (asked.some((y) => y !== x && y.ask.code === x.ask.code)) return { ...x, state: 'shared' };
    const time = (t: Turn) => ms(t.stamp ?? t.at);
    // The one the answer stands under, or the last one here.
    const shows = rec.turns.filter((t) => t.who === 'session' && time(t) >= ms(x.at) && asksShown(t.text).some((a) => same(a, x.ask)));
    // Another ask of this row was shown before, or this one was, so what was typed under it is over.
    const again = rec.turns.some((t) => t.who === 'session' && readAsks(t.text).some((a) => a.alias === x.ask.alias && a.row === x.ask.row));
    if (!shows.length) return { ...x, state: 'show', ...(again ? { again } : {}) };
    // The last try at it, read or not: a correction that does not read must not leave the old answer standing.
    const answer = rec.turns.findLast((t) => t.who === 'person' && time(t) >= time(shows[0]) && new RegExp(`\\banswer\\s+#?${x.ask.code}\\b`, 'i').test(t.text.replace(/[*`]/g, '')));
    // One to a number nobody asks under is a slip, and the PM thinks it is answered.
    const slip = rec.turns.findLast((t) => t.who === 'person' && time(t) >= time(shows[0]) && /^\s*answer\s+#?\d/im.test(t.text) && !asked.some((y) => t.text.includes(y.ask.code)));
    if (!answer) return slip ? { ...x, state: 'unclear', why: clip(slip.text), slip: true } : { ...x, state: 'waits' };
    const words = wordsFor(answer.text, x.ask.code);
    // A record that begins in the middle has lost what was sent before that.
    const out = rec.sent.some((s) => s.session === x.session && s.message.startsWith(noteOf(x.ask.row, x.ask.code))) ? 'yes' : rec.whole ? undefined : 'maybe';
    if (!words) return { ...x, state: 'unclear', why: clip(answer.text), ...(out ? { out } : {}) };
    // The session will read the platform's copy, so it is read here first: one the platform keeps under
    // another id, or says nobody typed, would go out and count for nothing with nobody told here.
    // A phone's message may be kept there under another id (go.ts).
    const uuid = rec.missing.has(eventKey(self, answer.uuid)) ? platformId(rec, self, answer) : answer.uuid;
    const copy = uuid && rec.events.get(eventKey(self, uuid));
    if (!copy) return { ...x, state: rec.missing.has(eventKey(self, answer.uuid)) ? 'lost' : 'read', answer: answer.uuid, why: 'the platform has no message under that id' };
    const untyped = whyNotTyped(copy, self);
    if (untyped) return { ...x, state: 'lost', answer: answer.uuid, why: `it ${untyped}` };
    const shown = shows.findLast((t) => time(t) <= time(answer))!;
    const note = noteOf(x.ask.row, x.ask.code, { session: self, shown: shown.uuid, answer: uuid });
    const since = rec.turns.filter((t) => t.who === 'person' && time(t) > time(answer)).map((t) => clip(t.text));
    return { ...x, state: rec.sent.some((s) => s.session === x.session && s.message.trim() === note) ? 'sent' : 'send', words, note, since };
  });
}
function wordsFor(text: string, code: string): string | undefined {
  const got = answersIn(text);
  return got && 'answers' in got ? got.answers.find((a) => a.code === code)?.words : undefined;
}
