// The daily note (CUL-3387): one short note each weekday morning, across every project. What
// merged, what needs the PM, how fast finds are being fixed and which nobody has started, and what
// is in no phone build yet. It replaces the weekday update
// each project's dispatcher sent (PM, 2026-10-06), which stopped whenever its session went to
// sleep, and nothing said so.
//
// Pure: every fact is an argument (noteCli.ts reads them). Each part is a fact or the reason
// nobody could read it, and a part that was not read says so: it never prints as a zero.
//
// FINDS ARE JUDGED BY SPEED, NOT BY COUNT (PM, 2026-12-31, CUL-3704). One that sat a day with nobody
// on it is named once. The notes themselves are the memory: what an earlier one named is read back
// from it, so nothing else has to be kept, and a day whose finds could not be read loses none. One
// that has waited past the week is in a number and not a name: on the first day that was 130 finds.
//
// The phone line carries counts and no title, so nothing anyone typed into an issue or a pull
// request reaches the session that sends it.
//
// STATED BLIND SPOTS (C-38):
//   - "New" is filed since the last note. An older issue that only got the label since is counted
//     and not called new.
//   - A session that waits for an answer in its own chat is not here: it reaches the phone when it
//     stops (CUL-3229).
//   - "Not in a phone build" is counted from the line a person or session writes on the device
//     script. A build nobody wrote down is not known, and Expo's own list cannot be read from here.
//   - A find is known by its Direction line, its milestone or `Live harm` (`isFind`). One filed with
//     none of them is not here. "Nobody on it" is its state in Linear, Todo, and nothing else.
//   - One that is started and dropped again after it was named is not named a second time.
//   - A find the note could not read for a whole week is counted and never named.
//   - A pull request that is ready may be about to merge itself. A draft is never listed.

import { queueCount, type QueueItem } from './plan.ts';
import { localTime } from './progress.ts';
import { BEFORE_SHIP_MILESTONE, directionOf, FINDINGS_MILESTONE, hasDirectionLine, hasLabel, HARM_GATES, LIVE_HARM, WAITING_ON_PM } from './sort.ts';

export const NOTE_HEAD = '**Daily note**';
export const NOTE_ISSUE = 'CUL-3410'; // the standing issue every note is a comment on
export const DEVICE_ISSUE = 'CUL-2895'; // the phone checks, and the newest build's line
export const PHONE_MAX = 200; // what a phone shows of a notice
export const READY_DAYS = 14; // a ready pull request untouched for longer is counted, not listed
export const PACE_DAYS = 7; // how far back the line on pace counts, and how long one can still be named
const SHOWN = { merged: 6, needs: 3, idle: 5 };
const ZONE = 'America/Chicago';
const DAY = 24 * 3600_000;

export type Unread = { unread: string };
export type Merge = { pr?: number; title: string; at: string; app: boolean };
export type Ask = QueueItem & { title: string; createdAt: string; priority: number };
export type Ready = { pr: number; title: string; movedAt: string }; // GitHub's updated_at: a draft made ready today moved today
export type Build = { name: string; day: string }; // `day`: the last day of code it holds, YYYY-MM-DD
export type Device = { build?: Build; checks: number };

// `since`: when it went into the state it is in. One parked for a week and pulled in today waits from today.
export type Find = { id: string; title: string; description: string; labels: string[]; milestone?: string | null; createdAt: string; completedAt?: string | null; stateType: string; since: string };

// The last note: when it went up, and how far each part had been read by then.
export type Last = { at: string; merged?: string; asked?: string };

export type NoteFacts = {
  now: string;
  last?: Last;
  repo: string; // owner/name
  merges: Merge[] | Unread;
  asks: Ask[] | Unread;
  ready: Ready[] | Unread;
  device: Device | Unread;
  finds: Find[] | Unread; // every issue in Todo, and every one filed since `paceFrom`
  named: string[]; // what earlier notes named as not started
};

const ms = (t: string) => new Date(t).getTime(); // parsed, never lexical (C-40)
const unread = (x: object): x is Unread => 'unread' in x;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function dayOf(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

export const postedToday = (f: Pick<NoteFacts, 'now' | 'last'>): boolean => !!f.last && dayOf(f.last.at) === dayOf(f.now);

// Each part starts where the last note that read it ended, so neither a morning with no note nor
// one that could not read a part loses anything. The note's own last line carries the two times: the
// comment's own time is later than the read, and a merge between them would be in no note.
const since = (f: Pick<NoteFacts, 'now' | 'last'>, part: 'merged' | 'asked'): string => f.last?.[part] ?? new Date(ms(f.now) - DAY).toISOString();

const readTo = (f: NoteFacts) => `Read to: merges ${unread(f.merges) ? since(f, 'merged') : f.now}, questions ${unread(f.asks) ? since(f, 'asked') : f.now}`;
const READ_TO = /^Read to: merges (\d{4}-\d\d-\d\dT[\d:.]+Z), questions (\d{4}-\d\d-\d\dT[\d:.]+Z)$/m;

// The newest note among the standing issue's comments, whatever order they came in.
export function lastNote(comments: { body: string; createdAt: string }[]): Last | undefined {
  const note = comments.filter((c) => c.body.trimStart().startsWith(NOTE_HEAD)).sort((a, b) => ms(b.createdAt) - ms(a.createdAt))[0];
  const to = note && READ_TO.exec(note.body);
  return note && { at: note.createdAt, merged: to?.[1] ?? note.createdAt, asked: to?.[2] ?? note.createdAt };
}

// ---------------------------------------------------------------------------------
// Reading what the CLI hands over.

// What ships in the app, a change to the build's own files included. A test beside it does not.
const APP = /^(?:(?:app|components|hooks|store|lib|constants|widgets|assets|modules|plugins|patches)\/|(?:app\.json|package\.json|index\.ts)$)/;
const isApp = (file: string) => APP.test(file) && !/\.test\.tsx?$/.test(file);

// `git log --first-parent --format=%x1e%cI%x1f%s --name-only`: a record per commit on main.
export function mergesFrom(log: string): Merge[] {
  return log.split('\x1e').filter((r) => r.trim()).map((r) => {
    const [head, ...files] = r.split('\n');
    const [at, subject = ''] = head.split('\x1f');
    const pr = /\(#(\d+)\)\s*$/.exec(subject);
    return { ...(pr ? { pr: Number(pr[1]) } : {}), title: plain(subject), at, app: files.some(isApp) };
  });
}

// A title as the note prints it: no ids (they are linked beside it) and nothing that reads as a link.
export function plain(title: string): string {
  return title
    .replace(/\s*\((?:#\d+|CUL-\d+(?:,\s*CUL-\d+)*)\)/g, '')
    .replace(/[[\]<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const BUILD_LINE = /^\W*Newest phone build:\W*(.+?), code to (\d{4}-\d{2}-\d{2})\b/m;
const UNTICKED = /^\s*[-*] \[ \] /gm;
export function deviceFrom(description: string, comments: string[]): Device {
  const m = BUILD_LINE.exec(description);
  const checks = [description, ...comments].reduce((n, text) => n + (text.match(UNTICKED) ?? []).length, 0);
  return { ...(m ? { build: { name: m[1], day: m[2] } } : {}), checks };
}

// ---------------------------------------------------------------------------------
// Finds.

export const paceFrom = (now: string): string => new Date(ms(now) - PACE_DAYS * DAY).toISOString();
const isFind = (f: Find) => hasDirectionLine(f.description) || hasLabel(f.labels, LIVE_HARM) || FINDINGS_MILESTONE.test(f.milestone ?? '') || BEFORE_SHIP_MILESTONE.test(f.milestone ?? '');
// Harm is never offered as something to park. An untagged find counts as harm, as in the sort, and so
// does one whose reviewer's field line names what it can do to the data, whatever its tag.
const HARM_FIELD = /\bHarm\b[*_`\s]*:[*_`\s]*(?:exposure|loss|corruption|quiet)\b/i;
const isHarm = (f: Find) => [LIVE_HARM, ...HARM_GATES].some((l) => hasLabel(f.labels, l)) || HARM_FIELD.test(f.description) || !['LOUD', 'neither'].includes(directionOf(f.description) ?? '');

const IDLE_HEAD = '**Nobody has started:**';
// The first id of each line under the heading, and every one on its last: a title may name another issue.
export function namedIn(comments: { body: string }[]): string[] {
  const out = comments.filter((c) => c.body.trimStart().startsWith(NOTE_HEAD)).flatMap(({ body }) => {
    const at = body.indexOf(IDLE_HEAD);
    const lines = at < 0 ? [] : /^.*\n(?:\s*[-*+] .*(?:\n|$)|\s*\n)*/.exec(body.slice(at))?.[0].split('\n').slice(1) ?? [];
    return lines.flatMap((l) => { const ids = l.match(/\bCUL-\d+\b/g) ?? []; return /^\W*and \d+ more/.test(l) ? ids : ids.slice(0, 1); });
  });
  return [...new Set(out)];
}

// Parked is Backlog or Not now by its state, or kept for a fix pack; the PM's question is under Needs you.
const isIdle = (x: Find, now: string) => isFind(x) && x.stateType === 'unstarted' && ms(now) - ms(x.since) >= DAY && !hasLabel(x.labels, WAITING_ON_PM) && !hasLabel(x.labels, 'Fix pack');
const isOld = (x: Find, now: string) => ms(x.since) <= ms(paceFrom(now));
function idleOf(f: NoteFacts): Find[] | Unread {
  if (unread(f.finds)) return f.finds;
  return f.finds
    .filter((x) => isIdle(x, f.now) && !isOld(x, f.now) && !f.named.includes(x.id))
    .sort((a, b) => Number(isHarm(b)) - Number(isHarm(a)) || ms(a.since) - ms(b.since));
}

// The share is over the finds a day old or more: one filed this morning has not had its day.
export function paceLine(f: NoteFacts): string {
  if (unread(f.finds)) return `**Finds:** not read (${f.finds.unread})`;
  const filed = f.finds.filter((x) => isFind(x) && ms(x.createdAt) > ms(paceFrom(f.now)) && ms(x.createdAt) <= ms(f.now));
  const doneBy = (x: Find, by: number) => x.stateType === 'completed' && !!x.completedAt && ms(x.completedAt) <= by;
  const judged = filed.filter((x) => ms(f.now) - ms(x.createdAt) >= DAY);
  const quick = judged.filter((x) => doneBy(x, ms(x.createdAt) + DAY));
  const share = judged.length ? `, ${Math.round((100 * quick.length) / judged.length)}% within a day (of the ${judged.length} at least a day old)` : '';
  const old = f.finds.filter((x) => isIdle(x, f.now) && isOld(x, f.now)).length;
  return `**Finds, last ${PACE_DAYS} days:** ${filed.length} filed, ${filed.filter((x) => doneBy(x, ms(f.now))).length} fixed${share}${old ? `. ${old} older not started` : ''}`;
}

// ---------------------------------------------------------------------------------
// The note.

const issueLink = (id: string) => `[${id}](https://linear.app/projectnyx/issue/${id})`;
const prLink = (repo: string, n: number) => `[#${n}](https://github.com/${repo}/pull/${n})`;
const more = (n: number) => (n > 0 ? [`- and ${n} more`] : []);

function mergedSince(f: NoteFacts): Merge[] | Unread {
  if (unread(f.merges)) return f.merges;
  const from = ms(since(f, 'merged'));
  return f.merges.filter((m) => ms(m.at) > from && ms(m.at) <= ms(f.now)).sort((a, b) => ms(b.at) - ms(a.at));
}

// What the PM can act on, by the queue's own count rule. First what is new, then what can hurt
// someone, then by priority (Linear's 0 is "none", so it goes last), then what has waited longest.
function asksOf(f: NoteFacts): { open: Ask[]; fresh: number; parked: number } | Unread {
  if (unread(f.asks)) return f.asks;
  const from = ms(since(f, 'asked'));
  const isNew = (a: Ask) => ms(a.createdAt) > from;
  const rank = (a: Ask) => [isNew(a) ? 0 : 1, a.labels.includes('Live harm') ? 0 : 1, a.priority || 5, ms(a.createdAt)];
  const open = f.asks.filter((a) => queueCount([a]).actionable === 1).sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? 0 : x[i] - y[i];
  });
  return { open, fresh: open.filter(isNew).length, parked: f.asks.length - open.length };
}

function readyOf(f: NoteFacts): { now: Ready[]; old: number } | Unread {
  if (unread(f.ready)) return f.ready;
  const now = f.ready.filter((r) => ms(f.now) - ms(r.movedAt) <= READY_DAYS * DAY);
  return { now, old: f.ready.length - now.length };
}

// App changes merged after the last day of code the newest build holds.
function notOnPhone(f: NoteFacts): { count: number; build: Build } | Unread {
  if (unread(f.device)) return f.device;
  if (unread(f.merges)) return f.merges;
  const { build } = f.device;
  if (!build) return { unread: `the newest phone build is not written on ${DEVICE_ISSUE}` };
  return { count: f.merges.filter((m) => m.app && dayOf(m.at) > build.day).length, build };
}

export function renderNote(f: NoteFacts): string {
  const merged = mergedSince(f);
  const asks = asksOf(f);
  const ready = readyOf(f);
  const phone = notOnPhone(f);
  const idle = idleOf(f);
  const out = [`${NOTE_HEAD} · ${localTime(f.now)}`, ''];

  if (unread(merged)) out.push(`**Merged:** not read (${merged.unread})`);
  else out.push(`**Merged since ${localTime(since(f, 'merged'))}:** ${merged.length || 'nothing'}`, ...merged.slice(0, SHOWN.merged).map((m) => `- ${m.pr ? `${prLink(f.repo, m.pr)} ` : ''}${m.title}`), ...more(merged.length - SHOWN.merged));

  out.push('');
  if (unread(asks)) out.push(`**Needs you:** not read (${asks.unread})`);
  else {
    const parked = asks.parked ? `; ${asks.parked} more wait for their project to start` : '';
    out.push(`**Needs you:** ${asks.open.length ? `${many(asks.open.length, 'item')}, ${asks.fresh} new` : 'no items'}${parked}`);
    out.push(...asks.open.slice(0, SHOWN.needs).map((a) => `- ${issueLink(a.id)} ${plain(a.title)}`), ...more(asks.open.length - SHOWN.needs));
  }
  if (unread(ready)) out.push(`- Pull requests not read (${ready.unread})`);
  else {
    out.push(...ready.now.map((r) => `- Ready, not merged: ${prLink(f.repo, r.pr)} ${plain(r.title)}`));
    if (ready.old) out.push(`- ${many(ready.old, 'more ready pull request')} untouched for over ${READY_DAYS} days`);
  }

  out.push('', paceLine(f));
  if (!unread(idle) && idle.length) {
    const rest = idle.slice(SHOWN.idle);
    out.push('', `${IDLE_HEAD} ${many(idle.length, 'find')}, a day or more after filing. Each is named once`);
    out.push(...idle.slice(0, SHOWN.idle).map((x) => `- ${issueLink(x.id)} ${plain(x.title)}: ${isHarm(x) ? 'start it' : 'start it or park it'}`));
    if (rest.length) out.push(`- and ${rest.length} more: ${rest.map((x) => issueLink(x.id)).join(', ')}`);
  }

  out.push('');
  if (unread(phone)) out.push(`**Not in a phone build:** not read (${phone.unread})`);
  else out.push(`**Not in a phone build:** ${many(phone.count, 'app change')} since ${phone.build.name} (code to ${phone.build.day})`);
  if (!unread(f.device)) out.push(`- ${many(f.device.checks, 'phone check')} not ticked on ${issueLink(DEVICE_ISSUE)}`);
  out.push('', readTo(f));
  return out.join('\n');
}

export function phoneLine(f: NoteFacts): string {
  const merged = mergedSince(f);
  const asks = asksOf(f);
  const ready = readyOf(f);
  const phone = notOnPhone(f);
  const idle = idleOf(f);
  const needs = [
    unread(asks) ? 'questions not read' : asks.open.length ? `${many(asks.open.length, 'item')} (${asks.fresh} new)` : '',
    unread(ready) ? 'pull requests not read' : ready.now.length + ready.old ? `${many(ready.now.length + ready.old, 'pull request')} ready` : '',
  ].filter(Boolean);
  return [
    `Merged: ${unread(merged) ? 'not read' : merged.length || 'nothing'}.`,
    `Needs you: ${needs.join(', ') || 'nothing'}.`,
    ...(unread(idle) ? ['Finds: not read.'] : idle.length ? [`Not started: ${many(idle.length, 'find')}.`] : []),
    `Not in a phone build: ${unread(phone) ? 'not read' : many(phone.count, 'app change')}.`,
  ].join(' ');
}

export const failedLine = (why: string): string => `The daily note failed: ${why}`.replace(/\s+/g, ' ').slice(0, PHONE_MAX);
