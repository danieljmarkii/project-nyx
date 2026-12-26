// Proves a shell command only READS, or says why it cannot (CUL-1963). The gate refuses a
// command that names its own files unless this module proves it a read (CUL-3388). Like
// sqlRead.ts, the question is never "does this write?" but "can I show this only reads?",
// answered by an allowlist, and anything this module cannot prove is NOT a read.
//
// What a proven read is: every command in the chain (`|`, `&&`, `||`, `;`, newline) is
// a reader below whose arguments hold no flag that writes or runs a program; nothing
// expands (`$`, a backtick: a variable can carry `-delete` into find), save a `$(…)` whose
// own chain is a proven read, standing as a whole word, and never feeding a reader a
// glob could turn into a writer (CUL-3015); no subshell,
// group, brace, here-document or background job; and output goes nowhere but the pipe,
// /dev/null or another stream. A glob reaches a reader with a flag that writes only when it
// starts with literal text (a file named `-delete` would expand into find's arguments).
//
// Blind spots, stated so they do not read as coverage: a reader trusts the binary its
// name resolves to on PATH, and git trusts the repository's own config (a diff driver
// or textconv in .git/config runs on `git diff`/`git show`, as it already does on the
// single plain read the gate passed before this module).

export type ShellRead = { read: true } | { read: false; why: string };

type Word = { v: string; glob: boolean };
type Tok = { k: 'word'; w: Word } | { k: 'op' };

const DEV_NULL = '/dev/null';
const GLOB = /[*?[]/;
const TARGET_END = /[\s;&|<>()]/;

function lex(cmd: string): { toks: Tok[] } | { error: string } {
  const toks: Tok[] = [];
  const n = cmd.length;
  let v = '';
  let glob = false;
  let inWord = false;
  const flush = (): void => {
    if (inWord) toks.push({ k: 'word', w: { v, glob } });
    v = '';
    glob = false;
    inWord = false;
  };
  let i = 0;
  while (i < n) {
    const c = cmd[i];
    if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      if (end === -1) return { error: 'an unterminated quote' };
      v += cmd.slice(i + 1, end);
      inWord = true;
      i = end + 1;
    } else if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) return { error: 'an unterminated quote' };
        const d = cmd[j];
        if (d === '"') break;
        // `$"` is a literal dollar (a regex's end anchor); any other `$` may expand.
        if ((d === '$' && cmd[j + 1] !== '"') || d === '`') return { error: 'an expansion inside double quotes' };
        if (d === '\\' && j + 1 < n && '$`"\\\n'.includes(cmd[j + 1])) {
          v += cmd[j + 1];
          j += 2;
        } else {
          v += d;
          j++;
        }
      }
      inWord = true;
      i = j + 1;
    } else if (c === '\\') {
      if (i + 1 >= n) return { error: 'a trailing backslash' };
      if (cmd[i + 1] !== '\n') {
        v += cmd[i + 1];
        inWord = true;
      }
      i += 2;
    } else if (c === '$' && cmd[i + 1] === '(' && cmd[i + 2] !== '(') {
      if (inWord) return { error: 'a substitution glued to a word' };
      const end = closeParen(cmd, i + 2);
      if (end < 0) return { error: 'an unterminated substitution' };
      const inner = classifyShell(cmd.slice(i + 2, end));
      if (!inner.read) return { error: `a substitution that is not a proven read (${inner.why})` };
      if (end + 1 < n && !/[\s;&|<>)]/.test(cmd[end + 1])) return { error: 'a substitution glued to a word' };
      // A `$(…)` whose inner chain is itself a proven read (CUL-3015). Its output is unknown
      // words, so it counts as a glob: it never reaches a GLOB_SENSITIVE reader, where a word
      // could become a flag that writes, and a chain of reads cannot write whatever cd does.
      toks.push({ k: 'word', w: { v: '$(…)', glob: true } });
      i = end + 1;
    } else if (c === '$' || c === '`') {
      return { error: 'an expansion ($ or a backtick)' };
    } else if (c === ' ' || c === '\t') {
      flush();
      i++;
    } else if (c === '\n' || c === ';') {
      flush();
      toks.push({ k: 'op' });
      i++;
    } else if (c === '|') {
      flush();
      if (cmd[i + 1] === '&') return { error: 'a |& pipe' };
      toks.push({ k: 'op' });
      i += cmd[i + 1] === '|' ? 2 : 1;
    } else if (c === '&' && cmd[i + 1] === '&') {
      flush();
      toks.push({ k: 'op' });
      i += 2;
    } else if (c === '&' && cmd[i + 1] === '>') {
      flush();
      const end = redirect(cmd, i + 2, false);
      if (end < 0) return { error: 'output sent somewhere other than /dev/null' };
      i = end;
    } else if (c === '&') {
      return { error: 'a background job' };
    } else if (c === '>') {
      // `2>` and `>`: the fd is the digits just before, written with no quote.
      if (inWord && !/^\d$/.test(v)) return { error: 'a redirect glued to a word' };
      v = '';
      inWord = false;
      const end = redirect(cmd, i + 1, true);
      if (end < 0) return { error: 'output sent somewhere other than /dev/null' };
      i = end;
    } else if (c === '<') {
      return { error: 'an input redirect or here-document' };
    } else if ('(){}'.includes(c)) {
      return { error: 'a subshell, group or brace' };
    } else if (c === '#' && !inWord) {
      return { error: 'a comment' };
    } else if (c.charCodeAt(0) < 0x20) {
      return { error: 'a control character' };
    } else {
      if (GLOB.test(c)) glob = true;
      v += c;
      inWord = true;
      i++;
    }
  }
  flush();
  return { toks };
}

/** The index of the `)` that closes a `(` just before `from`, skipping quoted text; -1 if none. */
function closeParen(cmd: string, from: number): number {
  let depth = 1;
  for (let j = from; j < cmd.length; j++) {
    const d = cmd[j];
    if (d === '\\') j++;
    else if (d === "'") {
      j = cmd.indexOf("'", j + 1);
      if (j < 0) return -1;
    } else if (d === '"') {
      for (j++; j < cmd.length && cmd[j] !== '"'; j++) if (cmd[j] === '\\') j++;
      if (j >= cmd.length) return -1;
    } else if (d === '(') depth++;
    else if (d === ')' && --depth === 0) return j;
  }
  return -1;
}

/** After `>` (or `&>`): the index past a redirect to /dev/null or another stream, or -1. */
function redirect(cmd: string, from: number, dupOk: boolean): number {
  let j = from;
  if (cmd[j] === '>') j++;
  if (dupOk && cmd[j] === '&') {
    const m = /^&[0-2](?=\s|[;&|]|$)/.exec(cmd.slice(j));
    return m ? j + m[0].length : -1;
  }
  while (cmd[j] === ' ' || cmd[j] === '\t') j++;
  let k = j;
  while (k < cmd.length && !TARGET_END.test(cmd[k])) k++;
  return cmd.slice(j, k) === DEV_NULL ? k : -1;
}

type Check = (args: Word[]) => string | null;

const ANY: Check = () => null;
// Long flags that write a file or run a program, whatever the reader (git
// --output, sort --compress-program, git grep --open-files-in-pager, git --ext-diff).
// GNU getopt and git both take any unambiguous prefix (`--outp=x` is `--output=x`), so a
// flag is refused when its name is a prefix of one of these.
const RUNS_OR_WRITES_LONG = ['output', 'pre', 'compress-program', 'open-files-in-pager', 'ext-diff'];
const writesOrRuns = (a: string): boolean => {
  if (!a.startsWith('--') || a === '--') return false;
  const name = a.slice(2).split('=')[0];
  return RUNS_OR_WRITES_LONG.some((d) => d.startsWith(name));
};

const checkFind: Check = (args) =>
  args.some((a) => /^-(?:exec|ok|delete|fprint|fls)/.test(a.v)) ? 'find with an action that runs or writes' : null;

const checkSort: Check = (args) =>
  args.some((a) => /^-[^-]*o/.test(a.v)) ? 'sort -o writes a file' : null;

// `uniq IN OUT` writes OUT. `-` (stdin) and anything after `--` are operands too, so
// `uniq - .claude/settings.json` is caught.
const checkUniq: Check = (args) => {
  let operands = 0;
  let ended = false;
  for (const a of args) {
    if (!ended && a.v === '--') ended = true;
    else if (ended || a.v === '-' || !a.v.startsWith('-')) operands++;
  }
  return operands > 1 ? 'uniq with an output file' : null;
};

const SED_FLAGS = new Set(['-n', '-E', '-r', '-s', '-u', '-z', '--posix', '--quiet', '--silent', '--regexp-extended', '--null-data', '--separate', '--unbuffered']);
const SED_ADDR = String.raw`(?:\d+|\$|/[^/\\\n]*/)`;
const SED_RANGE = `${SED_ADDR}(?:,${SED_ADDR})?p`;
// Only print commands: `1,12p`, `$p`, `/^## /p`. A `w` or `e` command writes or runs.
const SED_PRINT = new RegExp(`^${SED_RANGE}(?:;${SED_RANGE})*$`);

const checkSed: Check = (args) => {
  const flags = args.filter((a) => a.v.startsWith('-') && a.v !== '-');
  if (flags.some((a) => !SED_FLAGS.has(a.v))) return 'sed with a flag that edits or loads a script';
  const script = args.find((a) => !a.v.startsWith('-') || a.v === '-');
  if (!script || !SED_PRINT.test(script.v)) return 'a sed script that is not a plain print';
  return null;
};

// `add` and `commit` are here because they write git's own store and never the working tree
// (CUL-3388): refusing them would leave an edit of the gate the PM approved uncommittable.
const GIT_READS = new Set(['grep', 'ls-tree', 'ls-files', 'log', 'show', 'diff', 'status', 'blame', 'rev-parse', 'merge-base', 'rev-list', 'add', 'commit']);
// `git grep -O<pager>` opens the matches in a program (its long forms are above).
const GIT_RUNS = /^-[^-]*O/;

const checkGit: Check = (args) => {
  const k = args[0]?.v === '--no-pager' ? 1 : 0;
  const sub = args[k]?.v;
  if (!sub || !GIT_READS.has(sub)) return `git ${sub ?? ''} is not a read this gate knows`;
  if (args.slice(k + 1).some((a) => GIT_RUNS.test(a.v))) return 'git with a flag that runs a program';
  return null;
};

const READERS = new Map<string, Check>([
  // No rg or diff: rg --hostname-bin and diff -l run programs, and a denylist loses to the next one.
  ['cat', ANY], ['head', ANY], ['tail', ANY], ['wc', ANY], ['grep', ANY], ['ls', ANY],
  ['stat', ANY], ['jq', ANY], ['sha256sum', ANY], ['md5sum', ANY], ['cut', ANY],
  ['tr', ANY], ['echo', ANY], ['printf', ANY], ['true', ANY], ['basename', ANY], ['dirname', ANY],
  ['cd', (a) => (a.length > 1 ? 'cd with more than one argument' : null)],
  ['find', checkFind], ['sort', checkSort], ['uniq', checkUniq], ['sed', checkSed], ['git', checkGit],
]);

// Readers where a glob could expand into a flag that writes or runs. One that starts with
// literal text (`.claude/hooks/*.ts`) only becomes names that start the same way, so it
// passes, except to uniq, whose second operand is a file it writes.
const GLOB_SENSITIVE = new Set(['find', 'sort', 'uniq', 'sed', 'git']);
const startsLiteral = (w: Word): boolean => /^[\w./]/.test(w.v);

export function classifyShell(cmd: string): ShellRead {
  const lexed = lex(cmd);
  if ('error' in lexed) return { read: false, why: lexed.error };
  const segments: Word[][] = [[]];
  for (const t of lexed.toks) {
    if (t.k === 'op') segments.push([]);
    else segments[segments.length - 1].push(t.w);
  }
  const live = segments.filter((s) => s.length > 0);
  if (live.length === 0) return { read: false, why: 'no command' };
  for (const [head, ...args] of live) {
    const check = READERS.get(head.v);
    if (!check || head.glob) return { read: false, why: `${head.v} is not a reader this gate knows` };
    if (args.some((a) => writesOrRuns(a.v))) return { read: false, why: `${head.v} with a flag that writes or runs` };
    if (GLOB_SENSITIVE.has(head.v) && args.some((a) => a.glob && (head.v === 'uniq' || !startsLiteral(a)))) return { read: false, why: `an unquoted glob reaching ${head.v}` };
    const why = check(args);
    if (why !== null) return { read: false, why };
  }
  return { read: true };
}

// ── Splitting a chain into its links (CUL-3015) ─────────────────────────────────────
// The gate judges each link of `a; b && c || d` (and each line) on its own: a link that
// names the gate's files must be a proven read, and a link that names none is judged as
// any command is. Pipes, subshells, `$(…)` and backticks stay inside their link, since
// data flows through them. Here-document bodies travel with the link that reads them.
// Anything this splitter cannot read whole (an unterminated quote, here-document or
// parenthesis) is an error, and the gate then refuses.

export type HereDoc = { delim: string; quoted: boolean; body: string };
export type Link = { text: string; docs: HereDoc[] };
export type Chain = { links: Link[] } | { error: string };

// The delimiter must be one whole word: all quoted, or a plain bare word. Anything else
// (`'A'B`, `\$'EOF'`) has a delimiter bash reads differently, and is an error.
const HEREDOC = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n$`\\]*)"|([A-Za-z0-9_.-]+))(?=[\s;&|<>()]|$)/;

const COMMENT_AFTER = /[\s;&|<>()]/;
// A here-document that could pass (writesDocToFile) has a quoted delimiter, so the quote covers it.
const CARRIES_ON = /['"`]|\\$/;

export function splitChain(cmd: string): Chain {
  const links: Link[] = [];
  let text = '';
  let docs: HereDoc[] = [];
  let pending: { delim: string; quoted: boolean; strip: boolean }[] = [];
  let depth = 0;
  let clearTo = 0;
  const flush = (): void => {
    if (text.trim() !== '' || docs.length > 0) links.push({ text, docs });
    text = '';
    docs = [];
  };
  const n = cmd.length;
  let i = 0;
  while (i < n) {
    const c = cmd[i];
    if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      if (end < 0) return { error: 'an unterminated quote' };
      text += cmd.slice(i, end + 1);
      i = end + 1;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < n && cmd[j] !== '"'; j++) {
        if (cmd[j] === '\\') j++;
      }
      if (j >= n) return { error: 'an unterminated quote' };
      text += cmd.slice(i, j + 1);
      i = j + 1;
    } else if (c === '\\') {
      text += cmd.slice(i, i + 2);
      i += 2;
    } else if (c === '`') {
      let j = i + 1;
      for (; j < n && cmd[j] !== '`'; j++) if (cmd[j] === '\\') j++;
      if (j >= n) return { error: 'an unterminated backtick' };
      text += cmd.slice(i, j + 1);
      i = j + 1;
    } else if (c === '$') {
      // `$'…'` has its own escapes (`\'` is a quote), so this splitter cannot track it.
      if (cmd[i + 1] === "'") return { error: "ANSI-C quoting ($'…')" };
      text += c;
      i++;
    } else if (c === '#' && i >= clearTo && (i === 0 || COMMENT_AFTER.test(cmd[i - 1]))) {
      // Perhaps a comment, which bash ends at the line break. Telling one apart (`x\ #`,
      // `a\<newline>#`) cost a pass of the review, so its text is read like any other, unless
      // it opens something that would carry on past that break and hide the next line.
      const end = cmd.indexOf('\n', i);
      clearTo = end < 0 ? n : end;
      if (CARRIES_ON.test(cmd.slice(i, clearTo))) return { error: 'a comment that may hide the next line' };
      text += c;
      i++;
    } else if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      const m = HEREDOC.exec(cmd.slice(i));
      if (!m) return { error: 'a here-document this gate cannot read' };
      const bare = m[4];
      const quoted = bare === undefined;
      const delim = bare ?? m[2] ?? m[3] ?? '';
      if (delim === '') return { error: 'a here-document with no delimiter' };
      pending.push({ delim, quoted, strip: m[1] === '-' });
      text += m[0];
      i += m[0].length;
    } else if (c === '\n') {
      i++;
      for (const p of pending) {
        const lines: string[] = [];
        for (;;) {
          if (i >= n) return { error: 'an unterminated here-document' };
          let end = cmd.indexOf('\n', i);
          if (end < 0) end = n;
          const line = cmd.slice(i, end);
          i = end + 1;
          if ((p.strip ? line.replace(/^\t+/, '') : line) === p.delim) break;
          lines.push(line);
        }
        const body = lines.join('\n');
        docs.push({ delim: p.delim, quoted: p.quoted, body });
      }
      pending = [];
      // A pipe that ends a line goes on to the next, so the link does too. The line break
      // stays in the text: after an escaped `\|` it still ends a command.
      if (depth > 0) text += '\n';
      else if (/(?:^|[^|])\|\s*$/.test(text.slice(-80))) text = `${text.trimEnd()}\n`;
      else flush();
    } else if (c === '(') {
      depth++;
      text += c;
      i++;
    } else if (c === ')') {
      if (--depth < 0) return { error: 'an unbalanced parenthesis' };
      text += c;
      i++;
    } else if (depth === 0 && (c === ';' || (c === '&' && cmd[i + 1] === '&') || (c === '|' && cmd[i + 1] === '|'))) {
      flush();
      i += c === ';' ? 1 : 2;
    } else if (depth === 0 && c === '&' && cmd[i + 1] !== '>' && !/[<>|]$/.test(text)) {
      flush(); // a background job ends its link
      i++;
    } else {
      text += c;
      i++;
    }
  }
  if (pending.length > 0) return { error: 'an unterminated here-document' };
  if (depth !== 0) return { error: 'an unbalanced parenthesis' };
  flush();
  return { links };
}
