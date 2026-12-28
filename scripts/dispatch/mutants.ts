// Proves each of the suite's checks by breaking the source it guards (CUL-1615's "each
// check proven by mutation"; CLAUDE.md C-18: a guard is proven by mutation, not by
// reading the test). Each mutant replaces ONE exact string, runs this directory's jest
// suite, expects it RED, and restores the file whatever happens.
//
//   node --experimental-strip-types scripts/dispatch/mutants.ts [--only <file>[,<file>]] [--check <words>] [--shard <i>/<n>]
//
// `--only preflight.ts` runs one file's mutants and `--check "the offer"` those whose name holds
// the words, for iterating; the full run is the proof.
// `--shard 1/4` runs every fourth: a mutant edits the tree it runs in, so give each shard its
// own copy of the repo. An entry's `test` is the name of the one that catches it, tried before the
// rest of its suite: cli.test.ts starts a process for every case, and takes a minute whole.
//
// A source file with many has its own list in `mutants/`.
//
// Exit 0 when every mutant is killed; 1 when one survives or a mutant's anchor no longer
// matches exactly once (the anchor drifted from the source: fix the mutant, never skip it).

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { BOARD } from './mutants/board.ts';
import { CLI } from './mutants/cli.ts';
import { CODE_FACTS } from './mutants/codeFacts.ts';
import { FACTS } from './mutants/facts.ts';
import { GO } from './mutants/go.ts';
import { OFFER } from './mutants/offer.ts';
import { PAGE } from './mutants/page.ts';
import { PERMISSION } from './mutants/permission.ts';
import { PLAN } from './mutants/plan.ts';
import { PREFLIGHT } from './mutants/preflight.ts';
import { PROGRESS } from './mutants/progress.ts';
import { READY } from './mutants/ready.ts';
import { RECORD } from './mutants/record.ts';
import { RULES } from './mutants/rules.ts';
import { STATUS } from './mutants/status.ts';
import { TYPED } from './mutants/typed.ts';
import { WORDS } from './mutants/words.ts';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(DIR, '../..');

export type Mutant = { check: string; file: string; from: string; to: string; test?: string };

export const MUTANTS: Mutant[] = [
  // A child idle on a green PR (CUL-1623, #1084). What green means is scripts/steward/checks.ts's
  // rule, proven by scripts/steward/checks-mutants.ts (CUL-3367).
  { check: 'a working session is not stalled', file: 'stall.ts', from: "const IDLE: SessionBucket[] = ['review_ready', 'blocked', 'completed'];", to: "const IDLE: SessionBucket[] = ['review_ready', 'blocked', 'completed', 'working'];" },
  { check: 'a dead session is not stalled', file: 'stall.ts', from: "input.sessions[session] ?? 'gone'", to: "input.sessions[session] ?? 'review_ready'" },
  { check: 'a parked PR is not stalled', file: 'stall.ts', from: "    if (parked && shown.kind !== 'ci-wait' && shown.kind !== 'soon' && !asks) continue;\n", to: '' },
  { check: 'and when its checks are over and its word was not read', file: 'stall.ts', from: "shown.kind !== 'soon' && !asks) continue;", to: "shown.kind !== 'soon') continue;" },
  { check: 'where what was not read is the checks, nothing is asked', file: 'stall.ts', from: "shown.kind === 'unread' && !!pr.checks && ", to: "shown.kind === 'unread' && " },
  { check: 'nor of one that adds no database change', file: 'stall.ts', from: " && !!pr.files?.some((f) => /^supabase\\/migrations\\/\\d/.test(f));", to: ';' },
  { check: 'which is a numbered file there, and no other', file: 'stall.ts', from: '/^supabase\\/migrations\\/\\d/', to: '/^supabase\\/migrations\\//' },
  { check: 'but it is looked at while its checks run', file: 'stall.ts', from: "shown.kind !== 'ci-wait' && shown.kind !== 'soon'", to: "shown.kind !== 'soon'" },
  { check: 'and when they are just over', file: 'stall.ts', from: "shown.kind !== 'ci-wait' && shown.kind !== 'soon'", to: "shown.kind !== 'ci-wait'" },
  { check: 'and it is said to be one, which gets no note', file: 'stall.ts', from: '...read, ...(parked ? { parked } : {}) });', to: '...read });' },
  { check: 'a green PR GitHub has not said can merge is not stalled', file: 'stall.ts', from: "if (checks === 'success' && pr.mergeable !== true) return", to: 'if (false) return' },
  { check: 'the grace keeps a subscription wake unraced', file: 'stall.ts', from: '(ms(graceFrom(at)) > ms(i.now) ?', to: '(false ?' },
  { check: 'idle with CI running is a ci-wait', file: 'stall.ts', from: "if (checks === 'pending') return", to: 'if (false) return' },
  { check: 'checks that have not finished in time are waited for no longer', file: 'stall.ts', from: 'return overdue(began) ?', to: 'return false ?' },
  { check: 'one run again on its commit counts from its own start', file: 'stall.ts', from: 'return overdue(began) ?', to: 'return overdue(pushed) ?' },
  { check: 'and one from before the push counts from the push', file: 'stall.ts', from: 'ms(pr.checks?.since ?? pushed) > ms(pushed) ? pr.checks!.since! : pushed', to: 'pr.checks?.since ?? pushed' },
  { check: 'and that time is two hours', file: 'stall.ts', from: 'CHECKS_DUE_HOURS = 2;', to: 'CHECKS_DUE_HOURS = 3;' },
  { check: 'with no push read, it runs from when the PR was opened', file: 'stall.ts', from: 'pr.lastCommitAt ?? pr.createdAt', to: 'pr.lastCommitAt ?? i.now' },
  { check: 'checks nobody read are said to be so', file: 'stall.ts', from: "if (!checks) return { kind: 'unread', why: 'its checks were not read (`checkRuns`)' };", to: "if (!checks) return { kind: 'ci-wait' };" },
  { check: 'and so is whether it can merge', file: 'stall.ts', from: "    if (checks === 'success' && pr.mergeable === undefined) return { kind: 'unread', why: 'whether it can merge was not read (`mergeable`)' };\n", to: '' },
  { check: 'what GitHub never works out is waited for no longer', file: 'stall.ts', from: 'return overdue(pr.checks!.doneAt ?? pushed) ?', to: 'return false ?' },
  { check: 'and is read again, never put on the PM', file: 'stall.ts', from: "{ kind: 'unread', why: 'GitHub had not worked out", to: "{ kind: 'stuck', why: 'GitHub had not worked out" },
  { check: 'counted from its last check, not its last push', file: 'stall.ts', from: 'overdue(pr.checks!.doneAt ?? pushed)', to: 'overdue(pushed)' },
  { check: 'until then it is read again once the grace is over', file: 'stall.ts', from: "at: graceFrom(i.now), why: 'GitHub", to: "at: i.now, why: 'GitHub" },
  { check: 'and it says what GitHub has not said', file: 'stall.ts', from: ", why: 'GitHub has not said yet whether it can merge'", to: '' },
  { check: 'a conflict with main needs no check to end', file: 'stall.ts', from: 'const conflict = pr.mergeable === false;', to: 'const conflict = pr.mergeable === false && !!pr.checks?.doneAt;' },
  { check: 'its grace runs from the last push', file: 'stall.ts', from: 'conflict ? [pushed, ', to: 'conflict ? [pr.createdAt, ' },
  { check: 'or from a merge on main since', file: 'stall.ts', from: "...i.prs.flatMap((p) => (p.state === 'merged' ? p.mergedAt ?? [] : []))", to: '' },
  { check: 'one still open put nothing on main', file: 'stall.ts', from: "(p.state === 'merged' ? p.mergedAt ?? [] : [])", to: '(p.mergedAt ?? [])' },
  { check: 'whichever of them was last', file: 'stall.ts', from: '.sort((a, b) => ms(b) - ms(a))[0] : pr.checks', to: '.at(-1)! : pr.checks' },
  { check: 'a check that ended is dated by when it did', file: 'stall.ts', from: ': pr.checks!.doneAt ?? pushed;', to: ': pushed;' },
  { check: 'and by the last push where no time was read', file: 'stall.ts', from: ': pr.checks!.doneAt ?? pushed;', to: ': pr.checks!.doneAt ?? i.now;' },
  { check: 'a conflict is said as what is wrong', file: 'stall.ts', from: "conflict ? 'it conflicts with main' : ", to: '' },
  { check: 'and so is a failed check', file: 'stall.ts', from: "checks === 'failure' ? 'its checks failed' : ", to: '' },
  { check: 'and a simulator run that ended without a pass', file: 'stall.ts', from: "checks === 'unsure' ? 'the simulator run its native change waits for ended without a pass' : undefined", to: 'undefined' },
  { check: 'the note says a conflict, not that it can merge', file: 'stall.ts', from: "pr.mergeable === false ? 'GitHub reports it in conflict with main'\n    : ", to: '' },
  { check: 'the note says a check failed, not that all passed', file: 'stall.ts', from: ": pr.checks?.state === 'failure' ? `a check that counts failed at ${ended}`\n", to: '\n' },
  { check: 'one head is noted once', file: 'stall.ts', from: '`${n.sha}`.slice(0, 7) === pr.headSha!.slice(0, 7) && !(again', to: 'false && !(again' },
  { check: 'known by the seven letters the note prints', file: 'stall.ts', from: '`${n.sha}`.slice(0, 7) === pr.headSha!.slice(0, 7)', to: 'n.sha === pr.headSha' },
  { check: 'or by more of them', file: 'stall.ts', from: '`${n.sha}`.slice(0, 7) === pr.headSha!.slice(0, 7)', to: 'n.sha === pr.headSha!.slice(0, 7)' },
  { check: 'a session that just got its note has twenty minutes', file: 'stall.ts', from: '...(until > ms(input.now) ? { at: new Date(until).toISOString() } : {})', to: '' },
  { check: 'and no more', file: 'stall.ts', from: '...(until > ms(input.now) ? { at: new Date(until).toISOString() } : {})', to: 'at: new Date(until).toISOString()' },
  { check: 'one kept with no time counts as sent', file: 'stall.ts', from: "noted.at || 'an unknown time'", to: 'noted.at' },
  { check: 'no head sha, no note, and it is said', file: 'stall.ts', from: "shown.kind === 'stalled' && !pr.headSha ?", to: 'false ?' },
  { check: 'each simulator run that ends gets its own note', file: 'stall.ts', from: ' && !(again && ms(read.at!) > ms(n.at)));', to: ');' },
  { check: 'a head that failed is noted once', file: 'stall.ts', from: "const again = pr.mergeable !== false && pr.checks?.state !== 'failure';", to: 'const again = pr.mergeable !== false;' },
  { check: 'one that passed after its note gets another', file: 'stall.ts', from: "const again = pr.mergeable !== false && pr.checks?.state !== 'failure';", to: "const again = pr.mergeable !== false && pr.checks?.state === 'unsure';" },
  { check: 'a green head gets one, however late its last check ended', file: 'stall.ts', from: '!(again && ms(read.at!) > ms(n.at))', to: '!(ms(read.at!) > ms(n.at))' },
  { check: 'and so does a conflict, whatever its simulator run did', file: 'stall.ts', from: "const again = pr.mergeable !== false && pr.checks?.state !== 'failure';", to: "const again = pr.checks?.state !== 'failure';" },
  { check: 'the CI-wait reason is exact', file: 'stall.ts', from: '/^waiting on CI\\.?$/i', to: '/waiting on CI/i' },
  { check: 'a terminal wake ends it', file: 'stall.ts', from: "if (last.kind === 'done') return true;", to: "if (last.kind === 'done') return false;" },
  { check: 'whatever was pushed since', file: 'stall.ts', from: "  if (last.kind === 'done') return true;\n", to: '' },
  { check: 'a CI-wait stop never holds', file: 'stall.ts', from: "if (CI_WAIT.test((last.reason ?? '').trim())) return false;", to: '' },
  { check: 'a push after a stop ends the stop', file: 'stall.ts', from: 'return !(pr.lastCommitAt && ms(pr.lastCommitAt) > ms(last.at));', to: 'return true;' },
  // CUL-2903: a child on a permission prompt.
  { check: 'another project\'s launch is not this dispatcher\'s', file: 'stall.ts', from: 'l.project === input.alias && ', to: '' },
  { check: "an open pull request of another project's session is not this one's", file: 'stall.ts', from: 'l.project === i.alias && ', to: '' },
  { check: 'nor one of a launch with no session', file: 'stall.ts', from: 'l.project === i.alias && l.session && l.branch', to: 'l.project === i.alias && l.branch' },
  { check: 'one no launch names is left out', file: 'stall.ts', from: '    if (!l) return [];\n    const is', to: '    const is' },
  { check: "one that has merged is nobody's move", file: 'stall.ts', from: "i.prs.filter((p) => p.state === 'open').flatMap(", to: 'i.prs.flatMap(' },
  { check: 'the newest launch on a branch has its pull request', file: 'stall.ts', from: 'l.project === i.alias && l.session && l.branch).sort((a, b) => ms(b.at) - ms(a.at));', to: 'l.project === i.alias && l.session && l.branch);' },
  { check: 'a move is named by its row', file: 'stall.ts', from: 'row: rowLabel(l), pr: pr.number };', to: 'row: l.row, pr: pr.number };' },
  { check: 'a session is read by its own words', file: 'stall.ts', from: 'i.wakes.filter((w) => w.session === l.session)', to: '[...i.wakes]' },
  { check: 'and by the last of them', file: 'stall.ts', from: 'i.wakes.filter((w) => w.session === l.session).sort((a, b) => ms(b.at) - ms(a.at))[0];', to: 'i.wakes.filter((w) => w.session === l.session)[0];' },
  { check: 'a merge says nothing of a pull request still open', file: 'stall.ts', from: "if (!last || last.kind === 'merged') return false;", to: 'if (!last) return false;' },
  { check: "a stop that is over is not the PM's", file: 'stall.ts', from: ' && heldByWake(l.session!, pr, i.wakes)) return', to: ') return' },
  { check: 'one that holds is', file: 'stall.ts', from: 'if (last && heldByWake(l.session!, pr, i.wakes))', to: 'if (false)' },
  { check: 'in its own words', file: 'stall.ts', from: 'return theirs(last.reason);', to: 'return theirs();' },
  { check: 'one whose session closed is theirs', file: 'stall.ts', from: "if (bucket === 'gone' || bucket === 'failed') return", to: "if (bucket === 'failed') return" },
  { check: 'or failed', file: 'stall.ts', from: "if (bucket === 'gone' || bucket === 'failed') return", to: "if (bucket === 'gone') return" },
  { check: 'or nobody read', file: 'stall.ts', from: "i.sessions[l.session!] ?? 'gone'", to: "i.sessions[l.session!] ?? 'working'" },
  { check: 'and it says why', file: 'stall.ts', from: "return theirs('its session has ended');", to: 'return theirs();' },
  { check: 'and that main moved under it', file: 'stall.ts', from: '...(reason ? { reason } : {}), ...conflict(reason) }', to: '...(reason ? { reason } : {}) }' },
  { check: 'once, where its session told of that', file: 'stall.ts', from: 'pr.mergeable === false && !/\\bconflicts?\\b/i.test(said) ?', to: 'pr.mergeable === false ?' },
  { check: 'one that waits for an answer in its own chat is theirs', file: 'stall.ts', from: "    if (bucket === 'blocked') return theirs('its session waits for an answer');\n", to: '' },
  { check: 'one at work is not, whatever its checks show', file: 'stall.ts', from: "    if (bucket === 'working') return [{ ...is, going: true }];\n", to: '' },
  { check: "a parked one nobody could read is nobody's move yet", file: 'stall.ts', from: "    if (parked && read.kind === 'unread') return [];\n", to: '' },
  { check: 'one idle on checks that never finish is theirs', file: 'stall.ts', from: "read.kind !== 'stuck' && !(", to: '!(' },
  { check: 'one idle after its note went out is theirs', file: 'stall.ts', from: '(parked || noted.has(pr.number))', to: 'parked' },
  { check: 'but not in the minutes it has to act on it', file: 'stall.ts', from: '(s.notedAt && !s.at ? s.pr : [])', to: '(s.notedAt ? s.pr : [])' },
  { check: 'and a parked one, which gets no note', file: 'stall.ts', from: '(parked || noted.has(pr.number))', to: 'noted.has(pr.number)' },
  { check: 'but not while its checks run, or are just over', file: 'stall.ts', from: "(read.kind === 'stalled' && (parked", to: '((parked' },
  { check: 'a draft is said to be one', file: 'stall.ts', from: "read.why ?? (pr.draft ? 'it is still a draft' : undefined)", to: 'read.why' },
  { check: 'and what else is wrong comes before that', file: 'stall.ts', from: "read.why ?? (pr.draft ? 'it is still a draft' : undefined)", to: "pr.draft ? 'it is still a draft' : read.why" },
  { check: 'and that its session sits idle', file: 'stall.ts', from: '`${why}, and its session is idle`', to: 'why' },
  // The sort (CUL-1872): the harm read, the dark proof, the doors, the writes.
  { check: 'population: the project window starts 10-03', file: 'sort.ts', from: 'if (c.inProject && ms(c.createdAt) >= ms(V12_START)) return true;', to: 'if (c.inProject) return true;' },
  { check: 'population: team-wide Live harm and Gate: at any date', file: 'sort.ts', from: '  if (hasLabel(c.labels, LIVE_HARM) || hasGate(c.labels)) return true;\n', to: '' },
  { check: 'population: the team-wide Direction / relatedTo read starts 10-11', file: 'sort.ts', from: 'return ms(c.createdAt) >= ms(SORT_START) && (', to: 'return (' },
  { check: 'population: a closed issue is never read', file: 'sort.ts', from: '  if (!c.open) return false;\n', to: '' },
  { check: 'a Live harm or Gate: label is harm whatever the tag', file: 'sort.ts', from: 's.harm = labelled || ', to: 's.harm = ' },
  { check: 'an empty quote is no reading', file: 'sort.ts', from: '!!c.reading && c.reading.quote.trim().length > 0', to: '!!c.reading' },
  { check: 'dark needs enabled: false ({enabled:true, allowlist:[]} is live)', file: 'sort.ts', from: 'return o.enabled === false && Array.isArray(o.allowlist) && o.allowlist.length === 0;', to: 'return Array.isArray(o.allowlist) && o.allowlist.length === 0;' },
  { check: 'dark needs the allowlist present and empty', file: 'sort.ts', from: 'return o.enabled === false && Array.isArray(o.allowlist) && o.allowlist.length === 0;', to: 'return o.enabled === false && (!Array.isArray(o.allowlist) || o.allowlist.length === 0);' },
  { check: 'no key named is live', file: 'sort.ts', from: "  if (!keys.length) why.push('no app_config key identified');\n", to: '' },
  { check: 'a named live surface is live', file: 'sort.ts', from: 'for (const s of c.liveSurfaces ?? []) why.push(', to: 'for (const s of [] as string[]) why.push(' },
  { check: 'an applied migration is live', file: 'sort.ts', from: 'else if (applied.has(k)) why.push(', to: 'else if (false) why.push(' },
  { check: 'a migration on main is live', file: 'sort.ts', from: 'else if (onMain.has(k)) why.push(', to: 'else if (false) why.push(' },
  { check: 'an unread applied list is live', file: 'sort.ts', from: 'if (!applied) why.push(`migration ${m}: the applied list was not read`);', to: 'if (!applied) continue;' },
  { check: 'a key with no go-live cannot gate', file: 'sort.ts', from: 'const missingGoLive = (c.keys ?? []).filter((k) => !input.goLives?.[k])', to: 'const missingGoLive = (c.keys ?? []).filter((k) => false)' },
  { check: 'a closed go-live cannot gate', file: 'sort.ts', from: 'return !st || /^(Done|Canceled|Cancelled|Duplicate)$/i.test(st);', to: 'return false;' },
  { check: 'door 2 needs a blocks relation to every go-live', file: 'sort.ts', from: '.filter((g): g is string => !!g && !(c.blocks ?? []).includes(g))', to: '.filter((g): g is string => false)' },
  { check: 'door 1 adds Live harm', file: 'sort.ts', from: 'if (!hasLabel(c.labels, LIVE_HARM)) writes.push(', to: 'if (false) writes.push(' },
  { check: 'a claimed fix is not flagged unclaimed', file: 'sort.ts', from: 'const unclaimed = !input.claimed.has(c.id) && now - ms(c.createdAt) >= DAY;', to: 'const unclaimed = now - ms(c.createdAt) >= DAY;' },
  { check: 'unclaimed means 24 hours', file: 'sort.ts', from: 'const unclaimed = !input.claimed.has(c.id) && now - ms(c.createdAt) >= DAY;', to: 'const unclaimed = !input.claimed.has(c.id);' },
  { check: 'door 2 removes Live harm', file: 'sort.ts', from: 'if (hasLabel(c.labels, LIVE_HARM)) writes.push(', to: 'if (false) writes.push(' },
  { check: 'door 2 adds its Gate: label', file: 'sort.ts', from: 'if (!hasGate(c.labels)) {', to: 'if (false) {' },
  { check: 'a privacy harm gates as Gate: privacy', file: 'sort.ts', from: "const g = c.harm === 'exposure' || c.harm === 'loss' ? 'Gate: privacy' : 'Gate: clinical';", to: "const g = 'Gate: clinical';" },
  { check: 'only neither reaches door 3', file: 'sort.ts', from: "const row = tag === 'neither' ? (c.blocks", to: "const row = tag !== 'QUIET' ? (c.blocks" },
  { check: 'door 3 needs an on-path row', file: 'sort.ts', from: 'return row.split(\' + \').map(normRow).some((p) => onPath.has(p)) ? row : undefined;', to: 'return row;' },
  { check: 'door 3 needs an unmerged row', file: 'sort.ts', from: "if (!row || input.rowState(row) === 'merged') return undefined;", to: 'if (!row) return undefined;' },
  { check: 'Waiting on PM suppresses the door-3 offer', file: 'sort.ts', from: ' || hasLabel(c.labels, WAITING_ON_PM) || c.id === input.index', to: ' || c.id === input.index' },
  { check: 'a page naming the issue covers it', file: 'sort.ts', from: 'new RegExp(`\\\\b${c.id}\\\\b`).test(input.page.plain) || !!c.skipped', to: '!!c.skipped' },
  { check: 'unlink lists a parent as well as blocks', file: 'sort.ts', from: 'const unlinkOf = (c: Candidate) => [...(c.parentId ? [c.parentId] : []), ...(c.blocks ?? [])];', to: 'const unlinkOf = (c: Candidate) => [...(c.blocks ?? [])];' },
  { check: 'a leak stopgap switches the path off', file: 'sort.ts', from: "return harm === 'exposure' || harm === 'loss'\n    ? 'if the fix", to: "return false\n    ? 'if the fix" },
  { check: 'the digest counts only what was filed since the last run', file: 'sort.ts', from: '(created.get(s.id) ?? 0) > since', to: 'true' },
  // The two alarms (CUL-1872).
  { check: 'the forecast alarm fires at forecast + 1', file: 'alarms.ts', from: 'if (count < forecast + 1) continue;', to: 'if (count < forecast + 2) continue;' },
  { check: 'the forecast alarm does not fire at the forecast', file: 'alarms.ts', from: 'if (count < forecast + 1) continue;', to: 'if (count < forecast) continue;' },
  { check: 'an alarm holds only unlaunched rows', file: 'alarms.ts', from: "input.rowState(r.id) === 'unlaunched' && ", to: '' },
  { check: 'an alarm never holds a Live harm row', file: 'alarms.ts', from: ' && !r.issues.some((i) => input.liveHarm.has(i))', to: '' },
  { check: 'the follow-up alarm fires at the third', file: 'alarms.ts', from: 'if (ups.length < FOLLOW_UP_LIMIT) continue;', to: 'if (ups.length < FOLLOW_UP_LIMIT - 1) continue;' },
  { check: 'a row under a forecast is never follow-up counted', file: 'alarms.ts', from: '    if (forecastRoot.has(r.id)) continue; // a forecast root counts it instead\n', to: '' },
  // Adversarial pass 1 (CUL-1872) and the anchors the fixes moved.
  { check: 'Directions and Direction of are prose, never a tag', file: 'sort.ts', from: "const DIRECTION = /\\bDirection\\b[*_`\\s]*[:|]", to: "const DIRECTION = /Direction[*_`\\s]*[:|]?" },
  { check: 'quiet anywhere in a tagged issue is QUIET (the worst instance wins, in any order)', file: 'sort.ts', from: "  if (/\\bquiet/i.test(description)) return 'QUIET';\n", to: '' },
  { check: 'an unreadable tag value is no tag', file: 'sort.ts', from: "    if (!l && !/\\bneither\\b/i.test(v)) return undefined;\n", to: '' },
  { check: 'untagged counts as QUIET', file: 'sort.ts', from: "s.harm = labelled || tag === 'QUIET' || (!tag && !readAway) || c.harm !== undefined;", to: "s.harm = labelled || tag === 'QUIET' || c.harm !== undefined;" },
  { check: 'a finding that can expose, lose or corrupt is harm whatever its tag', file: 'sort.ts', from: " || (!tag && !readAway) || c.harm !== undefined;", to: " || (!tag && !readAway);" },
  { check: 'only clinical and privacy gates are harm labels', file: 'sort.ts', from: 'const hasGate = (labels: string[]) => HARM_GATES.some((g) => hasLabel(labels, g));', to: 'const hasGate = (labels: string[]) => labels.some((l) => /^gate:/i.test(l));' },
  { check: 'a kill switch under the object shape is live', file: 'sort.ts', from: 'if (!allowlistRead || !value ||', to: 'if (!value ||' },
  { check: 'off-arm code is live', file: 'sort.ts', from: "if (c.arm === 'off' || c.arm === 'both') why.push(", to: 'if (false) why.push(' },
  { check: 'an unstated arm is live', file: 'sort.ts', from: "else if (c.arm !== 'on') why.push(", to: 'else if (false) why.push(' },
  { check: 'a failed production read is live', file: 'sort.ts', from: "if (!ctx.appConfig) why.push('the production app_config read failed or was not taken');\n  else", to: 'if (!ctx.appConfig) {} else' },
  { check: 'a key missing from production is live, and says so', file: 'sort.ts', from: 'if (!Object.prototype.hasOwnProperty.call(ctx.appConfig, k)) why.push(', to: 'if (false) why.push(' },
  { check: 'a trigger, policy or unmatched name is live', file: 'sort.ts', from: 'else if (!unmerged.has(k)) why.push(', to: 'else if (false) why.push(' },
  { check: 'migration names normalise (095a_, hyphens)', file: 'sort.ts', from: ".replace(/^\\d+[a-z]?_/, '').replace(/-/g, '_')", to: ".replace(/^\\d+_/, '')" },
  { check: 'a LOUD finding parks as err loud', file: 'sort.ts', from: "const k: ParkKind = tag === 'LOUD' || c.reading?.kind === 'loud' ? 'err loud'", to: "const k: ParkKind = c.reading?.kind === 'loud' ? 'err loud'" },
  { check: 'follow-ups count only the last seven days', file: 'alarms.ts', from: '(f) => !f.part && !own.has(f.id) && now - ms(f.createdAt) <= window && ', to: '(f) => !f.part && !own.has(f.id) && ' },
  { check: 'a part the row was split into is none', file: 'alarms.ts', from: '(f) => !f.part && !own', to: '(f) => !own' },
  { check: 'a child and a blocks relation are follow-ups', file: 'alarms.ts', from: '(touches(f.parentId ? [f.parentId] : []) || touches(f.blocks) || touches(f.relatedTo))', to: '(touches(f.relatedTo))' },
  { check: "every one of a row's issues takes follow-ups", file: 'alarms.ts', from: 'const own = new Set([...r.issues, ', to: 'const own = new Set([r.issues[0], ' },
  { check: 'output on means a stopgap', file: 'alarms.ts', from: "return why.length ? { stopgap: true,", to: "return false ? { stopgap: true," },
  { check: 'an unreadable forecast alarms at once', file: 'alarms.ts', from: "const forecast = read === 'unreadable' ? 0 : read;", to: "if (read === 'unreadable') continue;\n    const forecast = read;" },
  { check: 'a forecast range takes its lower bound', file: 'alarms.ts', from: '(?:\\\\s*(?:-|–|to)\\\\s*(?:${w}))?', to: '' },
  // Adversarial pass 2 (CUL-1872).
  { check: 'a Direction tag needs no colon', file: 'sort.ts', from: " || new RegExp(DIRECTION_LOOSE.source, 'i').test(d);", to: ';' },
  { check: 'labels compare case-insensitively', file: 'sort.ts', from: "const labelKey = (l: string) => l.toLowerCase().replace(/\\s+/g, '');", to: 'const labelKey = (l: string) => l;' },
  { check: "a forecast stopgap reads the rows under the root", file: 'alarms.ts', from: 'const s = stopgapFor([root, ...rowFacts], input.liveOf);', to: 'const s = stopgapFor([root], input.liveOf);' },
  { check: "a follow-up stopgap reads every one of the row's issues", file: 'alarms.ts', from: 'const s = stopgapFor(r.issues.map((i) => input.rowOutputs?.[i]), input.liveOf);', to: 'const s = stopgapFor([input.rowOutputs?.[r.issues[0]]], input.liveOf);' },
  // The likelihood gate (CUL-2123): ahead of the Live harm door, only an explicit rare
  // trigger parks, a leak or loss parks too (A13's AND, CUL-2996), and the rule text a child
  // reads says so. The three AND mutants put back each branch the OR had.
  { check: 'the gate parks a rare trigger ahead of the Live harm door', file: 'sort.ts', from: '        if (rare && !unheld.length) {', to: '        if (false) {' },
  { check: 'A13: a rare loss or leak parks (no harm skip)', file: 'sort.ts', from: '        if (rare && !unheld.length) {', to: "        if (rare && !unheld.length && c.harm !== 'exposure' && c.harm !== 'loss') {" },
  { check: 'A13: a rare Gate: privacy finding parks', file: 'sort.ts', from: '        if (rare && !unheld.length) {', to: "        if (rare && !unheld.length && !hasLabel(c.labels, 'Gate: privacy')) {" },
  { check: 'A13: a rare park needs every go-live it sits behind held', file: 'sort.ts', from: '        if (rare && !unheld.length) {', to: '        if (rare) {' },
  { check: 'A13: a rare park in code with a key gains its Gate: label', file: 'sort.ts', from: 'if (holdsGoLive && !hasGate(c.labels)) {', to: 'if (false) {' },
  { check: 'A13: a rare park blocking a go-live with no key gains its Gate: label', file: 'sort.ts', from: ' || (c.blocks ?? []).some((b) => goLiveIds.has(b));', to: ';' },
  { check: 'A13: Origin diff reads in its dash, equals and table shapes', file: 'sort.ts', from: '(?:->|=>|[:=|—–(→·-]|\\bis\\b)', to: '(?::|\\bis\\b)' },
  { check: 'CUL-3001: Origin reads in so many words and arrows', file: 'sort.ts', from: '(?:->|=>|[:=|—–(→·-]|\\bis\\b)', to: '(?:[:=|—–(→·-])' },
  { check: 'CUL-3001: a field value runs to the next separator, not one word', file: 'sort.ts', from: "m[1].split(/[·|;,]|\\.(?:\\s|$)/)[0]", to: "m[1].split(/[·|\\s]/).filter(Boolean)[0] ?? ''" },
  { check: 'CUL-3001: a trailing (…) note on Origin: main still parks', file: 'sort.ts', from: ".replace(/\\([^)]*\\)\\s*\\.?\\s*$/, '')", to: '' },
  { check: 'CUL-3001: an Origin that is not exactly main is a regression', file: 'sort.ts', from: "some((v) => v !== 'main')", to: "some((v) => v === 'diff')" },
  { check: 'CUL-3001: Origin: main still parks', file: 'sort.ts', from: "some((v) => v !== 'main')", to: 'some(() => true)' },
  { check: 'CUL-3001: a tag line Devices: 1 contradicts two phones', file: 'sort.ts', from: "return first('Devices?', text).some((v) => v === '1' || v === 'one');", to: 'return false;' },
  { check: 'CUL-3001: Devices: one reads as 1', file: 'sort.ts', from: " || v === 'one'", to: '' },
  { check: 'CUL-3001: a tag line Timing: any contradicts timing', file: 'sort.ts', from: "return first('Timing', text).some((v) => v.startsWith('any'));", to: 'return false;' },
  { check: 'CUL-3001: a tag line Precondition: none contradicts a storage failure', file: 'sort.ts', from: "return first('Pre-?conditions?', text).includes('none');", to: 'return false;' },
  { check: 'CUL-3001: a tag line that agrees still parks', file: 'sort.ts', from: 'return found && tagContradicts(found, text) ? undefined : found;', to: 'return found && /Devices|Timing|Precondition/.test(text) ? undefined : found;' },
  { check: 'A13: a rare loss park gains Gate: privacy, not clinical', file: 'sort.ts', from: "writes.push({ issue: c.id, write: `add label ${gate}`, why: 'a parked rare", to: "writes.push({ issue: c.id, write: 'add label Gate: clinical', why: 'a parked rare" },
  { check: "A13: a reviewer's Origin: diff is a regression", file: 'sort.ts', from: ' || originNotMain(text)', to: '' },
  { check: 'CUL-3001: a regression in other words passes', file: 'sort.ts', from: ' || REGRESSION_WORDS.test(text)', to: '' },
  { check: 'CUL-3001: a normal week in other words passes', file: 'sort.ts', from: ' || NORMAL_WEEK.test(text)', to: '' },
  { check: 'A13: words for a leak or a loss do not pass', file: 'sort.ts', from: 'if (/regress/i.test(text) || originNotMain', to: 'if (/regress|leak|expos|lose|loss|lost|delet|wipe|erase|overwrit/i.test(text) || originNotMain' },
  { check: 'A13: a rare park writes nothing to its Gate: label', file: 'sort.ts', from: '          if (rareUnlink.length) s.unlink = rareUnlink;', to: "          if (rareUnlink.length) s.unlink = rareUnlink;\n          for (const g of HARM_GATES) if (hasLabel(c.labels, g)) writes.push({ issue: c.id, write: `remove label ${g}`, why: 'parked' });" },
  { check: 'any form of regress passes the gate', file: 'sort.ts', from: 'if (/regress/i.test(text) || ', to: 'if (' },
  { check: 'a class always passes the gate', file: 'sort.ts', from: ' || CLASS.test(text)) return undefined;', to: ') return undefined;' },
  { check: 'any other line with trigger in it passes the gate', file: 'sort.ts', from: "    else if (/trigger/i.test(l)) return undefined;\n", to: '' },
  { check: 'trigger is matched as a stem (Triggered, _trigger)', file: 'sort.ts', from: 'else if (/trigger/i.test(l))', to: 'else if (/\\btriggers?\\b/i.test(l))' },
  { check: 'a fenced line is a copy, never its own', file: 'sort.ts', from: 'const clean = fenced ? undefined : CLEAN_RARE', to: 'const clean = CLEAN_RARE' },
  { check: 'a > quote is a copy, never its own', file: 'sort.ts', from: 'const CLEAN_RARE = /^[\\s*_#-]*Trigger', to: 'const CLEAN_RARE = /^[\\s>*_#-]*Trigger' },
  { check: 'the gate reads the title too', file: 'sort.ts', from: 'rareTrigger(`${c.title}\\n${c.description}`)', to: 'rareTrigger(c.description)' },
  { check: 'a regression label passes the gate', file: 'sort.ts', from: ' && !regressLabel ?', to: ' ?' },
  { check: "a clean line names exactly one of the ruling's four causes", file: 'sort.ts', from: '(?:two phones|timing|storage failure|clock skew)', to: '[^)]*' },
  { check: 'a clean line is a line of its own', file: 'sort.ts', from: 'const CLEAN_RARE = /^[\\s*_#-]*Trigger', to: 'const CLEAN_RARE = /Trigger' },
  { check: 'a clean value starts with rare (a negation passes)', file: 'sort.ts', from: ':[*_`]*\\s*(rare\\s*\\(', to: ':[*_`]*.*(rare\\s*\\(' },
  { check: "the gate is this project's only", file: 'sort.ts', from: 'const rare = c.inProject && input.page.shipBar && ', to: 'const rare = input.page.shipBar && ' },
  { check: 'the gate needs a Ship bar line on the page', file: 'sort.ts', from: 'const rare = c.inProject && input.page.shipBar && ', to: 'const rare = c.inProject && ' },
  { check: 'a rare park keeps its go-live blocks', file: 'sort.ts', from: '.filter((t) => !goLiveIds.has(t))', to: '' },
  { check: 'a parked rare finding loses Live harm', file: 'sort.ts', from: 'if (wasLive) writes.push(', to: 'if (false) writes.push(' },
  { check: 'a parked rare finding is offered for unlink', file: 'sort.ts', from: 'if (rareUnlink.length) s.unlink = rareUnlink;', to: '' },
  { check: '1b is scoped to a page with a Ship bar', file: '../../.claude/commands/dispatch.md', from: 'A finding of this project, on a page with a `Ship bar:` line', to: 'A finding' },
  { check: '1b keeps the go-live blocks of a rare park', file: '../../.claude/commands/dispatch.md', from: 'a gate label and go-live `blocks` kept', to: 'a gate label kept' },
  { check: "step 5's block files a rare park uncapped", file: '../../.claude/commands/dispatch.md', from: 'goes under the last bullet, uncapped,', to: 'goes under the last bullet,' },
  { check: "A13: 1b says a leak or a loss parks too", file: '../../.claude/commands/dispatch.md', from: '; a leak or a loss parks too: door 4', to: ', a leak or a loss: door 4' },
  { check: "A13: 1b reads AND", file: '../../.claude/commands/dispatch.md', from: 'and it loses or leaks data or drops a warning', to: 'or it can leak or lose data' },
  { check: "A13: step 5's bullet parks a leak or a loss", file: '../../.claude/commands/dispatch.md', from: 'leak or a loss parks too), carries one line', to: 'leak or loss) and cannot expose or lose data, carries one line' },
  { check: "A13: step 5's rare park in dark code keeps its gate and go-live", file: '../../.claude/commands/dispatch.md', from: 'uncapped, with any gate label and go-live `blocks` the\n     dark bullet gives it.', to: 'uncapped.' },
  { check: "A13: /wrap parks a rare leak or loss", file: '../../.claude/commands/wrap.md', from: 'clean rare `Trigger:` line, a leak or a loss too;', to: 'clean rare `Trigger:` line;' },
  { check: 'the digest counts rare parks', file: 'sort.ts', from: "${k('rare') ? `", to: '${false ? `' },
  // CUL-2915: a list item's second paragraph rejoins its note; a marker label nests to any depth.
  { check: '§ The sort states the gate ahead of door 1', file: '../../.claude/commands/dispatch.md', from: '**1b · The likelihood gate, ahead of door 1**', to: '**1b · The likelihood gate**' },
  { check: 'the gate keeps the clinical ruling', file: '../../.claude/commands/dispatch.md', from: 'a clinical finding that passes still needs its ruling', to: 'a clinical finding that passes is fixed' },
  { check: "step 5's block carries the gate ahead of Live harm", file: '../../.claude/commands/dispatch.md', from: '   - The likelihood gate, ahead of `Live harm`, only', to: '   - The likelihood gate, only' },
  { check: "step 5's block keeps the clinical ruling", file: '../../.claude/commands/dispatch.md', from: 'clinical one still needs its ruling', to: 'clinical one is fixed' },
  { check: 'the page template carries the Ship bar', file: '../../.claude/commands/dispatch.md', from: '- **`Ship bar:`** one line under Done means', to: '- **Ship bar** under Done means' },
  { check: '/wrap names the gate', file: '../../.claude/commands/wrap.md', from: 'the likelihood gate (§ The sort, 1b)', to: 'the gate' },
  { check: 'CUL-3355: Before we ship offers a row', file: 'sort.ts', from: "BEFORE_SHIP_MILESTONE.test(c.milestone ?? '') && c.inProject ? lastPathRow", to: 'false ? lastPathRow' },
  { check: 'CUL-3355: only this project’s Before we ship', file: 'sort.ts', from: "BEFORE_SHIP_MILESTONE.test(c.milestone ?? '') && c.inProject ?", to: "BEFORE_SHIP_MILESTONE.test(c.milestone ?? '') ?" },
  { check: 'the groomer does not re-sort a rare park', file: '../../.claude/skills/backlog-groomer/SKILL.md', from: 'unless its every `Trigger:` line is rare', to: 'unless rare' },
  // The filing precheck (PR-15, CUL-2876): the shield is checked first and every reason holds.
  { check: 'an untagged, null or unreadable direction is shielded', file: 'precheck.ts', from: "if (!SAFE_DIRECTION.has(d)) why.push", to: "if (d === 'quiet') why.push" },
  { check: 'a QUIET finding is shielded', file: 'precheck.ts', from: "if (!SAFE_DIRECTION.has(d)) why.push", to: "if (d === '') why.push" },
  { check: 'a QUIET or untagged bundle item is shielded (CUL-2406)', file: 'precheck.ts', from: 'if (!SAFE_DIRECTION.has(id)) why.push', to: 'if (false) why.push' },
  { check: 'untagged harm is shielded', file: 'precheck.ts', from: "if (f.harm === undefined || f.harm === null) why.push", to: 'if (false) why.push' },
  { check: 'harm is shielded', file: 'precheck.ts', from: "else if (norm(f.harm) !== 'none') why.push", to: 'else if (false) why.push' },
  { check: 'Live harm and Gate labels are shielded, trimmed', file: 'precheck.ts', from: 'if (PROTECTED_LABEL.test(String(l).trim())) why.push', to: 'if (PROTECTED_LABEL.test(String(l))) why.push' },
  { check: 'the words need a readable LOUD or neither tag', file: 'precheck.ts', from: "if (wd !== 'LOUD' && wd !== 'neither') why.push", to: "if (wd === 'QUIET') why.push" },
  { check: 'the words need a Harm line', file: 'precheck.ts', from: "if (!hs.length) why.push", to: 'if (false) why.push' },
  { check: 'every Harm line must say none', file: 'precheck.ts', from: "else if (hs.some((h) => h !== 'none')) why.push", to: "else if (hs[0] !== 'none') why.push" },
  { check: 'words describing a quieter warning shield', file: 'precheck.ts', from: 'if (SOFTEN_THEN_WARNING.test(words) || WARNING_THEN_SOFTEN.test(words)) why.push', to: 'if (false) why.push' },
  { check: 'the shield is checked before any reroute', file: 'precheck.ts', from: 'if (shield.length) {', to: 'if (false) {' },
  { check: 'the category bar is unset until the PM sets it', file: 'precheck.ts', from: 'export const FILING_BAR: number | null = null;', to: 'export const FILING_BAR: number | null = 0.99;' },
  { check: 'on main goes to the standing issue', file: 'precheck.ts', from: "if (onMain(f) || isRare(f)) {", to: 'if (isRare(f)) {' },
  { check: 'a text Origin: diff outranks a field main', file: 'precheck.ts', from: "f.origin === 'main' && !/\\bOrigin\\b", to: "f.origin === 'main' || !/\\bOrigin\\b" },
  { check: 'a diff-caused finding is never fixed', file: 'precheck.ts', from: 'const fixed = onMain(f) && ', to: 'const fixed = ' },
  { check: 'fixed needs every cited line gone', file: 'precheck.ts', from: "cites.every((c) => c.snippet !== '' && !ctx.mainHas!(c.file, c.snippet))", to: "cites.some((c) => c.snippet !== '' && !ctx.mainHas!(c.file, c.snippet))" },
  { check: 'a duplicate needs its shared file or a near-identical title', file: 'precheck.ts', from: '(sameFile && t >= 0.4) || (!otherSurface && t >= 0.8)', to: 't >= 0.4' },
  { check: 'a closed issue absorbs nothing', file: 'precheck.ts', from: 'if (o.state && CLOSED.test(o.state)) continue;', to: '' },
  { check: 'a class is never rare', file: 'precheck.ts', from: '!isClass(f) && (', to: '(' },
  { check: 'no trigger line for a bundle, a class, harm, a leak or a loss', file: 'precheck.ts', from: "if (f.items?.length || isClass(f) || norm(f.harm) !== 'none' || harmValues(words).some((h) => h !== 'none') || NEVER_PARKS.test(words)) return undefined;", to: "if (f.items?.length || isClass(f) || norm(f.harm) !== 'none') return undefined;" },
  { check: 'no trigger line for a bundle', file: 'precheck.ts', from: "if (f.items?.length || isClass(f) || norm(f.harm) !== 'none' ||", to: "if (isClass(f) || norm(f.harm) !== 'none' ||" },
  // The findings cap and the class stop (CUL-2992).
  { check: 'cap: the fourth finding puts a row over', file: 'findingsCap.ts', from: 'over: counted.length > FINDINGS_CAP', to: 'over: counted.length > FINDINGS_CAP + 1' },
  { check: 'cap: a safety label is never counted', file: 'findingsCap.ts', from: 'return harm.has(c.id) || hasSafetyLabel(c.labels);', to: 'return harm.has(c.id);' },
  { check: 'cap: the sort\'s harm read is never counted', file: 'findingsCap.ts', from: 'return harm.has(c.id) || hasSafetyLabel', to: 'return hasSafetyLabel' },
  { check: 'cap: a finding filed before the launch is not the row\'s', file: 'findingsCap.ts', from: ' && ms(c.createdAt) >= ms(l.at)', to: '' },
  { check: 'cap: a closed finding is not counted', file: 'findingsCap.ts', from: '.filter((c) => c.open && !issues', to: '.filter((c) => !issues' },
  { check: 'cap: a relaunch counts from the earliest launch', file: 'findingsCap.ts', from: 'ms(l.at) < ms(prior.at)', to: 'ms(l.at) > ms(prior.at)' },
  { check: 'cap: over the cap, the stall note is held', file: 'stall.ts', from: 'if (input.overCap?.includes(is.row)) {', to: 'if (false) {' },
  { check: 'cap: a Live harm row\'s note is never held', file: 'findingsCap.ts', from: '.filter((r) => r.over && !r.safetyRow)', to: '.filter((r) => r.over)' },
  { check: 'class stop: the third issue stops a class', file: 'findingsCap.ts', from: 'if (cs.length < CLASS_STOP_AT) continue;', to: 'if (cs.length <= CLASS_STOP_AT) continue;' },
  { check: 'class stop: the PM\'s ruling resets the count', file: 'findingsCap.ts', from: 'if (ruled && ms(c.createdAt) <= ms(ruled)) continue;', to: '' },
  { check: 'class stop: a Live harm row is never held', file: 'findingsCap.ts', from: " && !r.issues.some((i) => input.liveHarm.has(i)),", to: ',' },
  { check: 'class stop: a launched row is never held', file: 'findingsCap.ts', from: " && input.rowState(r.id) === 'unlaunched'", to: '' },
  // The instructions stay in step with the code (text.test.ts).
  { check: "the prompt keeps a research row's PR open for the PM's words", file: '../../.claude/commands/dispatch.md', from: 'leave your PR open, and merge it only after\n   the PM\'s words, typed in this session.', to: 'and merge it when it is done.' },
  { check: 'a page rule is taught in the form the script reads', file: '../../.claude/commands/dispatch.md', from: '`A, B, C, one at a time: <why>`', to: '`A, B and C never together`' },
  { check: "only the script's Start now rows launch", file: '../../.claude/commands/dispatch.md', from: "7. **Launch the script's `Start now` rows, and nothing else.**", to: '7. **Launch what was picked.**' },
  { check: 'a message nobody can place is a pause', file: '../../.claude/commands/dispatch.md', from: 'in doubt, it is a pause', to: 'in doubt, it is nothing' },
  ...WORDS,
  ...TYPED,
  ...OFFER,
  ...GO,
  ...RECORD,
  ...PERMISSION,
  ...RULES,
  ...PAGE,
  ...READY,
  ...PLAN,
  ...FACTS,
  ...CODE_FACTS,
  ...PREFLIGHT,
  ...BOARD,
  ...PROGRESS,
  ...STATUS,
  ...CLI,
];

function suiteGreen(where = 'scripts/dispatch/', test?: string): boolean {
  const named = test ? ['-t', test.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')] : [];
  const r = spawnSync('npx', ['jest', '--silent', '--bail', where, ...named], { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0;
}

function main() {
  if (!suiteGreen()) {
    console.error('the suite is red before any mutant: fix it first');
    process.exit(1);
  }

  const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const only = arg('--only')?.split(',');
  const [shard, shards] = (arg('--shard') ?? '1/1').split('/').map(Number);
  const words = arg('--check');
  const RUN = MUTANTS.filter((m) => (!only || only.includes(m.file)) && (!words || m.check.includes(words))).filter((_, i) => i % shards === shard - 1);
  let failed = 0;
  for (const m of RUN) {
    const file = path.join(DIR, m.file);
    const original = fs.readFileSync(file, 'utf8');
    const hits = original.split(m.from).length - 1;
    if (hits !== 1) {
      console.log(`ANCHOR  ${m.check} (${m.file}: matched ${hits} times)`);
      failed++;
      continue;
    }
    try {
      fs.writeFileSync(file, original.replace(m.from, () => m.to));
      // Its own suite first, where most die; only a survivor there needs the rest. A `.md` has
      // none, and jest answers "no tests found" with the same exit code as a red run.
      const own = m.file.endsWith('.ts') ? path.join(DIR, m.file.replace(/\.ts$/, '.test.ts')) : '';
      const green = (!own || !fs.existsSync(own) || ((!m.test || suiteGreen(own, m.test)) && suiteGreen(own))) && suiteGreen();
      console.log(`${green ? 'SURVIVED' : 'killed  '}  ${m.check}`);
      if (green) failed++;
    } finally {
      fs.writeFileSync(file, original);
    }
  }
  console.log(`${RUN.length - failed} of ${RUN.length} mutants killed`);
  process.exit(failed ? 1 : 0);
}

// Importing the list (a check of its anchors does) runs nothing.
if (process.argv[1] === new URL(import.meta.url).pathname) main();
