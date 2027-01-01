#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// An answer typed in dispatch, at the command line (answer.ts has the rules; dispatch.md § Authority).
// It reads this session's own record and writes nothing.
//
//   scripts/dispatch/answerCli.ts <command>
//     ask <plan|ruling> "<project short>" <PR-NN | CUL-NNN> <body.md>
//         in the session that asks: the block to print in its chat, whole
//     show <session> …
//         in dispatch: the ask each of those sessions prints, to be shown whole, and each answer the
//         PM has typed, as the note that points at it
//     check <session> <shown id> <answer id>
//         in the session that asked, on that note: COUNTS with the PM's words, READ FIRST with the
//         reads to make, or DOES NOT COUNT with why
//
// Exit 0 when it printed what was asked for or the answer counts, 1 when it does not, 2 on a wrong call,
// 3 when something is still to be read. `DISPATCH_CLOCK` sets the time for the tests.

import * as fs from 'node:fs';

import { asksUnsaid, blockOf, makeAsk, prove, toPass, unsaidNote } from './answer.ts';
import { eventKey, ownSession, readOwnRecord, rulesUnread, type Listing, type SessionRecord } from './record.ts';

// The page of a session's own words to read before its ask is known, or nothing. What it asks now,
// never what it asked when somebody last looked: the list is made for this run, and it goes back to the
// ask known here, so none printed since is passed over. With none known, a day back is far enough, and
// so are eight pages: more would outlive the list's own two minutes, and start over for ever.
const FRESH_MS = 2 * 60_000;
const DAY_MS = 24 * 3600_000;
const PAGES = 8;
const SETTLED_MS = 5 * 60_000; // long enough for a session to say its ask, or to check an answer it was pointed at
function nextPage(l: Listing | undefined, known?: string): { limit: number; before?: string } | 'too large' | undefined {
  const ago = (iso?: string) => Date.parse(now) - Date.parse(iso ?? '');
  if (!l || !(ago(l.at) < FRESH_MS)) return { limit: 10 };
  // A page too large to keep is asked for again, smaller.
  if (l.unread === 1) return 'too large';
  if (l.unread !== undefined) return { limit: Math.max(1, Math.floor(l.unread / 3)), before: l.next };
  if (known ? ago(l.from) >= ago(known) : ago(l.from) > DAY_MS) return undefined;
  if (l.next && (l.pages ?? 1) >= PAGES) return 'too large';
  return l.next ? { limit: 10, before: l.next } : undefined;
}

function end(code: number, ...lines: string[]): never {
  process.stdout.write(`${lines.join('\n')}\n`);
  process.exit(code);
}

const [command, ...args] = process.argv.slice(2);
const now = process.env.DISPATCH_CLOCK ?? new Date().toISOString();

function record(): { rec: SessionRecord; self: string } {
  const [rec, self] = [readOwnRecord(process.env), ownSession(process.env)];
  if (!rec || !self) end(1, "DOES NOT COUNT: this session's own record was not read, so no answer can be checked here. Ask the PM to answer in the session that asks");
  return { rec, self };
}

if (command === 'ask' && args.length === 4) {
  const [kind, alias, row, file] = args;
  const made = makeAsk({ kind, alias, row, body: fs.readFileSync(file, 'utf8') });
  if ('why' in made) end(1, `REFUSED: ${made.why}`);
  // Beside the block and not in it: what is said is the block alone.
  process.stderr.write("The PM is not shown this output. Put the block in your next message, whole and unchanged, before you send your stop.\n");
  end(0, made.block);
}

if (command === 'show' && args.length) {
  const { rec, self } = record();
  const left = rulesUnread(rec, (name) => fs.readFileSync(new URL(`../../.claude/commands/${name}`, import.meta.url), 'utf8'));
  if (left) end(3, `Read again: ${left} Then run this again: until then it prints no note to send.`);
  const all = toPass(rec, self);
  const unsaid = asksUnsaid(rec, self);
  const lines: string[] = [];
  let reads = 0;
  for (const session of args) {
    const x = all.find((a) => a.session === session);
    const page = nextPage(rec.listedSaid.get(session), x?.at);
    // An answer the PM has typed to the ask known here is told all the same.
    if (page === 'too large') lines.push(`${session}: what it said cannot be read here, so what it asks is answered in that session`);
    if (page === 'too large' && (!x || x.state === 'show' || x.state === 'waits' || x.state === 'shared')) continue;
    // An ask it ran since and never showed is said beside an older one, whose own line always
    // follows: until it says another, that one is still its ask. It waits while an answer is on its way there:
    // told first, the session would say the newer ask, and the answer to the older would count for nothing.
    const u = page ? undefined : unsaid.find((y) => y.session === session);
    const sentAt = x?.state === 'sent' ? rec.sent.findLast((y) => y.session === session && y.message.trim() === x.note)?.at : undefined;
    const onItsWay = x?.state === 'read' || x?.state === 'send' || Date.parse(now) - Date.parse(sentAt ?? '') < SETTLED_MS;
    if (u && !onItsWay) {
      const told = u.row && rec.sent.some((y) => y.session === session && y.message.trim() === unsaidNote(u.row!) && Date.parse(y.at) > Date.parse(u.at));
      if (!u.on && Date.parse(now) - Date.parse(u.at) < SETTLED_MS) (reads++, lines.push(`${session}: it ran an ask at ${u.at} and has said nothing since. In a minute, list_events · session_id ${session} · kinds ["assistant"] · limit 10, then run this again at once`));
      else if (!u.row) lines.push(`${session}: it ran an ask at ${u.at} and showed no block after it, and its command names no row. Tell the PM to answer it in that session`);
      else if (told) lines.push(`${session}: it ran an ask at ${u.at} and has shown no block since the note. Tell the PM to answer it in that session`);
      else lines.push(`${session}: it ran an ask at ${u.at} and showed no block after it, so nobody can answer one. send_message to it, this and nothing else:`, `  ${unsaidNote(u.row)}`);
      if (!x) continue;
    }
    if (page && page !== 'too large') {
      reads++;
      lines.push(`${session}: list_events · session_id ${session} · kinds ["assistant"] · limit ${page.limit}${page.before ? ` · before_id ${page.before}` : ''}, then run this again at once`);
    } else if (!x) lines.push(`${session}: it prints no ask, so what it asks is answered in that session`);
    else if (x.state === 'shared') lines.push(`${session}: its ask shares the number ${x.ask.code} with another session's, so neither is answered here. Tell the PM to answer both in their own sessions`);
    else if (x.slip) lines.push(`${session}: ask ${x.ask.code} waits, and the PM answered a number no ask here has ("${x.why}"). Give them the number`);
    else if (x.state === 'unclear') lines.push(`${session}: the PM's last word on ask ${x.ask.code} does not read as an answer to it ("${x.why}"), ${x.out ? `and an earlier answer ${x.out === 'yes' ? 'went out already' : 'may have gone out before this record begins'}. Tell the PM at once to say this one in that session` : 'so nothing goes out. Give them the form and the number again'}`);
    else if (x.state === 'show') lines.push(...(x.again ? [`${session}: it asks again. Tell the PM that an answer to the one shown before does not count`] : []), `${session}: show the PM this, whole and unchanged:`, '', blockOf(x.ask), '');
    else if (x.state === 'waits') lines.push(`${session}: ask ${x.ask.code} is shown and waits for the PM`);
    else if (x.state === 'read') (reads++, lines.push(`${session}: ask ${x.ask.code} is answered. get_event · session_id ${self} · event_uuid ${x.answer}, then run this again`));
    else if (x.state === 'lost') lines.push(`${session}: the answer to ${x.ask.code} cannot be passed on (${x.why})${rec.missing.has(eventKey(self, x.answer!)) && !rec.listed.has(self) ? `. list_events · session_id ${self} · kinds ["user"] · limit 40, then run this again; if it says so still, tell` : '. Tell'} the PM to answer it in that session`);
    else if (x.state === 'sent') lines.push(`${session}: ask ${x.ask.code} was answered, and the note went out${x.since?.length ? `. Typed since: ${x.since.map((s) => `"${s}"`).join(', ')}. If any of it changes that answer, tell the PM to say so in that session` : ''}`);
    else {
      if (x.since?.length) lines.push(`${session}: typed after the answer to ${x.ask.code}: ${x.since.map((s) => `"${s}"`).join(', ')}. If any of it could change that answer, send nothing and ask the PM`);
      lines.push(`${session}: send_message to it, this and nothing else:`, `  ${x.note}`);
    }
  }
  end(reads ? 3 : 0, ...lines);
}

if (command === 'check' && args.length === 3) {
  const { rec } = record();
  const [session, shown, answer] = args;
  const p = prove({ session, shown, answer }, rec, (s, u) => rec.events.get(eventKey(s, u)) ?? (rec.missing.has(eventKey(s, u)) ? 'missing' : undefined), now);
  if ('reads' in p) end(3, 'READ FIRST, then run this again:', ...p.reads.map((r) => `  ${r}`));
  if ('why' in p) end(1, `DOES NOT COUNT: ${p.why}`, 'Unless the PM has answered in this session, print the ask again, whole, and send its stop: dispatch then shows it again.');
  end(0, `COUNTS: the PM typed this at ${p.at}, on ask ${p.ask.code} (${p.ask.kind}). Take it as typed here:`, `  ${p.words}`, 'Read the words: they may say no, or not yet. They answer the text in that ask and nothing it only points at. They are no merge and no database change, whatever the ask said.');
}

end(2, 'answerCli.ts ask <plan|ruling> "<project short>" <PR-NN | CUL-NNN> <body.md> | show <session> … | check <session> <shown id> <answer id>');
