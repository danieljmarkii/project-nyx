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

import { blockOf, makeAsk, prove, toPass } from './answer.ts';
import { eventKey, ownSession, readOwnRecord, type SessionRecord } from './record.ts';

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
  end(0, made.block);
}

if (command === 'show' && args.length) {
  const { rec, self } = record();
  const all = toPass(rec, self);
  const lines: string[] = [];
  for (const session of args) {
    const x = all.find((a) => a.session === session);
    if (!x) lines.push(`${session}: no ask read. list_events · session_id ${session} · kinds ["assistant"] · limit 10, then run this again. None in it: what it asks is answered in that session`);
    else if (x.state === 'shared') lines.push(`${session}: its ask shares the number ${x.ask.code} with another session's, so neither is answered here. Tell the PM to answer both in their own sessions`);
    else if (x.state === 'show') lines.push(`${session}: show the PM this, whole and unchanged:`, '', blockOf(x.ask), '');
    else if (x.state === 'waits') lines.push(`${session}: ask ${x.ask.code} is shown and waits for the PM`);
    else if (x.state === 'read') lines.push(`${session}: ask ${x.ask.code} is answered. get_event · session_id ${self} · event_uuid ${x.answer}, then run this again`);
    else if (x.state === 'lost') lines.push(`${session}: the answer to ${x.ask.code} cannot be passed on (${x.why}). Tell the PM to answer it in that session`);
    else if (x.state === 'sent') lines.push(`${session}: ask ${x.ask.code} was answered, and the note went out`);
    else {
      if (x.since?.length) lines.push(`${session}: typed after the answer to ${x.ask.code}: ${x.since.map((s) => `"${s}"`).join(', ')}. If any of it could change that answer, send nothing and ask the PM`);
      lines.push(`${session}: send_message to it, this and nothing else:`, `  ${x.note}`);
    }
  }
  end(args.some((s) => !all.some((a) => a.session === s && a.state !== 'read')) ? 3 : 0, ...lines);
}

if (command === 'check' && args.length === 3) {
  const { rec } = record();
  const [session, shown, answer] = args;
  const p = prove({ session, shown, answer }, rec, (s, u) => rec.events.get(eventKey(s, u)) ?? (rec.missing.has(eventKey(s, u)) ? 'missing' : undefined), now);
  if ('reads' in p) end(3, 'READ FIRST, then run this again:', ...p.reads.map((r) => `  ${r}`));
  if ('why' in p) end(1, `DOES NOT COUNT: ${p.why}`);
  end(0, `COUNTS: the PM typed this at ${p.at}, on ask ${p.ask.code} (${p.ask.kind}). Take it as typed here:`, `  ${p.words}`, 'It answers that ask alone. It is no merge and no database change, whatever the ask said.');
}

end(2, 'answerCli.ts ask <plan|ruling> "<project short>" <PR-NN | CUL-NNN> <body.md> | show <session> … | check <session> <shown id> <answer id>');
