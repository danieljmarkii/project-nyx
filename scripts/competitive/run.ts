// What a /landscape run writes down (CUL-3346). One data file holds the whole run; the
// page and the brief are both printed from it, so they cannot disagree. This file is the
// shape, the checks a run must pass before anything is printed, and the ledger that
// grades the cards of earlier runs.
//
// The checks exist because the four passes before this one ended in claims and lists: 88
// recommendations became no feature (docs/culprit-competitive-pilot-2026-12.md). A card
// that cannot say what the owner meets, what we already have, what it must never do and
// how to test its riskiest guess is not ready to be a kickoff, and says so here.

import { CODEBOOK, type Tallies, type Tally } from './features.ts';

export type Link = { text: string; url: string };
/** `opened`: someone read the page itself. A search snippet is false, and cannot carry a card. */
export type Seen = { text: string; url: string; date: string; opened: boolean };
export type Kind = 'Quick win' | 'Table stakes' | 'Adjacent' | 'AI' | 'Our own app';

export type Card = {
  /** `CR-<n>`. Never reused and never renumbered: the next run grades it by this. */
  id: string;
  kind: Kind;
  title: string;
  /** One owner, one situation. */
  moment: string;
  /** Who else has it. When it says nobody does, `looked` says how that was checked. */
  who: string;
  looked?: string;
  size: string;
  saw: Seen[];
  want: string;
  /** Checked in the code. `proof` is the file or issue that shows it. */
  have: string;
  proof: string[];
  change: string;
  small: string;
  later: string;
  never: string[];
  risk: string;
  test: string;
  decisions: string[];
  done: string[];
  sure: string;
  read: string[];
  deliver: string;
  link?: Link;
  mode?: 'BUILD' | 'DISCOVERY';
  /** Hand drawn HTML for one card at most. Night colors, no script. */
  sketch?: string;
};

export type Call = { title: string; decides: string; options: { label: string; why: string; pick?: boolean }[]; after: string };
/** live: every account has it. part: some of it. none. dark: built and switched off. plan: ruled in, not built. */
export type Standing = 'live' | 'part' | 'none' | 'dark' | 'plan';
export type Stake = { feature: string; label: string; standing: Standing; note?: string };
export type Gap = { feature: string; owners: string; today: string; next: string; link?: Link };
/** One line of the audit of our own app. */
export type OwnFinding = {
  verdict: 'We say it and it is not true' | 'It is true and we never say it' | 'It is broken' | 'It holds';
  what: string;
  /** What was run or read, and what came back. */
  proof: string;
  where: string;
  next: string;
  link?: Link;
};
export type AiUse = { name: string; total: number; recent: number; standing: string };
export type Row = { title: string; text: string; note?: string; link?: Link };
export type Verdict = { claim: string; verdict: 'HOLDS' | 'NARROWED' | 'BROKEN' | 'UNVERIFIABLE'; why: string };

export type Run = {
  date: string;
  issue: Link;
  /** The brief this run writes, from the repo root: every kickoff prompt names it. */
  brief: string;
  page?: string;
  title: string;
  headline: string;
  lede: string;
  coding: string;
  since: string | null;
  calls: Call[];
  stakes: Stake[];
  gaps: Gap[];
  own: OwnFinding[];
  aiUse: AiUse[];
  aiNo: Row[];
  /** Each section opens with a claim and a line or two under it. */
  opens: Record<'adjacent' | 'ai' | 'own', { title: string; lede: string }>;
  moved: Row[];
  cards: Card[];
  next: Row[];
  verdicts: Verdict[];
  sure: Row[];
  evidence: Link[];
};

export const CALLS_MAX = 3;
export const CARDS_MAX = 10;
export const COMMON_PCT = 40;
export const RISING_PCT = 30;

const pct = (n: number, of: number) => (of === 0 ? 0 : (100 * n) / of);

/** A feature an owner will meet in most rivals, or in most of the ones people rated or that are new. */
export function isCommon(t: Tallies, r: Tally): boolean {
  return pct(r.all, t.apps) >= COMMON_PCT || pct(r.rated, t.rated) >= COMMON_PCT || pct(r.fresh, t.fresh) >= COMMON_PCT;
}

const NOBODY = /\b(no|none|nobody|never|only|first)\b/i;
const DASH = /[\u2013\u2014]/;

const SKETCH_TAGS = new Set(['div', 'p', 'span', 'b', 'small', 'br', 'svg', 'g', 'path', 'line', 'polyline', 'rect', 'circle', 'text']);
/** True when a sketch holds only drawing tags and no handler: it is printed as it is written. */
export function drawsOnly(sketch: string): boolean {
  const tags = [...sketch.matchAll(/<\/?\s*([a-z][\w-]*)/gi)].map((m) => m[1].toLowerCase());
  return tags.every((t) => SKETCH_TAGS.has(t)) && !/[\s/"']on\w+\s*=|javascript:|url\(|<!/i.test(sketch);
}

/** "lib/a.ts:12-40," and "lib/a.ts (NAME)" both cite lib/a.ts. Null when it is not a repo path. */
export function citedPath(citation: string): string | null {
  const p = citation.split(' ')[0].replace(/[,;.]+$/, '').replace(/:\d+(-\d+)?$/, '');
  return /^[\w.[\]()/-]+\/[\w.[\]()/-]*$/.test(p) ? p : null;
}

function texts(value: unknown, at: string, out: [string, string][]): void {
  if (typeof value === 'string') out.push([at, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => texts(v, `${at}[${i}]`, out));
  else if (typeof value === 'object' && value !== null) for (const [k, v] of Object.entries(value)) texts(v, at === '' ? k : `${at}.${k}`, out);
}

export type Known = {
  tallies: Tallies;
  ledger: LedgerEntry[];
  /** True when a repo path exists. */
  exists: (path: string) => boolean;
};

/** Everything that stops a run from being printed. Empty: print it. */
export function checkRun(run: Run, known: Known): string[] {
  const bad: string[] = [];
  const say = (at: string, what: string) => bad.push(`${at}: ${what}`);

  if (run.calls.length > CALLS_MAX) say('calls', `${run.calls.length} decisions; bring ${CALLS_MAX} at most and take the rest as team calls`);
  for (const c of run.calls) if (c.options.filter((o) => o.pick === true).length !== 1) say(`call "${c.title}"`, 'marks one option as the recommendation');
  if (run.cards.length > CARDS_MAX) say('cards', `${run.cards.length} cards; keep the best ${CARDS_MAX} and put the rest under next`);

  const spent = new Map(known.ledger.filter((e) => e.run !== run.date).map((e) => [e.id, e.run]));
  const ids = new Set<string>();
  for (const c of run.cards) {
    const at = c.id;
    if (!/^CR-\d+$/.test(c.id)) say(at, 'an id is CR and a number');
    if (ids.has(c.id)) say(at, 'used twice in this run');
    ids.add(c.id);
    if (spent.has(c.id)) say(at, `the ${spent.get(c.id)} run used this id; ids are never reused`);
    if (c.title.split(' ').length < 4) say(at, 'the title is a claim, not a noun');
    for (const field of ['moment', 'who', 'size', 'want', 'have', 'small', 'risk', 'test', 'sure', 'deliver'] as const) if (c[field].trim() === '') say(at, `"${field}" is empty`);
    if (c.saw.length < 1 || c.saw.length > 3) say(at, 'one to three things we saw');
    for (const s of c.saw) {
      if (s.date === '') say(at, `"${s.text.slice(0, 40)}" has no date; write undated if the page has none`);
      if (!s.opened) say(at, `"${s.text.slice(0, 40)}" is a search snippet; open the page or drop it`);
    }
    if (NOBODY.test(c.who) && (c.looked ?? '') === '') say(at, '"who" says nobody has it; "looked" must say how that was checked');
    if (c.proof.length === 0) say(at, '"have" needs a file or an issue that shows it');
    for (const p of [...c.proof, ...c.read]) {
      const file = citedPath(p);
      if (file !== null && !known.exists(file)) say(at, `${p} does not exist`);
    }
    if ((c.kind === 'Adjacent' || c.kind === 'AI') && c.change.trim() === '') say(at, 'an idea from people needs "change": what differs for a pet');
    if (c.never.length < 1 || c.never.length > 4) say(at, 'one to four things it must never do');
    if (c.decisions.length > 2) say(at, `${c.decisions.length} decisions; two at most`);
    for (const d of c.decisions) if (!/Recommended:/.test(d)) say(at, `"${d.slice(0, 40)}" has no recommendation`);
    if (c.done.length < 2 || c.done.length > 4) say(at, 'two to four lines under "done"');
    if (c.sketch !== undefined && !drawsOnly(c.sketch)) say(at, 'a sketch holds no script, link or picture from elsewhere');
  }
  if (run.cards.filter((c) => c.sketch !== undefined).length > 1) say('cards', 'one sketch at most');

  const named = new Map(run.stakes.map((s) => [s.feature, s]));
  for (const s of run.stakes) if (!(s.feature in CODEBOOK)) say('stakes', `"${s.feature}" is not in the codebook`);
  for (const r of known.tallies.rows) if (isCommon(known.tallies, r) && !named.has(r.feature)) say('stakes', `${r.feature} is common (${r.all} of ${known.tallies.apps}) and the run does not say where we stand`);
  const answered = new Set(run.gaps.map((g) => g.feature));
  for (const s of run.stakes) if (s.standing !== 'live' && !answered.has(s.feature)) say('gaps', `we fall short on ${s.feature} and no row says what is next`);

  if (run.own.length === 0) say('own', 'the audit of our own app is part of every run; all five fixes the old passes are credited with came from it');
  for (const o of run.own) if (o.proof.trim() === '') say('own', `"${o.what.slice(0, 40)}" has no proof`);
  if (run.verdicts.length === 0) say('verdicts', 'the skeptic has not run');
  for (const v of run.verdicts) if (!['HOLDS', 'NARROWED', 'BROKEN', 'UNVERIFIABLE'].includes(v.verdict)) say('verdicts', `"${v.claim.slice(0, 40)}" was never attacked; drop it or have it checked`);
  const all: [string, string][] = [];
  texts(run, '', all);
  for (const [at, text] of all) {
    if (DASH.test(text)) say(at, 'has a dash; write two sentences or use a comma');
    // Every link on the page comes from a field called url, and some were read off a store listing.
    if (at.startsWith('evidence')) {
      // Printed in the brief alone, as links to files beside it.
      if (at.endsWith('.url') && !known.exists(`docs/${text}`)) say(at, `docs/${text} does not exist`);
    } else if ((at === 'page' || at.endsWith('.url')) && !text.startsWith('https://')) say(at, 'needs a link that starts with https');
  }
  return bad;
}

export type LedgerEntry = {
  id: string;
  run: string;
  kind: Kind;
  title: string;
  /** open: the PM has not said. */
  ruling: 'open' | 'yes' | 'no' | 'parked';
  ruled: string | null;
  /** parked only: when it comes back. */
  until?: string;
  issue?: string;
  /** What became of it. `started`: work exists. `shipped`: merged. */
  outcome: 'none' | 'started' | 'shipped';
  note?: string;
};

/** What keeps the ledger from grading: a card with a ruling and no date never shows as late. */
export function checkLedger(entries: LedgerEntry[]): string[] {
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.id)) bad.push(`${e.id}: in the ledger twice`);
    seen.add(e.id);
    if ((e.ruling === 'open') !== (e.ruled === null)) bad.push(`${e.id}: "ruled" is the date of the ruling, and null only while it is open`);
    if (e.ruling === 'parked' && e.until === undefined) bad.push(`${e.id}: parked needs "until", the date it comes back`);
  }
  return bad;
}

export type Grade = {
  cards: number;
  ruled: number;
  /** Ruled within 30 days of the run, out of the cards from runs at least that old. */
  ruledInTime: number;
  oldEnough: number;
  started: number;
  shipped: number;
  /** What the PM or the lead should look at first, one line each. */
  due: string[];
};

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const WINDOW = 30;

/** Cards graded: how many were ruled, how many became work, and which have gone quiet. */
export function grade(entries: LedgerEntry[], today: string): Grade {
  const oldEnough = entries.filter((e) => days(e.run, today) >= WINDOW);
  const due: string[] = [];
  for (const e of entries) {
    if (e.ruling === 'open' && days(e.run, today) >= WINDOW) due.push(`${e.id} has waited ${days(e.run, today)} days for a ruling: ${e.title}`);
    if (e.ruling === 'parked' && e.until !== undefined && days(e.until, today) >= 0) due.push(`${e.id} was parked until ${e.until}: ${e.title}`);
    if (e.ruling === 'yes' && e.outcome === 'none' && e.ruled !== null && days(e.ruled, today) >= WINDOW) due.push(`${e.id} was ruled yes ${days(e.ruled, today)} days ago and has not started: ${e.title}`);
  }
  return {
    cards: entries.length,
    ruled: entries.filter((e) => e.ruling !== 'open').length,
    ruledInTime: oldEnough.filter((e) => e.ruled !== null && days(e.run, e.ruled) <= WINDOW).length,
    oldEnough: oldEnough.length,
    started: entries.filter((e) => e.outcome !== 'none').length,
    shipped: entries.filter((e) => e.outcome === 'shipped').length,
    due,
  };
}

export function gradeLine(g: Grade): string {
  if (g.cards === 0) return 'No earlier cards to grade.';
  const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const time = g.oldEnough === 0 ? '' : ` ${g.ruledInTime} of ${g.oldEnough} ruled within ${WINDOW} days.`;
  return `${s(g.cards, 'card')} so far: ${g.ruled} ruled, ${g.started} started, ${g.shipped} shipped.${time}`;
}

/** The text a fresh session starts from. Everything it needs is in the card or in a file it names. */
export function kickoff(c: Card, brief: string): string {
  const lines = [
    `Mode: ${c.mode ?? 'DISCOVERY'}. Card ${c.id}: ${c.title}.`,
    `Read first: ${c.read.join(', ')}.`,
    `The owner's problem: ${c.moment}`,
    `What we have: ${c.have}`,
    `Smallest version: ${c.small}`,
  ];
  if (c.decisions.length > 0) lines.push(`Not decided: ${c.decisions.join(' ')}`);
  lines.push(
    `Never: ${c.never.join('; ')}.`,
    `Riskiest guess: ${c.risk} Test it first: ${c.test}`,
    `Done when: ${c.done.join(' ')}`,
    `Deliver: ${c.deliver}. Size: ${c.size}`,
    `Evidence: ${brief}, card ${c.id}. Check any rival claim again before relying on it.`,
  );
  return lines.join('\n');
}
