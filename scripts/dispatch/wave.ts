// The core first, then one wave of fixes (CUL-3386; R8 and R9, shape ruled 2026-12-24, size ruled
// 2026-12-28; docs/dispatch-retro-2026-12.md § 11.2). A project builds its core, tries once to break
// it, fixes what an ordinary owner would meet, and ships. Pure: plan.ts hands in what it read.
//
// WHY. On Links, fixes ran ahead of core rows and nothing said when to stop: 53 fixes for 15 rows.
// On Weight the second of two core rows waited 28 hours behind two fixes.
//
// THE CORE is what comes before the SHIP STEP: the device pass, going live, deleting the flag. A
// project whose go-live counted as core would open its wave after it had shipped. The page's
// `Ships at (row):` line says which row that is, and then the core is what that row waits for.
// A row that carries a go-live issue is one whatever else is said. With neither, a title or a lane is
// only a guess: every other row on the path counts as core, dispatch is told to write the line, and
// until it has, no row of the page starts while a find is open, since any of them may ship it.
//
// NOTHING LEAVES IN SILENCE. Every open Before we ship find, and every harm find of this project,
// is in exactly one place: starting, at work, asked about, or named with why it is not in the wave.
// The ship rows wait until nothing that has to be done first is left.
//
// A CORE THAT LANDED STAYS DONE (PM, 2026-12-31, CUL-3704). How many finds are open says nothing
// about the core, so the phone build is offered the hour it lands, with the harm still open named.
// On Record "the core is not done" kept that offer back 21 hours. What is slow is note.ts's to say.
//
// STATED BLIND SPOTS (C-38):
//   - "Would an ordinary owner meet it" is answered by the grooming run that fills Before we ship,
//     and for harm by the likelihood gate (`Trigger: rare`). Nothing here reads for it again.
//   - That a harm find does not happen in ordinary use is a reader's answer. The script checks that
//     its quote is the find's own, that nobody but the PM can meet it today, and that they are asked.
//   - A find that says a fix caused it is believed (`saysCaused`), and one that does not say so is late.
//   - A launch the project's updates do not hold is not counted in the wave's size.
//   - The page's line is believed over every title but one that says "go live": under any other name,
//     and with no switch naming its issue, a go-live the line leaves out starts as core.
//   - A skip typed after the try, on a find set aside only later, reads as the PM's yes. It is printed.

import { normRow, type Page, type PageRow, type RowId } from './page.ts';
import { BEFORE_SHIP_MILESTONE, FINDINGS_MILESTONE, hasLabel, isHarm, saysCaused, V12_START, WAITING_ON_PM, type Candidate, type Sorted } from './sort.ts';

const ms = (iso?: string) => new Date(iso ?? NaN).getTime();
const partsOf = (id: RowId) => id.split(' + ').map(normRow);
const num = (id: string) => Number(id.replace(/\D/g, ''));

// ---- the core ----------------------------------------------------------------------------------

export type Core = {
  rows: RowId[]; // what the ship step waits for
  ship: RowId[]; // the ship step, and what waits for it in turn
  later: RowId[]; // on the path, and neither: it holds no wave. Only a `Ships at` line can say so
  sure: boolean; // the page's line or a go-live issue says it, not a title
  from?: 'page' | 'issue' | 'titles'; // absent: nothing says which row ships it
  clash?: RowId[]; // go-live rows the page's own line leaves out
};

const SHIP_STEP = /\bdevice pass\b|\byour check on the phone\b/i;
const SHIP_LANE = /^(?:store|release|go[- ]?live|GA)$/i;
const SHIP_WHAT = new RegExp(
  [
    String.raw`\bdevice pass\b|\byour check on the phone\b|\bgo(?:es)?[- ](?:live|wide)\b|\bdelete the\b.*\bflag\b`,
    String.raw`\b(?:on|out|live|release|released) (?:for|to) (?:everyone|everybody|(?:every|all) (?:the )?(?:owners?|users?|accounts?))\b`,
    String.raw`\b(?:turn|switch|flip)(?:s|ed)? \S+ on\b|\bflip \S+(?: \S+)? on\b|\bsubmit(?:s|ted)? (?:it|to)\b|\bGA(?:$|:| flip\b)|^\S+ GA\b|^launch(?:es)?\b(?! the)`,
  ].join('|'),
  'i',
);

// `before`: the numbers a row waits for, by its After, its chains and its issues' blockers.
// `goLives`: the issues production's switches name as their go-live, which say more than a title does.
export function coreOf(page: Pick<Page, 'rows' | 'doneMeans' | 'shipsAt'>, before: (row: PageRow) => RowId[], goLives: string[] = []): Core {
  const rows = page.rows.filter((r) => r.id);
  const path = rows.filter((r) => partsOf(r.id).some((x) => page.doneMeans?.includes(x)));
  const direct = new Map(rows.map((r) => [r, rows.filter((o) => o !== r && partsOf(o.id).some((x) => before(r).includes(x)))]));
  const behind = (r: PageRow, seen = new Set<PageRow>()): Set<PageRow> => {
    for (const o of direct.get(r) ?? []) if (!seen.has(o)) behind(o, seen.add(o));
    return seen;
  };
  const ids = (xs: PageRow[]) => xs.map((r) => r.id);
  // A row that says "go live" in so many words is one too where the page's line names another.
  const isLive = (r: PageRow) => r.issues.some((x) => goLives.includes(x)) || (!!page.shipsAt && (/^(?:go[- ]?live|GA)$/i.test(r.lane.trim()) || /\bgo(?:es)?[- ]live\b/i.test(r.what)));
  const isSaid = (r: PageRow) => partsOf(r.id).some((x) => page.shipsAt?.includes(x));
  // One left off the path starts only on the PM's pick, and waits for the wave all the same.
  const off = ids(rows.filter((r) => !path.includes(r) && (isLive(r) || isSaid(r))));
  const from = (xs: PageRow[]) => path.filter((r) => xs.includes(r) || xs.some((x) => behind(r).has(x)));
  // One that other work waits for is a step on the way, not the end.
  const ending = (xs: PageRow[], end: PageRow[] = []) => {
    for (let n = -1; n !== xs.length; ) {
      n = xs.length;
      xs = xs.filter((r) => path.every((o) => o === r || xs.includes(o) || end.includes(o) || !behind(o).has(r)));
    }
    return xs;
  };
  const built = (ship: PageRow[], later: PageRow[] = []): Core => {
    const core = path.filter((r) => !ship.includes(r) && !later.includes(r));
    return { rows: ids(core), ship: [...ids(ship), ...off], later: ids(later), sure: false };
  };
  const said = path.filter(isSaid);
  // A go-live by its issue is one whatever the page's line, a title or the rows around it say.
  const live = path.filter(isLive);
  const named = from([...said, ...live]);
  const clash = page.shipsAt ? live.filter((r) => !from(said).includes(r)) : [];
  if (said.length) {
    const ahead = new Set(path.filter((r) => said.includes(r) || live.includes(r)).flatMap((r) => [...behind(r)]));
    const later = path.filter((r) => !named.includes(r) && !ahead.has(r));
    // A ship row that waits for nothing would leave no core, and the wave would open at once.
    return { ...built(named, later.length + named.length < path.length ? later : []), from: 'page', sure: true, ...(clash.length ? { clash: ids(clash) } : {}) };
  }
  if (live.length) return { ...built(from([...live, ...ending(path.filter((r) => SHIP_STEP.test(r.what)), named)])), from: 'issue', sure: true, ...(clash.length ? { clash: ids(clash) } : {}) };
  // `none`, or a row off the path. A line that names no row here says nothing, and is read as absent.
  if (page.shipsAt && (!page.shipsAt.length || rows.some(isSaid))) return { ...built([]), from: 'page', sure: true };
  const read = ending(path.filter((r) => SHIP_LANE.test(r.lane.trim()) || SHIP_WHAT.test(r.what)));
  return read.length && read.length < path.length ? { ...built(read), from: 'titles' } : built([]);
}

// Two thirds of the core, rounded up, and never fewer than three (PM, 2026-12-28: "B"; the rounding
// and the minimum are dispatch's reading of it, on CUL-3386).
export const WAVE_MIN = 3;
export const QUOTE_MIN = 12; // letters: a word or two could be found in any find
export const waveSize = (core: number): number => Math.max(WAVE_MIN, Math.ceil((core * 2) / 3));

// ---- the wave ----------------------------------------------------------------------------------

export type Named = { id: string; title: string; why: string; harm: boolean; holds: boolean }; // `holds`: the project does not ship past it
export type Fix = { id: string; title: string; harm: boolean };
export type Wave = {
  core: Core;
  left: RowId[]; // core rows not merged
  landedAt?: string; // when the last of them did
  tried?: string; // when the one pass at breaking it was posted
  size: number;
  taken: string[]; // what has gone out since the core landed
  first: Named[]; // what cannot wait for the core: a row of it waits for the fix, or nobody has read who can meet the harm
  waiting: Named[]; // while the core is open
  ready: Fix[]; // goes in, most serious first; plan.ts starts what the slots allow
  going: Fix[];
  ask: Fix[]; // past the size: asked about once
  named: Named[]; // not in it, and why
  unsorted: string[]; // finds no grooming run has read
  aside: string[]; // harm that ordinary use does not meet: the ship step waits for the PM's yes to each
  agreed: string[]; // and the ones they gave it to
  harm: number;
  harmOpen: string[]; // harm not fixed yet, named beside the offer of the phone build
  pending: boolean; // a find is open that nobody has said may ship so
  finished: boolean;
};

export type WaveInput = {
  page: Page;
  core: Core;
  merged: (row: RowId) => boolean;
  landedAt?: string;
  tried?: string;
  triedFirst?: string; // the first such pass, where the core was opened again since
  candidates: Candidate[];
  sorted: Sorted[];
  launches: { issue: string; at: string }[]; // this project's launches of an issue with no row
  going: (id: string) => boolean; // a live claim, an open pull request or a session at work
  held: (c: Candidate) => { why: string } | undefined; // what plan.ts reads against it: a blocker, a file, an alarm, a fact nobody read
  ahead: (c: Candidate) => string[]; // what says it reaches an owner today, or is a regression (sort.ts)
  before: (row: RowId) => RowId[]; // the rows it waits for, straight or through another
  holdsCore: (id: string) => RowId[]; // the core rows not merged that wait for it, straight or through another issue
  undone: (id: string) => { pr: number; at: string } | undefined; // the pull request that fixed it and was rolled back since
  isGoLive: (id: string) => boolean;
  answers?: (id: string) => boolean; // its issue carries Waiting on PM
};

export function waveOf(i: WaveInput): Wave {
  const left = i.core.rows.filter((r) => !i.merged(r));
  const done = i.core.rows.length > 0 && !left.length;
  const size = waveSize(i.core.rows.length);
  const doors = new Map(i.sorted.map((s) => [s.id, s]));
  const tried = done && i.tried && !(ms(i.tried) < ms(i.landedAt)) ? i.tried : undefined;
  const rowOf = (id: string) => i.page.rows.find((r) => r.issues.includes(id));
  const isShip = (c: Candidate) => BEFORE_SHIP_MILESTONE.test(c.milestone ?? '');
  // A fix that was rolled back is a find again, whatever its issue still says.
  const own = i.candidates.filter((c) => c.inProject).map((c) => (!c.open && i.undone(c.id) ? { ...c, open: true } : c));
  const open = own.filter((c) => c.open);
  // One an owner can meet today (door 1) is never set aside by a reading.
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  // A tag is no answer to it, so a quote of one is none.
  const unusual = (c: Candidate) => isHarm(c) && !/^\W*(?:Direction|Trigger|Gate|Origin|Harm)\b/i.test(c.unusual?.quote ?? '') && doors.get(c.id)?.door === 2 && flat(c.unusual?.quote ?? '').length >= QUOTE_MIN && flat(`${c.title}\n${c.description}`).includes(flat(c.unusual!.quote));
  const set = open.filter((c) => !i.undone(c.id) && (done || !i.holdsCore(c.id).length) && (doors.get(c.id)?.park === 'rare' || unusual(c)) && !rowOf(c.id) && !i.going(c.id));
  // The PM's yes is typed once they are asked. An older skip only took it off a list of rows.
  const agreed = set.filter((c) => c.skipped && !!tried && ms(c.skippedAt) >= ms(tried)).map((c) => c.id);
  const aside = set.map((c) => c.id);
  const harmful = (c: Candidate) => isHarm(c) && !aside.includes(c.id);
  // Harm before the sort's own window is in its population only by a label, so it is read here too.
  const members = open.filter((c) => !aside.includes(c.id) && !i.isGoLive(c.id) && (isShip(c) || harmful(c) || doors.get(c.id)?.door === 'wave')).sort((a, b) => num(a.id) - num(b.id));

  // From the first time the core was done: one that is undone and lands again opens no second wave.
  const from = i.triedFirst && ms(i.triedFirst) < ms(i.landedAt) ? i.triedFirst : i.landedAt;
  const since = done ? i.launches.filter((l) => !(ms(l.at) < ms(from))) : [];
  const taken = [...new Set(since.map((l) => l.issue))];
  // It opens on the try, so what the try itself found is never late, whatever went out before it.
  const openedAt = tried && since.map((l) => l.at).filter((at) => ms(at) >= ms(tried)).sort((a, b) => ms(a) - ms(b))[0];
  const late = (c: Candidate) => !!openedAt && ms(c.createdAt) > ms(openedAt) && !saysCaused(`${c.title}\n${c.description}`) && !i.ahead(c).length;

  const base: Omit<Wave, 'finished'> = { core: i.core, left, landedAt: done ? i.landedAt : undefined, tried, size, taken, first: [], waiting: [], ready: [], going: [], ask: [], named: [], unsorted: [], aside: aside.filter((x) => !agreed.includes(x)), agreed, harm: 0, harmOpen: [...members.filter(harmful).map((c) => c.id), ...aside.filter((x) => !agreed.includes(x))], pending: members.length > 0 || set.length > agreed.length || open.some((c) => FINDINGS_MILESTONE.test(c.milestone ?? '') && !hasLabel(c.labels, 'Fix pack') && !c.skipped) };
  const fix = (c: Candidate): Fix => ({ id: c.id, title: c.title.split('\n')[0].slice(0, 90), harm: harmful(c) });
  const name = (c: Candidate, why: string, holds = true): Named => ({ ...fix(c), why, holds });

  // Why one is not in the wave. In this order: what somebody is doing, what only the PM can say,
  // then what dispatch reads. A word that takes out a find never takes out harm.
  const stands = (c: Candidate): Named | 'going' | undefined => {
    const row = rowOf(c.id);
    if (row?.id && i.core.ship.includes(row.id) && !i.merged(row.id)) {
      const last = i.core.ship.every((x) => x === row.id || i.merged(x) || i.before(x).includes(row.id));
      return last ? name(c, `PR-${row.id}, a ship row itself, builds it`, false) : name(c, `PR-${row.id} builds it, after the ship step or beside it: move that row before it, or ask the PM`);
    }
    if (row?.id) return name(c, i.merged(row.id) ? `PR-${row.id} merged and it is still open` : `PR-${row.id} builds it`);
    if (i.going(c.id)) return 'going';
    const back = i.undone(c.id);
    if (back) return c.skipped && ms(c.skippedAt) > ms(back.at) ? name(c, `its fix, #${back.pr}, was rolled back, and you left it out since`, false) : name(c, `its fix, #${back.pr}, was rolled back ("go ${c.id}" starts it again)`);
    const started = i.launches.filter((l) => l.issue === c.id).sort((a, b) => ms(b.at) - ms(a.at))[0];
    if (started) return name(c, `started ${started.at}, and that session ended with it open ("go ${c.id}" starts it again)`);
    if (c.skipped) return name(c, harmful(c) ? 'you left it out, and it is harm, so the ship step still waits for it' : 'you left it out', harmful(c));
    if (hasLabel(c.labels, WAITING_ON_PM) || i.answers?.(c.id)) return name(c, `it waits for your answer ("go ${c.id}" starts it)`);
    if (!harmful(c)) {
      if (new RegExp(`\\b${c.id}\\b`).test(i.page.plain)) return name(c, 'the page names it, in no row: dispatch reads that line first');
      if (ms(c.createdAt) < ms(V12_START)) return name(c, 'it was filed before October 3, so the sort does not read it');
      if (late(c)) return name(c, 'it was found while the wave was being fixed, and no fix caused it', false);
    }
    const h = i.held(c);
    return h && name(c, h.why);
  };

  if (!done) {
    // Harm somebody else can hit (door 1) and a find that reaches owners (door 3) go first; the sort offers them.
    base.waiting = members
      .filter((c) => ![1, 3].includes(doors.get(c.id)?.door as number))
      .flatMap((c) => {
        const s = rowOf(c.id)?.id || i.undone(c.id) ? stands(c) : i.going(c.id) ? 'going' : undefined;
        if (s === 'going') return (base.going.push(fix(c)), []);
        const on = s ? [] : i.holdsCore(c.id);
        if (!s && harmful(c) && !doors.has(c.id)) return (base.first.push(name(c, 'it was filed before October 3, so nobody has read whether an owner can meet it today')), []);
        if (on.length) return (base.first.push(name(c, `${on.map((r) => `PR-${r}`).join(', ')} ${on.length === 1 ? 'waits' : 'wait'} for it`)), []);
        return [s ?? name(c, i.core.rows.length ? 'it waits for the core' : 'the page has no Done means (rows): line, so nothing says what the core is')];
      });
    return { ...base, finished: false };
  }

  const fit: Candidate[] = [];
  for (const c of members) {
    const s = stands(c);
    if (s === 'going') base.going.push(fix(c));
    else if (s) base.named.push(s);
    else fit.push(c);
  }
  // The day's finds are sorted before the wave is filled, or the most serious could be left out of it.
  base.unsorted = open.filter((c) => !harmful(c) && !aside.includes(c.id) && FINDINGS_MILESTONE.test(c.milestone ?? '') && doors.get(c.id)?.door !== 'wave' && !hasLabel(c.labels, 'Fix pack') && !hasLabel(c.labels, WAITING_ON_PM) && !c.skipped && !rowOf(c.id) && !i.going(c.id) && !late(c)).map((c) => c.id);

  const harmIds = new Set([...members.filter(harmful), ...own.filter((c) => taken.includes(c.id) && isHarm(c))].map((c) => c.id));
  base.harm = harmIds.size;
  const rank = (c: Candidate) => c.priority || 5;
  const bySerious = (a: Candidate, b: Candidate) => rank(a) - rank(b) || ms(a.createdAt) - ms(b.createdAt) || num(a.id) - num(b.id);
  const inIt = new Set([...harmIds, ...taken, ...base.going.map((x) => x.id)]);
  const room = Math.max(0, size - inIt.size);
  const rest = fit.filter((c) => !harmful(c)).sort(bySerious);
  if (tried) {
    base.ready = [...fit.filter(harmful).sort(bySerious), ...(base.unsorted.length ? [] : rest.slice(0, room))].map(fix);
    base.ask = base.unsorted.length ? [] : rest.slice(room).map(fix);
  }
  const waitsStill = tried ? (base.unsorted.length ? rest : []) : fit;
  base.waiting = waitsStill.map((c) => name(c, tried ? "it waits until today's finds are sorted" : 'it waits for the one pass at breaking the core'));
  const finished = !!tried && !base.ready.length && !base.going.length && !base.ask.length && !base.waiting.length && !base.unsorted.length && !base.named.some((x) => x.holds);
  return { ...base, finished };
}

// What a ship row waits for, in a few words, or nothing once it may go.
export function shipHold(w: Wave): string | undefined {
  if (w.finished) return w.aside.length ? `your yes to ship with ${w.aside.join(', ')} open` : undefined;
  if (!w.core.rows.length) return "the core: the page's Done means (rows): line names no row that comes before it";
  if (w.left.length) return `the core: ${w.left.map((r) => `PR-${r}`).join(', ')} not merged`;
  if (!w.tried) return 'the wave: the one pass at breaking the core comes first';
  const left = [...w.ready, ...w.going, ...w.ask, ...w.waiting, ...w.named.filter((x) => x.holds)].map((x) => x.id);
  return `the wave: ${left.length ? `${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''} not done` : `${w.unsorted.length} find${w.unsorted.length === 1 ? '' : 's'} not sorted`}`;
}

// ---- in words ----------------------------------------------------------------------------------

const rows = (xs: RowId[]) => xs.map((r) => `PR-${r}`).join(', ');
const each = (x: Fix) => ` ${x.id}${x.harm ? ' (harm)' : ''} — ${x.title}`;
const why = (x: Named) => `${each(x)}: ${x.why}`;

const asideLine = (w: Wave) =>
  `Harm that ordinary use does not meet, set aside with its label: ${w.aside.join(', ')}. ${w.finished ? 'Ask the PM once, now, what each could do and when: "skip CUL-NNN" is their yes to ship with it, "go CUL-NNN" fixes it first.' : 'The PM is asked about these once, when the wave is over.'}`;

// `start`: what goes out now, `later`: ready and held by the night, a pause or a slot.
export function waveLines(w: Wave, alias: string, i: { start: string[]; later?: string; noGo?: boolean }): string[] {
  const { core } = w;
  const n = core.rows.length;
  const out: string[] = [];
  const list = (head: string, xs: string[]) => void (xs.length && out.push(head, ...xs));
  const guess = core.from === 'titles' ? ` (a guess, read from ${core.ship.length === 1 ? 'its title' : 'their titles'})` : '';
  const step = `${core.ship.length ? `, then ${rows(core.ship)} ship${core.ship.length === 1 ? 's' : ''} it${guess}` : core.from ? '' : ', and no row reads as the one that ships it'}${core.later.length ? `. ${rows(core.later)} land${core.later.length === 1 ? 's' : ''} after, and no part of this waits for ${core.later.length === 1 ? 'it' : 'them'}` : ''}`;
  if (!n) {
    list('The core: the page has no Done means (rows): line, so nothing says when it is done. These wait:', w.waiting.map(why));
    return out;
  }
  if (w.left.length) {
    out.push(`The core: ${n - w.left.length} of ${n} rows merged${step}`);
    list('At work beside it:', w.going.map(each));
    list('Cannot wait for the core (propose each now: "go CUL-NNN"):', w.first.map(why));
    list(`Waiting for the core, then the wave (up to ${w.size}):`, w.waiting.map(why));
    if (w.aside.length) out.push(asideLine(w));
    return out;
  }
  out.push(`The core is done: all ${n} rows merged, the last ${w.landedAt}${step}. Offer the PM the phone build this hour, if you have not, with a short script to try. Nothing still open holds that offer.`);
  if (w.harmOpen.length) out.push(`Harm fixes still open, to name in the offer (${w.harmOpen.length}): ${w.harmOpen.join(', ')}`);
  if (!w.tried) {
    out.push(`Now the one pass at breaking it: one agent over the finished feature. Sort its finds today (backlog-groomer), then post an update that opens "**/dispatch core** · ${alias}", with what it found. The wave opens on that.`);
    list('Waiting for that:', w.waiting.map(why));
  } else if (w.finished) {
    out.push(`The wave is over: ${w.taken.length} fix${w.taken.length === 1 ? '' : 'es'} went out. ${w.aside.length ? 'What is left is the PM\'s yes, below.' : core.ship.length ? `${rows(core.ship)} can go.` : 'The project is finished.'}`);
  } else {
    out.push(`The wave: up to ${w.size} fixes (two thirds of ${n}), ${w.taken.length} gone out, ${w.harm} harm in all${w.harm > w.size ? '. Harm past the size goes out too' : ''}`);
    if (w.unsorted.length) out.push(`Sort these today (backlog-groomer), since only harm goes out before it: ${w.unsorted.join(', ')}`);
    const starting = w.ready.filter((x) => i.start.includes(x.id));
    const rest = w.ready.filter((x) => !i.start.includes(x.id));
    list(i.noGo ? 'In it, each needing the PM\'s "go CUL-NNN", since no go is live:' : 'Start now, no word needed (step 7b, one session each):', (i.noGo ? w.ready : starting).map(each));
    if (!i.noGo) list(`In it, and waiting for ${i.later ?? 'a free slot'}:`, rest.map(each));
    list('At work:', w.going.map(each));
    list(`Past the ${w.size}: ask the PM once, as one brief ("go CUL-NNN" for each one they want; comment **Skipped for the run order** on the rest):`, w.ask.map(each));
    list('Waiting:', w.waiting.map(why));
  }
  if (w.tried || w.named.length) list('Before we ship or harm, and not in the wave:', w.named.map(why));
  if (w.aside.length) out.push(asideLine(w));
  if (w.agreed.length) out.push(`The PM said yes to ship with these open: ${w.agreed.join(', ')}`);
  return out;
}
