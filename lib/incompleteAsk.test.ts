// CUL-3567: over an incomplete read, no warning asks for less than the row before it (CUL-989).
//
// Random pets, through the real pipeline: a whole read writes a row, then eight reads of only part
// of the same record (each with newer entries) write the next ones. The phone's own scale is the judge
// (`safetyAskLevel`, and a red flag's place in the banner, `safetyLeadOrder`), at the moment of each later
// run. Deterministic: the seed is the case number, so a red case can be run alone.
jest.mock('./supabase', () => ({ supabase: {} }));

import { EMPTY_CARE_RECORD } from '../supabase/functions/generate-signal/careState';
import { CARRY_MAX_DAYS, runSignalPipeline, templatePayload, type SignalRows } from '../supabase/functions/generate-signal/pipeline';
import { findingIdentity } from './findingIdentity';
import type { SignalFinding } from './signal';
import { intakeAllRefusedCallsToday, safetyAskLevel, safetyLeadOrder } from './signalCopy';

type Row = Record<string, unknown>;
type Entry = { finding: SignalFinding; text: string };
type Weights = { readings: { kg: number; occurredAt: string; source: 'home_scale' | 'clinic' }[]; dateOfBirth: string };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const PAIRS = Number(process.env.ASK_PAIRS ?? 250);

function random(seed: number) {
  let a = seed + 0x6d2b79f5;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, int: (n: number) => Math.floor(next() * n), pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}
type Random = ReturnType<typeof random>;

const iso = (ms: number) => new Date(ms).toISOString();
const FOOD = { primary_protein: 'chicken', proteins: ['chicken'], food_type: 'meal', format: 'wet', brand: 'Acme', product_name: 'usual' };

/** One pet's record up to `end`: photos, vomits, two meals a day, weigh-ins. */
function record(r: Random, end: number) {
  const within = (days: number) => end - r.int(days * 24) * HOUR - r.int(60) * 60_000;
  const photos: Row[] = Array.from({ length: r.int(5) }, (_, i) => {
    const at = within(13);
    const call = r.pick([null, 'call_now', 'call_now', 'call_today', 'logged']);
    const blood = r.chance(0.4) ? 'yes' : 'no';
    const vomit = r.chance(0.7);
    return {
      event_id: `photo-${i}-${at}`, incident_type: vomit ? 'vomit' : 'diarrhea', status: 'completed', contents: null, bile_present: null,
      blood_present: vomit && blood === 'yes' ? 'fresh_red' : 'no', stool_blood_present: vomit ? null : blood, foreign_material_present: r.chance(0.2) ? 'yes' : 'no',
      recommendation: call === 'logged' ? 'monitor' : 'worth_a_call', tier: call, engine_flags: call === null ? [] : ['engines_v3_en3'],
      updated_at: iso(Math.min(end, at + r.int(30) * HOUR)), call_said_at: null as string | null, events: { occurred_at: iso(at) },
    };
  });
  // Most records carry the row's own stamp (099): said at its event or later, whatever wrote the row since.
  if (r.chance(0.8)) for (const p of photos) if (p.tier === 'call_now' || p.tier === 'call_today') p.call_said_at = p.updated_at;
  const symptoms: Row[] = r.chance(0.5) ? Array.from({ length: r.int(16) }, (_, i) => ({ id: `s-${i}`, event_type: r.pick(['vomit', 'vomit', 'itch', 'cough']), occurred_at: iso(within(r.pick([7, 50]))), occurred_at_confidence: null, severity: null })) : [];
  const low = r.int(4);
  const meals: Row[] = r.chance(0.7) ? Array.from({ length: 28 }, (_, i) => ({
    id: `m-${i}`, occurred_at: iso(end - (Math.floor(i / 2) * DAY + (i % 2) * 11 * HOUR + r.int(3) * HOUR)), occurred_at_confidence: null,
    meals: { food_item_id: 'usual', intake_rating: Math.floor(i / 2) < low ? r.pick(['refused', 'refused', 'picked', 'some', 'most']) : 'all', food_items: FOOD },
  })) : [];
  // Two or three older weigh-ins and two or three lower ones: losing one of either end moves the drop.
  const weighed = (days: number, kg: number) => ({ kg: kg + r.int(5) / 10, occurredAt: iso(end - days * DAY), source: r.pick(['home_scale', 'clinic'] as const) });
  const weights: Weights = { dateOfBirth: '2020-01-01', readings: r.chance(0.6) ? [weighed(200, 4.1), weighed(190, 4.1), weighed(150, 4), weighed(20, 3.5), weighed(10, 3.5), weighed(2, 3.5)] : [] };
  return { photos, symptoms, meals, weights };
}

function run(species: 'cat' | 'dog', rec: ReturnType<typeof record>, nowMs: number, incomplete: string[], prior: { findings: unknown; generatedAt: string } | null): Entry[] {
  return templatePayload(runSignalPipeline({
    rows: { pet: { name: 'Rex', species }, symptoms: rec.symptoms, meals: rec.meals, activeTrials: [], arrangements: [], timezone: 'America/New_York', regimens: [], doseEvents: [], incidentAnalyses: rec.photos } as unknown as SignalRows,
    incompletePulls: incomplete,
    prior: prior && { ...prior, engineFlags: { on: ['engines_v3_en8'], readOk: true } },
    priorReadFailed: false, nowMs, engineFlags: { on: ['engines_v3_en8'], readOk: true }, careRecord: EMPTY_CARE_RECORD, careContextFacts: null,
    weightFacts: rec.weights as never,
  })).findings as unknown as Entry[];
}

/** How loud the ask is, by the phone: a red flag's place in the banner (a live "now", then a live red
 *  flag, then a "now" said with its date), and every other lane's own scale. */
const loud = (f: SignalFinding, nowMs: number): number => (f.type === 'incident_red_flag' ? 1 - safetyLeadOrder(f, nowMs) : safetyAskLevel(f, nowMs));
/** A "now" said after an earlier card's call today has the last word on it, as a whole read would say. */
const supersedes = (a: SignalFinding, b: SignalFinding): boolean =>
  a.type === 'incident_red_flag' && b.type === 'incident_red_flag' && a.tier === 'call_now' &&
  Date.parse(a.tierReadIso ?? '') >= Math.max(...[b.tierReadIso, b.callTodaySaidIso, b.laterCallTodayIso, b.mostRecentFlaggedIso].map((x) => Date.parse(x ?? '') || 0));
const warnings = (row: Entry[]) => row.filter((e) => e.finding.priorityClass === 'safety');
const LANES = ['incident_red_flag', 'intake_decline', 'symptom_burden', 'symptom_worsening', 'symptom_chronicity', 'weight_loss'];

describe('part reads after a whole one', () => {
  const softer: string[] = [];
  const twice: string[] = [];
  let ateSince = 0;
  const gone: string[] = [];
  let pastDays = 0;
  const couldDrop: Record<string, number> = {};
  for (let seed = 0; seed < PAIRS; seed += 1) {
    const r = random(seed);
    const species = r.pick(['cat', 'cat', 'dog'] as const);
    let at = NOW - (48 + r.int(40)) * HOUR;
    let known = record(r, at);
    let row = run(species, known, at, [], null);
    // What each read warned of on its own, and when: owed for CARRY_MAX_DAYS, whatever stood in its place.
    const owed = warnings(row).map((e) => ({ f: e.finding, seen: at }));
    // Three part reads inside the days a card is carried, then five more that run past them.
    for (let step = 0; step < 8; step += 1) {
      const then = at;
      at += (1 + r.int(step < 3 ? 28 : 110)) * HOUR;
      const newer = record(r, at);
      const since = (iso: unknown) => Date.parse(String(iso)) > then;
      const some = <T,>(rows: T[], keep: number) => rows.filter(() => r.chance(keep));
      known = {
        photos: [...known.photos, ...newer.photos.filter((p) => since((p.events as { occurred_at: string }).occurred_at))],
        symptoms: [...known.symptoms, ...newer.symptoms.filter((s) => since(s.occurred_at)).map((s, i) => ({ ...s, id: `s${step}-${i}` }))],
        meals: [...known.meals, ...newer.meals.filter((m) => since(m.occurred_at)).map((m, i) => ({ ...m, id: `m${step}-${i}` }))],
        weights: known.weights,
      };
      const part = {
        photos: some(known.photos, 0.6), symptoms: some(known.symptoms, 0.7), meals: some(known.meals, r.pick([1, 0.8])),
        weights: { ...known.weights, readings: some(known.weights.readings, 0.8) },
      };
      const next = run(species, part, at, ['symptoms', 'incidentAnalyses'], { findings: row, generatedAt: iso(then) });
      const after = warnings(next);
      owed.push(...warnings(run(species, part, at, ['symptoms', 'incidentAnalyses'], null)).map((e) => ({ f: e.finding, seen: at })));
      for (const { f, seen } of owed) {
        if (at - seen > CARRY_MAX_DAYS * DAY) { pastDays += 1; continue; }
        const same = after.filter((a) => findingIdentity(a.finding) === findingIdentity(f));
        if (f.type === 'symptom_worsening' && after.some((a) => a.finding.type === 'symptom_burden')) continue;
        if (same.some((a) => supersedes(a.finding, f))) continue;
        if (Math.max(-1, ...same.map((a) => loud(a.finding, at))) < Math.min(loud(f, seen), loud(f, at))) gone.push(`${seed}.${step} ${findingIdentity(f)} from ${iso(seen)}: ${same.map((a) => a.text).join(' | ')}`);
      }
      const ids = after.map((e) => findingIdentity(e.finding));
      if (new Set(ids).size !== ids.length) twice.push(`${seed}.${step}: ${ids.join(', ')}`);
      if (step < 3) for (const e of warnings(row)) {
        const same = after.filter((a) => findingIdentity(a.finding) === findingIdentity(e.finding));
        // A burden card speaks for a rising card on the same sign, at that card's loudest ask or louder.
        if (e.finding.type === 'symptom_worsening' && after.some((a) => a.finding.type === 'symptom_burden')) continue;
        // The hours alone can raise a cat's card after it was saved. A meal eaten well since, that this
        // run read, answers that; it never answers a call the saved card made itself.
        const [mine, ate] = [e.finding, same[0]?.finding];
        if (mine.type === 'intake_decline' && !mine.noGoodMeal24h && !intakeAllRefusedCallsToday(mine) && ate?.type === 'intake_decline' && Date.parse(ate.lastGoodMealIso ?? '') > Date.parse(mine.lastGoodMealIso ?? '')) {
          ateSince += 1;
          continue;
        }
        const was = loud(e.finding, at);
        if (was > 0) couldDrop[e.finding.type] = (couldDrop[e.finding.type] ?? 0) + 1;
        // The words too: a "now" past its first day ranks under a live call today, and still may not go.
        const calledNow = (f: SignalFinding) => f.type === 'incident_red_flag' && f.tier === 'call_now';
        if (calledNow(e.finding) && !same.some((a) => calledNow(a.finding))) softer.push(`${seed}.${step} ${findingIdentity(e.finding)}: lost its "now": ${e.text}`);
        if (same.some((a) => supersedes(a.finding, e.finding))) continue;
        if (Math.max(-1, ...same.map((a) => loud(a.finding, at))) < was) softer.push(`${seed}.${step} ${findingIdentity(e.finding)}: ${e.text} => ${same.map((a) => a.text).join(' | ')}`);
      }
      row = next;
    }
  }

  it('never ask for less, and never say one warning on two cards', () => {
    expect(softer).toEqual([]);
    expect(twice).toEqual([]);
  });

  it('keep every warning a read found on its own for the days it is owed, past the days of an older one', () => {
    expect(gone).toEqual([]);
    expect(pastDays).toBeGreaterThan(100);
  });

  it('met a meal eaten well after the hours had raised a card', () => {
    expect(ateSince).toBeGreaterThan(0);
  });

  it.each(LANES)('met %s at an ask it could have lowered', (type) => {
    expect(couldDrop[type] ?? 0).toBeGreaterThan(3);
  });
});
