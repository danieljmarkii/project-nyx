// CUL-3615: a warning with one damaged number opens its own screen, says what it can, and prints no
// number nobody checked. Drives the real loader over every number of every warning that has a screen.
const mockGetAllAsync = jest.fn(async (..._a: unknown[]): Promise<unknown[]> => []);
jest.mock('./db', () => ({ getDb: () => ({ getAllAsync: (...a: unknown[]) => mockGetAllAsync(...a) }) }));
jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
const mockRow = jest.fn();
jest.mock('./signal', () => ({
  ...jest.requireActual('./signal'),
  readSignalCacheOrLast: async () => ({ row: mockRow(), lastWord: true, fromLast: false }),
}));
jest.mock('./dietTrialFacts', () => ({
  loadTrialPredicateFacts: jest.fn(async () => null),
  loadDietTrialFacts: jest.fn(async () => ({ trial: null, nowMs: Date.now(), petName: 'Nyx', species: 'cat', petObjectPronoun: 'her', otherPetNames: [] })),
  readIntakeDecline: jest.fn(async () => []),
}));

import { createElement } from 'react';
import { render } from '@testing-library/react-native';
import { ExpandedReceipts } from '../components/home/InsightCard';
import { usePetStore } from '../store/petStore';
import { findingIdentity } from './findingIdentity';
import type { SignalFinding } from './signal';
import { chronicityComparePhoneScriptFact } from './signalCopy';
import { readEntries } from './signalEntry';
import { loadSignalScreen, NUMBERS_LOST_LINE, type SignalScreenModel } from './signalScreen';
import { signalTitle } from './signalTitle';
import { toLocalDayKey } from './utils';
import { factsLessLost, saysLost, sentencesLessLost, WARNING_NUMBERS, withLostMarked, type ScreenWarning } from './warningNumbers';

const now = Date.now();
const at = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
const SIGN = { priorityClass: 'safety', symptomType: 'vomit' } as const;
const WORSE = { type: 'symptom_worsening', ...SIGN, currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 1, windowDays: 7 } as const;
const BURDEN = { type: 'symptom_burden', ...SIGN, count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: true, windowDays: 7 } as const;
const INTAKE = { type: 'intake_decline', priorityClass: 'safety', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: 'Duck', ratedMealsConsidered: 9 } as const;
const COMPARE = { halfDays: 28, recentCount: 9, priorCount: 4, recentLoggingDays: 27, priorLoggingDays: 26, comparable: true };

const WARNINGS: Record<string, ScreenWarning> = {
  weeks: { type: 'symptom_chronicity', ...SIGN, episodeCount: 13, spanDays: 50, activeWeeks: 6, episodeWeeks: 7, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: at(50), tier: 'firm', windowDays: 56, compare: COMPARE },
  'worse, firm': { ...WORSE, trigger: 'more_episodes', tier: 'firm' },
  'worse, standard': { ...WORSE, trigger: 'more_episodes', tier: 'standard' },
  'worse in days': { ...WORSE, trigger: 'more_days', tier: 'soft' },
  'a run, today': { ...BURDEN, tier: 'today' },
  'a count, soon': { ...BURDEN, tier: 'soon' },
  photo: { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: at(1), flaggedIncidentCount: 2, windowDays: 14 },
  'eating less': { ...INTAKE, trigger: 'consecutive_low', refusedThenVomited: { episodeCount: 3, dayCount: 2, firstIso: at(5), firstLocalDay: '2026-09-01', windowMinutes: 30 } },
  'every meal refused': { ...INTAKE, trigger: 'consecutive_low', allRefused: true },
  'usual food refused': { ...INTAKE, daysBelowBaseline: 0, trigger: 'refused_normal_food' },
  'vomited after refusing': { ...INTAKE, daysBelowBaseline: 0, ratedMealsConsidered: 0, trigger: 'refused_then_vomited', refusedThenVomited: { episodeCount: 3, dayCount: 2, firstIso: at(5), firstLocalDay: '2026-09-01', windowMinutes: 30 } },
  'refusing for days': { ...INTAKE, trigger: 'sustained_refusal', sustainedRefusal: { meals: 6, refused: 4, picked: 1, some: 1, days: 3, windowHours: 72, refusedRun: 2, firstIso: at(3) } },
};

type Tree = { [k: string]: unknown };
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Every field the test holds a value for, by the kind of leaf asked about. */
const pathsOf = (o: Tree, leaf: 'number' | 'function', p: string[] = []): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === leaf ? [[...p, k].join('.')] : isTree(v) ? pathsOf(v, leaf, [...p, k]) : []));
const put = (o: Tree, [k, ...rest]: string[], v: unknown): Tree => ({ ...o, [k]: rest.length ? put(o[k] as Tree, rest, v) : v });
const valueAt = (f: ScreenWarning, path: string) => path.split('.').reduce<unknown>((o, k) => (o as Tree)[k], f) as number;
const damaged = (f: ScreenWarning, path: string, v: unknown) => put(f as unknown as Tree, path.split('.'), v) as unknown as ScreenWarning;

const BAD: readonly (readonly [string, unknown])[] = [
  ['missing', undefined], ['null', null], ['text', 'qq'], ['a number as text', '30'], ['an object', {}], ['a list', []], ['negative', -5], ['zero', 0], ['a fraction', 2.5], ['huge', 4_000_000], ['past any date', 1e18],
];
const BROKEN = /undefined|null|NaN|object|Infinity|-\d|\d\.5|e\+|\d{5}|qq/;
const ASK = 'A sentence with its ask.';

const DAYS = [0, 1, 2, 3, 4, 5, 9, 12, 16, 20, 25, 30, 33, 40, 44, 49];
/** What the phone holds: enough to restate the count, or nothing; and a drug that can hide the sign. */
function phoneHolds(days: readonly number[], drugStartedDaysAgo: number | null, drugEndedDaysAgo: number | null = null) {
  const day = (daysAgo: number) => toLocalDayKey(new Date(now - daysAgo * 86_400_000));
  mockGetAllAsync.mockImplementation(async (q: unknown) => {
    const sql = String(q);
    if (/FROM medications/.test(sql)) return drugStartedDaysAgo === null ? [] : [{ drug_name: 'Cerenia', started_at: day(drugStartedDaysAgo), ended_at: drugEndedDaysAgo === null ? null : day(drugEndedDaysAgo), status: drugEndedDaysAgo === null ? 'active' : 'completed', generic_name: null, brand_name: null }];
    if (/attachments|verdicts|administrations|looks|visit|appointment/.test(sql)) return [];
    return /FROM events/.test(sql) ? days.map((d) => ({ id: `e${d}`, occurred_at: at(d), occurred_at_confidence: null, event_type: 'vomit' })) : [];
  });
}

async function open(finding: ScreenWarning, engineFlags: string[] | null): Promise<SignalScreenModel> {
  const read = readEntries([{ rank: 0, text: ASK, finding }], now);
  expect(read.findings).toHaveLength(1); // the card is never dropped on the way in
  mockRow.mockReturnValue({ findings: read.findings, findingsUnreadable: read.unreadable, engineFlags, generatedAt: new Date(now).toISOString(), isBuilding: false });
  const load = await loadSignalScreen('pet-1', findingIdentity(read.findings[0].finding), now);
  if (load.status !== 'ready') throw new Error(load.status);
  return load.model;
}

const textOf = (node: unknown): string[] =>
  typeof node === 'string' ? [node] : Array.isArray(node) ? node.flatMap(textOf) : isTree(node) ? textOf(node.children) : [];
/** The facts to read to a clinic and the halves box above them, as the screen draws them. */
function script(m: SignalScreenModel): string[] {
  const view = render(createElement(ExpandedReceipts, { finding: m.scriptFinding, petName: 'Nyx', trialRunning: false, withholdFallingVomit: m.withholdFallingVomit, masking: m.scriptMasking, counting: m.scriptCounting }));
  const said = textOf(view.toJSON());
  view.unmount();
  // A fact is drawn as its label, a colon and its value: one line here.
  return said.flatMap((t, i) => (said[i + 1] === ': ' ? [`${t}: ${said[i + 2]}`] : t === ': ' || said[i - 1] === ': ' ? [] : [t]));
}

const EN10 = ['engines_v3_en10'];
const HOLDINGS: readonly (readonly [readonly number[], number | null, string[] | null])[] = [
  [[], null, null], [[], 3, EN10], [DAYS, null, null], [DAYS, null, EN10], [DAYS, 60, EN10], [DAYS, 3, EN10],
];

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  usePetStore.setState({ pets: [{ id: 'pet-1', name: 'Nyx', species: 'cat', sex: 'female' }] as never });
});
afterEach(() => jest.restoreAllMocks());

// The table is typed from the findings, so a new number needs a reader; this is why it is also driven.
it('every number a warning can carry is in the fixtures below', () => {
  for (const type of Object.keys(WARNING_NUMBERS) as ScreenWarning['type'][]) {
    const held = new Set(Object.values(WARNINGS).filter((f) => f.type === type).flatMap((f) => pathsOf(f as unknown as Tree, 'number')));
    expect([type, [...held].sort()]).toEqual([type, pathsOf(WARNING_NUMBERS[type] as unknown as Tree, 'function').sort()]);
  }
});

const CASES = Object.entries(WARNINGS).flatMap(([name, f]) => pathsOf(f as unknown as Tree, 'number').map((path) => [name, path] as const));

it.each(CASES)('%s, %s damaged: the screen opens, keeps its ask and prints no damaged number', async (name, path) => {
  for (const [days, drug, flags] of HOLDINGS) {
    phoneHolds(days, drug);
    const whole = script(await open(WARNINGS[name], flags));
    // Lines the number has no part in: the same when it is one more. The halves, and an
    // intake card's own facts, are read all together or not at all: what they keep has its own tests below.
    const more = script(await open(damaged(WARNINGS[name], path, valueAt(WARNINGS[name], path) + (path === 'windowDays' ? 7 : 1)), flags));
    const apart = path.includes('.') || days.length > 0 || flags !== null ? [] : whole.filter((r) => more.includes(r));
    for (const [what, v] of BAD) {
      const where = JSON.stringify({ name, path, what, days: days.length, drug, flags });
      const m = await open(damaged(WARNINGS[name], path, v), flags).catch((e: Error) => { throw new Error(`${where}: ${e.message}`); });
      const rows = script(m);
      const said = [m.title, m.sentence, m.weekLine, m.countedAt, ...m.why, ...rows].filter((s): s is string => s != null);
      expect([where, said.filter((s) => BROKEN.test(s))]).toEqual([where, []]);
      // Its ask: the server's sentence, or the same claim restated from the phone's own record.
      expect([where, m.composed !== null || /vet/.test(m.sentence) || m.sentence.startsWith(ASK)]).toEqual([where, true]);
      expect([where, m.safety, m.title.length > 0, rows.length > 1]).toEqual([where, true, true, true]);
      // Only what needed the number goes: every line still there is one the whole warning says, or part of
      // one, or the words it has for not knowing. (A none that can be read is a number like any other.)
      const lost = saysLost(m.scriptFinding, 'NaN');
      if (!lost) continue;
      const partOf = (r: string) => whole.some((w) => w === r || (w.split(': ')[0] === r.split(': ')[0] && w.split(': ')[1]?.includes(r.split(': ')[1])));
      if (days.length === 0) expect([where, rows.filter((r) => !partOf(r) && !/what you usually log|no meal eaten well|across 7 weeks|^(Also mention|What was logged): vomited soon after/.test(r))]).toEqual([where, []]);
      // The week before goes with the count it is compared with: alone, it would read as the calmer one.
      const comparedLost = path === (name === 'worse in days' ? 'currentDays' : 'currentCount');
      if (comparedLost && !m.composed) expect([where, rows.some((r) => r.startsWith('Week before'))]).toEqual([where, false]);
      expect([where, apart.filter((r) => !rows.includes(r) && !(comparedLost && r.startsWith('Week before')))]).toEqual([where, []]);
    }
  }
}, 60_000);

describe('a window that cannot be read', () => {
  it.each(BAD)('weeks, half %s: the halves and their row go, and nothing else', async (_what, v) => {
    phoneHolds([], null);
    const whole = script(await open(WARNINGS.weeks, null));
    expect(whole).toContain('Recent 4 weeks');
    for (const flags of [null, EN10]) {
      const m = await open(damaged(WARNINGS.weeks, 'compare.halfDays', v), flags);
      const rows = script(m);
      expect(rows.join()).not.toMatch(/Recent 4 weeks/);
      expect(rows).toEqual(expect.arrayContaining(['How often: 13 episodes across 7 of 8 weeks', 'Most recent: yesterday']));
      expect(m.sentence).toBe(ASK);
      expect(m.title).toBe('Vomiting in 7 of the last 8 weeks');
    }
  });

  it.each(BAD)('weeks, window %s: the phone’s count never replaces the engine’s sentence', async (_what, v) => {
    phoneHolds(DAYS, null);
    expect((await open(WARNINGS.weeks, null)).composed).not.toBeNull(); // whole, it does
    const m = await open(damaged(WARNINGS.weeks, 'windowDays', v), null);
    expect([m.composed, m.sentence, m.title]).toEqual([null, ASK, 'Vomiting']);
    expect(m.weekly?.weeks.length).toBeGreaterThan(1);
  });

  it.each(BAD)('worse, window %s: the week before is not compared where a drug could hide the sign', async (_what, v) => {
    phoneHolds([], null);
    const f = damaged(WARNINGS['worse, firm'], 'windowDays', v);
    expect(script(await open(f, null))).toContain('Week before: 2 episodes'); // no such rule on this row: its count was read
    const rows = script(await open(f, EN10));
    expect(rows.join()).not.toMatch(/Week before/);
    expect(rows).toContain('This week: 5 episodes on 4 days');
  });
});

it('an earlier week whose count was lost is never stated from the phone’s bars', async () => {
  phoneHolds(DAYS, null);
  expect((await open(WARNINGS['worse, firm'], null)).sentence).toMatch(/in the 7 before/);
  for (const [, v] of BAD.filter(([w]) => w !== 'zero')) {
    const m = await open(damaged(WARNINGS['worse, firm'], 'priorCount', v), null);
    expect(m.sentence).not.toMatch(/before/);
    expect(m.sentence).toMatch(/worth booking a vet visit soon/);
    expect(script(m).join()).not.toMatch(/The 7 before/);
  }
});

describe('what a lost number leaves standing', () => {
  const value = (rows: string[], label: string) => rows.find((r) => r.startsWith(`${label}: `))?.slice(label.length + 2) ?? null;

  it('worse, its days lost: the week it compares stays beside the week before', async () => {
    phoneHolds([], 3);
    const m = await open(damaged(WARNINGS['worse, firm'], 'currentDays', null), null);
    expect([value(script(m), 'This week'), value(script(m), 'Week before')]).toEqual(['5 episodes', '2 episodes']);
    expect(m.why[0]).toBe(`${NUMBERS_LOST_LINE} Symptoms on most days is a pattern worth a vet visit soon — a read of your logs, not a diagnosis.`);
  });

  it('worse, its days lost: the phone’s count speaks where it cannot be the lower one', async () => {
    const f = damaged(WARNINGS['worse, firm'], 'currentDays', null);
    phoneHolds(DAYS, null);
    expect((await open(f, null)).title).toBe('Vomiting on 6 of the last 7 days');
    // Five episodes can be five days; six on two days may be fewer.
    phoneHolds([0, 0.2, 0.4, 1, 1.2, 1.4], null);
    expect((await open(f, null)).composed).toBeNull();
  });

  it('weeks, its last episode lost: only an episode as fresh as any speaks', async () => {
    const f = damaged(WARNINGS.weeks, 'daysSinceLastEpisode', null);
    phoneHolds(DAYS, null);
    expect((await open(f, null)).composed).not.toBeNull();
    phoneHolds(DAYS.map((d) => d + 2), null);
    expect((await open(f, null)).composed).toBeNull();
  });

  it('weeks, the later week count saved as null: the older one speaks, as it always has', async () => {
    phoneHolds([], null);
    const m = await open(damaged(WARNINGS.weeks, 'episodeWeeks', null), null);
    expect([m.title, value(script(m), 'How often')]).toEqual(['Vomiting in 6 of the last 8 weeks', '13 episodes across 6 of 8 weeks']);
  });

  it('worse, its window lost beside an old course: the script says the rise its sentence does', async () => {
    phoneHolds(DAYS, 90, 80);
    const m = await open(damaged(WARNINGS['worse, firm'], 'windowDays', null), EN10);
    expect(m.sentence).toMatch(/and 2 episodes in the 7 before/);
    expect(value(script(m), 'The 7 before')).toBe('2 episodes');
  });

  it('weeks, its week count lost: the phone’s speaks only where every week is filled', async () => {
    const f = damaged(WARNINGS.weeks, 'episodeWeeks', 0);
    phoneHolds(DAYS, null);
    const m = await open(f, null);
    expect([m.title, value(script(m), 'How often')]).toEqual(['Vomiting in 8 of the last 8 weeks', '16 episodes across 8 of 8 weeks']);
    phoneHolds(Array.from({ length: 16 }, (_, i) => i), null);
    expect((await open(f, null)).composed).toBeNull();
  });

  const DOG = { ...WARNINGS['eating less'], species: 'dog' } as ScreenWarning;
  it.each(BAD)('eating less, how often she vomited after refusing %s: that she did is still said, with its ask', async (_what, v) => {
    phoneHolds([], null);
    const m = await open(damaged(DOG, 'refusedThenVomited.episodeCount', v), null);
    expect(m.why[0]).toMatch(new RegExp(`^${NUMBERS_LOST_LINE}.*Nyx vomited soon after turning down a meal, on 2 days since Sep 1\\. That's worth mentioning to your vet\\.$`));
    expect(value(script(m), 'Also mention')).toBe('vomited soon after turning down a meal, on 2 days since Sep 1');
  });

  it('eating less, only its half hour lost: how often still counts', async () => {
    phoneHolds([], null);
    const m = await open(damaged(DOG, 'refusedThenVomited.windowMinutes', 1e18), null);
    expect(value(script(m), 'Also mention')).toBe('vomited soon after turning down a meal 3 times, on 2 days since Sep 1');
  });

  it('eating less, for how long lost: the vomiting after a refusal keeps its own words', async () => {
    phoneHolds([], null);
    const m = await open(damaged(DOG, 'daysBelowBaseline', null), null);
    expect(m.why[0]).toMatch(/3 times, on 2 days since September 1\. That's worth mentioning to your vet\.$/);
  });

  it.each(['windowHours', 'days', 'picked', 'some'])('refusing every meal, %s lost: the claim is not softened', async (field) => {
    phoneHolds([], null);
    const every = damaged(damaged(WARNINGS['refusing for days'], 'sustainedRefusal.refused', 6), 'sustainedRefusal.picked', 0);
    const m = await open(damaged(every, `sustainedRefusal.${field}`, 1e18), null);
    expect(m.title).toBe('Refused every meal you rated');
    expect(value(script(m), 'Concern')).toBe('refused every meal you rated');
    expect(m.why[0]).toMatch(/Nyx refused every meal you rated\..*vet/);
  });

  it('vomited after refusing, its half hour lost: the rest of the fact stays on its own card', async () => {
    phoneHolds([], null);
    const m = await open(damaged(WARNINGS['vomited after refusing'], 'refusedThenVomited.windowMinutes', null), null);
    const left = 'vomited soon after turning down a meal 3 times, on 2 days since Sep 1';
    expect(m.why[0].startsWith(`${NUMBERS_LOST_LINE} Nyx ${left}. That's worth mentioning to your vet.`)).toBe(true);
    expect(m.why[0].match(/turning down/g)).toHaveLength(1);
    expect(value(script(m), 'What was logged')).toBe(left);
  });

  it('eating less, one side of its comparison lost: the other is still said', async () => {
    phoneHolds([], null);
    expect((await open(damaged(DOG, 'daysBelowBaseline', null), null)).why[0]).toContain('Nyx has eaten less than usual, compared with 9 recent meals.');
    expect((await open(damaged(DOG, 'ratedMealsConsidered', null), null)).why[0]).toContain('Nyx has eaten less than usual for 3 days.');
    expect((await open(damaged(WARNINGS['every meal refused'], 'daysBelowBaseline', null), null)).why[0]).toContain('Nyx refused every meal you rated, compared with 9 recent meals.');
  });

  it('refusing for days: a lost run of refusals takes no other words, a lost count says so', async () => {
    phoneHolds([], null);
    const why = async (f: ScreenWarning) => (await open(f, null)).why[0];
    const every = damaged(damaged(WARNINGS['refusing for days'], 'sustainedRefusal.refused', 6), 'sustainedRefusal.picked', 0);
    expect(await why(damaged(every, 'sustainedRefusal.refusedRun', 'qq'))).toBe(await why(every));
    expect(await why(damaged(every, 'sustainedRefusal.meals', null))).toMatch(new RegExp(`^${NUMBERS_LOST_LINE}.*vet`));
  });

  it('a pet’s name with a full stop in it is not an ending', () => {
    const lost = withLostMarked(damaged(WARNINGS.weeks, 'episodeCount', null));
    expect(sentencesLessLost(lost, 'We’ve logged NaN episodes for Mr. Whiskers. Mr. Whiskers may need a visit.', 'Mr. Whiskers')).toBe('Mr. Whiskers may need a visit.');
  });

  it.each(['N', 'a', 'Mr. Whiskers'])('a pet called %s: no lost number is printed', (name) => {
    const lost = withLostMarked(damaged(WARNINGS.weeks, 'episodeCount', null));
    expect(sentencesLessLost(lost, `We've logged NaN episodes for ${name}. Worth a visit for ${name}.`, name)).toBe(`Worth a visit for ${name}.`);
  });

  it('two counts side by side go together, never cut off part way', () => {
    const lost = withLostMarked(damaged(WARNINGS.weeks, 'compare.priorLoggingDays', null)) as Extract<ScreenWarning, { type: 'symptom_chronicity' }>;
    expect(factsLessLost(lost, [chronicityComparePhoneScriptFact(lost.compare!)])).toEqual([]);
  });

  it('a row with nothing left to say goes', () => {
    const lost = withLostMarked(damaged(WARNINGS.photo, 'flaggedIncidentCount', null));
    expect(factsLessLost(lost, [{ label: 'From', value: 'NaN logged photos' }, { label: 'Sign', value: 'vomiting' }])).toEqual([{ label: 'Sign', value: 'vomiting' }]);
  });
});

describe('withLostMarked', () => {
  it.each(Object.entries(WARNINGS))('%s, whole: the same object', (_name, f) => expect(withLostMarked(f)).toBe(f));

  it('a number an older save never had is not lost', () => {
    const { episodeWeeks: _w, compare: _c, ...older } = WARNINGS.weeks as Extract<ScreenWarning, { type: 'symptom_chronicity' }>;
    expect(withLostMarked(older as ScreenWarning)).toBe(older);
    expect(signalTitle(older as ScreenWarning, null)).toBe('Vomiting in 6 of the last 8 weeks');
  });

  it('a card that is no warning is left to its own readers', () => {
    const calm = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 'x' } as unknown as SignalFinding;
    expect(withLostMarked(calm)).toBe(calm);
  });

  it('a pet called NaN keeps every line', () => {
    expect(saysLost(WARNINGS.weeks, 'NaN has vomited')).toBe(false);
    expect(saysLost(withLostMarked(damaged(WARNINGS.weeks, 'compare.priorCount', null)), 'the 4 before: NaN')).toBe(true);
  });
});
