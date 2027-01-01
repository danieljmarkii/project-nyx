// The self merge replay (CUL-2874): the deny list's verdict over every squash merge on
// main in a window, as if each had been judged by it. CUL-2874's PR carries the table this
// prints; PR-09's two week look (CUL-2883) runs it again.
//
//   node --experimental-strip-types scripts/steward/selfMerge-replay.ts --since 2026-10-26 --labels <dir> [--json <out>]
//
// <dir> holds one file per held label, the issue numbers that carry it, whitespace
// separated: clinical.txt (Gate: clinical), liveharm.txt, privacy.txt (Gate: privacy and
// Area: Privacy/RLS), correctness.txt (Area: Correctness). They are read from Linear by
// the session that runs this; the script reads no network.
//
//   node --experimental-strip-types scripts/steward/selfMerge-replay.ts --prs 1568,1623-1650 --evidence <dir> [--labels <dir>] [--built] [--json <out>]
//
// --prs (CUL-2993, PR-36) replays named PRs through today's rule and the candidate rule
// (A12, candidateMerge.ts) side by side. <dir> holds, per PR, what the session read from
// GitHub and Linear: <n>.json ({ "sha": merge commit or null, "title", "issues": [...] }),
// With --built (CUL-2994, PR-37) two more columns judge each PR by the gate as built: once on
// its body as written (its fixed `Review:` lines, at its merged head), and once with each
// verdict the prose reader read rewritten as a fixed line at that head (what the rule frees
// once `/wrap --dispatched` writes the lines).
// <n>.body.md (the PR body) and <n>.plan.md (the plan comments on its issues; absent, or
// opening `NO PLAN COMMENT`, reads as no plan). Without --labels, today's column says
// the labels are unread; it never reads them as none.
//
//   node --experimental-strip-types scripts/steward/selfMerge-replay.ts --record
//   node --experimental-strip-types scripts/steward/selfMerge-replay.ts --capture <dir> [--before <selfMerge.ts>]
//
// --record (CUL-3706) runs today's check over Record's 118 merges, kept in
// fixtures/record-118.json, and lists each one it would open (recordReplay.ts says what a row
// is). --capture writes that file from <dir>, where the session put, per PR, <n>.json ({ sha,
// head, title, labels, word, plans, left, why }) and <n>.body.md; the PR heads must be in the
// clone (refs/pull/<n>/head). --before names the check as it stood on the day, for `before`.
//
// For each merge it reports: the old rule (a production line: deploys, or edits a gate
// file), the new verdict and its reasons, and whether a later merge reverted or fixed it.
// Section two lists every merge behind a Gate: clinical or Live harm issue, or that
// touched owner or vet facing health text, with its side.

import { execFile, execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { CLINICAL_WORDS } from '../kept/kept.ts';
import { readReviews, replayRow } from './candidateMerge.ts';
import { guardEvidence } from './guardChange.ts';
import { readLanding } from './landing.ts';
import { afterRounds, cutBody, goesRound, guardsRead, judge, labelAlone, LEFT, readAtHead, type RecordRow, spread } from './recordReplay.ts';
import { reviewEvidence } from './reviewEvidence.ts';
import { decisive, OPEN_PRODUCT, reviewLines, selfMerge, type SelfMerge } from './selfMerge.ts';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(n);
  return i < 0 ? undefined : args[i + 1];
};
const since = opt('--since');
const labelsDir = opt('--labels');
const prsArg = opt('--prs');
const git = (a: string[]) => execFileSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
const RECORD = path.join(ROOT, 'scripts/steward/fixtures/record-118.json');
if (args.includes('--record')) {
  replayRecord(JSON.parse(fs.readFileSync(RECORD, 'utf8')) as RecordRow[]);
  process.exit(0);
}
if (opt('--capture')) {
  await captureRecord(opt('--capture') as string, opt('--before'));
  process.exit(0);
}
if (prsArg ? !opt('--evidence') : !since || !labelsDir) {
  console.error('usage: selfMerge-replay.ts --since <date> --labels <dir> [--json <out>]\n       selfMerge-replay.ts --prs <n,n-m> --evidence <dir> [--labels <dir>] [--json <out>]');
  process.exit(3);
}
const ids = (f: string) => new Set(fs.readFileSync(path.join(labelsDir as string, f), 'utf8').split(/\s+/).filter(Boolean).map((n) => `CUL-${n}`));
if (prsArg) {
  replayPrs(prsArg, opt('--evidence') as string);
  process.exit(0);
}
const LABELS: [string, Set<string>][] = [
  ['Gate: clinical', ids('clinical.txt')],
  ['Live harm', ids('liveharm.txt')],
  ['Gate: privacy', ids('privacy.txt')],
  ['Area: Correctness', ids('correctness.txt')],
];

// The old rule's gate paths (merge-check.sh before CUL-2874).
const OLD_GATE = /^\.claude\/hooks\/|^\.claude\/settings[^/]*\.json$|^\.github\/workflows\/edge-deploy\.yml$|^scripts\/deploy-edge\.sh$|^scripts\/edge-deploy\/|^scripts\/steward\/(merge-check\.sh|deploys(-cli)?\.ts|rollback(-cli)?\.ts)$|^\.claude\/skills\/steward\/SKILL\.md$|^\.claude\/commands\/(dispatch|wrap)\.md$/;
const PRODUCT = /^(app|components|constants|hooks|lib|store|supabase|widgets)\//;

type Row = {
  sha: string;
  pr: string;
  subject: string;
  issues: string[];
  labels: string[];
  files: number;
  deploys: string[];
  deployUnread: string;
  oldWord: boolean;
  verdict: 'open' | 'held';
  reasons: string[];
  healthText: boolean;
  laterFix: string[];
};

const log = git(['log', '--first-parent', `--since=${since}`, '--format=%H%x1f%s%x1f%b%x1e', 'origin/main']).split('\x1e').map((s) => s.trim()).filter(Boolean);
const rows: Row[] = [];
for (const entry of log) {
  const [sha, subject, body] = entry.split('\x1f');
  const pr = (subject.match(/\(#(\d+)\)\s*$/) ?? [])[1] ?? '';
  const text = `${subject}\n${body ?? ''}`;
  // The issues the PR finishes are the ones its title and body name; a trailer's URL is not one.
  const issues = [...new Set(text.match(/CUL-\d+/g) ?? [])];
  const labels = [...new Set(LABELS.filter(([, s]) => issues.some((i) => s.has(i))).map(([l]) => l))];
  const { files, changedLines } = readLanding(`${sha}^`, sha);
  const d = spawnSync('node', ['--experimental-strip-types', '--no-warnings', path.join(ROOT, 'scripts/steward/deploys-cli.ts'), `${sha}^`, sha], { cwd: ROOT, encoding: 'utf8' });
  const deploys = d.status === 0 ? d.stdout.split('\n').filter(Boolean).map((l) => l.split('\t')[0]) : [];
  const deployUnread = d.status === 0 ? '' : (d.stderr.trim().split('\n')[0] || `exit ${d.status}`);
  const r = selfMerge({ files, deploys, deployUnread: deployUnread || undefined, changedLines, labels, applied: null });
  // Any changed product line with a clinical word, quoted or not (JSX text has no quote).
  const healthText = changedLines.some((l) => PRODUCT.test(l.file) && CLINICAL_WORDS.test(l.line));
  rows.push({
    sha,
    pr,
    subject,
    issues,
    labels,
    files: files.length,
    deploys,
    deployUnread,
    oldWord: deploys.length > 0 || Boolean(deployUnread) || files.some((f) => OLD_GATE.test(f)),
    verdict: r.verdict,
    reasons: r.reasons,
    healthText,
    laterFix: [],
  });
  process.stderr.write('.');
}
process.stderr.write('\n');

// A later merge that reverts or rolls back one, or names it while fixing.
for (const r of rows) {
  if (!r.pr) continue;
  for (const later of rows) {
    if (later === r) continue;
    const t = later.subject;
    const named = new RegExp(`#${r.pr}\\b`).test(t) || new RegExp(`${r.sha.slice(0, 7)}`).test(t);
    if (named && /\b(revert|rollback|roll back|hotfix|fix(es|ed)?|regression|repair|restore)/i.test(t)) r.laterFix.push(`#${later.pr}`);
  }
}

if (opt('--json')) fs.writeFileSync(opt('--json') as string, JSON.stringify(rows, null, 1));

const open = rows.filter((r) => r.verdict === 'open');
const held = rows.filter((r) => r.verdict === 'held');
const cat = (why: string) => {
  if (/the gate's own files/.test(why)) return 'the gate\'s own files';
  if (/migration/.test(why)) return 'a migration';
  if (/labelled|labels were not/.test(why)) return 'a held label';
  if (/changed string holds a clinical word/.test(why)) return 'a clinical string in a changed line';
  if (/^supabase\/functions\/|Edge Function|server configuration/.test(why)) return 'an Edge Function or supabase/';
  if (/clinical/.test(why)) return 'a clinical path';
  if (/privacy|Storage|deletion|export|share/.test(why)) return 'a privacy path';
  if (/money|Pets/.test(why)) return 'money';
  if (/App Store|legal/.test(why)) return 'App Store or legal';
  if (/cannot place|does not know|without its folder|outside the tooling/.test(why)) return 'a path the list cannot place';
  if (/deploy/.test(why)) return 'a deploy unread or owed';
  return 'other stakes';
};
const tally = new Map<string, number>();
for (const r of held) for (const c of new Set(r.reasons.map(cat))) tally.set(c, (tally.get(c) ?? 0) + 1);

const out: string[] = [];
out.push(`Replay: ${rows.length} squash merges on main since ${since}.`, '');
out.push('| | merges | of which deploy |', '|---|---|---|');
out.push(`| would self merge | ${open.length} | ${open.filter((r) => r.deploys.length).length} |`);
out.push(`| held for the PM's word | ${held.length} | ${held.filter((r) => r.deploys.length || r.deployUnread).length} |`);
out.push(`| needed a typed word under the old rule | ${rows.filter((r) => r.oldWord).length} | |`);
out.push(`| needed one then, self merge now | ${open.filter((r) => r.oldWord).length} | |`);
out.push(`| self merged then, held now | ${held.filter((r) => !r.oldWord).length} | |`);
out.push('', 'Held, by reason (a merge counts once per reason):', '', '| reason | merges |', '|---|---|');
for (const [c, n] of [...tally].sort((a, b) => b[1] - a[1])) out.push(`| ${c} | ${n} |`);
out.push('', 'Reverted or fixed by a later merge:', '', '| PR | fixed by | side | why |', '|---|---|---|---|');
for (const r of rows.filter((x) => x.laterFix.length)) out.push(`| #${r.pr} | ${r.laterFix.join(', ')} | ${r.verdict} | ${r.reasons[0] ?? '—'} |`);
out.push('', '**Section two: the changes that mattered** (behind a Gate: clinical or Live harm issue, or touching owner or vet facing health text):', '');
const mattered = rows.filter((r) => r.labels.includes('Gate: clinical') || r.labels.includes('Live harm') || r.healthText);
out.push(`${mattered.length} merges; on the self merge side: ${mattered.filter((r) => r.verdict === 'open').length}.`, '');
out.push('| PR | why it mattered | side | first reason |', '|---|---|---|---|');
for (const r of mattered) {
  const why = [r.labels.filter((l) => l === 'Gate: clinical' || l === 'Live harm').join(', '), r.healthText ? 'health text' : ''].filter(Boolean).join('; ');
  out.push(`| #${r.pr} | ${why} | ${r.verdict} | ${(r.reasons[0] ?? '—').replace(/\|/g, '\\|')} |`);
}
out.push('', 'Would self merge:', '', '| PR | title | deploys |', '|---|---|---|');
for (const r of open) out.push(`| #${r.pr} | ${r.subject.replace(/\(#\d+\)\s*$/, '').replace(/\|/g, '\\|')} | ${r.deploys.join(', ') || '—'} |`);
console.log(out.join('\n'));

// ---- --prs: named PRs, today's rule beside the candidate's (CUL-2993) ----------------------
function deploysOf(sha: string): { deploys: string[]; deployUnread: string } {
  const d = spawnSync('node', ['--experimental-strip-types', '--no-warnings', path.join(ROOT, 'scripts/steward/deploys-cli.ts'), `${sha}^`, sha], { cwd: ROOT, encoding: 'utf8' });
  return d.status === 0
    ? { deploys: d.stdout.split('\n').filter(Boolean).map((l) => l.split('\t')[0]), deployUnread: '' }
    : { deploys: [], deployUnread: d.stderr.trim().split('\n')[0] || `exit ${d.status}` };
}

function replayPrs(spec: string, dir: string) {
  const prs = spec.split(',').flatMap((p) => {
    const [a, b] = p.split('-').map(Number);
    return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
  });
  const read = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);
  const labelSets: [string, Set<string>][] | null = labelsDir
    ? [['Gate: clinical', 'clinical.txt'], ['Live harm', 'liveharm.txt'], ['Gate: privacy', 'privacy.txt'], ['Area: Correctness', 'correctness.txt']].map(([l, f]) => [l, ids(f)])
    : null;
  const esc = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  type Out = { pr: number; title: string; merged: boolean; files: string[]; deploys: string[]; today: string; todayReasons: string[]; candidate: string; candidateReasons: string[]; reviews: { review: string; named: boolean; verdict: string; quote: string }[]; outside: string[]; built?: { verdict: string; reasons: string[] }; asLines?: { verdict: string; reasons: string[] } };
  const out: Out[] = [];
  for (const pr of prs) {
    const meta = JSON.parse(read(`${pr}.json`) ?? 'null') as { sha: string | null; title: string; issues: string[] } | null;
    if (!meta) throw new Error(`no evidence for #${pr} in ${dir}`);
    if (!meta.sha) {
      out.push({ pr, title: meta.title, merged: false, files: [], deploys: [], today: 'not merged', todayReasons: [], candidate: 'not merged', candidateReasons: [], reviews: [], outside: [] });
      continue;
    }
    const plan = read(`${pr}.plan.md`);
    const { files, changedLines } = readLanding(`${meta.sha}^`, meta.sha);
    const { deploys, deployUnread } = deploysOf(meta.sha);
    const labels = labelSets ? [...new Set(labelSets.filter(([, s]) => meta.issues.some((i) => s.has(i))).map(([l]) => l))] : null;
    const r = replayRow({ files, changedLines, deploys, deployUnread: deployUnread || undefined, labels, body: read(`${pr}.body.md`), plan: plan && !/^NO PLAN COMMENT/.test(plan.trim()) ? plan : null });
    const row: Out = { pr, title: meta.title, merged: true, files, deploys, today: r.today.verdict, todayReasons: r.today.reasons, candidate: r.candidate.verdict, candidateReasons: r.candidate.reasons, reviews: r.candidate.reviews, outside: r.candidate.outside };
    if (args.includes('--built')) {
      const body = read(`${pr}.body.md`);
      const planText = plan && !/^NO PLAN COMMENT/.test(plan.trim()) ? plan : null;
      const at = meta.sha.slice(0, 9);
      // The merged head is the commit every line is read at: nothing moved after it.
      const built = (b: string | null) => selfMerge({ files, deploys, deployUnread: deployUnread || undefined, changedLines, labels, applied: null, plan: planText, body: b, afterReview: { [at]: [] } });
      const lines = readReviews(body, planText).filter((x) => ['PASS', 'FAIL', 'BROKEN'].includes(x.verdict)).map((x) => `Review: ${x.review} · ${x.verdict} · at ${at} · pass 1 of 1`);
      // A `Review:` line in a body as written names its own sha, which is not the squash
      // commit; the literal column keeps it, and it holds unless it is that commit.
      const b = built(body);
      row.built = { verdict: b.verdict, reasons: b.reasons };
      const a = built(body === null ? null : `${body.split('\n').filter((l) => !/review\s*:/i.test(l)).join('\n')}\n${lines.join('\n')}\n`);
      row.asLines = { verdict: a.verdict, reasons: a.reasons };
    }
    out.push(row);
    process.stderr.write('.');
  }
  process.stderr.write('\n');
  if (opt('--json')) fs.writeFileSync(opt('--json') as string, JSON.stringify(out, null, 1));

  const merged = out.filter((o) => o.merged);
  const n = (f: (o: Out) => boolean) => merged.filter(f).length;
  const kind = (why: string) =>
    /plan names no review/.test(why) ? 'the plan names no review (a ruling waits)' : /^review /.test(why) ? (/ended (FAIL|BROKEN)/.test(why) ? 'a review ended FAIL or BROKEN' : /gives no verdict|reported N\/A/.test(why) ? 'a named review with no verdict in the body' : 'a review verdict unread') : /outside the plan/.test(why) ? 'a file outside the plan' : /rule 2/.test(why) ? 'a migration, until `apply`' : /rule 1/.test(why) ? "the gate's own files" : /rule 5|docs\//.test(why) ? 'a rule, reviewer, skill, guard or clinical doc (rule 5)' : /rule 9/.test(why) ? 'a deploy (rule 9)' : /plan comment|body was not read/.test(why) ? 'no plan or body to read' : 'other';
  const tally = new Map<string, number>();
  for (const o of merged.filter((x) => x.candidate === 'held')) for (const k of new Set(o.candidateReasons.map(kind))) tally.set(k, (tally.get(k) ?? 0) + 1);
  const short = (v: string) => (v === 'open' ? 'merges itself' : v);
  const lines: string[] = [];
  lines.push(`Replay: ${merged.length} merged PRs${out.length > merged.length ? ` (and ${out.length - merged.length} not merged)` : ''}, today's rule beside the candidate (A12).`, '');
  lines.push('| | PRs |', '|---|---|');
  lines.push(`| held today | ${n((o) => o.today === 'held')} |`, `| held by the candidate | ${n((o) => o.candidate === 'held')} |`, `| would merge itself under the candidate | ${n((o) => o.candidate === 'open')} |`, `| held today, merges itself under the candidate | ${n((o) => o.today === 'held' && o.candidate === 'open')} |`);
  lines.push('', 'Held by the candidate, by reason (a PR counts once per reason):', '', '| reason | PRs |', '|---|---|');
  for (const [k, v] of [...tally].sort((a, b) => b[1] - a[1])) lines.push(`| ${k} | ${v} |`);
  lines.push('', '| PR | row | files | today | candidate | candidate reasons | reviews as read |', '|---|---|---|---|---|---|---|');
  for (const o of out) {
    const rev = o.reviews.map((r) => `${r.review}${r.named ? '' : ' (not named)'}: ${r.verdict}`).join('; ') || '—';
    lines.push(`| #${o.pr} | ${esc(o.title.replace(/\s*\(#\d+\)\s*$/, ''))} | ${o.merged ? o.files.length : '—'} | ${short(o.today)} | ${short(o.candidate)} | ${esc(o.candidateReasons.join('; ') || '—')} | ${esc(rev)} |`);
  }
  if (args.includes('--built')) {
    const b = (f: (o: Out) => string | undefined) => merged.filter((o) => f(o) === 'open').length;
    lines.push('', `Built rule (CUL-2994): ${b((o) => o.built?.verdict)} of ${merged.length} merge themselves on their bodies as written; ${b((o) => o.asLines?.verdict)} would, with each prose verdict written as a fixed line at the merged head.`, '');
    lines.push('| PR | built, as written | built, verdicts as fixed lines | why it holds (as fixed lines) |', '|---|---|---|---|');
    for (const o of merged) lines.push(`| #${o.pr} | ${short(o.built?.verdict ?? '—')} | ${short(o.asLines?.verdict ?? '—')} | ${esc((o.asLines?.reasons ?? []).join('; ') || '—')} |`);
  }
  lines.push('', 'The review verdicts as read, with the words they were read from:', '');
  for (const o of merged) for (const r of o.reviews) lines.push(`- #${o.pr} ${r.review}${r.named ? '' : ' (not named)'}: **${r.verdict}**. "${esc(r.quote)}"`);
  lines.push('', 'Today\'s reasons, first two of each:', '');
  for (const o of merged) lines.push(`- #${o.pr} (${o.todayReasons.length}): ${esc(o.todayReasons.slice(0, 2).join('; '))}`);
  lines.push('', 'The files, per PR:', '');
  for (const o of merged) lines.push(`- #${o.pr}: ${o.files.map((f) => `\`${f}\``).join(', ')}${o.deploys.length ? ` · deploys ${o.deploys.join(', ')}` : ''}`);
  console.log(lines.join('\n'));
}

// ---- --record and --capture: Record's 118 merges (CUL-3706) ---------------------------------
const committed = (sha: string) => Number(git(['show', '-s', '--format=%ct', sha]).trim());
function roundMinutes(fixes: Record<string, string[] | string>): number | undefined {
  const took = Object.entries(fixes).filter(([, f]) => Array.isArray(f)).map(([k]) => k.split('..')).map(([from, to]) => Math.round((committed(to) - committed(from)) / 60));
  return took.length ? Math.max(...took) : undefined;
}

async function captureRecord(dir: string, beforePath: string | undefined) {
  const before = beforePath ? ((await import(path.resolve(beforePath))) as { selfMerge: typeof selfMerge; lookLines: (b: string) => { lines: { from: string; to: string }[] } }) : null;
  const rows: RecordRow[] = [];
  const names = fs.readdirSync(dir).filter((x) => /^\d+\.json$/.test(x)).sort();
  // What each merge deployed is a process of its own, and the slow half: four at a time.
  const deployed = new Map<string, { deploys: string[]; deployUnread: string }>();
  const queue = names.map((f) => (JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { sha: string }).sha);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let sha = queue.shift(); sha; sha = queue.shift()) {
      const at = sha;
      deployed.set(at, await new Promise((done) => {
        execFile('node', ['--experimental-strip-types', '--no-warnings', path.join(ROOT, 'scripts/steward/deploys-cli.ts'), `${at}^`, at], { cwd: ROOT }, (e, stdout, stderr) =>
          done(e ? { deploys: [], deployUnread: stderr.trim().split('\n')[0] || e.message.split('\n')[0] } : { deploys: stdout.split('\n').filter(Boolean).map((l) => l.split('\t')[0]), deployUnread: '' }));
      }));
    }
  }));
  for (const f of names) {
    const pr = Number(f.replace('.json', ''));
    const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Pick<RecordRow, 'title' | 'sha' | 'word' | 'plans' | 'left' | 'why' | 'placed'> & { head: string; labels: string[] };
    const whole = fs.readFileSync(path.join(dir, `${pr}.body.md`), 'utf8');
    const { files, changedLines } = readLanding(`${meta.sha}^`, meta.sha);
    const { deploys, deployUnread } = deployed.get(meta.sha) ?? { deploys: [], deployUnread: 'not read' };
    const mainAt = git(['log', '-1', '--first-parent', `--before=${git(['show', '-s', '--format=%cI', meta.head]).trim()}`, '--format=%H', `${meta.sha}^`]).trim().slice(0, 9);
    // The old look lines do not parse now; written the new way, the commits they name are placed.
    const asNew = whole.replace(/harm left: (none|\d+)/g, `main ${mainAt} · quieter: none · louder: none · same: none`);
    const { afterReview, fixes, mainSince } = reviewEvidence(asNew, `${meta.sha}^`, meta.head, files);
    const { guards } = guardEvidence(files, `${meta.sha}^`, meta.sha, null);
    // One clinical word a file is enough; an opened file's lines are all read.
    const seen = new Set<string>();
    const lines = changedLines.filter((l) => l.file in OPEN_PRODUCT || (/^(app|components|constants|hooks|lib|store|supabase|widgets)\//.test(l.file) && CLINICAL_WORDS.test(l.line) && !seen.has(l.file) && Boolean(seen.add(l.file)))).map((l) => (l.file in OPEN_PRODUCT ? l : { file: l.file, line: CLINICAL_WORDS.exec(l.line)?.[0] ?? '' }));
    const input = { files, deploys, deployUnread: deployUnread || undefined, labels: meta.labels, applied: null, afterReview, fixes, mainSince, ...(Object.keys(guards).length ? { guards } : {}), head: meta.head, body: cutBody(whole), changedLines: lines };
    const row: RecordRow = { pr, title: meta.title, sha: meta.sha, word: meta.word, before: { verdict: 'held', reasons: [] }, left: meta.left, why: meta.why, placed: meta.placed, mainAt, plans: meta.plans, input, roundMin: roundMinutes(fixes) };
    const uncut: RecordRow = { ...row, input: { ...input, body: whole, changedLines } };
    for (const asked of ['on the day', 'today'] as const) {
      if (JSON.stringify(judge(row, asked)) !== JSON.stringify(judge(uncut, asked))) throw new Error(`#${pr}: the cut row reads differently from the whole one`);
    }
    if (before) {
      const by = [meta.plans.join('\n\n'), meta.plans[meta.plans.length - 1]].map((plan) => before.selfMerge({ ...input, body: whole, changedLines, plan: plan ?? null }));
      const { verdict, reasons } = by.find((r) => r.verdict === 'open') ?? by[0];
      row.before = { verdict, reasons };
    }
    rows.push(row);
    process.stderr.write('.');
  }
  process.stderr.write('\n');
  fs.writeFileSync(RECORD, `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
}

function replayRecord(rows: RecordRow[]) {
  const esc = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const name = (r: RecordRow) => esc(r.title.replace(/\s*\(CUL-[^)]*\)\s*$/, ''));
  const now = new Map(rows.map((r) => [r, { day: judge(r, 'on the day'), asked: judge(r, 'today'), head: readAtHead(r), moved: judge(r, 'today', {}, true) }]));
  const at = (r: RecordRow) => now.get(r) as { day: SelfMerge; asked: SelfMerge; head: SelfMerge; moved: SelfMerge };
  const n = (f: (r: RecordRow) => boolean) => rows.filter(f).length;
  const out: string[] = [`Record, ${rows.length} merges.`, '', '| | open |', '|---|---|'];
  out.push(`| The check as it was | ${n((r) => r.before.verdict === 'open')} |`);
  out.push(`| Now, each look's verdict as given on the day | ${n((r) => at(r).day.verdict === 'open')} |`);
  out.push(`| Now, each look answering the new question | ${n((r) => at(r).asked.verdict === 'open')} |`);
  out.push(`| Those still open with every merge to main since the last commit counted | ${n((r) => at(r).moved.verdict === 'open')} |`);
  out.push(`| And had each look read the commit that merged | ${n((r) => at(r).head.verdict === 'open')} |`);
  out.push('', 'What each held merge left, against what now opens:', '', '| left | merges | opens now | opens if read at the head |', '|---|---|---|---|');
  for (const l of [...LEFT, undefined]) out.push(`| ${l ?? 'not one of the 71'} | ${n((r) => r.left === l)} | ${n((r) => r.left === l && at(r).asked.verdict === 'open')} | ${n((r) => r.left === l && at(r).head.verdict === 'open')} |`);
  const opens = rows.filter((r) => at(r).asked.verdict === 'open' && r.before.verdict === 'held');
  out.push('', `Newly opened (${opens.length}):`, '', '| PR | change | the look on the day | what it left | the words | main moved after its last commit |', '|---|---|---|---|---|---|');
  for (const r of opens) out.push(`| #${r.pr} | ${name(r)} | ${/^Second look: .*?(PASS|FAIL)/m.exec(r.input.body ?? '')?.[1] ?? 'none'} | ${r.placed?.as ?? r.left ?? '—'} | ${esc(r.placed?.why ?? r.why ?? '—')} | ${at(r).moved.verdict === 'open' ? 'no' : 'yes'} |`);
  const shut = rows.filter((r) => at(r).asked.verdict === 'held' && r.before.verdict === 'open');
  out.push('', `Newly held (${shut.length}):`, '');
  for (const r of shut) out.push(`- #${r.pr} ${name(r)}: ${esc(at(r).asked.reasons.join('; '))}`);
  const next = rows.filter((r) => at(r).head.verdict === 'open' && at(r).asked.verdict === 'held');
  out.push('', `Would open on one more read of the last commit, if it found nothing quieter (${next.length}):`, '');
  for (const r of next) out.push(`- #${r.pr} ${name(r)} (${r.placed?.as ?? r.left ?? 'not placed'})`);
  const calm = rows.filter((r) => (r.placed?.as ?? r.left) !== 'quieter' && (r.left === 'louder' || r.left === 'same') && at(r).head.verdict === 'held');
  out.push('', `Left nothing quieter, and held for another reason (${calm.length}):`, '');
  for (const r of calm) out.push(`- #${r.pr} ${name(r)}: ${esc(at(r).head.reasons.join('; '))}`);
  const again = rows.filter((r) => r.placed && r.placed.as === 'quieter');
  out.push('', `The readout called these louder or the same, and § 7's list calls them quieter (${again.length}). They stay yours:`, '');
  for (const r of again) out.push(`- #${r.pr} ${name(r)}: ${esc(r.placed?.why ?? '')}`);
  const kept = rows.filter((r) => r.left?.startsWith('quieter'));
  out.push('', `The ${kept.length} found quieter. Each stays yours; "label alone" means nothing but the reader's placement holds it:`, '');
  for (const r of kept) out.push(`- #${r.pr} ${name(r)} (${r.left}${labelAlone(r) ? ', label alone' : ''}): ${esc(r.why ?? '')}`);
  // CUL-3707: a failed look is fixed and read again, at most twice, before anybody is asked.
  const round = rows.filter(goesRound);
  const took = spread(rows.flatMap((r) => r.roundMin ?? []));
  const sum = (rs: RecordRow[]) => Math.round(rs.reduce((t, r) => t + (r.roundMin ?? took.half), 0) / 60);
  const opened = (v: ('PASS' | 'FAIL')[]) => round.filter((r) => afterRounds(r, v).verdict === 'open').length;
  out.push('', `Fixed and read again (${round.length} whose look failed):`, '', '| | |', '|---|---|');
  out.push(`| Open when the first round passes, at most | ${opened(['PASS'])} |`);
  out.push(`| Open when only the second passes, at most | ${opened(['FAIL', 'PASS'])} |`);
  out.push(`| Open when both fail | ${opened(['FAIL', 'FAIL'])} |`);
  out.push(`| One round, a read and a fix, by the commit times of ${rows.filter((r) => r.roundMin !== undefined).length} | ${took.half} min; a quarter took ${took.quarter} or more |`);
  out.push(`| Of them, another reviewer had passed too, and reads each new fix again | ${round.filter((r) => [...decisive(reviewLines(r.input.body ?? '').lines).values()].some((l) => l.verdict === 'PASS')).length} |`);
  out.push(`| Added over the project, every one taking one round, or two | ${sum(round)} h, or ${2 * sum(round)} h, across sessions running side by side, checks and those other reads not counted |`);
  // CUL-3709: a guard that was only added to goes to a reader. Each that changed, and why it holds.
  const guarded = rows.filter((r) => r.input.guards);
  const freed = guarded.filter((r) => judge(r, 'today').verdict === 'held' && guardsRead(r).verdict === 'open');
  out.push('', `Touched a guard (${guarded.length}), of which a reader could open ${freed.length}:`, '', '| PR | guard | what it did | with its reader |', '|---|---|---|---|');
  for (const r of guarded) for (const [f, why] of Object.entries(r.input.guards ?? {})) out.push(`| #${r.pr} | ${f} | ${esc(why ?? 'only added to')} | ${guardsRead(r).verdict === 'open' ? 'opens' : 'held'} |`);
  console.log(out.join('\n'));
}
