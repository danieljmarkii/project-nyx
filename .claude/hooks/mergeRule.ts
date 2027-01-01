// The one merge command that runs without the app's own permission check (CUL-3718).
//
// The PM ruled it (asks 2165 and 4129): .claude/settings.json allows
// `scripts/steward/mergeOwn-cli.ts`, so a merge our gate has opened goes in by itself, deploys
// included. An allow rule matches a command's PATH and runs whatever is in the working copy, so
// a branch that edits the script would run its own version of the gate. Nothing inside the
// script can stop that. This rule runs before the command, and refuses it unless:
//
//  - the command is that script and nothing else, in its one form, from the project's root: no
//    chain, redirect, variable, wrapper or second directory holding a file of the same name;
//  - every file of the gate (TRUSTED) is, byte for byte, the one on main at the commit this
//    branch left it. GitHub says which commit that is: the clone's own `origin/main` is a name
//    any session can move.
//
// It never approves. It refuses, or has no opinion and the allow rule stands.
//
// Blind spots, stated so they do not read as coverage:
//  - A file swapped between this read and the script's start, by a process already running.
//  - What the gate runs from outside the repository's files: node_modules, git's local config,
//    the `gh`, `git` and `node` on the PATH.
//  - Its own files. An edit to .claude/hooks asks the PM, and productionGate.ts's header lists
//    the shell tricks that do not. One made that way, then put back, leaves no trace here.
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

const NAMES = /mergeOwn-cli/i;
const FORM = /^scripts\/steward\/mergeOwn-cli\.ts [1-9]\d{0,6} --plan \/[\w./-]+ --labels (?:none|"[\w :/,.&-]+")$/;

const refuse = (why: string): Decision => ({
  decision: 'deny',
  reason:
    `Not run (CUL-3718): ${why}. Nobody was asked and nothing is waiting. The one form is, alone and from the project's root: ` +
    'scripts/steward/mergeOwn-cli.ts <pr> --plan </full/path> --labels "<labels>"|none. To only mention it in a message or a commit, ' +
    'put the text in a file with the Write tool. A merge this refuses goes the way the steward skill §7 says; do not reach it another way.',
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
  try {
    if (fs.realpathSync(input.cwd) !== fs.realpathSync(project)) return refuse(`it is run from ${path.resolve(input.cwd)}, not the project's root`);
    const why = notMains(project);
    return why ? refuse(why) : null;
  } catch (e) {
    return refuse(`the gate's files could not be compared with main (${String(e).slice(0, 120)})`);
  }
}

function out(cmd: string, args: string[], cwd: string): string | null {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 20_000, maxBuffer: 1 << 26 });
  return r.error || r.status !== 0 ? null : r.stdout;
}

/** Why the gate's files here are not the ones main had where this branch left it, or null. */
function notMains(project: string): string | null {
  // --no-replace-objects: a replace ref would answer for a commit with another's files.
  const git = (...args: string[]) => out('git', ['--no-replace-objects', '-c', 'core.quotePath=false', ...args], project);
  const head = git('rev-parse', 'HEAD')?.trim() ?? '';
  if (!/^[0-9a-f]{40}$/.test(head)) return 'the commit this clone is at could not be read';
  const base = out('gh', ['api', `repos/${MERGE_REPO}/compare/main...${head}`, '--jq', '.merge_base_commit.sha'], project)?.trim() ?? '';
  if (!/^[0-9a-f]{40}$/.test(base)) return 'GitHub did not say where this branch left main (is its head pushed?)';
  const tree = git('ls-tree', '-r', '-z', base, '--', ...TRUSTED);
  if (tree === null) return `this clone does not hold ${base.slice(0, 7)}: git fetch origin main`;
  const held = new Map<string, string>();
  for (const line of tree.split('\0').filter(Boolean)) {
    const m = /^(\d+) (\w+) ([0-9a-f]{40})\t([^]+)$/.exec(line);
    if (!m || m[2] !== 'blob' || m[1] === '120000') return `main holds something at ${line.slice(0, 80)} that is not a plain file`;
    held.set(m[4], m[3]);
  }
  // A main that lacks one of them is a main from before this rule, or a list that went stale.
  const gone = TRUSTED.find((t) => ![...held.keys()].some((f) => f === t || f.startsWith(`${t}/`)));
  if (gone) return `main held no ${gone} where this branch left it: bring main in`;
  for (const [file, sha] of held) {
    const at = path.join(project, file);
    if (!fs.lstatSync(at, { throwIfNoEntry: false })?.isFile() || blob(fs.readFileSync(at)) !== sha) return `${file} is not the file main had where this branch left it, so the merge is the PM's`;
  }
  return null;
}

/** git's own name for a file's bytes. */
const blob = (bytes: Buffer): string => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
