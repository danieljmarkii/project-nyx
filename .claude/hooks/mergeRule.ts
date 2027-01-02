// The one merge command that runs without the app's own permission check (CUL-3718).
//
// The PM ruled it (asks 2165 and 4129): .claude/settings.json allows
// `scripts/steward/mergeOwn-cli.ts`, so a merge our gate has opened goes in by itself, deploys
// included. An allow rule matches a command's PATH and runs whatever is in the working copy, so
// a branch that edits the script would run its own version of the gate. Nothing inside the
// script can stop that. This rule runs before the command, and refuses it unless:
//
//  - the command is that script and nothing else, in its one form, on this machine, in the
//    foreground, from the project's root: no chain, redirect, variable, wrapper, or second
//    directory holding a file of the same name;
//  - every file of the gate (TRUSTED) is, byte for byte, the one on main NOW, in its own place
//    and with none added. So a branch cut before main tightened its gate brings main in first.
//    GitHub says what main is: the clone's own `origin/main` is a name any session can move.
//    Tests, fixtures and the rollback ledger are left out, since nothing here runs them.
//
// It never approves. It refuses, or has no opinion and the allow rule stands.
//
// Blind spots, stated so they do not read as coverage:
//  - A file swapped after this read and before the script ends, a minute or more, by a process
//    already running.
//  - What the gate runs from outside these files: node_modules, git's config (the clone's and the user's), the `gh`,
//    `git` and `node` on the PATH, and an environment set before the command (`NODE_OPTIONS`, a
//    shell profile, `env` in a local settings file).
//  - Its own files. An edit to .claude/hooks asks the PM, and productionGate.ts's header lists
//    the shell tricks that do not. One made that way, then put back, leaves no trace here.
//  - The Monitor tool takes Bash's allow rules, and a Claude Code older than 2.1.314 may not
//    hand its calls to a hook.
//  - The plan and labels passed are the session's word, as for merge-check.sh.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { Decision, HookInput } from './hookIo.ts';
import { classifyShell } from './shellRead.ts';

export const MERGE_REPO = 'danieljmarkii/project-nyx';
/** Everything mergeOwn-cli.ts runs, and this. guards/mergeRule.test.ts walks the imports. */
export const TRUSTED = ['scripts/steward', 'scripts/kept', 'scripts/edge-deploy', 'scripts/deploy-edge.sh', '.claude/hooks', '.claude/settings.json'];
// A rollback adds its line to the ledger, which the gate reads from the commits and never from here.
const NEVER_RUN = /\.test\.ts$|^scripts\/steward\/(?:fixtures\/|rollbacks\.json$)/;

const NAMES = /mergeOwn-cli/i;
// Inside double quotes only these can end the string or run something.
const FORM = /^scripts\/steward\/mergeOwn-cli\.ts [1-9]\d{0,6} --plan \/[\w./-]+ --labels (?:none|"[^"$`\\!\r\n]+")$/;
const INPUTS = new Set(['command', 'description', 'timeout']);

const refuse = (why: string): Decision => ({
  decision: 'deny',
  reason:
    `Not run (CUL-3718): ${why}. Nobody was asked and nothing is waiting. The one form is, alone, in the foreground and from the project's root: ` +
    'scripts/steward/mergeOwn-cli.ts <pr> --plan </full/path> --labels "<labels>"|none. To only mention it in a message or a commit, ' +
    'put the text in a file with the Write tool. Put right what this names and run it again, never around it; the steward skill §7 ' +
    'step 4 names the merges that have another route.',
});

/** The command, when it has anything to do with the merge script; null leaves the other rules to judge it. */
export function decideMerge(input: HookInput, project: string): Decision | null {
  const cmd = typeof input.tool_input.command === 'string' ? input.tool_input.command : '';
  if (!NAMES.test(cmd) && !NAMES.test(cmd.replace(/\\\n|['"\\]/g, ''))) return null;
  if (!FORM.test(cmd)) {
    try {
      if (classifyShell(cmd).read) return null;
    } catch {
      // Too deep to read is not a read.
    }
    return refuse('this command names the merge script and is neither a plain read nor its one form');
  }
  // Monitor takes Bash's allow rules and runs in the background.
  if (input.tool_name !== 'Bash') return refuse(`${input.tool_name.slice(0, 40)} runs it, and only Bash may`);
  // `_host` runs it on another machine, whose files are not the ones read here; the background
  // leaves the session free to change them while it runs. An input not known here is refused
  // like them; one that is off changes nothing.
  const extra = Object.keys(input.tool_input).find((k) => !INPUTS.has(k) && input.tool_input[k] !== false);
  if (extra) return refuse(`the call also sets ${extra.slice(0, 40)}`);
  try {
    const root = fs.realpathSync(project);
    if (fs.realpathSync(input.cwd) !== root) return refuse(`it is run from ${path.resolve(input.cwd)}, not the project's root (a worktree is not the root)`);
    const why = notMains(root);
    return why ? refuse(why) : null;
  } catch (e) {
    return refuse(`the gate's files could not be compared with main (${String(e).slice(0, 120)})`);
  }
}

function out(cmd: string, args: string[], cwd: string): string | null {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 1 << 26 });
  return r.error || r.status !== 0 ? null : r.stdout;
}

/** Why the gate's files here are not the ones main has, or null. */
function notMains(root: string): string | null {
  const main = out('gh', ['api', `repos/${MERGE_REPO}/git/ref/heads/main`, '--jq', '.object.sha'], root)?.trim() ?? '';
  if (!/^[0-9a-f]{40}$/.test(main)) return 'GitHub did not say what main is';
  // --no-replace-objects: a replace ref would answer for main with another commit's files.
  const tree = out('git', ['--no-replace-objects', '-c', 'core.quotePath=false', 'ls-tree', '-r', '-z', main, '--', ...TRUSTED], root);
  if (tree === null) return `this clone does not hold main at ${main.slice(0, 7)}: git fetch origin main`;
  const held = new Map<string, string>();
  for (const line of tree.split('\0').filter(Boolean)) {
    const m = /^(\d+) (\w+) ([0-9a-f]{40})\t([^]+)$/.exec(line);
    if (!m || m[2] !== 'blob' || m[1] === '120000') return `main holds something at ${line.slice(0, 80)} that is not a plain file`;
    held.set(m[4], m[3]);
  }
  const gone = TRUSTED.find((t) => ![...held.keys()].some((f) => f === t || f.startsWith(`${t}/`)));
  if (gone) return `main holds no ${gone}, so the list in mergeRule.ts is stale`;
  const here = new Set(TRUSTED.flatMap((t) => filesUnder(root, t)));
  for (const file of new Set([...held.keys(), ...here])) {
    if (NEVER_RUN.test(file)) continue;
    const at = path.join(root, file);
    if (!held.has(file)) return `${file} is not on main: remove it, or if this branch adds it the merge is the PM's`;
    // realpath: a linked folder holds the same bytes, and what they import is beside the link's target.
    if (!here.has(file) || fs.realpathSync(at) !== at || blob(fs.readFileSync(at)) !== held.get(file)) {
      return `${file} is not what main has now. If main moved on, bring it in; if this branch changes it, the merge is the PM's`;
    }
  }
  return null;
}

/** Every path at or under one of TRUSTED, links included and never followed. */
function filesUnder(root: string, rel: string): string[] {
  const stat = fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false });
  if (!stat) return [];
  return stat.isDirectory() ? fs.readdirSync(path.join(root, rel)).flatMap((n) => filesUnder(root, `${rel}/${n}`)) : [rel];
}

/** git's own name for a file's bytes. */
const blob = (bytes: Buffer): string => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
