// When a warning counts entries this phone does not hold (CUL-3609).
//
// THE ENGINE WRITES THE WARNINGS HERE. The rule is a comparison with what `generate-signal`
// counted, so its own detectors run over generated records and the phone is handed the same rows:
// holding all of them it is never behind, and holding none of a sign it always is.
//
// symptom-list-ok: test data; it decides no membership.

jest.mock('expo-file-system', () => ({ File: class {} }));
jest.mock('./supabase', () => ({ supabase: {} }));
const mockGet = jest.fn();
jest.mock('./db', () => ({ getDb: () => ({ getFirstAsync: (...a: unknown[]) => mockGet(...a) }) }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');
import {
  detectBurden,
  detectChronicity,
  detectGapShortening,
  detectIncidentRedFlags,
  detectIntakeDecline,
  detectWorsening,
  DEFAULT_CONFIG,
  withEn5Config,
  type DetectionInput,
  type IntakeRating,
} from '../supabase/functions/generate-signal/detection';
import { readFileSync } from 'fs';
import { join } from 'path';
import { row } from './__fixtures__/recordPage';
import { detectIntakeDeclineRelative } from './analytics';
import type { FreeFedIntakeSpan } from './freeFedIntake';
import type { PopulationRow } from './historyDays';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from './localSchema';
import { timingNoneTimeableLine } from './patternsTiming';
import { EATING_DAYS, GAP_DAYS, RELOG_MS, behindLine, readArriving, shortWarningsOf, type ShortWarning } from './recordBehind';
import type { AppBowl } from './mealBowls';
import { hereWords, type FoundEntries } from './recordViews';
import type { CachedFinding, SignalCacheRow } from './signal';

const DAY = 86_400_000;
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-30T15:20:00.000Z');
const ago = (days: number, hours = 0): Date => new Date(NOW - days * DAY - hours * HOUR);

const signal = (findings: object[], generatedAt: string | null = new Date(NOW).toISOString()): SignalCacheRow => ({
  signalText: null, isBuilding: false, coverage: [], generatedAt, expiresAt: new Date(NOW + DAY).toISOString(),
  findings: findings.map((finding, i) => ({ rank: i, text: '', finding }) as unknown as CachedFinding),
});
const short = (findings: object[], rows: PopulationRow[]) => shortWarningsOf(signal(findings), { population: rows }, NOW);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One generated record, as the server counts it and as the phone holds it. */
function record(seed: number): { found: { type: string }[]; rows: PopulationRow[]; zone: string } {
  const r = rng(seed);
  // The server's days are this phone's, but for one record in four.
  const zone = seed % 4 === 0 ? ['Pacific/Honolulu', 'Asia/Kathmandu', 'Pacific/Kiritimati'][seed % 3] : HERE;
  const rows: PopulationRow[] = [];
  const add = (type: string, ms: number, more: Partial<PopulationRow> = {}) => rows.push(row(`e${rows.length}`, type, new Date(ms), { hasPhoto: type === 'vomit' && rows.length % 10 === 7, ...more }));
  const ill = Math.floor(r() * 4) * 7 + 3;
  const ratings: IntakeRating[] = ['refused', 'picked', 'some', 'most', 'all'];
  for (let d = 0; d < 60; d++) {
    for (const h of [3, 13]) {
      const rating = d < ill % 5 ? ratings[Math.floor(r() * 3)] : ratings[3 + Math.floor(r() * 2)];
      add('meal', NOW - d * DAY - h * HOUR, { foodItemId: `f${Math.floor(r() * 2)}`, foodType: 'meal', foodLabel: 'Kibble', intakeRating: r() < 0.8 ? rating : null });
    }
    for (const sign of ['vomit', 'cough']) {
      let ms = NOW - d * DAY - r() * DAY;
      const n = r() < (d < ill ? 0.6 : 0.08) ? 1 + Math.floor(r() * 3) : 0;
      // Repeats seconds, minutes and hours apart: what each lane folds, and what it does not.
      for (let i = 0; i < n; i++, ms -= [20_000, 20 * 60_000, 4 * HOUR][Math.floor(r() * 3)]) {
        add(sign, ms);
        // A refused treat just before it, which the engine times a vomit from as it does a meal.
        if (sign === 'vomit' && r() < 0.5) add('meal', ms - 10 * 60_000, { foodItemId: 'treat', foodType: 'treat', intakeRating: 'refused' });
      }
    }
  }
  const input: DetectionInput = {
    pet: { species: r() < 0.5 ? 'cat' : 'dog', dietTrialActive: false } as DetectionInput['pet'],
    now: new Date(NOW).toISOString(),
    timezone: zone,
    symptomEvents: rows.filter((x) => x.eventType !== 'meal').map((x) => ({ id: x.id, type: x.eventType, occurredAt: x.occurredAt, occurredAtConfidence: 'witnessed' })) as unknown as DetectionInput['symptomEvents'],
    mealEvents: rows.filter((x) => x.eventType === 'meal').map((x) => ({ id: x.id, occurredAt: x.occurredAt, foodItemId: x.foodItemId, foodType: x.foodType, foodLabel: 'Kibble', primaryProtein: null, intakeRating: x.intakeRating })) as unknown as DetectionInput['mealEvents'],
    incidentAnalyses: rows.filter((x) => x.eventType === 'vomit' && x.id.endsWith('7')).map((x) => ({ incidentType: 'vomit', occurredAt: x.occurredAt, bloodPresent: 'fresh_red', foreignMaterial: null, call: null })) as unknown as DetectionInput['incidentAnalyses'],
  };
  const en5 = withEn5Config(DEFAULT_CONFIG);
  return {
    rows,
    zone,
    found: [...detectWorsening(input), ...detectBurden(input), ...detectChronicity(input), ...detectIntakeDecline(input, en5), ...detectGapShortening(input), ...detectIncidentRedFlags(input)],
  };
}

describe('against the engine that writes the warnings', () => {
  const records = Array.from({ length: 400 }, (_, i) => record(i + 1));

  it('never calls a phone that holds every entry behind, and reaches every warning', () => {
    const seen: Record<string, number> = {};
    let cannotTell = 0;
    const wrong: object[] = [];
    for (const { found, rows, zone } of records) {
      for (const f of found) {
        const name = f.type === 'intake_decline' ? `eating ${(f as unknown as { trigger: string }).trigger}` : f.type;
        seen[name] = (seen[name] ?? 0) + 1;
        const said = short([f], rows);
        if (said.length === 0) continue;
        // What it may say of an eating card with everything here is that it cannot tell: when the server's
        // days are another clock's, or nothing is rated today, a card yesterday's meals could give alone.
        const day = (iso: string | number) => new Date(iso).toDateString();
        const noneToday = !rows.some((x) => x.foodType === 'meal' && x.intakeRating !== null && day(x.occurredAt) === day(NOW));
        if (f.type === 'intake_decline' && said[0].unsure && (zone !== HERE || noneToday)) cannotTell += zone === HERE ? 1 : 0;
        else wrong.push(f);
      }
    }
    expect(wrong).toEqual([]);
    const eating = Object.entries(seen).reduce((n, [name, k]) => n + (name.startsWith('eating') ? k : 0), 0);
    expect(cannotTell / eating).toBeLessThan(0.05);
    for (const name of ['symptom_worsening', 'symptom_burden', 'symptom_chronicity', 'gap_shortening', 'incident_red_flag', 'eating consecutive_low', 'eating refused_normal_food', 'eating sustained_refusal', 'eating refused_then_vomited']) {
      expect([name, (seen[name] ?? 0) >= 5]).toEqual([name, true]);
    }
  });

  it('calls it behind when none of what the warning is about is here', () => {
    const wrong: object[] = [];
    for (const { found, rows } of records) {
      for (const f of found) {
        const both = (f as unknown as { trigger?: string }).trigger === 'refused_then_vomited';
        const sign = both ? 'meal' : (f as unknown as { symptomType?: string }).symptomType ?? (f.type === 'incident_red_flag' ? 'vomit' : 'meal');
        if (short([f], rows.filter((x) => x.eventType !== sign)).length !== 1) wrong.push(f);
      }
    }
    expect(wrong).toEqual([]);
  });
});

it.each([['cat', 1], ['dog', 2]] as const)('a day nobody rated never lets a %s\'s earlier refusals pass for the ones of today', (species, low) => {
  const eat = (d: number, h: number, rating: string) => row(`m${d}-${h}`, 'meal', ago(d, h), { foodType: 'meal', foodItemId: `f${d % 5}`, foodLabel: 'Kibble', intakeRating: rating });
  const today = ago(0, 1);
  const rows = [
    ...Array.from({ length: 10 }, (_, i) => [eat(i + low + 2, 2, 'all'), eat(i + low + 2, 5, 'all')]).flat(),
    ...Array.from({ length: low }, (_, i) => [eat(i + 1, 2, 'refused'), eat(i + 1, 5, 'refused')]).flat(),
    row('now', 'meal', today, { foodType: 'meal', foodItemId: 'f0', foodLabel: 'Kibble', intakeRating: 'refused' }),
  ];
  const card = detectIntakeDeclineRelative({ species, nowMs: NOW, freeFedSpans: [], meals: rows.map((x) => ({ ms: Date.parse(x.occurredAt), foodItemId: x.foodItemId, foodLabel: 'Kibble', foodType: 'meal', primaryProtein: null, intakeRating: x.intakeRating })) });
  const f = card.status === 'watch' ? card.flags.find((x) => x.trigger === 'consecutive_low') : undefined;
  expect(f).toBeDefined();
  const finding = { ...f, type: 'intake_decline', priorityClass: 'safety' };
  expect(short([finding], rows)).toEqual([]);
  expect(short([finding], rows.slice(0, -1))[0]).toMatchObject({ unsure: true });
});

describe('today’s meals all on another phone, over a day nobody rated', () => {
  const eat = (id: string, when: Date, rating: string, food = 'f1') => row(id, 'meal', when, { foodType: 'meal', foodItemId: food, foodLabel: 'Kibble', intakeRating: rating });
  const before = Array.from({ length: 11 }, (_, i) => [eat(`a${i}`, ago(i + 3, 2), 'all'), eat(`b${i}`, ago(i + 3, 5), 'all')]).flat();
  const cardOf = (rows: PopulationRow[], freeFedSpans: FreeFedIntakeSpan[] = []) => {
    const said = detectIntakeDeclineRelative({ species: 'cat', nowMs: NOW, freeFedSpans, meals: rows.map((x) => ({ ms: Date.parse(x.occurredAt), foodItemId: x.foodItemId, foodLabel: 'Kibble', foodType: 'meal', primaryProtein: null, intakeRating: x.intakeRating })) });
    const f = said.status === 'watch' ? said.flags.find((x) => x.trigger === 'consecutive_low') : undefined;
    expect(f).toBeDefined();
    return { ...f, type: 'intake_decline', priorityClass: 'safety' };
  };
  it('two of them, averaging what yesterday did', () => {
    const here = [...before, eat('y1', ago(1, 2), 'picked'), eat('y2', ago(1, 5), 'some')];
    const f = cardOf([...here, eat('t1', ago(0, 1), 'most'), eat('t2', ago(0, 0.5), 'refused')]);
    expect(f).toMatchObject({ recentScore: 1.5 });
    expect(short([f], here)[0]).toMatchObject({ unsure: true });
  });
  it('five of them, however many it takes to average the same', () => {
    const day = (id: string, d: number) => ['refused', 'refused', 'refused', 'picked', 'most'].map((rating, i) => eat(`${id}${i}`, ago(d, 0.5 + i / 2), rating));
    const here = [...before, ...day('y', 1)];
    const f = cardOf([...here, ...day('t', 0)]);
    expect(f).toMatchObject({ recentScore: 0.8 });
    expect(short([f], here)[0]).toMatchObject({ unsure: true });
  });
  it('a rating of a bowl left out, or of a food with no type, is no poor meal of a refusal that goes on', () => {
    const spans: FreeFedIntakeSpan[] = [{ foodItemId: 'bowl', fromMs: NOW - 90 * DAY, untilMs: NOW + DAY }];
    const floor = { type: 'intake_decline', priorityClass: 'safety', trigger: 'sustained_refusal', species: 'cat', daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 4, sustainedRefusal: { meals: 4, refused: 4, picked: 0, days: 2, windowHours: 48, firstIso: ago(1, 5).toISOString(), endIso: new Date(NOW).toISOString() } };
    const two = [eat('y1', ago(1, 5), 'refused'), eat('y2', ago(1, 2), 'refused')];
    const bowls = [eat('b1', ago(0, 4), 'some', 'bowl'), eat('b2', ago(0, 3), 'some', 'bowl')];
    const held = (population: PopulationRow[]) => shortWarningsOf(signal([floor]), { population, freeFedSpans: spans }, NOW).length === 0;
    expect(held([...two, ...bowls])).toBe(false);
    expect(held([...two, ...bowls.map((x) => ({ ...x, foodItemId: 'f9', foodType: null }))])).toBe(false);
    expect(held([...two, eat('t1', ago(0, 4), 'refused'), eat('t2', ago(0, 3), 'refused')])).toBe(true);
    // A mix is a meal, though the food it starts with is the one left out.
    const mix = (id: string, when: Date) => ({ ...eat(id, when, 'refused', 'bowl'), bowl: { status: 'mix', compositionKey: 'bowl|f1', components: [] } as unknown as AppBowl });
    expect(held([...two, mix('t1', ago(0, 4)), mix('t2', ago(0, 3))])).toBe(true);
  });
  it('with a bowl left out rated today, which is no watched meal', () => {
    const spans: FreeFedIntakeSpan[] = [{ foodItemId: 'bowl', fromMs: NOW - 90 * DAY, untilMs: NOW + DAY }];
    const here = [...before, eat('y1', ago(1, 2), 'some'), eat('y2', ago(1, 5), 'some'), eat('t0', ago(0, 1), 'all', 'bowl')];
    const f = cardOf([...here, eat('t1', ago(0, 0.5), 'some')], spans);
    expect(shortWarningsOf(signal([f]), { population: here, freeFedSpans: spans }, NOW)[0]).toMatchObject({ unsure: true });
  });
});

it('keeps the engine’s own windows (C-34)', () => {
  const engine = (file: string) => readFileSync(join(__dirname, '../supabase/functions/generate-signal', file), 'utf8');
  expect(EATING_DAYS).toBe(DEFAULT_CONFIG.intakeDecline.baselineWindowDays);
  expect(engine('detection.ts')).toContain(`const INCIDENT_RELOG_DEDUP_MS = ${RELOG_MS / 1000}_000`);
  expect(engine('index.ts')).toContain(`const LOOKBACK_DAYS = ${GAP_DAYS}\n`);
});

it('says it may not have them all, and never why, of a card its meals do not give', () => {
  expect(behindLine({ noun: 'meals', one: false, unsure: true }, true)).toBe('This phone may not have all the meals the warning above counts.');
});

it('one bad meal here the day before never stands in for the refusals of today', () => {
  const eat = (d: number, h: number, rating: string, food: string) => row(`m${d}-${h}`, 'meal', ago(d, h), { foodType: 'meal', foodItemId: food, foodLabel: food, intakeRating: rating });
  // NOW is 15:20 in UTC: two hours back is today, and thirteen still is.
  const rows = [
    ...Array.from({ length: 12 }, (_, i) => [eat(i + 2, 2, 'all', `f${i % 5}`), eat(i + 2, 9, 'all', `f${(i + 2) % 5}`)]).flat(),
    eat(1, 9, 'refused', 'f1'), eat(0, 20, 'all', 'f2'), eat(0, 7, 'refused', 'f3'),
  ];
  const found = detectIntakeDecline({
    pet: { species: 'cat', dietTrialActive: false } as DetectionInput['pet'], now: new Date(NOW).toISOString(), timezone: HERE, symptomEvents: [],
    mealEvents: rows.map((x) => ({ id: x.id, occurredAt: x.occurredAt, foodItemId: x.foodItemId, foodType: 'meal', foodLabel: x.foodItemId, primaryProtein: null, intakeRating: x.intakeRating })) as unknown as DetectionInput['mealEvents'],
  });
  expect(found.map((f) => f.trigger).sort()).toEqual(['consecutive_low', 'refused_normal_food']);
  for (const f of found) {
    expect(short([f], rows)).toEqual([]);
    expect(short([f], rows.slice(0, -1))).toHaveLength(1);
  }
});

it('sees a day of refusals that only another phone logged, however the days before went', () => {
  const missed: object[] = [];
  let asked = 0;
  for (let seed = 1; seed <= 6000; seed++) {
    const r = rng(seed);
    const cat = seed % 2 === 0;
    const lowDays = cat ? 1 : 2;
    const gap = r() < 0.6 ? lowDays + 1 : -1; // nobody rated the day before the low ones
    const rows: PopulationRow[] = [];
    for (let d = 0; d < 14; d++) {
      for (const h of [2, 5, 9].slice(0, 1 + Math.floor(r() * 3))) rows.push(row(`m${d}-${h}`, 'meal', ago(d, h), { foodType: 'meal', foodLabel: 'Kibble', foodItemId: `f${d % 5}`, intakeRating: d === gap ? null : d < lowDays + 1 ? (['refused', 'picked', 'some', 'most'] as const)[Math.floor(r() * (d === 0 ? 4 : 3))] : r() < 0.7 ? 'all' : 'most' }));
    }
    const found = detectIntakeDecline({
      pet: { species: cat ? 'cat' : 'dog', dietTrialActive: false } as DetectionInput['pet'], now: new Date(NOW).toISOString(), timezone: HERE, symptomEvents: [],
      mealEvents: rows.map((x) => ({ id: x.id, occurredAt: x.occurredAt, foodItemId: x.foodItemId, foodType: 'meal', foodLabel: 'Kibble', primaryProtein: null, intakeRating: x.intakeRating })) as unknown as DetectionInput['mealEvents'],
    }).filter((f) => f.trigger === 'consecutive_low');
    for (const f of found) {
      asked += 1;
      if (short([f], rows).length > 0) missed.push({ full: f });
      if (short([f], rows.filter((x) => Date.parse(x.occurredAt) < NOW - 15 * HOUR - 20 * 60_000)).length !== 1) missed.push({ gone: f });
    }
  }
  expect(asked).toBeGreaterThan(100);
  expect(missed).toEqual([]);
});

const cough = { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'cough', currentCount: 5, priorCount: 1, currentDays: 5, priorDays: 1, trigger: 'more_days', tier: 'firm', windowDays: 7 };
const coughs = (n: number) => Array.from({ length: n }, (_, i) => row(`c${i}`, 'cough', ago(i, 2)));

describe('what is short', () => {
  it('counts only the window the warning counted, and only up to its build', () => {
    expect(short([cough], coughs(5))).toEqual([]);
    expect(short([cough], coughs(4))).toHaveLength(1);
    expect(short([cough], [...coughs(4), row('old', 'cough', ago(9))])).toHaveLength(1);
    expect(short([cough], [...coughs(4), row('after', 'cough', new Date(NOW + 5 * HOUR))])).toHaveLength(1);
  });
  it('is per build: a warning kept from another build is read at its own', () => {
    const kept = signal([cough]);
    kept.findings[0].builtAt = ago(3).toISOString();
    expect(shortWarningsOf(kept, { population: coughs(5) }, NOW)).toHaveLength(1);
  });
  it('is read at the build it was carried from', () => {
    const five = Array.from({ length: 5 }, (_, i) => row(`c${i}`, 'cough', ago(5 + i, 2)));
    expect(short([{ ...cough, carriedFrom: ago(5).toISOString() }], five)).toEqual([]);
    expect(short([cough], five)).toHaveLength(1);
  });
  it('sees as many entries on fewer days', () => {
    expect(short([cough], Array.from({ length: 5 }, (_, i) => row(`c${i}`, 'cough', ago(4, i * 4))))).toHaveLength(1);
  });
  it('does not let one logged here since the build stand in for one it counted', () => {
    const since = { ...coughs(5)[4], createdAt: new Date(NOW + HOUR).toISOString() };
    expect(short([cough], [...coughs(4), since])).toHaveLength(1);
    expect(short([cough], [...coughs(4), { ...since, createdAt: new Date(NOW + 60_000).toISOString() }])).toEqual([]);
  });
  it('asks for one entry when a saved warning carries no count or no build time', () => {
    const bare = { ...cough, currentCount: undefined, currentDays: undefined };
    expect(shortWarningsOf(signal([bare], null), { population: [] }, NOW)).toHaveLength(1);
    expect(shortWarningsOf(signal([bare], null), { population: coughs(1) }, NOW)).toEqual([]);
  });
  it('finds a photo by its own time, whichever family it is of', () => {
    const at = ago(2).toISOString();
    const photo = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'stool', flags: ['blood'], mostRecentFlaggedIso: at, flaggedIncidentCount: 1, windowDays: 14 };
    expect(short([photo], [row('a', 'diarrhea', new Date(at), { hasPhoto: true })])).toEqual([]);
    expect(short([photo], [row('a', 'diarrhea', ago(1))])[0]).toMatchObject({ one: true });
  });
  it('counts photos as photos, and never says one is on its way', () => {
    const at = ago(2).toISOString();
    const two = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: at, flaggedIncidentCount: 2, windowDays: 14 };
    const rows = [row('a', 'vomit', new Date(at), { hasPhoto: true }), row('b', 'vomit', ago(4))];
    expect(short([two], rows)[0]).toMatchObject({ noun: 'photos', photos: true });
    expect(short([two], [rows[0], { ...rows[1], hasPhoto: true }])).toEqual([]);
  });
  it('finds both weigh-ins, a day either side', () => {
    const weight = { type: 'weight_loss', priorityClass: 'safety', tier: 'firm', latestDay: '2026-12-28', highBeforeDay: '2026-06-15' };
    const latest = row('w2', 'weight_check', ago(2));
    const high = row('w1', 'weight_check', new Date('2026-06-14T12:00:00Z'));
    expect(short([weight], [latest, high])).toEqual([]);
    expect(short([weight], [latest])).toHaveLength(1);
    expect(short([{ type: 'weight_loss', priorityClass: 'safety' }], [])).toHaveLength(1);
    const timed = { ...weight, latest: { kg: 3.6, occurredAt: latest.occurredAt }, highBefore: { kg: 4.4, occurredAt: high.occurredAt } };
    expect(short([timed], [latest, high])).toEqual([]);
    expect(short([timed], [row('near', 'weight_check', ago(3)), high])).toHaveLength(1);
  });
  it('needs the vomits and the refused meals of a card about both', () => {
    const both = { type: 'intake_decline', priorityClass: 'safety', trigger: 'refused_then_vomited', species: 'cat', daysBelowBaseline: 0, refusedFoodLabel: null, ratedMealsConsidered: 0, refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: ago(3).toISOString(), firstLocalDay: '2026-12-27', windowMinutes: 30 } };
    const refused = (id: string, d: Date) => row(id, 'meal', new Date(d.getTime() - 10 * 60_000), { foodType: 'meal', intakeRating: 'refused' });
    const all = [row('v1', 'vomit', ago(3)), row('v2', 'vomit', ago(1)), refused('m1', ago(3)), refused('m2', ago(1))];
    expect(short([both], all)).toEqual([]);
    expect(short([both], all.slice(0, 2))[0]).toMatchObject({ noun: 'meals' });
    expect(short([both], all.slice(2))[0]).toMatchObject({ noun: 'vomits' });
    expect(short([both], [])[0]).toMatchObject({ noun: 'entries' });
  });
  it('says nothing of a calm finding, an empty row or none', () => {
    expect(short([{ ...cough, type: 'reflection', priorityClass: 'insight' }], [])).toEqual([]);
    expect(short([], [])).toEqual([]);
    expect(shortWarningsOf(null, { population: [] }, NOW)).toEqual([]);
  });
  it('does not break on a sign this build has no name for', () => {
    expect(short([{ ...cough, symptomType: 'scratch' }], [])[0]).toMatchObject({ noun: 'entries' });
  });
});

describe('removed, or on its way', () => {
  let raw: InstanceType<typeof DatabaseSync>;
  beforeEach(async () => {
    raw = new DatabaseSync(':memory:');
    raw.exec(BASE_SCHEMA_SQL);
    await applyColumnUpgrades(async (sql: string) => {
      try {
        raw.exec(sql);
      } catch {
        /* another schema constant's table */
      }
    });
    mockGet.mockImplementation(async (sql: string, params: unknown[]) => raw.prepare(sql).get(...params) ?? null);
  });
  const put = (type: string, when: Date, more: { deleted?: Date; updated?: Date; pet?: string } = {}) =>
    raw.prepare(`INSERT INTO events (id, pet_id, event_type, occurred_at, source, created_at, updated_at, deleted_at, synced) VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, 1)`)
      .run(`x${Math.random()}`, more.pet ?? 'pet-1', type, when.toISOString(), when.toISOString(), (more.updated ?? more.deleted ?? when).toISOString().replace('Z', '+00:00'), more.deleted?.toISOString() ?? null);
  const w: ShortWarning = { noun: 'coughs', one: false, types: ['cough'], fromMs: NOW - 7 * DAY, builtMs: NOW };

  it('is on its way when nothing of that kind was removed or changed here', async () => {
    put('cough', ago(1));
    put('vomit', ago(1), { deleted: ago(0) });
    put('cough', ago(40), { deleted: ago(39) });
    put('cough', ago(1), { deleted: ago(0), pet: 'pet-2' });
    expect(await readArriving('pet-1', [w])).toEqual([true]);
  });
  it('is not once one inside the window was removed, whenever that was', async () => {
    put('cough', ago(3), { deleted: ago(2) });
    expect(await readArriving('pet-1', [w])).toEqual([false]);
  });
  it('is not once one was moved in time after the build', async () => {
    put('cough', ago(20), { updated: new Date(NOW + HOUR) });
    expect(await readArriving('pet-1', [w])).toEqual([false]);
  });
  it('is not for a photo, which can be taken off an entry and leave no trace', async () => {
    expect(await readArriving('pet-1', [{ ...w, photos: true }])).toEqual([false]);
  });
  it('is not when that could not be read', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGet.mockRejectedValue(new Error('disk I/O error'));
    expect(await readArriving('pet-1', [w])).toEqual([false]);
    warn.mockRestore();
  });
  it('claims an arrival only when told so', () => {
    expect(behindLine(w, true)).toBe("The warning above counts coughs that haven't reached this phone yet.");
    for (const one of [false, true]) expect(behindLine({ noun: 'coughs', one }, false)).toMatch(/^The .*removed or changed, or /);
  });
});

describe('an absence, while the page is behind', () => {
  it.each([
    ['no cough logged', 'no cough on this phone'],
    ['nothing logged yet today, 5 days with nothing logged', 'nothing on this phone yet today, 5 days with nothing on this phone'],
    ['nothing else logged yet today', 'nothing else on this phone yet today'],
    ['no coughs or sneezes logged in 12 days, 3 doses logged', 'no coughs or sneezes on this phone in 12 days, 3 doses logged'],
    ['No vomit logged in this date range', 'No vomit on this phone in this date range'],
    ['none logged in the 3 days', 'none on this phone in the 3 days'],
    ['not weighed', 'no weigh-in on this phone'],
    ['no Apoquel 5.4 mg dose logged', 'no Apoquel 5.4 mg dose on this phone'],
    [timingNoneTimeableLine('Nyx', 6), timingNoneTimeableLine('Nyx', 6).replace('no meal logged', 'no meal on this phone')],
    ['28 logged', '28 logged'],
    ['1 dose not given in full, 2 doses logged', '1 dose not given in full, 2 doses logged'],
  ])('%s', (said, here) => {
    expect(hereWords({ behind: true }, said)).toBe(here);
    expect(hereWords({}, said)).toBe(said);
  });
  it('a medicine whose name holds a comma or a full stop', () => {
    for (const courseName of ['Pred, chewable', 'Vit. B12', 'Apoquel 5.4 mg', 'Prednisolone']) {
      const view = { behind: true as const, found: { courseName } as FoundEntries };
      expect(hereWords(view, `No ${courseName} dose logged in this date range`)).toBe(`No ${courseName} dose on this phone in this date range`);
      expect(hereWords(view, `no ${courseName} dose logged, 5 days with nothing logged`)).toBe(`no ${courseName} dose on this phone, 5 days with nothing on this phone`);
    }
  });
});
