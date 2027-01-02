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
//    settings) → ask on an Edit or Write (PM ruling 2026-10-07), so an Auto session cannot
//    edit the gate out without the dialog. A shell command never asks (PM ruling
//    2026-12-26, CUL-3388): it runs, unless it names those files and is not a proven read
//    (shellRead.ts), and then it is refused with the reason.
//  - scripts/steward/mergeOwn-cli.ts, which the settings let run with no check of the app's
//    own → refused unless it stands alone and the gate's files are main's (mergeRule.ts,
//    PM ruling 2027-01-01, CUL-3718).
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
//  - The shell self-guard is a tripwire, not a wall, and since CUL-3388 a looser one, by
//    the PM's choice: a dialog on every command it could not prove cost more than it
//    caught. It reads the paths a command spells. It does not see:
//     - a path the command builds (`$(dirname "$PWD")/settings.json`, `'.cl' + 'aude'`), or
//       carries in a variable or a loop (`D=.claude; rm -rf $D`, `for f in $(grep -rl x
//       .claude)`), or a glob reaches past a `..`;
//     - a computed or remembered directory (`cd "$D"`, `cd -`, `os.chdir`), or a link to
//       `.claude` made elsewhere;
//     - code that walks `.claude` (`Path('.claude').rglob`), or a change to it as a whole
//       by a verb the lists below do not hold (`os.replace`, `find -exec tee`);
//     - a script written elsewhere and then run; a folder, archive or patch that holds a
//       `.claude` (`cp -r x/. .`, `git apply`); a git command over the whole repo;
//     - a program a read of the rest of `.claude` could start (`GIT_EXTERNAL_DIFF=x git
//       diff .claude`).
//    Behind it stand the platform's own Auto mode check, which treats an edit to these
//    files as a session changing its own permissions, and the PM's merge.
//  - Hooks load when a session starts, so a session that started before this file
//    existed runs without it. When node cannot start at all, the settings.json fallback
//    asks on every matched call; when the harness skips hooks entirely, nothing here runs.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { Decision, HookInput } from './hookIo.ts';
import { decideMerge } from './mergeRule.ts';
import { classifyShell, splitChain } from './shellRead.ts';
import type { Link } from './shellRead.ts';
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
  const merge = input.tool_name === 'Bash' || input.tool_name === 'Monitor' ? decideMerge(input, projectDirOf(input)) : null;
  if (merge) return merge;
  if (input.tool_name === 'Bash') return refuseIfGateCommand(input);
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

// ── The shell self-guard (CUL-3388) ─────────────────────────────────────────────────
// A shell command never raises a dialog. From 2026-12-21 to 12-26 this rule raised 85 of
// the PM's 87 permission prompts, none of them a write to the gate, and each one held its
// session until a person tapped. PM ruling, 2026-12-26: let the command run. The gate
// steps in only when a command names its own files and is not a proven read, and then it
// refuses with the reason, so the session reads why and goes on.
//
// The text is judged near enough as bash reads it: continued lines joined, quotes and
// backslashes removed (`.cla"ude"/s\ettings.json` is the settings), $HOME and $PWD filled in.
// It names the files when:
//  - it spells them: `.claude/settings…`, `.claude/hooks…`, a glob or brace straight after
//    `.claude/`, the two halves joined in code (`join('.claude', 'settings.json')`),
//    managed-settings, /etc/claude-code or disableAllHooks. A dot before `.claude` is a git range
//    (`main...claude/hooks/fix`), not a path;
//  - a path in it lands on them (isGateFile follows links) from any directory the command
//    stands in or enters (cd, pushd, -C, --directory, --work-tree);
//  - it changes a live `.claude` as a whole: removes, moves or checks it out, copies into
//    it, edits in place what a search of it found, or enters it and is no proven read.
// Every doubt is a refusal, since a refusal costs the session one more try and nobody a tap:
// a relative path is tried from every directory in the command, not only the current one.
const OWN_FILES =
  /(?<!\.)\.claude\/+(?:\.\/+)*(?:(?:settings(?:[\w.-]*\.json)?|hooks)(?![\w-]|\.\w)|[\w.-]*[*?[{])|managed-settings|\/etc\/claude-code|disableAllHooks/i;
const JOINED = /\.claude\/?\\?['"`](?:[\s,)+/]|\.joinpath\()+\\?['"`]\/?(?:settings|hooks)/i;
const MENTIONS = /\.claude|managed-settings|\/etc\/claude-code|disableAllHooks/i;
const IN_GATE_DIR = /(?:^|\/)\.claude(?:\/|$)|^\/etc\/claude-code(?:\/|$)/i;
const ENTERS =
  /(?:^|[\s;&|(])(?:cd|pushd)[ \t]+(?:-[A-Za-z-]+[ \t]+)*([^\s;&|)]+)|(?:^|\s)(?:-[A-Za-z]*C|--directory|--work-tree)(?:[ \t]+|=)([^\s;&|)]+)/g;
const NOT_PATH = /[^A-Za-z0-9_./~+%@:-]+/;
// Bounds on what is resolved, since a hook that runs too long is one that did not run. No
// real path is longer than PATH_MAX; past either of the other two the command is refused.
const LONGEST_PATH = 4096;
const MOST_DIRS = 64;
const MOST_LOOKUPS = 5000;

const unquote = (s: string): string =>
  s
    .replace(/\\\n/g, '')
    .replace(/['"\\]/g, '')
    .replace(/\$(?:HOME\b|\{HOME\})/g, '~')
    .replace(/\$(?:PWD\b|\{PWD\}|\(pwd\)|\(git rev-parse --show-toplevel\))/g, '.')
    .replace(/\$(?:CLAUDE_PROJECT_DIR\b|\{CLAUDE_PROJECT_DIR\})/g, () => process.env.CLAUDE_PROJECT_DIR || '.');
const wordsOf = (s: string): string[] => s.split(NOT_PATH).filter((w) => w !== '' && w.length <= LONGEST_PATH);
const resolveFrom = (dir: string, p: string): string => path.resolve(dir, p.replace(/^~(?=\/|$)/, os.homedir()));

/** What a command's words are judged against: where it stands, and what a word reaches from there. */
type Place = {
  dirs: string[];
  /** A path that is one of the gate's files. Past the cap on lookups, every path is. */
  isGate: (abs: string) => boolean;
  /** A `.claude` this session loads: the project's, the user's, or one at or above its cwd. */
  isLive: (abs: string) => boolean;
  /** A word that is a live `.claude` from any directory of the command. */
  live: (word: string) => boolean;
};

function placeOf(cmd: string, input: HookInput): Place {
  const cwd = path.resolve(input.cwd);
  const project = projectDirOf(input);
  const dirs = new Set([cwd]);
  let here = cwd;
  for (const m of unquote(cmd).matchAll(ENTERS)) {
    const entered = m[1] ?? m[2] ?? '';
    // From the last directory entered, and from the first: a `cd` can fail, or end with its subshell.
    for (const dir of [resolveFrom(cwd, entered), resolveFrom(here, entered)]) if (dir.length <= LONGEST_PATH) dirs.add(dir);
    if (m[1] !== undefined) here = resolveFrom(here, entered).slice(0, LONGEST_PATH);
    if (dirs.size > MOST_DIRS) break;
  }
  let lookups = 0;
  const isLive = (abs: string): boolean => {
    if (!/\/\.claude$/i.test(abs)) return false;
    const parent = path.dirname(abs);
    return parent === project || parent === os.homedir() || `${cwd}/`.startsWith(`${parent}/`);
  };
  const known = new Map<string, boolean>();
  const live = (word: string): boolean => {
    if (!/(?:\.claude|\.)\/*$/i.test(word)) return false;
    let is = known.get(word);
    if (is === undefined) {
      // `:/.claude` is git's name for the one at the repository's root.
      const w = word.replace(/^:\/?/, '');
      is = [...dirs].some((dir) => isLive(resolveFrom(dir, w)));
      known.set(word, is);
    }
    return is;
  };
  return { dirs: [...dirs], isGate: (abs) => ++lookups > MOST_LOOKUPS || isGateFile(abs), isLive, live };
}

function namesOwnFiles(text: string, at: Place): boolean {
  const t = unquote(text);
  // The text as written too: in code, `'.claude/settings.json'.strip()` loses the end of the name with its quote.
  if (OWN_FILES.test(t) || OWN_FILES.test(text) || JOINED.test(text)) return true;
  const words = [...new Set(wordsOf(t))];
  return at.dirs.some((dir) => {
    // From inside .claude any word can be one of the files; from outside, only one that says so.
    const inside = IN_GATE_DIR.test(dir);
    return words.some((w) => (inside || /\.claude\b/i.test(w)) && at.isGate(resolveFrom(dir, w)));
  });
}

const REMOVES = /(?:^|[./])(?:rm|rmtree|rmSync|checkout|restore|truncate|shred)$|^-delete$/;
const EDITORS = /(?:^|\/)(?:sed|perl)$/;
const IN_PLACE = /^-[A-Za-z]*i|^--in-place$/;
const COPIES = /(?:^|\/)(?:cp|scp|install|ln|rsync|unzip|wget|curl)$|(?:^|\.)(?:cpSync|copyFileSync|copytree|copy2?|copyfile)$/;
// These take the folder away as well as bringing one, so either end counts.
const MOVES = /(?:^|\/)mv$|\.(?:renames?|renameSync|move)$/;
const INTO = /^-(?:[A-Za-z]*[tPd]|-target-directory|-directory-prefix|-output-dir)$/;
const INTO_GLUED = /^-[tPd]./;

/** Whether one pipeline removes, edits in place, moves or copies into a live `.claude`. */
function changesWholeDir(pipeline: string, { live }: Place): boolean {
  const words = wordsOf(pipeline);
  const named = words.some(live);
  if (named && words.some((w) => REMOVES.test(w) || MOVES.test(w))) return true;
  const editor = words.findIndex((w) => EDITORS.test(w));
  if (named && editor >= 0 && words.slice(editor + 1).some((w) => IN_PLACE.test(w))) return true;
  const verb = words.findIndex((w) => COPIES.test(w) || MOVES.test(w));
  if (verb < 0) return false;
  if (named && pipeline.includes('{}')) return true;
  const args = words.slice(verb + 1);
  const operands = args.filter((w) => !w.startsWith('-'));
  // A folder named .claude lands beside its target, so it lands on the live one.
  const bringsOne = operands.some((w) => /(?:^|\/)\.claude\/*$/i.test(w));
  const lands = (target: string): boolean => live(target) || (bringsOne && live(`${target}/.claude`));
  if (args.some((w, i) => (INTO.test(args[i - 1] ?? '') && lands(w)) || (INTO_GLUED.test(w) && lands(w.slice(2))))) return true;
  // The first operand is what is copied, and reading .claude is fine. Any other, or a lone one, can be the target.
  return (operands.length > 1 ? operands.slice(1) : operands).some(lands);
}

// One redirect, one delimiter word, nothing else: a second `>` glued after the delimiter
// (`<<'A'>.claude/settings.json`) is where bash writes, so it never matches.
const DOC_DELIM = String.raw`(?:'[^'\s]*'|"[^"\s]*"|[A-Za-z0-9_.-]+)`;
const DOC_TARGET = String.raw`([^\s<>;&|'"\`$()]+)`;
const HEREDOC_TO_FILE = new RegExp(
  String.raw`^\s*(?:cat\s*>>?\s*${DOC_TARGET}\s*<<-?\s*${DOC_DELIM}|cat\s*<<-?\s*${DOC_DELIM}\s*>>?\s*${DOC_TARGET}|tee\s+(?:-a\s+)?${DOC_TARGET}\s*<<-?\s*${DOC_DELIM}(?:\s*>\s*\/dev\/null)?)\s*$`,
);
const LITERAL_PATH = /^[A-Za-z0-9_./~+%@:-]+$/;

/** A quoted here-document that cat or tee writes to one literal file outside the gate: its body is data. */
function writesDocToFile(link: Link, at: Place): boolean {
  if (link.docs.length !== 1 || !link.docs[0].quoted) return false;
  const m = HEREDOC_TO_FILE.exec(link.text);
  const target = m?.[1] ?? m?.[2] ?? m?.[3];
  if (!target || !LITERAL_PATH.test(target)) return false;
  return !namesOwnFiles(target, at) && !at.dirs.some((dir) => at.isGate(resolveFrom(dir, target)));
}

/** Judged link by link (CUL-3015), so a settings read beside a test run still runs. */
function touchesGate(cmd: string, input: HookInput): boolean {
  const chain = splitChain(cmd);
  const at = placeOf(cmd, input);
  if (at.dirs.length > MOST_DIRS) return true;
  const inside = at.dirs.some(at.isLive);
  const links = 'error' in chain ? [{ text: cmd, docs: [] }] : chain.links;
  return links.some((link) => {
    if (link.docs.length === 0 && classifyShell(link.text).read) return false;
    if (writesDocToFile(link, at)) return false;
    const text = [link.text, ...link.docs.map((d) => d.body)].join('\n');
    if (inside || namesOwnFiles(text, at)) return true;
    // A call or a pipe that goes on to the next line is one pipeline.
    const joined = unquote(text)
      .replace(/\|[ \t]*\n/g, '| ')
      .replace(/\([^()]*\)/g, (args) => args.replace(/\n/g, ' '));
    return joined.split(/\n|;|&&|\|\|/).some((pipeline) => changesWholeDir(pipeline, at));
  });
}

function refuseIfGateCommand(input: HookInput): Decision | null {
  const cmd = typeof input.tool_input.command === 'string' ? input.tool_input.command : '';
  if (!MENTIONS.test(unquote(cmd)) && !IN_GATE_DIR.test(path.resolve(input.cwd))) return null;
  try {
    if (classifyShell(cmd).read || !touchesGate(cmd, input)) return null;
  } catch {
    // Thousands of nested `$(` overflow the stack. A throw would reach the PM as a dialog
    // (run-production-gate.ts), and a shell command never raises one, so it is refused.
  }
  return {
    decision: 'deny',
    reason:
      "Not run: this command names the production gate's own files (.claude/settings*.json, .claude/hooks/, the managed " +
      'settings) or changes .claude as a whole, and is not a plain read (CUL-1616, CUL-3388). Nobody was asked and nothing ' +
      'is waiting. To read them, use the Read tool, or cat, grep or sed -n in a command of its own with no variable, loop ' +
      'or redirect. If they are only mentioned in a message or a PR body, put that text in a file with the Write tool. To ' +
      'work on the rest of .claude, stand outside it and name the folder inside it; to fill a copy elsewhere, give its full ' +
      'path. To change these files, use the Edit or Write tool, which asks the PM; do not reach them another way, a script ' +
      `included. Command: ${clean(cmd).slice(0, 400)}`,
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
  // Down from the root to the first part that is missing, so a long made-up path costs
  // what its real part does (CUL-3388): up from the leaf, 9 KB of them took 72 seconds.
  const parts = abs.split('/').filter((part) => part !== '');
  let real = '/';
  for (let i = 0; i < parts.length; i++) {
    try {
      real = fs.realpathSync(path.join(real, parts[i]));
    } catch {
      return path.join(real, ...parts.slice(i));
    }
  }
  return real;
}
