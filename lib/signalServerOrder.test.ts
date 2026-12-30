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
import { raises } from './signalEntry';
import { warningUrgency } from './signalCopy';

const MIN = 60_000;
const T0 = Date.parse('2026-12-30T12:00:00Z');
let clock = T0;
beforeAll(() => { jest.spyOn(Date, 'now').mockImplementation(() => clock); });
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
const KINDS = [
  (n: number) => f(n, { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'standard', episodeCount: 3 + n }),
  (n: number) => f(n, { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'today', count: 3 + n }),
  (n: number) => f(n, { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: [n % 2 ? 'blood' : 'foreign_material'], flaggedIncidentCount: 1 }),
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
const urgency = (found: CachedFinding[]) => Math.min(99, ...found.filter(raises).map((c) => warningUrgency(c.finding, clock)));

/** `fresh`: the pet has no saved Signal yet when the first reads are asked. */
interface World { ahead: boolean; ties: boolean; damage: boolean; fresh: boolean }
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
  let standing: Saved | null = null;
  let builds: Saved[] = [];
  let reads: { land: (r: Reply) => Promise<void>; seen?: Seen }[] = [];
  let [n, tick] = [0, 0];
  const saved: Saved[] = [];
  /** The latest state of the server any answered read has seen. */
  let latest: Seen | null = null;
  /** Rows dated ahead that a build stamped earlier replaced, and those the phone was ever answered with. */
  const [replaced, answered] = [new Set<Saved>(), new Set<Saved>()];
  if (!world.fresh) {
    standing = { start: T0 - MIN, micros: 0, findings: [], n: 0 };
    saved.push(standing);
  }

  const check = (when: string, settled: boolean) => {
    const row = inHand()?.row ?? null;
    const say = (what: string) => wrong.push(`seed ${seed}, ${when}: ${what}`);
    // Whole, from one build: nothing on the phone is a mix of two.
    if (row && !world.damage && !saved.some((s) => row.signalText === `build ${s.n}` && JSON.stringify(row.findings) === JSON.stringify(s.findings))) say('a row no build saved');
    // Beside a row that could not be read in full, each warning is still one build's own.
    const own = new Set(saved.flatMap((s) => s.findings.map((x) => JSON.stringify((x as CachedFinding | null)?.finding))));
    if (row?.findings.some((x) => !own.has(JSON.stringify(x.finding)))) say('a finding no build saved');
    if (!latest?.row) return;
    const truth = latest.row.findings.filter((x): x is CachedFinding => x !== null);
    // Never quieter than the last thing the phone was told. The one gap: a row dated ahead that came and
    // went between two reads in flight together leaves no trace here, and the next read settles it.
    const unseen = !settled && [...replaced].some((r) => !answered.has(r));
    if (!unseen && urgency(row?.findings ?? []) > urgency(truth)) say(`shows ${row?.signalText}, milder than build ${latest.row.n}`);
    // The loud ways to differ: a calm row stamped earlier never takes a warning down, which only a row
    // dated ahead can lead to; and a new pet's first warning can stand over the calm build after it.
    const loud = (world.ahead || (world.fresh && !settled)) && urgency(row?.findings ?? []) < 99 && urgency(truth) === 99;
    const exact = !loud && (settled || (!world.ahead && !world.ties));
    if (exact && !world.damage && row?.signalText !== `build ${latest.row.n}`) say(`shows ${row?.signalText}, the server holds build ${latest.row.n}`);
    for (const c of truth.filter(raises)) if (exact && !row?.findings.some((x) => x.finding.type === c.finding.type)) say(`lost ${c.finding.type}`);
  };

  for (let step = 0; step < 40; step += 1) {
    clock += pick(MIN / 2);
    tick += 1;
    const what = rnd();
    if (what < 0.2) {
      n += 1;
      const ahead = world.ahead && rnd() < 0.2 ? (12 + pick(600)) * MIN : 0;
      const twin = world.ties && builds.length > 0 && rnd() < 0.5 ? builds[0] : null;
      const findings: unknown[] = KINDS.filter(() => rnd() < 0.35).map((k) => k(n));
      if (world.damage && rnd() < 0.3) findings.push(null);
      builds.push({ start: twin?.start ?? clock + ahead, micros: twin?.micros ?? pick(1000), findings, n });
    } else if (what < 0.45 && builds.length > 0) {
      const [b] = builds.splice(pick(builds.length), 1);
      const before: Saved | null = standing;
      standing = save(before, b);
      if (before && standing === b && before.start > b.start) replaced.add(before);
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
        if (read.seen && (!latest || read.seen.at > latest.at)) latest = read.seen;
        if (read.seen?.row) answered.add(read.seen.row);
        await read.land(serve(read.seen?.row ?? null));
      }
      check(`step ${step}`, false);
    }
  }
  // The next read, asked once every other has been answered.
  for (const r of reads) await r.land(serve(r.seen?.row ?? standing));
  const last = ask();
  latest = { row: standing, at: tick + 1 };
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
  ['for a pet with no saved Signal yet', { ...REAL, fresh: true }],
  ['with all of them', { ahead: true, ties: true, damage: true, fresh: true }],
])('the phone shows what the server holds, in any order: %s', async (_name, world) => {
  const wrong: string[] = [];
  for (let seed = 1; seed <= RUNS; seed += 1) wrong.push(...await run(seed, world));
  expect({ failures: wrong.length, first: wrong.slice(0, 5) }).toEqual({ failures: 0, first: [] });
});
