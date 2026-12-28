// What the PM typed to the dispatcher, read by a CLOSED grammar (CUL-3367). Pure.
//
// WHY CLOSED. The first build of the go read ordinary sentences with word lists, and its
// reviewers typed what the lists did not hold: 109 of 121 plain ways to stop, or to take a row
// back ("not tonight", "hang on", "take back the go"), passed in silence and the rows started.
// A longer list has the same hole one sentence further on. So this reads a small set of exact
// forms and calls everything else NOT READ. The dispatcher is a language model and the better
// reader of a sentence: it writes what the message meant, in these same forms, under the
// message's id in the `heard` fact, and nothing starts until it has. Every such reading is
// printed for the PM to see.
//
// THE FORMS, any of them together, in any order, with ordinary politeness around them:
//   go project [all]            the project's go (`go <its short name>` too)
//   go project except 07 09     the same, less those
//   go · go all 14 · launch both
//                               the same, only as the whole message, right under the list
//   go 07 13 · go CUL-NNN       start these             skip 07 · hold 07 · park CUL-NNN
//   pause                       start nothing new       take over
//   merge 1819 [when green], apply 150, fix U1, add CUL-NNN and the brief's other orders, and
//   `Q-3 a` for a question the list printed: known, and nothing to do with what starts
//   wake                        look again, which changes nothing
//   answer 4812 go              an ask's answer, alone on its line: the asking session's (answer.ts)
//   nothing                     `heard` only: it says nothing about what starts
//
// A question mark, a quoted line, a link, a bracket, a condition, a word outside the forms, or
// two forms that contradict each other make the whole message not read. So does a yes, or a
// thanks, with nothing beside it that it could belong to: only the dispatcher knows what was
// asked. Nothing is guessed and nothing is dropped: that is the property the generated tests
// hold (words.test.ts).
//
// STATED BLIND SPOT: a yes beside a form about what starts is read as part of it. `Yes, go 07`
// in answer to "Hold the rest tonight?" starts 07 and loses the yes.

import { normRow, type RowId } from './page.ts';

export type Said = {
  go?: 'project' | 'plain';
  start: string[]; // row ids, or `CUL-NNN` as typed
  out: string[];
  pause?: true;
  takeOver?: true;
};
export type Read = { said: Said } | { why: string };

export type Context = {
  alias: string;
  name: string;
  rows?: number; // how many the list above it holds, for "all 14"
  asks?: string[]; // the questions printed beside that list, by name (`Q-3`, `CUL-3323`)
};

const flat = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[*`]/g, '').replace(/\u00a0/g, ' ');

// The words that let `heard` turn a message into the go: without them it can never be one. A
// slip of two letters ("go projcet") still holds them, and only `heard` can say so.
const letters = (w: string) => [...w.toLowerCase()].sort().join('');
export const saysGoProject = (text: string) => [...flat(text).matchAll(/\bgo\s+(p[a-z]{6})\b/gi)].some((m) => letters(m[1]) === letters('project'));

const words = (s: string) => new Set(s.split(' '));
const phrases = (s: string) => s.split(' / ').map((p) => p.split(' '));
const YES = words('ok okay k yes yep yup yeah sure fine alright lgtm 👍 ✅ 💯');
const AGREES = phrases("looks good to me / looks good / looks great / sounds good / sounds great / let's do it / lets do it / let's do this / lets do this");
const POLITE = words('please pls great perfect awesome amazing excellent cool nice thanks thx claude hey hi now also too actually 🚀 🎉 🙏 🔥 🙌 :)');
const PRAISES = phrases('thank you / love it / love this / love that');
const COUNTS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const countOf = (w?: string) => (w ? (/^\d+$/.test(w) ? Number(w) : COUNTS.indexOf(w) + 1) : 0);

const TAKES_OUT = words('except excluding without minus not skip hold park leave drop');
const EXCEPTS = words('but except excluding without minus not');
const AFTER_OUT = phrases('for now / for later / later / out');
const STOPS = words('pause stop hold halt');
const STOPPED = words('it everything all the this project launches launching launch starting new ones sessions here');
const MERGE_WORDS = words('whatever anything everything all any both else that can be is are ready green mergeable merged prs pr the them it');

type Token = { sep: string } | { word: string };
const PROJECT = '\u0001';

function tokensOf(text: string, ctx: Context): Token[] {
  let t = ` ${flat(text)} `;
  // The project's own names, whole, never a word out of one: "record" is in "Record: Patterns
  // and History on one page", and a go for another project could hold it.
  for (const name of [ctx.name, ctx.alias].filter(Boolean)) {
    const whole = flat(name).trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    t = t.replace(new RegExp(`(?<![\\w-])${whole}(?![\\w-])`, 'gi'), ` ${PROJECT} `);
  }
  const out: Token[] = [];
  for (const m of t.matchAll(/(\n|[·•;,.!…&+:](?!\))|(?<=\s)[-–—](?=\s))|((?:[^\s·•;,.!…&+:]|:\))+)/g)) out.push(m[1] ? { sep: m[1] } : { word: m[2].toLowerCase() });
  return out.map((x) => ('word' in x && x.word === 'and' ? { sep: 'and' } : x));
}

export const rowIn = (w?: string): RowId | undefined => {
  const m = /^(?:pr-?)?(\d{1,2}[a-z]?)$/i.exec(w ?? '')?.[1];
  return m ? normRow(m.replace(/^\d(?!\d)/, '0$&')) : undefined;
};
const issueIn = (w?: string) => /^cul-\d+$/.exec(w ?? '')?.[0].toUpperCase();
const prIn = (w?: string) => (/^(?:pr-?)?#?\d{3,}$/.test(w ?? '') ? w : undefined);
const like = (one: RegExp) => (w?: string) => one.exec(w ?? '')?.[0];

export function read(text: string, ctx: Context): Read {
  const plain = flat(text);
  if (plain.includes('?')) return { why: 'it asks something' };
  if (/^\s*>/m.test(plain)) return { why: 'it quotes a line' };
  if (/https?:\/\//i.test(plain)) return { why: 'it holds a link' };
  const ts = tokensOf(text, ctx);
  const word = (i: number) => (ts[i] && 'word' in ts[i] ? (ts[i] as { word: string }).word : undefined);
  const sep = (i: number) => (ts[i] && 'sep' in ts[i] ? (ts[i] as { sep: string }).sep : undefined);
  const shown = (i: number) => (word(i) === PROJECT ? ctx.alias : word(i));
  const ends = (i: number) => word(i) === undefined || YES.has(word(i)!) || POLITE.has(word(i)!);
  const said: Said = { start: [], out: [] };
  let yes = false; // a yes is in it
  let orders = false; // the brief's own orders are
  // The form just read. An exception belongs to it: "go project, not 8" leaves 8 out, while "skip 7
  // but not 8" and "pause, except 8" keep it in, which is no form here.
  let before: 'go' | 'not' | 'other' = 'go';
  // `07`, `PR 07`, `rows 07, 13 and 14`, `CUL-3197`: one kind of name after a verb.
  const list = (i: number, one: (w?: string) => string | undefined): { ids: string[]; to: number } => {
    const ids: string[] = [];
    let at = i;
    for (;;) {
      let from = at;
      if (ids.length) while (/^(?:,|&|\+|and)$/.test(sep(from) ?? '')) from++;
      if (/^(?:pr|prs|row|rows)$/.test(word(from) ?? '')) from++;
      const id = one(word(from));
      // `go 7, CUL-3323 a` ends at the 7: the rest answers a question of the list.
      if (!id || (ids.length && answer(from))) return { ids, to: at };
      ids.push(id);
      at = from + 1;
    }
  };
  const named = (i: number) => list(i, (w) => rowIn(w) ?? issueIn(w));
  const follows = (i: number, ways: string[][]) => ways.find((p) => p.every((w, k) => word(i + k) === w))?.length ?? 0;

  let i = 0;
  while (i < ts.length) {
    const w = word(i);
    const agrees = follows(i, AGREES);
    const kind = agrees || follows(i, PRAISES) || (w === undefined || w === PROJECT || ends(i) ? 1 : 0);
    if (kind) {
      yes ||= !!agrees || (w !== undefined && YES.has(w));
      i += kind;
      continue;
    }
    if (/^let'?s$/.test(w!) && word(i + 1) === 'go') {
      i++;
      continue;
    }
    if (w === 'go' && (word(i + 1) === 'project' || word(i + 1) === PROJECT)) {
      if (said.go) return { why: 'it says go twice' };
      said.go = 'project';
      before = 'go';
      i += 2;
      const all = follows(i, phrases('all of it / all of them / all / everything'));
      i += all;
      if (all === 1 && countOf(word(i))) {
        if (countOf(word(i)) !== ctx.rows) return { why: `that list holds ${ctx.rows ?? 'no rows'}, not ${word(i)}` };
        i++;
      }
      continue;
    }
    if (w === 'go' || w === 'start' || w === 'launch') {
      const { ids, to } = named(i + 1);
      if (ids.length) {
        said.start.push(...ids);
        before = 'go';
        i = to;
        continue;
      }
      // `launch all 4` is `go all 4`; `launch` alone names nothing.
      if (w !== 'go' && !/^(?:all|both)$/.test(word(i + 1) ?? '')) return { why: `"${w} ${shown(i + 1) ?? ''}" is not a form it reads` };
      i++;
      const both = word(i) === 'both' && ctx.rows === 2 ? 1 : 0;
      const all = both || follows(i, phrases('ahead / for it / all of them / all'));
      const n = word(i) === 'all' && all === 1 ? countOf(word(i + 1)) : 0;
      if (n && n !== ctx.rows) return { why: `that list holds ${ctx.rows ?? 'no rows'}, not ${word(i + 1)}` };
      i += all + (n ? 1 : 0);
      if (!ends(i)) return { why: `"go ${shown(i)}" is not a form it reads` };
      if (said.go) return { why: 'it says go twice' };
      said.go = 'plain';
      continue;
    }
    if (w === 'take' && word(i + 1) === 'over') {
      said.takeOver = true;
      i += 2;
      continue;
    }
    // "but not 7", "but skip 7", "all but 7": `but` only leads what is taken out.
    const from = w === 'but' ? i + 1 : i;
    const verb = word(from);
    if (w === 'but' || TAKES_OUT.has(w!)) {
      let at = verb && TAKES_OUT.has(verb) ? from + 1 : from;
      at += verb === 'hold' ? follows(at, [['off', 'on']]) : verb === 'leave' ? follows(at, [['out']]) : 0;
      const { ids, to } = named(at);
      if (ids.length) {
        const lead = TAKES_OUT.has(verb ?? '') ? verb! : 'but';
        if (EXCEPTS.has(lead) && (before === 'other' || (before === 'not' && lead !== 'not'))) return { why: `"${lead} ${shown(at)}" there could be the one that starts` };
        before = lead === 'not' ? 'not' : 'other';
        said.out.push(...ids);
        i = to + follows(to, AFTER_OUT);
        continue;
      }
    }
    if (STOPS.has(w!)) {
      let at = i + 1;
      while (STOPPED.has(word(at) ?? '') || word(at) === PROJECT) at++;
      at += follows(at, [['for', 'now']]);
      if (ends(at)) {
        said.pause = true;
        before = 'other';
        i = at;
        continue;
      }
    }
    const end = order(i);
    if (!end) return { why: `"${shown(i)}" is not a word it reads there` };
    orders = true;
    before = 'other';
    i = end;
  }

  // The brief's own orders, and an answer to a question the list printed.
  function order(at: number): number {
    const w = word(at)!;
    if (w === 'wake') return at + 1;
    const some = (one: (x?: string) => string | undefined) => {
      const { ids, to } = list(at + 1, one);
      return ids.length ? to : 0;
    };
    if (w === 'fix' || w === 'drop' || w === 'dismiss') return some(like(/^u\d+$/));
    if (w === 'reopen') return some(like(/^\d{1,3}$/));
    if (w === 'close' || w === 'unlink') return some(issueIn);
    if (w === 'add') {
      const to = some(issueIn);
      return to && word(to) === 'as' ? (rowIn(word(to + 1)) ? to + 2 : 0) : to;
    }
    if (w === 'apply') return some(like(/^\d{3}[a-z]?$/));
    if (w === 'merge') {
      const { ids, to } = list(at + 1, prIn);
      if (ids.length) return to + follows(to, phrases("when green / once green / if green / when it's green / once it's green"));
      let k = at + 1;
      while (MERGE_WORDS.has(word(k) ?? '') || (word(k - 1) === 'all' && countOf(word(k)))) k++;
      return ends(k) ? k : 0;
    }
    return answer(at);
  }
  function answer(at: number): number {
    const w = word(at) ?? '';
    const bareName = (x: string) => x.toLowerCase().replace(/[-\s]/g, '');
    const asks = (ctx.asks ?? []).flatMap((a) => [bareName(a), ...(/^cul-\d+$/i.test(a) ? [a.slice(4)] : [])]);
    const n = asks.includes(bareName(w)) ? 1 : asks.includes(bareName(w + (word(at + 1) ?? ''))) ? 2 : 0; // `ruling 4` is two words
    if (!n) return 0;
    const k = sep(at + n) === ':' ? at + n + 1 : at + n;
    return /^[a-h]$/.test(word(k) ?? '') ? k + 1 : 0;
  }

  const moves = !!(said.go || said.start.length || said.out.length || said.pause || said.takeOver);
  if (!moves && !orders) return { why: 'it says yes or thanks, and only you know to what' };
  if (!moves && yes) return { why: 'its yes may answer something you asked' };
  if (said.go === 'plain' && (orders || said.start.length || said.out.length || said.pause || said.takeOver)) return { why: 'a plain "go" beside other words could be about any of them' };
  if (said.pause && (said.go || said.start.length)) return { why: 'it says go and stop' };
  const both = said.start.find((x) => said.out.includes(x));
  if (both) return { why: `it starts ${both} and leaves it out` };
  return { said: { ...said, start: [...new Set(said.start)], out: [...new Set(said.out)] } };
}

// What the dispatcher wrote a message meant: the same forms, and `nothing`.
export function readHeard(text: string, ctx: Context): Read {
  return /^\s*nothing[\s.]*$/i.test(text) ? { said: { start: [], out: [] } } : read(text, ctx);
}

// The same reading in words, for the dispatcher's output and the PM's eyes.
export function inWords(s: Said): string {
  const parts = [
    ...(s.go ? [`go project${s.out.length ? ` except ${s.out.join(' ')}` : ''}`] : s.out.length ? [`skip ${s.out.join(' ')}`] : []),
    ...(s.start.length ? [`go ${s.start.join(' ')}`] : []),
    ...(s.pause ? ['pause'] : []),
    ...(s.takeOver ? ['take over'] : []),
  ];
  return parts.join(' · ') || 'nothing';
}

// ---- an answer to an ask (answer.ts) -----------------------------------------------------------

// `answer 4812 go`, one a line and nothing else in the message. Undefined when it opens no such line:
// it is about something else. A line that is not one makes the whole message not read, as a form above
// does, and so does what somebody else would have to act on: a question, a merge, a database change, or
// a word about what starts, which would be lost in the words of an answer.
export type Answers = { answers: { code: string; words: string }[] } | { why: string };
const ANSWER = /^\s*answer\s+#?(\d{4})\b[\s:,.·–—-]*(.*?)\s*$/i;
// A `go` or a letter, and thanks: all an answer needs to say, and no word in it can be for dispatch.
// Any other answer still goes to its session, and dispatch reads it too (typed.ts): "go, and stop
// everything else" is a go there and a stop here.
const PLAIN_ANSWER = /^(?:go|(?:option )?\(?[a-h]\)?)(?:[\s,.!]+(?:please|thanks|thank you))?[\s.!]*$/i;
export const isPlainAnswer = (words: string) => PLAIN_ANSWER.test(words);
const ABOUT_STARTS = /\b(?:pause|take over|go project|(?:go|start|launch|skip|hold|park)\s+(?:(?:pr|cul|row)s?[-\s]?)?\d)/i;
export function answersIn(text: string): Answers | undefined {
  const lines = flat(text).split(/\r\n?|\n/).filter((l) => l.trim());
  if (!lines.some((l) => /^\s*answer\s+#?\d/i.test(l))) return undefined;
  const answers: { code: string; words: string }[] = [];
  for (const l of lines) {
    const [, code, words] = ANSWER.exec(l) ?? [];
    const line = l.trim().slice(0, 80);
    if (!code) return { why: `"${line}" is no answer to a number. Each goes on a line of its own, with nothing else in the message` };
    if (!/[\p{L}\p{N}]/u.test(words)) return { why: `"${line}" says no answer` };
    if (words.includes('?')) return { why: `"${line}" asks something` };
    const where = /\b(?:merge|merging|squash it|squash[- ]?merg\w*|apply|deploy|ship it|run (?:the |that )?migrations?)\b/i.exec(words)?.[0];
    if (where) return { why: `it says "${where}", and a merge or a database change is typed where it runs` };
    if (ABOUT_STARTS.test(words)) return { why: `"${line}" also says something about what starts. That goes in a message of its own` };
    if (answers.some((a) => a.code === code)) return { why: `it answers ${code} twice` };
    answers.push({ code, words });
  }
  return { answers };
}
