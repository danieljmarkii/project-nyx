#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// The shell around mergeAsk.ts (CUL-3230). `<pr>=<file>` is a PR and what merge-check.sh printed
// for it, run with `--pr`, `--plan`, `--labels` and `--all`.
//
//   scripts/steward/mergeAsk-cli.ts ask <pr>=<file> [<pr>=<file> ...]
//       Prints the one message for the PM. Show it whole. On stderr, what to put right first in
//       each it left out, and the `record` line for each it asked about. `--no-plan <pr,pr>`, here and below: no plan was ever posted on that
//       one's issue, so there is none to pass and the hold is the PM's. `--no-round <pr,pr>`, the same way: what
//       that one's failed look left takes the PM's ruling, not a fix. Exit 0 when it asks about every one, 1 when any was left out.
//
//   scripts/steward/mergeAsk-cli.ts record <pr>=<file> --gate
//   scripts/steward/mergeAsk-cli.ts record <pr>=<file> --typed "<the PM's words>" --in <session id> [--ask <code> --asked <pr,pr>]
//       Immediately before the merge, on that run's output: writes who said the word into the PR's
//       description, once its checks are green. A held one needs the code of the ask the PM answered, and is refused when it
//       is no longer the code. One that merged without it is recorded by the same call, on the check that
//       read the commit that merged, and the line says it came after. Exit 0 when GitHub holds the record, 1 when refused.
//
// Exit 3: something could not be read, or the call is wrong. Never a pass.

import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { askCode, beforeAsking, type By, type Change, LATE, readCheck, readWord, recordLine, renderAsk, roundLeft, whoMerged, withNoMac, withRecord } from './mergeAsk.ts';
import { type Pull, readPull } from './pull.ts';

function fail(msg: string): never {
  console.error(`mergeAsk: ${msg}`);
  process.exit(3);
}
function refuse(msg: string): never {
  console.log(`REFUSED: ${msg}`);
  process.exit(1);
}

const numbers = (v: string) => v.split(',').map((n) => Number(n.replace('#', '')));

const [verb, ...rest] = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = rest.indexOf(name);
  if (i < 0) return undefined;
  const v = rest[i + 1];
  if (v === undefined || v.startsWith('--')) fail(`${name} needs a value`);
  return v;
};

function slug(): string {
  const given = opt('--repo');
  if (given) return given;
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    return /([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1] ?? '';
  } catch {
    return '';
  }
}
const repo = slug();
const noPlan = numbers(opt('--no-plan') ?? '');
const noRound = numbers(opt('--no-round') ?? '');

/** One PR as GitHub holds it now, and what the check said of that same commit. */
function open(arg: string): { pull: Pull; change: Omit<Change, 'checks'> } {
  const m = /^#?(\d+)=(.+)$/.exec(arg);
  if (!m) return fail(`"${arg}" is not <pr>=<file>`);
  const pr = Number(m[1]);
  let out: string;
  try {
    out = fs.readFileSync(m[2], 'utf8');
  } catch {
    return fail(`${m[2]} cannot be read`);
  }
  const check = readCheck(out);
  if (typeof check === 'string') return fail(`#${pr}: ${check}`);
  const pull = readPull(repo, pr);
  if (typeof pull === 'string') return fail(`#${pr}: ${pull}`);
  if (pull.state !== 'open' && !(verb === 'record' && pull.merged === true)) return fail(`#${pr} is ${pull.state}`);
  if (!pull.head.sha.startsWith(check.head)) return fail(`#${pr} is at ${pull.head.sha.slice(0, 7)} on GitHub and the check read ${check.head}: run the check again`);
  return { pull, change: { pr, title: pull.title, sha: pull.head.sha, check } };
}

/** The change with where its checks stand, in the words of the script the gate reads. */
function withChecks(c: Omit<Change, 'checks'>): Change & { bad?: true } {
  const r = spawnSync(path.join(import.meta.dirname, 'checks-cli.ts'), [String(c.pr), '--repo', repo], { encoding: 'utf8' });
  const [first = '', ...rest] = r.stdout.trim().split('\n');
  const m = /^checks: (READY|WAITING|FAILED|NO MACHINE) at ([0-9a-f]+)/.exec(first);
  const why = rest.map((l) => l.trim()).filter((l) => !l.startsWith('never holds:'));
  if (!m || !c.sha.startsWith(m[2])) return { ...c, checks: `unread (${first || 'the script said nothing'})`, bad: true };
  if (m[1] === 'READY') return { ...c, checks: 'green' };
  if (m[1] === 'FAILED') return { ...c, checks: `failed (${why.join('; ')})`, bad: true };
  const noMac = m[1] === 'NO MACHINE' && why.find((l) => l.includes("it is the PM's"));
  if (noMac) return { ...c, checks: 'green', check: withNoMac(c.check, noMac) };
  return { ...c, checks: `still running (${why.join('; ')})` };
}

if (verb === 'ask') {
  const all = rest.filter((a, i) => !a.startsWith('--') && !/^--(repo|no-plan|no-round)$/.test(rest[i - 1] ?? '')).map((a) => withChecks(open(a).change));
  if (!all.length) fail('usage: mergeAsk-cli.ts ask <pr>=<file> [<pr>=<file> ...]');
  if (new Set(all.map((c) => c.pr)).size < all.length) fail('one PR is named twice');
  const ask: Change[] = [];
  for (const c of all) {
    const first = beforeAsking(c.check, noPlan.includes(c.pr), noRound.includes(c.pr));
    if (first.length) console.error([`#${c.pr} is not the PM's yet:`, ...first.map((l) => `  ${l}`)].join('\n'));
    else if (!c.check.held) console.error(`#${c.pr} needs no word: it merges on the gate`);
    else if (c.bad) console.error(`#${c.pr} is not the PM's yet:\n  its checks are ${c.checks}`);
    else ask.push({ ...c, noRound: noRound.includes(c.pr) && roundLeft(c.check) });
  }
  if (ask.length) console.log(renderAsk(ask));
  // For the session, not for the PM: what to run once they have typed it.
  const ns = ask.map((c) => c.pr).join(',');
  for (const c of ask) console.error(`when they answer, right before its merge: mergeAsk-cli.ts record ${c.pr}=<its last check> --typed "<their words>" --in <this session> --ask ${askCode(c)} --asked ${ns}${noPlan.includes(c.pr) ? ` --no-plan ${c.pr}` : ''}${c.noRound ? ` --no-round ${c.pr}` : ''}`);
  process.exit(ask.length === all.length ? 0 : 1);
}

if (verb === 'record') {
  const { pull, change: bare } = open(rest[0] ?? '');
  const change = withChecks(bare);
  const { pr, sha, check } = change;
  if (change.checks !== 'green') refuse(`#${pr}'s checks are ${change.checks}: nothing merges yet`);
  if (check.verdict === 'CONFLICT') refuse(`#${pr} conflicts with its base, or breaks its types: nothing merges yet`);
  const typed = opt('--typed');
  if (rest.includes('--gate') === (typed !== undefined)) fail('say who: --gate, or --typed "<the words>" --in <session id>');
  let who: By = { by: 'self' };
  if (typed === undefined) {
    if (check.held) refuse(`#${pr} is held, so the gate alone does not merge it`);
    if (!check.open) refuse(`the check never said #${pr} is open`);
  } else {
    const session = opt('--in') ?? '';
    if (!/^session_\w+$/.test(session)) fail('--in names the session the PM typed it in (session_…)');
    who = { by: 'pm', session };
    // An open one the PM merges all the same: an applied migration, or a hold of their own.
    const applied = check.open && /^\s*`?apply\s+\d+`?\s*$/i.test(typed);
    if (!applied) {
      const asked = numbers(opt('--asked') ?? String(pr));
      const got = readWord(typed, asked);
      if (typeof got === 'string') refuse(`${got}. Ask again${opt('--asked') ? '' : ', or name every PR of the ask they answered with --asked'}`);
      if (!got.includes(pr)) refuse(`those words leave #${pr} out`);
    }
    if (check.held) {
      const first = beforeAsking(check, noPlan.includes(pr), noRound.includes(pr));
      if (first.length) refuse(`#${pr} is not the PM's yet: ${first.join('; ')}`);
      const now = askCode(change);
      const then = opt('--ask');
      if (!then) fail('--ask is the code on the message the PM answered');
      if (then !== now) refuse(`the PM answered ask ${then}, and #${pr} is now ask ${now}: its commit or its reasons moved, so ask again`);
    }
  }
  const line = recordLine(who, sha);
  const late = pull.merged === true;
  if (late && whoMerged(pull.body, sha)) refuse(`#${pr} merged with its record, which stands`);
  const body = withRecord(pull.body ?? '', late ? `${LATE}\n\n${line}` : line);
  const w = spawnSync('gh', ['api', '-X', 'PATCH', `repos/${repo}/pulls/${pr}`, '--input', '-'], { input: JSON.stringify({ body }), encoding: 'utf8', maxBuffer: 1 << 26 });
  if (w.error || w.status !== 0) fail(`#${pr}'s description was not written (${(w.stderr || w.error?.message || '').trim().slice(0, 160)})`);
  const after = readPull(repo, pr);
  if (typeof after === 'string') fail(`#${pr}: ${after}`);
  if (whoMerged(after.body, after.head.sha) !== who.by) fail(`#${pr} does not hold the record: its head moved, or the write did not land`);
  console.log(`${line}\n${late ? 'It merged already, and the record says so.' : 'Merge that commit, naming its sha in the call.'}`);
  process.exit(0);
}

fail('usage: mergeAsk-cli.ts ask|record <pr>=<file> …');
