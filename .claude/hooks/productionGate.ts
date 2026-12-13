// The production-write gate (CUL-1616, D3 of the /dispatch retro CUL-1606). Every agent
// writes to Linear and GitHub as the PM's account, so nothing an agent produces can
// prove the PM approved a production write. A permission dialog can: the harness
// raises it, only the person at the app answers it, and the answer lands in the
// session's transcript as a `control_request` / `control_response` pair (measured in
// the mechanism probe recorded on CUL-1616). So this hook turns every production write
// into that dialog, and makes the dialog say what is being approved.
//
// Rules, by tool:
//  - apply_migration → ask. The dialog's first line binds the SQL to the repo: MATCH
//    names the committed file in supabase/migrations/ the query equals exactly, and so
//    the number the PM types; MISMATCH says the SQL is in no file. A dialog that only
//    quoted the SQL let a write hide past a cut line (the isolated review, 2026-10-07).
//  - merge_branch (applies a branch's migrations to production), reset_branch,
//    rebase_branch, delete_branch, restore_project → ask.
//  - execute_sql → ask unless sqlRead.ts proves the SQL only reads; a proven read gets
//    NO opinion (PM ruling 2026-10-07), so the platform's own flow still decides it
//    and a lexer miss can never become a silent write.
//  - deploy_edge_function and pause_project → deny. The first skips the deploy workflow
//    and its holds; the second takes production offline, which no agent here needs.
//  - The gate's own files (.claude/settings*.json, .claude/hooks/, the user and managed
//    settings) → ask on any write (PM ruling 2026-10-07), so an Auto session cannot edit
//    the gate out without the dialog. A shell command is judged link by link (CUL-3015):
//    each link that names the gate (a `.claude` path that is bare, globbed, climbs or
//    resolves to the files above; managed-settings; disableAllHooks) must be a proven
//    read (shellRead.ts, CUL-1963) or a quoted here-document cat or tee writes to a file
//    outside the gate. A command run from inside .claude asks unless it is one plain
//    read; a reviewer's worktree (.claude/worktrees/<name>/) is outside unless the
//    command climbs or expands.
//
// Every quoted value is escaped (control, format and bidirectional characters become
// visible `\u{…}`), every cut line or list says how much it cut, and the dialog names
// the branch that asked, so the same migration number in another session's dialog does
// not read as the one the PM typed for.
//
// MCP tools are matched by the tool's own name, whatever the server is called: in a
// cloud session a connector's server can be a UUID (`mcp__354c8bb4-…__apply_migration`)
// rather than `mcp__Supabase__`.
//
// Blind spots, stated so they do not read as coverage:
//  - A read this gate passes can still reach a writing function it cannot see: a
//    user-defined overload that out-matches a listed built-in, attribute notation
//    (`t.fn` calls `fn(t)`), a view or a type whose definition calls one. Each needs a
//    function or view created first, which is itself a write this gate asks about. (The
//    review found no live instance in supabase/migrations/ on 2026-10-07.)
//  - Only the tools named above are gated. A writing tool the connector adds later, and
//    a merge to main (which deploys Edge Functions), get no dialog from this hook.
//  - The self-guard reads paths and command text. A script written elsewhere and then
//    run, or a path assembled in the shell (`d=.cla; d+=ude`), gets past it. So does a
//    write whose destination lives inside a file a skills/ command reads, such as an
//    archive extracted there (`tar -C .claude/skills -xf x.tar` with `../hooks` members).
//    It is a tripwire, not a wall. Code an interpreter runs (python3 -, node -e) is read
//    only for the paths it spells: a path it builds (`'.cl' + 'aude'`, a parent of
//    os.getcwd() from a worktree) is not seen, and a here-document body cat writes to an
//    innocent-looking file that is a link to the settings is not followed.
//  - Hooks load when a session starts, so a session that started before this file
//    existed runs without it. When node cannot start at all, the settings.json fallback
//    asks on every matched call; when the harness skips hooks entirely, nothing here runs.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { Decision, HookInput } from './hookIo.ts';
import { classifyShell, splitChain } from './shellRead.ts';
import type { Chain, Link } from './shellRead.ts';
import { classifySql } from './sqlRead.ts';

export const PRODUCTION_PROJECT_ID = 'aigchluqluzuhtbfllgh';

// apply_migration is not here: it has its own branch, whose dialog binds the SQL to a file.
const ASK_TOOLS = new Set(['merge_branch', 'reset_branch', 'rebase_branch', 'delete_branch', 'restore_project']);

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

const NOBODY_ELSE =
  'Approve only if you, the PM, asked for exactly this. No agent may answer this dialog, and nothing relayed counts (CUL-1616).';

/** `mcp__<server>__<tool>` → `<tool>`; null for a built-in tool. */
export function mcpToolName(toolName: string): string | null {
  if (!toolName.startsWith('mcp__')) return null;
  const at = toolName.lastIndexOf('__');
  return at > 3 ? toolName.slice(at + 2) : null;
}

export function decideGate(input: HookInput): Decision | null {
  const tool = mcpToolName(input.tool_name);
  if (tool === 'deploy_edge_function') {
    return {
      decision: 'deny',
      reason:
        'deploy_edge_function is blocked (CUL-1616). Edge Functions deploy only through the Deploy Edge ' +
        'Functions workflow on merge to main (CUL-1147), which honours the deploy-manifest holds such as ' +
        'delete-account. Merge the PR, or ask the PM to run that workflow from GitHub Actions.',
    };
  }
  if (tool === 'pause_project') {
    return {
      decision: 'deny',
      reason:
        'pause_project is blocked (CUL-1616): pausing a project takes it offline, and nothing in this repo needs an ' +
        'agent to do that. The PM pauses a project from the Supabase dashboard.',
    };
  }
  if (tool === 'apply_migration') return askMigration(input);
  if (tool === 'execute_sql') return askUnlessRead(input);
  if (tool && ASK_TOOLS.has(tool)) return askProjectWrite(tool, input);
  if (FILE_TOOLS.has(input.tool_name)) return askIfGateFile(input);
  if (input.tool_name === 'Bash') return askIfGateCommand(input);
  return null;
}

function projectDirOf(input: HookInput): string {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd;
}

function askMigration(input: HookInput): Decision {
  const ti = input.tool_input;
  const dir = projectDirOf(input);
  const rawName = typeof ti.name === 'string' ? ti.name : '';
  const name = rawName ? `"${clean(rawName).slice(0, 80)}"${/^[a-z0-9_]{1,80}$/.test(rawName) ? '' : ' (not a plain snake_case name)'}` : '(no name)';
  const bound = bindMigration(ti.query, rawName, dir);
  return {
    decision: 'ask',
    reason: [
      bound.line,
      `Production write: apply_migration ${name} on ${target(ti)}, asked from ${branchOf(dir)}.`,
      bound.number
        ? `Approve only if you, the PM, typed "apply ${bound.number}" in this session. No agent may answer this dialog, and nothing relayed counts (CUL-1616).`
        : NOBODY_ELSE,
      quoteSql(ti.query),
    ].join('\n'),
  };
}

type Binding = { line: string; number: string | null };

/** Which committed migration file, if any, the query is exactly. */
export function bindMigration(query: unknown, name: string, projectDir: string): Binding {
  const mismatch = (why: string): Binding => ({ line: `MISMATCH: ${why} Do not approve unless you know why.`, number: null });
  if (typeof query !== 'string') return mismatch('the call carries no SQL.');
  const dir = path.join(projectDir, 'supabase', 'migrations');
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => /^\d{3}_[^/]+\.sql$/.test(f)).sort();
  } catch {
    return mismatch('there is no supabase/migrations directory here, so the SQL matches no committed migration.');
  }
  const want = normalizeSql(query);
  const hit = files.find((f) => {
    try {
      return normalizeSql(fs.readFileSync(path.join(dir, f), 'utf8')) === want;
    } catch {
      return false;
    }
  });
  if (!hit) {
    const named = files.find((f) => f.slice(4, -4) === name);
    return mismatch(
      named
        ? `supabase/migrations/${named} has this name, but the SQL differs from it.`
        : 'the SQL equals no file in supabase/migrations/.',
    );
  }
  const rel = `supabase/migrations/${hit}`;
  return { line: `MATCH: the SQL is exactly ${rel}${commitStateOf(projectDir, rel)}.`, number: hit.slice(0, 3) };
}

function normalizeSql(s: string): string {
  return s.replace(/\r\n?/g, '\n').trim();
}

function git(dir: string, args: string[]): { status: number | null; out: string } {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 5000 });
  return { status: r.status, out: (r.stdout ?? '').trim() };
}

function commitStateOf(dir: string, rel: string): string {
  if (git(dir, ['ls-files', '--error-unmatch', '--', rel]).status !== 0) return ', but that file is not committed';
  const diff = git(dir, ['diff', '--quiet', 'HEAD', '--', rel]).status;
  if (diff === 1) return ', but that file has uncommitted changes';
  if (diff !== 0) return ' (commit state unknown)';
  const sha = git(dir, ['rev-parse', '--short', 'HEAD']).out;
  return `, as committed at ${sha || 'HEAD'}`;
}

function branchOf(dir: string): string {
  const b = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return b.status === 0 && b.out ? `branch ${clean(b.out)}` : 'an unknown branch';
}

function askUnlessRead(input: HookInput): Decision | null {
  const ti = input.tool_input;
  if (typeof ti.query !== 'string') {
    return { decision: 'ask', reason: `execute_sql on ${target(ti)} carries no SQL this gate can read.\n${NOBODY_ELSE}` };
  }
  const verdict = classifySql(ti.query);
  if (verdict.read) return null;
  return {
    decision: 'ask',
    reason: [
      `Possible database write: execute_sql on ${target(ti)}, asked from ${branchOf(projectDirOf(input))}, is not a proven read: ${verdict.why}.`,
      NOBODY_ELSE,
      quoteSql(ti.query),
    ].join('\n'),
  };
}

function askProjectWrite(tool: string, input: HookInput): Decision {
  const ti = input.tool_input;
  const what =
    tool === 'merge_branch'
      ? 'merges a branch into production, applying its migrations'
      : tool === 'restore_project'
        ? 'restores a paused Supabase project'
        : `changes a Supabase branch (${tool})`;
  const args = Object.entries(ti)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .map(([k, v]) => `${clean(k).slice(0, 40)}=${clean(String(v)).slice(0, 120)}`)
    .join(', ');
  return {
    decision: 'ask',
    reason:
      `Production write: ${tool} ${what}, asked from ${branchOf(projectDirOf(input))}. ` +
      `Target: ${args || '(no arguments)'}${projectFlag(ti)}.\n${NOBODY_ELSE}`,
  };
}

// The gate's own files. A write to any of them could switch the gate off: the project
// and user settings (hooks, `disableAllHooks`), the managed settings, and the scripts.
// Case-insensitive (CUL-3015): on a Mac's default filesystem `.claude/Hooks` is the hooks.
const GATE_FILE = /(?:^|\/)\.claude\/(?:settings[^/]*\.json$|hooks(?:\/|$))|^\/etc\/claude-code(?:\/|$)/i;

export function isGateFile(abs: string): boolean {
  return GATE_FILE.test(abs) || GATE_FILE.test(realpathOfLongestExisting(abs));
}

function askIfGateFile(input: HookInput): Decision | null {
  const ti = input.tool_input;
  const p = typeof ti.file_path === 'string' ? ti.file_path : typeof ti.notebook_path === 'string' ? ti.notebook_path : null;
  if (p === null) return null;
  const abs = path.resolve(input.cwd, p);
  if (!isGateFile(abs)) return null;
  return {
    decision: 'ask',
    reason:
      `This edits the production gate's own files: ${clean(abs)}. A change here can switch off the dialog ` +
      'that guards production writes. Approve only if you, the PM, asked for this edit (CUL-1616).',
  };
}

// A shell command that mentions .claude, or runs from inside a .claude directory (where
// `sed -i … hooks/x.ts` names no .claude at all). One shape passes: a single plain read
// (no chaining, redirection, substitution or variables) by a command that cannot write
// or run code. `git add` is not one (a clean filter runs code), nor is `rg --pre`.
const NAMES_GATE = /\.claude\b|managed-settings|disableAllHooks/i;
const IN_GATE_DIR = /(?:^|\/)\.claude(?:\/|$)|^\/etc\/claude-code(?:\/|$)/i;
const SHELL_META = /[;&|<>`$\n\\(){}]/;
// No rg, file or diff: rg --hostname-bin runs a program, file -C writes one, diff -l runs
// pr (CUL-1963 red team). A denylist of their flags loses to the next one.
const READ_COMMANDS = new Set(['cat', 'head', 'tail', 'wc', 'grep', 'ls', 'stat', 'jq', 'sha256sum', 'md5sum']);
const READ_GIT = new Set(['diff', 'log', 'show', 'status', 'blame', 'ls-files']);
const RUNS_OR_WRITES = /^--(?:output|pre)\b/;

// Ask by path, not by word (CUL-3015, replacing CUL-1670's list of exempt directories).
// The gate asked on any text holding `.claude`, so a PR body, a regex in source code or a
// reviewer working in `.claude/worktrees/` raised 33 dialogs in seven tooling sessions,
// none of them near the gate. Now each link of a chain (shellRead.ts splitChain) is
// judged alone. A link passes when every `.claude` it names is a path
// `.claude/<x>/…` whose first segment is literal and that resolves, as written and
// through links, outside the gate's files; a bare `.claude`, `.claude/`, `.claude.json`,
// a glob or brace in the first segment, or a `..` anywhere in the path names the whole
// directory and fails. A link that fails must be a proven read, or a quoted here-document
// written by cat or tee to a literal file outside the gate (its body is data). A command
// that enters a directory (cd, pushd, -C, --git-dir, --work-tree) may enter a `.claude/<x>`
// path only when the command neither climbs (`..`, `cd -`, popd, OLDPWD) nor expands.
const PATH_HEAD = /[A-Za-z0-9_./~-]/;
const PATH_TAIL = /[A-Za-z0-9_./~+%@,:=*?[\]{}!-]/;
const GLOB_OR_BRACE = /[*?[\]{}]/;
const CLIMBS = /(?:^|[^.\w-])\.\.(?=[/\\\s'"`;&|)]|$)|(?:^|[\s;&|(])(?:cd\s+-(?=[\s;&|)]|$)|popd\b)|OLDPWD|~-/;
const ENTERS = /(?:^|[\s;&|(])(?:cd|pushd)((?:[ \t]+[^\s;&|)]+)*)|(?:^|\s)(?:-C|--git-dir|--work-tree)(?:[ \t]+|=)([^\s;&|)]+)/g;

/** Whether the `.claude` at `at` in `t` names a path that is not the gate's own files. */
function claudePathIsSafe(t: string, at: number, cwd: string): boolean {
  let s = at;
  while (s > 0 && PATH_HEAD.test(t[s - 1])) s--;
  let e = at + '.claude'.length;
  while (e < t.length && PATH_TAIL.test(t[e])) e++;
  // A path the shell builds around the mention reads differently from what is scanned: a
  // quote that does not close one opened before it, a backslash or an expansion right after
  // it (`.claude/s"ettings.json"`), or a flag
  // glued before it (`sort -o.claude/settings.json`, `cp -t.claude/hooks`). Both are unsafe.
  const after = t[e] ?? '';
  if (/[$`\\]/.test(after) || (/['"]/.test(after) && t[s - 1] !== after)) return false;
  const head = t.slice(s, at);
  if (head !== '' && !head.endsWith('/')) return false;
  const rest = t.slice(at + '.claude'.length, e);
  if (!/^\/[^/]/.test(rest)) return false;
  const first = rest.slice(1).split('/')[0];
  if (GLOB_OR_BRACE.test(first)) return false;
  const tok = t.slice(s, e);
  if (CLIMBS.test(tok)) return false;
  return !isGateFile(path.resolve(cwd, tok.replace(/^~(?=\/)/, os.homedir())));
}

/** Whether text names the gate: managed settings, disableAllHooks, or a `.claude` path that is not safe. */
export function namesGatePath(text: string, cwd: string): boolean {
  const t = text.replace(/\\+\//g, '/'); // `.claude\/skills` in a sed or regex is `.claude/skills`
  if (/managed-settings|disableAllHooks/i.test(t.replace(/['"\\]/g, ''))) return true;
  for (const m of t.matchAll(/\.claude\b/gi)) if (!claudePathIsSafe(t, m.index, cwd)) return true;
  return false;
}

function entersGateDir(cmd: string, cwd: string, expands: boolean): boolean {
  for (const m of cmd.matchAll(ENTERS)) {
    const targets = (m[1] ?? m[2] ?? '').trim().split(/\s+/).filter((w) => w !== '');
    for (const raw of targets) {
      if (/[$`]/.test(raw)) return true;
      const w = raw.replace(/['"]/g, '');
      if (!/\.claude\b|^\/etc\/claude-code/i.test(w)) continue;
      if (expands || CLIMBS.test(cmd) || namesGatePath(w, cwd)) return true;
    }
  }
  return false;
}

// One redirect, one delimiter word, nothing else: a second `>` glued after the delimiter
// (`<<'A'>.claude/settings.json`) is where bash writes, so it never matches.
const DOC_DELIM = String.raw`(?:'[^'\s]*'|"[^"\s]*"|[A-Za-z0-9_.-]+)`;
const DOC_TARGET = String.raw`([^\s<>;&|'"\`$()]+)`;
const HEREDOC_TO_FILE = new RegExp(
  String.raw`^\s*(?:cat\s*>>?\s*${DOC_TARGET}\s*<<-?\s*${DOC_DELIM}|cat\s*<<-?\s*${DOC_DELIM}\s*>>?\s*${DOC_TARGET}|tee\s+(?:-a\s+)?${DOC_TARGET}\s*<<-?\s*${DOC_DELIM}(?:\s*>\s*\/dev\/null)?)\s*$`,
);
const LITERAL_PATH = /^[A-Za-z0-9_./~+%@:-]+$/;

/** A quoted here-document that cat or tee writes to one literal file outside the gate. */
function writesDocToFile(link: Link, cwd: string): boolean {
  if (link.docs.length !== 1 || !link.docs[0].quoted) return false;
  const m = HEREDOC_TO_FILE.exec(link.text);
  const target = m?.[1] ?? m?.[2] ?? m?.[3];
  if (!target || !LITERAL_PATH.test(target)) return false;
  return !namesGatePath(target, cwd) && !isGateFile(path.resolve(cwd, target.replace(/^~(?=\/)/, os.homedir())));
}

function linksPass(cmd: string, cwd: string, chain: Chain): boolean {
  if ('error' in chain) return false;
  if (entersGateDir(cmd, cwd, chain.expands)) return false;
  return chain.links.every((link) => {
    if (!namesGatePath([link.text, ...link.docs.map((d) => d.body)].join('\n'), cwd)) return true;
    if (link.docs.length === 0 && classifyShell(link.text).read) return true;
    return writesDocToFile(link, cwd);
  });
}

// A reviewer subagent's worktree lives at `.claude/worktrees/<name>/` (CUL-3015): a copy of
// the repo, not the gate's directory. A command run there is judged as from outside, unless
// it can climb back out (`..`, `cd -`, popd, OLDPWD) or expands anything, which is how a
// path to the real `.claude` gets built without naming it.
const IN_WORKTREE = /^(.*?)\/\.claude\/worktrees\/[^/]+(\/.*)?$/i;

function runsInsideGate(cwd: string, cmd: string, chain: Chain): boolean {
  const paths = [cwd, realpathOfLongestExisting(cwd)].filter((p) => IN_GATE_DIR.test(p));
  if (paths.length === 0) return false;
  if ('error' in chain || chain.expands || CLIMBS.test(cmd)) return true;
  return paths.some((p) => {
    const m = IN_WORKTREE.exec(p);
    return !m || IN_GATE_DIR.test(m[1]) || IN_GATE_DIR.test(m[2] ?? '');
  });
}

function askIfGateCommand(input: HookInput): Decision | null {
  const cmd = typeof input.tool_input.command === 'string' ? input.tool_input.command : '';
  const cwd = path.resolve(input.cwd);
  const chain = splitChain(cmd);
  const inside = runsInsideGate(cwd, cmd, chain);
  if (!NAMES_GATE.test(cmd) && !NAMES_GATE.test(cmd.replace(/['"\\]/g, '')) && !inside) return null;
  if (!inside && linksPass(cmd, cwd, chain)) return null;
  // A chain shellRead.ts proves only reads (CUL-1963). From inside .claude a path can name
  // the gate without saying .claude, so there only the one plain read below passes.
  if (!inside && classifyShell(cmd).read) return null;
  if (!SHELL_META.test(cmd)) {
    const words = cmd.trim().split(/\s+/);
    const unsafe = words.some((w) => RUNS_OR_WRITES.test(w));
    if (!unsafe && READ_COMMANDS.has(words[0])) return null;
    if (!unsafe && words[0] === 'git' && READ_GIT.has(words[1] ?? '')) return null;
  }
  return {
    decision: 'ask',
    reason:
      "This command names the production gate's own files (.claude/settings*.json, .claude/hooks/) or runs from " +
      'inside .claude, and is not a plain read. A change there can switch off the dialog that guards production ' +
      `writes. Approve only if you, the PM, asked for it (CUL-1616). Command: ${clean(cmd).slice(0, 400)}`,
  };
}

function target(ti: Record<string, unknown>): string {
  if (typeof ti.project_id !== 'string') return "no named project (the connector's default, which may be PRODUCTION)";
  return `project ${clean(ti.project_id).slice(0, 40)}${projectFlag(ti)}`;
}

function projectFlag(ti: Record<string, unknown>): string {
  return ti.project_id === PRODUCTION_PROJECT_ID ? ' (PRODUCTION)' : '';
}

const SQL_LINES = 12;
const LINE_CHARS = 160;

/**
 * The SQL's size and hash, then its first lines, each marked as quoted data so it cannot
 * pose as the dialog's own text. Every cut says how much it cut: a write past a cut
 * point is the one this dialog must not hide.
 */
function quoteSql(q: unknown): string {
  if (typeof q !== 'string') return 'SQL: (none given)';
  const lines = q.split(/\r\n|\r|\n/);
  const sha = createHash('sha256').update(q).digest('hex').slice(0, 12);
  const shown = lines.slice(0, SQL_LINES).map((l) => {
    const c = clean(l);
    return c.length > LINE_CHARS ? `  | ${c.slice(0, LINE_CHARS)} …[+${c.length - LINE_CHARS} more characters on this line]` : `  | ${c}`;
  });
  const hidden = lines.length - SQL_LINES;
  const rest = hidden > 0 ? [`  …[+${plural(hidden, 'more line')} not shown]`] : [];
  return [`SQL: ${plural(lines.length, 'line')}, ${plural(q.length, 'character')}, sha256 ${sha}:`, ...shown, ...rest].join('\n');
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

// Characters that hide or reorder text: controls, format characters (zero-width, bidi,
// soft hyphen, tag characters), line and paragraph separators, variation selectors, the
// combining grapheme joiner and the Hangul fillers.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;

/** Make text safe to show in the dialog: every invisible character becomes a visible `\u{…}`. */
export function clean(s: string): string {
  return s.replace(/\t/g, '  ').replace(INVISIBLE, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);
}

function realpathOfLongestExisting(abs: string): string {
  let head = abs;
  const tail: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(head), ...tail);
    } catch {
      const parent = path.dirname(head);
      if (parent === head) return abs;
      tail.unshift(path.basename(head));
      head = parent;
    }
  }
}
