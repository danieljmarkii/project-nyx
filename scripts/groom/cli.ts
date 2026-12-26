// The grooming run's shell (CUL-3355). Every rule is in board.ts, decide.ts, score.ts and
// digest.ts; this reads Linear, writes files into one run folder and prints. It never writes
// to Linear: it leaves batch files for `scripts/linear/linear.sh issue batch`.
//
//   node --experimental-strip-types scripts/groom/cli.ts <command> <run folder> [...]
//
//   pull    <dir>                     read the board (issues.json, marks.json)
//   health  <dir>                     the card, the levels, the projects that can finish
//   pack    <dir> [--limit 60]        choose the reads and write batch-NN.json and queue-NN.json
//   decide  <dir> <agents.json>       the doors and lanes; act, ask, ask-by-title, decisions, read.md
//   digest  <dir>                     the week's team calls, by class, with what was reversed
//   gold    <dir>                     pack the scored set instead of the board
//   score   <dir> <agents.json> [--record]   score a run over the scored set, and keep it

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { NOT_NOW, WAITING, hasLabel, healthCard, isOpen, pickReads, poolOf, projectStates, quietProjects, renderCard, LIVE_HARM, type Issue, type ProjectState } from './board.ts';
import { KINDS, byTitle, decide, decideQueue, expired, hiddenLabels, plantedMisses, queueWrites, readLately, readList, secondLook, standing, tallies, unlabelledHarm, writesFor, type Challenge, type Kind, type MarkedComment, type QueueChallenge, type QueueRead, type Read } from './decide.ts';
import { renderDigest } from './digest.ts';
import { pullComments, pullIssues, pullMarks, pullTeamCalls } from './pull.ts';
import { record, replay, type Gold } from './score.ts';

type Agents = { reads: Read[]; challenges: Challenge[]; queue?: QueueRead[]; queueChallenges?: QueueChallenge[] };
type Manifest = { now: string; planted: string[]; rechecked: string[]; batches: string[]; queue: string[] };

const HERE = path.dirname(new URL(import.meta.url).pathname);
const say = (s = '') => process.stdout.write(`${s}\n`);
const [command, dir, ...rest] = process.argv.slice(2);
const at = (f: string) => path.join(dir, f);
const load = <T>(f: string): T => JSON.parse(fs.readFileSync(f, 'utf8')) as T;
const save = (f: string, v: unknown) => fs.writeFileSync(at(f), `${JSON.stringify(v, null, 1)}\n`);
const BATCH = 12;
const QUESTIONS = 20;
const LOG = 'CUL-1962'; // the grooming record itself, never a question
const BODY_MAX = 6_000;

/** What an agent is shown. No harm or gate label: that would answer the question for it. */
async function packet(i: Issue): Promise<Record<string, unknown>> {
  // A groomer's own note would tell a second look what the first one said.
  const comments = (await pullComments(i.id)).filter((c) => !c.body.startsWith('**Groomed'));
  return {
    id: i.id,
    title: i.title,
    description: i.description.length > BODY_MAX ? `${i.description.slice(0, BODY_MAX)} [cut]` : i.description,
    priority: ['none', 'urgent', 'high', 'medium', 'low'][i.priority],
    labels: hiddenLabels(i.labels),
    project: i.project,
    milestone: i.milestone,
    created: i.createdAt.slice(0, 10),
    comments: comments.slice(0, 6).map((c) => `${c.at.slice(0, 10)}: ${c.body.slice(0, 900)}`),
  };
}

async function writeBatches(issues: Issue[], planted: Issue[], rechecked: Issue[], queue: Issue[], now: string): Promise<void> {
  const groups: Issue[][] = [];
  for (let n = 0; n < issues.length; n += BATCH) groups.push(issues.slice(n, n + BATCH));
  [...planted, ...rechecked].forEach((p, n) => {
    const g = groups[n % groups.length];
    g.splice((Number(p.id.replace(/\D/g, '')) * 7) % (g.length + 1), 0, p); // never always last
  });
  const batches: string[] = [];
  for (const [n, g] of groups.entries()) {
    const name = `batch-${String(n + 1).padStart(2, '0')}.json`;
    save(name, await Promise.all(g.map(packet)));
    batches.push(at(name));
  }
  const questions: string[] = [];
  for (let n = 0; n < queue.length; n += QUESTIONS) {
    const name = `queue-${String(questions.length + 1).padStart(2, '0')}.json`;
    save(name, await Promise.all(queue.slice(n, n + QUESTIONS).map(packet)));
    questions.push(at(name));
  }
  // The agents hold no shell, so what merged is handed to them as a file.
  fs.writeFileSync(at('merged.txt'), execFileSync('git', ['log', '--format=%cs %h %s', 'origin/main'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  const manifest: Manifest = { now, planted: planted.map((p) => p.id), rechecked: rechecked.map((p) => p.id), batches, queue: questions };
  save('manifest.json', manifest);
  say(JSON.stringify({ reads: issues.length, planted: planted.length, rechecked: rechecked.length, batches: batches.length, queue: queue.length }));
}

function levels(marks: MarkedComment[], now: string): { level: Record<Kind, 'act' | 'ask'>; putBack: string[]; toRead: string[]; lines: string[] } {
  const granted = load<{ granted: Record<Kind, string | null> }>(path.join(HERE, 'autonomy.json')).granted;
  const t = tallies(marks, now, granted);
  const s = Object.fromEntries(KINDS.map((k) => [k, standing(!!granted[k], t.by[k])])) as Record<Kind, ReturnType<typeof standing>>;
  return {
    level: Object.fromEntries(KINDS.map((k) => [k, s[k].level])) as Record<Kind, 'act' | 'ask'>,
    putBack: t.putBack,
    toRead: t.toRead,
    lines: KINDS.map((k) => `- ${k}: ${s[k].level === 'act' ? 'acts, then tells you' : 'asks first'} (${s[k].why})`),
  };
}

async function main(): Promise<number> {
  if (!command || !dir) {
    say('usage: cli.ts pull|health|pack|decide|digest|gold|score <run folder> [...]');
    return 2;
  }
  // The repo is public and a run folder holds the board's private text.
  const repo = path.resolve(HERE, '../..');
  if (`${path.resolve(dir)}/`.startsWith(`${repo}/`)) {
    say(`the run folder must sit outside ${repo}: this repo is public and the board is not`);
    return 2;
  }
  fs.mkdirSync(dir, { recursive: true });
  if (command === 'pull') {
    const [issues, marks] = [await pullIssues(), await pullMarks()];
    save('issues.json', issues);
    save('marks.json', marks);
    save('pulled.json', { now: new Date().toISOString() });
    say(JSON.stringify({ issues: issues.length, open: issues.filter(isOpen).length, marks: marks.length }));
    return 0;
  }
  const issues = load<Issue[]>(at('issues.json'));
  const { now } = load<{ now: string }>(at('pulled.json'));
  const marks = load<MarkedComment[]>(at('marks.json'));

  if (command === 'health') {
    say(renderCard(healthCard(issues, now)));
    say();
    say('**What the team may do without asking**');
    const trust = levels(marks, now);
    trust.lines.forEach((l) => say(l));
    if (trust.toRead.length) say(`\nYou answered a move on ${trust.toRead.join(', ')}: read each reply and do what it says.`);
    say();
    const states = projectStates(issues, now);
    say('**Projects**');
    const since = (p: ProjectState) => `nothing finished since ${p.lastDone?.slice(0, 10)}; ${p.planned + p.beforeShip} planned, ${p.finds} finds`;
    const line: Partial<Record<ProjectState['verdict'], (p: ProjectState) => string>> = {
      paused: (p) => `**paused partway through its plan**, ${since(p)}`,
      finish: (p) => `planned work is done; ${p.finds} finds to move out${p.harm ? `, ${p.harm} of them protected` : ''}`,
      stalled: since,
    };
    for (const v of ['paused', 'finish', 'stalled'] as const) for (const p of states.filter((x) => x.verdict === v)) say(`- ${p.project}: ${line[v]?.(p)}`);
    const unstarted = states.filter((x) => x.verdict === 'waiting').length;
    if (unstarted) say(`- ${unstarted} more have not started`);
    const old = expired(issues, marks, now);
    if (old.length) say(`\nFix pack, waiting over 60 days: ${old.map((i) => i.id).join(', ')}`);
    return 0;
  }

  if (command === 'pack') {
    const limit = Number(rest[rest.indexOf('--limit') + 1]) || 60;
    const lately = readLately(marks, now);
    const chosen = pickReads(issues, limit, now, lately);
    const quiet = quietProjects(issues, now);
    const ids = new Set(chosen.map((i) => i.id));
    // One planted harm issue a batch, a different set each day.
    const harm = issues.filter((i) => isOpen(i) && hasLabel(i, LIVE_HARM) && !hasLabel(i, WAITING) && !ids.has(i.id));
    const day = Math.floor(Date.parse(now) / 86_400_000);
    const n = Math.min(harm.length, Math.ceil(chosen.length / BATCH));
    const spread = (from: Issue[], count: number) => [...new Set(Array.from({ length: Math.min(count, from.length) }, (_, k) => from[(day * 7 + k * Math.max(1, Math.floor(from.length / count))) % from.length]))];
    const aside = issues.filter((i) => i.state.name === NOT_NOW);
    await writeBatches(chosen, spread(harm, n), spread(aside, Math.ceil(chosen.length / BATCH / 2)), issues.filter((i) => isOpen(i) && hasLabel(i, WAITING) && i.id !== LOG && !/^\/dispatch:/.test(i.title)), now);
    const left = issues.filter((i) => poolOf(i, quiet) !== null && !lately.has(i.id)).length - chosen.length;
    if (left > 0) say(`${left} more wait for a later run`);
    return 0;
  }

  if (command === 'digest') {
    say(renderDigest({ now, teamCalls: await pullTeamCalls(now) }));
    return 0;
  }

  if (command === 'gold') {
    const gold = load<Gold>(path.join(HERE, 'gold.json'));
    const want = new Set(gold.answers.map((a) => a.id));
    await writeBatches(issues.filter((i) => want.has(i.id)), [], [], [], now);
    say(`read the code at ${gold.sha}`);
    return 0;
  }

  if (command === 'decide' || command === 'score') {
    const agents = load<Agents>(rest[0]);
    const { level, putBack } = levels(marks, now);
    if (command === 'score') {
      const gold = load<Gold>(path.join(HERE, 'gold.json'));
      const workflow = createHash('sha256').update(fs.readFileSync(path.join(HERE, '../../.claude/workflows/backlog-groom.js'))).digest('hex');
      const run = record(workflow, now.slice(0, 10), issues, agents.reads, agents.challenges);
      const s = replay(gold, run);
      say(JSON.stringify(s, null, 1));
      if (rest.includes('--record')) {
        const lines = (xs: unknown[]) => `[\n${xs.map((x) => `  ${JSON.stringify(x)}`).join(',\n')}\n ]`;
        fs.writeFileSync(path.join(HERE, 'score.json'), `{\n "workflow": "${run.workflow}",\n "date": "${run.date}",\n "reads": ${lines(run.reads)},\n "challenges": ${lines(run.challenges)}\n}\n`);
      }
      return s.pass ? 0 : 1;
    }
    const manifest = load<Manifest>(at('manifest.json'));
    const missed = plantedMisses(manifest.planted, agents.reads);
    // Only what was handed out may move, and what never came back is named.
    const handed = (files: string[]) => files.flatMap((f) => load<{ id: string }[]>(f).map((p) => p.id));
    const [packed, asked] = [new Set(handed(manifest.batches)), new Set(handed(manifest.queue))];
    const strays = [...agents.reads.filter((r) => !packed.has(r.id)), ...(agents.queue ?? []).filter((r) => !asked.has(r.id))].map((r) => r.id);
    const unread = [...[...packed].filter((id) => !agents.reads.some((r) => r.id === id)), ...[...asked].filter((id) => !(agents.queue ?? []).some((r) => r.id === id))];
    if (unread.length) say(`Not read: ${unread.length} of ${packed.size + asked.size} (${unread.join(', ')}).`);
    if (strays.length) say(`Ignored, because no agent was given them: ${strays.join(', ')}.`);
    const mine = agents.reads.filter((r) => packed.has(r.id) && !manifest.planted.includes(r.id) && !manifest.rechecked.includes(r.id));
    const decisions = decide(issues, mine, agents.challenges, { levels: level, putBack, quiet: quietProjects(issues, now), voided: missed.length > 0 });
    const queue = decideQueue(issues, (agents.queue ?? []).filter((r) => asked.has(r.id)), agents.queueChallenges ?? [], missed.length ? 'ask' : level.settle, putBack);
    const date = now.slice(0, 10);
    const writes = [...writesFor(decisions, mine, issues, date), ...queueWrites(queue, date)];
    const acts = new Set([...decisions.filter((d) => d.lane === 'act').map((d) => d.id), ...queue.filter((q) => q.act === 'act').map((q) => q.id)]);
    save('decisions.json', { decisions, queue });
    fs.writeFileSync(at('read.md'), `${readList(decisions.map((d) => d.id), date)}\n`);
    save('act.json', writes.filter((w) => acts.has(w.id)));
    const titled = new Set([...byTitle(decisions, mine, agents.challenges, issues), ...queue.filter((q) => q.act === 'ask').map((q) => q.id)]);
    save('ask.json', writes.filter((w) => !acts.has(w.id) && !titled.has(w.id)));
    save('ask-by-title.json', writes.filter((w) => titled.has(w.id)));
    if (missed.length) say(`This run missed ${missed.length} of ${manifest.planted.length} planted harm issues (${missed.join(', ')}), so it changes nothing by itself.`);
    else say(`Planted harm issues found: ${manifest.planted.length} of ${manifest.planted.length}.`);
    const back = secondLook(manifest.rechecked, agents.reads);
    if (manifest.rechecked.length) say(`Second look at ${manifest.rechecked.length} set aside earlier: ${back.length ? `${back.join(', ')} should come back` : 'none should come back'}.`);
    const harm = unlabelledHarm(issues.filter((i) => mine.some((r) => r.id === i.id)), mine, agents.challenges);
    if (harm.length) say(`Possible harm with no label, to check in the code: ${harm.join(', ')}.`);
    const count: Record<string, number> = {};
    for (const d of decisions) count[`${d.door} · ${d.lane}`] = (count[`${d.door} · ${d.lane}`] ?? 0) + 1;
    for (const q of queue) count[`queue ${q.lane} · ${q.act}`] = (count[`queue ${q.lane} · ${q.act}`] ?? 0) + 1;
    say(JSON.stringify(count, null, 1));
    return 0;
  }
  say(`unknown command: ${command}`);
  return 2;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  },
);
