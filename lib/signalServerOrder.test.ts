// The phone shows the Signal the server holds (CUL-3501): the server's real save rule beside the real
// `lib/signal.ts`, in many random orders of saves, reads, failures and "no row".
type Reply = { data: unknown; error: unknown };
let mockAsks: ((r: Reply) => void)[] = [];
jest.mock('./db', () => ({ getDb: () => ({}), countRecordGaps: async () => ({ unsent: 0, refused: 0 }) }));
jest.mock('./sync', () => ({ syncPendingEvents: jest.fn(), syncPendingMeals: jest.fn() }));
jest.mock('./supabase', () => {
  const chain: Record<string, unknown> = { maybeSingle: () => new Promise((r) => mockAsks.push(r)) };
  for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
  return { supabase: { from: () => chain } };
});

import { cancelPendingSignalRegens, lastAnsweredSignal, readSignalCacheOrLast, type CachedFinding } from './signal';
import { raises, readEntries } from './signalEntry';
import { safetyLeadOrder, warningUrgency } from './signalCopy';

const MIN = 60_000;
const T0 = Date.parse('2026-12-30T12:00:00Z');
/** The database's clock, and how far off it the phone's own is. */
let clock = T0;
let phoneOff = 0;
beforeAll(() => { jest.spyOn(Date, 'now').mockImplementation(() => clock + phoneOff); });
afterAll(() => { jest.restoreAllMocks(); });

/** `micros` past the minute's own instant, as Postgres prints it. */
const stamp = (ms: number, micros = 0) => {
  const digits = (String(((ms % 1000) + 1000) % 1000).padStart(3, '0') + String(micros).padStart(3, '0')).replace(/0+$/, '');
  return `${new Date(ms).toISOString().slice(0, 19)}${digits ? `.${digits}` : ''}+00:00`;
};
interface Saved { start: number; micros: number; findings: unknown[]; n: number }
const serve = (r: Saved | null): Reply => ({
  data: r && { signal_text: `build ${r.n}`, is_building: false, findings: r.findings, coverage: [], engine_flags: null, generated_at: stamp(r.start, r.micros), expires_at: stamp(T0 + 1440 * MIN) },
  error: null,
});

/** `save_ai_signal` (migration 139), one row a pet. The database's clock is `clock`. */
function save(standing: Saved | null, next: Saved): Saved {
  if (!standing) return next;
  const later = standing.start - next.start || standing.micros - next.micros;
  return later > 0 && standing.start <= clock + 5 * MIN ? standing : next;
}

const f = (n: number, finding: object): CachedFinding => ({ rank: 0, text: `build ${n}`, finding } as unknown as CachedFinding);
/** A count that goes up and down from one build to the next. */
const said = (n: number) => 1 + ((n * 5) % 7);
const countsOf = (c: CachedFinding) => {
  const g = c.finding as { episodeCount?: number; episodeWeeks?: number; count?: number; days?: number; daysBelowBaseline?: number };
  return [g.episodeCount, g.episodeWeeks, g.count, g.days, g.daysBelowBaseline].map((v) => v ?? 0);
};
/** Less in something and more in nothing. */
const saysLess = (x: CachedFinding, w: CachedFinding) => countsOf(x).some((v, i) => v < countsOf(w)[i]) && countsOf(x).every((v, i) => v <= countsOf(w)[i]);
const KINDS = [
  (n: number) => f(n, { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'standard', episodeCount: said(n), episodeWeeks: said(n + 3) }),
  (n: number) => f(n, { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'today', count: said(n), days: said(n + 3) }),
  (n: number) => f(n, { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: [n % 2 ? 'blood' : 'foreign_material'], flaggedIncidentCount: 1 + (n % 2), mostRecentFlaggedIso: new Date(T0 - 180 * MIN).toISOString(),
    ...(n % 4 ? { tier: n % 3 ? 'call_today' : 'call_now', tierReadIso: new Date(T0 - (n % 5 ? 23.9 : 120) * 60 * MIN).toISOString() } : {}) }),
  (n: number) => f(n, { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: said(n), lastGoodMealIso: new Date(T0 - (n % 2 ? 2 : 30) * 60 * MIN).toISOString() }),
  (n: number) => f(n, { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', direction: 'flat' }),
];

/** A small seeded generator, so a failure names its run. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ask = () => {
  const read = readSignalCacheOrLast('P').catch(() => null);
  const reply = mockAsks[mockAsks.length - 1];
  return async (r: Reply) => { reply(r); await read; };
};
const inHand = () => lastAnsweredSignal('P');
const flagsOf = (c: CachedFinding) => (c.finding.type === 'incident_red_flag' && Array.isArray(c.finding.flags) ? c.finding.flags : []);
/** Where a card stands among warnings, now and once a call's first day is over. */
const places = (c: CachedFinding) => [clock, clock + 25 * 60 * MIN].map((now) => 100 * warningUrgency(c.finding, now) + safetyLeadOrder(c.finding, now));
/** Every warning of `owed` is on the phone: as soon an ask now and a day on, and every flag it names. */
const missing = (owed: CachedFinding[], shown: CachedFinding[]) => owed.filter(raises).filter((w) => {
  const same = shown.filter((x) => raises(x) && x.finding.type === w.finding.type);
  return places(w).some((place, i) => !same.some((x) => places(x)[i] <= place)) || flagsOf(w).some((flag) => !same.some((x) => flagsOf(x).includes(flag)));
});

/** `fresh`: the pet has no saved Signal yet when the first reads are asked. */
interface World { ahead: boolean; ties: boolean; damage: boolean; fresh: boolean; phoneOff?: number }
/** Damages a build the ways `readEntries` knows: an entry lost, a photo's call or one of its flags. */
function spoil(findings: unknown[], rnd: () => number) {
  const photo = findings.find((x) => (x as CachedFinding).finding.type === 'incident_red_flag') as { finding: Record<string, unknown> } | undefined;
  if (photo && rnd() < 0.7) photo.finding = rnd() < 0.5 ? { ...photo.finding, tier: 'someday' } : { ...photo.finding, flags: ['someday'] };
  else findings.push(null);
}
interface Seen { row: Saved | null; at: number }

/** One run: builds start, save late or early, and reads are asked, served and answered in any order.
 *  Checks after every answer, and once more when everything has settled. */
async function run(seed: number, world: World): Promise<string[]> {
  const rnd = seeded(seed);
  const pick = (n: number) => Math.floor(rnd() * n);
  const wrong: string[] = [];
  cancelPendingSignalRegens();
  mockAsks = [];
  clock = T0;
  phoneOff = (world.phoneOff ?? 0) * MIN;
  let standing: Saved | null = null;
  let builds: Saved[] = [];
  let reads: { land: (r: Reply) => Promise<void>; seen?: Seen; again?: true }[] = [];
  /** Answers one, and takes in any read the phone asks again on its own. */
  const land = async (read: { land: (r: Reply) => Promise<void> }, row: Saved | null) => {
    const before = mockAsks.length;
    await read.land(serve(row));
    for (const reply of mockAsks.slice(before)) {
      reads.push({ again: true, land: async (r) => { reply(r); await new Promise(setImmediate); } });
    }
  };
  let [n, tick] = [0, 0];
  const saved: Saved[] = [];
  /** The latest state of the server any answered read has seen. */
  let latest: Seen | null = null;
  let wholeAt = 0;
  if (!world.fresh) {
    standing = { start: T0 - MIN, micros: 0, findings: [], n: 0 };
    saved.push(standing);
  }

  /** What the server was last seen to hold, and what a damaged row may not take down: every warning drawn
   *  since the last whole one. */
  let owed: CachedFinding[] = [];
  /** An older warning a damaged row does not answer for: only a photo's card can have lost its claim. */
  const owe = (older: CachedFinding[], damaged: CachedFinding[]) => {
    owed.push(...older.filter((w) => raises(w) && (w.finding.type === 'incident_red_flag' || !damaged.some((x) => raises(x) && x.finding.type === w.finding.type))));
    // Of two older builds that said the same warning, the later one's word stands.
    const start = (w: CachedFinding) => { const b = saved.find((x) => w.text === `build ${x.n}`)!; return b.start + b.micros / 1000; };
    owed = owed.filter((w) => w.finding.type === 'incident_red_flag' || !owed.some((x) => x.finding.type === w.finding.type && start(x) > start(w)));
  };
  const told = (seen: Seen) => {
    if (latest && seen.at <= latest.at) {
      // An older build after a damaged one: what the damaged one lost may be its warning.
      if (latest.row && readEntries(latest.row.findings).unreadable && seen.row && seen.at > wholeAt) owe(readEntries(seen.row.findings).findings, readEntries(latest.row.findings).findings);
      return;
    }
    latest = seen;
    if (!seen.row) return;
    const { findings, unreadable } = readEntries(seen.row.findings);
    const before = owed;
    owed = findings.filter(raises);
    if (unreadable) owe(before, findings);
    else wholeAt = seen.at;
  };

  const check = (when: string, settled: boolean) => {
    const row = inHand()?.row ?? null;
    const shown = row?.findings ?? [];
    const say = (what: string) => wrong.push(`seed ${seed}, ${when}: ${what}`);
    // Nothing on the phone is worded from two builds: each card is one build's own.
    const own = new Set(saved.flatMap((s) => readEntries(s.findings).findings.map((x) => JSON.stringify([x.text, x.finding]))));
    if (shown.some((x) => !own.has(JSON.stringify([x.text, x.finding])))) say('a card no build saved');
    if (!latest?.row) return;
    const unsure = inHand()?.lastWord === false;
    // No warning the server is known to hold is missing, ever. The one gap: until the phone is sure, a row
    // dated ahead can lead with a milder form of the same card, on a phone that cannot tell it is ahead.
    // That form was never drawn, so nothing later is said to have taken it down.
    const milder = unsure && !settled && world.ahead ? missing(owed, shown).filter((w) => w.finding.type !== 'incident_red_flag' && shown.some((x) => x.finding.type === w.finding.type)) : [];
    owed = owed.filter((w) => !milder.includes(w));
    const lost = missing(owed, shown);
    if (lost.length > 0) say(`lost ${lost.map((w) => `${w.finding.type} of ${w.text}`).join()}`);
    // Of two forms of one warning the newer is up, whatever its count. Where the phone cannot put the
    // starts in order (its clock, equal starts, a row dated ahead), an older one is never up that is milder.
    const startOf = (text: string) => saved.find((b) => text === `build ${b.n}`)!;
    const orders = !world.ahead && !world.ties && !world.phoneOff;
    const wrongForm = owed.filter((w) => w.finding.type !== 'incident_red_flag' && shown.some((x) => {
      if (x.finding.type !== w.finding.type || !raises(x)) return false;
      const older = (startOf(x.text).start - startOf(w.text).start || startOf(x.text).micros - startOf(w.text).micros) < 0;
      const sameAsk = places(x)[0] === places(w)[0];
      return older && (orders || (sameAsk && saysLess(x, w)));
    }));
    if (!(world.ahead && unsure) && wrongForm.length > 0) say(`an older card than ${wrongForm.map((w) => `${w.finding.type} of ${w.text}`).join()}`);
    // And it is that row exactly, once the server has answered. The loud ways to differ: a calm row stamped
    // earlier never takes a warning down, which only a row dated ahead can lead to; and a new pet's
    // first warning can stand over the calm build after it until the next read.
    const loud = shown.some(raises) && ((world.ahead && !latest.row.findings.some((x) => raises(x as CachedFinding))) || (world.fresh && !settled));
    const ordinary = !world.ahead && !world.ties && !world.phoneOff;
    if (!world.damage && !loud && (settled || (ordinary && !unsure)) && (row?.signalText !== `build ${latest.row.n}` || shown.length !== latest.row.findings.length)) say(`shows ${row?.signalText}, the server holds build ${latest.row.n}`);
  };

  for (let step = 0; step < 40; step += 1) {
    clock += pick(MIN / 2);
    tick += 1;
    const what = rnd();
    if (what < 0.2) {
      n += 1;
      const ahead = world.ahead && rnd() < 0.2 ? Math.round((5.5 + (rnd() < 0.5 ? rnd() * 5 : rnd() * 600)) * MIN) : 0;
      const twin = world.ties && builds.length > 0 && rnd() < 0.5 ? builds[0] : null;
      const findings: unknown[] = KINDS.filter(() => rnd() < 0.35).map((k) => k(n));
      if (world.damage && rnd() < 0.4) spoil(findings, rnd);
      builds.push({ start: twin?.start ?? clock + ahead, micros: twin?.micros ?? pick(1000), findings, n });
    } else if (what < 0.45 && builds.length > 0) {
      const [b] = builds.splice(pick(builds.length), 1);
      standing = save(standing, b);
      if (standing === b) saved.push(b);
    } else if (what < 0.62) reads.push({ land: ask() });
    else if (what < 0.78) {
      const waiting = reads.filter((r) => !r.seen);
      if (waiting.length > 0) waiting[pick(waiting.length)].seen = { row: standing, at: tick };
    } else if (what < 0.96) {
      const served = reads.filter((r) => r.seen);
      if (served.length === 0) continue;
      const read = served[pick(served.length)];
      reads = reads.filter((r) => r !== read);
      if (rnd() < 0.15) await read.land({ data: null, error: { message: 'offline' } });
      else {
        const seen = read.seen as Seen;
        told(seen);
        await land(read, seen.row);
      }
      check(`step ${step}`, false);
    }
  }
  // Every read out is answered, those the phone asks for on the way too; then one more, asked last.
  for (let i = 0; reads.length > 0; i += 1) {
    if (i > 200) return [...wrong, `seed ${seed}: it never stops asking`];
    const [read] = reads.splice(0, 1);
    const seen = read.seen ?? { row: standing, at: tick + 1 };
    told(seen);
    await land(read, seen.row);
    check(`draining ${i}`, false);
  }
  const last = ask();
  told({ row: standing, at: tick + 2 });
  await last(serve(standing));
  check('settled', true);
  return wrong;
}

const REAL: World = { ahead: false, ties: false, damage: false, fresh: false };
const RUNS = Number(process.env.SIGNAL_ORDER_RUNS ?? 400);
it.each<[string, World]>([
  ['as the server runs', REAL],
  ['with rows dated ahead of the clock', { ...REAL, ahead: true }],
  ['with equal starts', { ...REAL, ties: true }],
  ['with rows that could not be read in full', { ...REAL, damage: true }],
  ['on a phone whose clock is ten minutes slow', { ...REAL, phoneOff: -10 }],
  ['on one twenty minutes fast, with rows dated ahead', { ...REAL, ahead: true, phoneOff: 20 }],
  ['for a pet with no saved Signal yet', { ...REAL, fresh: true }],
  ['with all of them', { ahead: true, ties: true, damage: true, fresh: true }],
])('the phone shows what the server holds, in any order: %s', async (_name, world) => {
  const wrong: string[] = [];
  for (let seed = 1; seed <= RUNS; seed += 1) wrong.push(...await run(seed, world));
  expect({ failures: wrong.length, first: wrong.slice(0, 5) }).toEqual({ failures: 0, first: [] });
}, 100_000);
