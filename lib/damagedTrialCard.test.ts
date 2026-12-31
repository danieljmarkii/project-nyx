// CUL-3599: a saved trial card with a damaged number keeps its place, says no number nobody checked,
// and costs nothing beside it. A fall is never let through beside a mask for want of a number.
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

import type { MaskCourse } from './maskingSpans';
import { findingMaskVerdict, maskSignalRows, riseKeptSentence, screenMaskingOf, unreadableMasking, type MaskingRecord } from './screenMasking';
import type { CachedFinding, TrialResponseFinding } from './signal';
import { evidenceText } from './signalCopy';
import { readEntries } from './signalEntry';
import { signalHomeLine, trialSoFarClause } from './signalHomeLine';
import { loadSignalScreen, setAsideLines } from './signalScreen';
import { signalTitle } from './signalTitle';
import { usePetStore } from '../store/petStore';
import { toLocalDayKey } from './utils';

const TODAY = '2026-09-30';
const course = (startedOn: string, endedOn: string | null = null): MaskCourse => ({ drugLabel: 'Cerenia', names: [], startedOn, endedOn, status: endedOn ? 'completed' : 'active' });
const ON_NOW = course('2026-07-20');
const LONG_AGO = course('2020-01-01', '2020-01-05');
const masked = (courses: MaskCourse[]) => screenMaskingOf({ sign: 'vomit', signWord: 'vomiting', courses, visitsOn: [], today: TODAY });

const trial = (over: Record<string, unknown> = {}): TrialResponseFinding =>
  ({
    type: 'trial_response', priorityClass: 'insight', trialDayNumber: 30, targetDurationDays: 56, trialLoggedDays: 28, baselineLoggedDays: 40, baselineWindowDays: 49,
    pooledTrialCount: 6, pooledBaselineCount: 0, rapid: { trial: 0, baseline: 0 }, long: { trial: 0, baseline: 0 }, rapidWindowMinutes: 30, longGapHours: 6,
    treatShare: { trial: null, baseline: null }, mealsPerDay: { trial: null, baseline: null }, comparisonDirection: 'more_during_trial', trialWindowDays: 30, ...over,
  }) as TrialResponseFinding;
const fall = (over: Record<string, unknown> = {}) => trial({ comparisonDirection: 'fewer_during_trial', pooledTrialCount: 1, pooledBaselineCount: 12, ...over });

const LOST = [undefined, null, 'x', '30', {}, [], true, NaN, Infinity, -5, 2.5, 1_000_000, 1e12, 1e18];
const NUMBERS = ['trialDayNumber', 'baselineWindowDays', 'pooledTrialCount', 'pooledBaselineCount'] as const;
const damage = NUMBERS.flatMap((field) => LOST.map((v) => [field, v] as const));
const BROKEN = /undefined|null|NaN|object|Infinity|-5|2\.5|1000000|1e\+?|\bx\b/;
const verdict = (f: CachedFinding['finding'], courses: MaskCourse[] = [ON_NOW]) => findingMaskVerdict(f, masked(courses), TODAY, TODAY).mode;

describe('one lost number', () => {
  it.each(damage)('%s is %p: the rise is kept, its words hold no lost number, and a fall is set aside', (field, v) => {
    const rise = trial({ [field]: v });
    for (const m of [null, masked([]), masked([ON_NOW]), masked([LONG_AGO]), unreadableMasking('vomit', 'vomiting')]) {
      expect(['show', 'rise_kept']).toContain(findingMaskVerdict(rise, m, TODAY, TODAY).mode);
    }
    expect(verdict(rise)).toBe('rise_kept');
    expect(verdict(fall({ [field]: v }))).toBe('set_aside');
    // No mask, nothing hidden: the fall is as it was.
    expect(findingMaskVerdict(fall({ [field]: v }), null, TODAY, TODAY).mode).toBe('show');

    const said = [riseKeptSentence(rise, 'vomiting'), trialSoFarClause(rise), signalTitle(rise, null), JSON.stringify(Object.values(signalHomeLine(rise, null) ?? {}).filter(Boolean)), evidenceText(rise, 'Nyx')];
    for (const words of said) expect(words).not.toMatch(BROKEN);
  });

  // Adversarial pass 1: the direction can be the damaged field too, and the counts can answer for it.
  it.each(LOST)('a direction that is %p, and a lost day: a rise or no answer keeps the count, a zero is set aside', (comparisonDirection) => {
    const lost = { comparisonDirection, trialDayNumber: null };
    expect(verdict(trial(lost))).toBe('rise_kept');
    // Adversarial pass 2: more or fewer, over windows of unlike length, is no answer. The count alone is said.
    for (const [pooledTrialCount, pooledBaselineCount] of [[9, 3], [4, 8]]) expect(verdict(trial({ ...lost, pooledTrialCount, pooledBaselineCount }))).toBe('rise_kept');
    expect(verdict(trial({ ...lost, pooledTrialCount: 0, pooledBaselineCount: 0 }))).toBe('set_aside');
    expect(signalHomeLine(trial(lost), null)?.count).toBe('6 episodes of vomiting in the trial');
  });

  it.each([[0, 12], [1, 12], [null, 12], [5, 5]])('saved as a rise over %p and %p: the pair never prints beside a span', (pooledTrialCount, pooledBaselineCount) => {
    const f = trial({ pooledTrialCount, pooledBaselineCount, ...(pooledTrialCount ? { trialDayNumber: null } : {}) });
    for (const m of [masked([ON_NOW]), unreadableMasking('vomit', 'vomiting')]) expect(findingMaskVerdict(f, m, TODAY, TODAY).mode).toBe('rise_kept');
    expect(verdict(f, [])).toBe('show');
  });

  it.each([
    ['6 over none, its earlier count lost', { pooledBaselineCount: null }, "6 episodes of vomiting in the trial's 30 days"],
    ['4 in 10 days over 8 in 49, its day lost', { pooledTrialCount: 4, pooledBaselineCount: 8, trialDayNumber: null }, '4 episodes of vomiting in the trial'],
    ['the same, its earlier weeks lost', { pooledTrialCount: 4, pooledBaselineCount: 8, trialDayNumber: 10, baselineWindowDays: null }, "4 episodes of vomiting in the trial's 10 days"],
    ['a fall in rate, 15 in 180 days over 12 in 49', { pooledTrialCount: 15, pooledBaselineCount: 12, trialDayNumber: 180, baselineWindowDays: null }, "15 episodes of vomiting in the trial's 180 days"],
    ['its count lost over none', { pooledTrialCount: null }, "Vomiting was logged in the trial's 30 days, but how many times couldn't be read"],
    ['its count lost over some', { pooledTrialCount: null, pooledBaselineCount: 8 }, "How many times vomiting was logged in the trial's 30 days couldn't be read"],
  ])('no direction saved, %s: the trial’s own count and no comparison', (_what, over, words) => {
    const f = trial({ comparisonDirection: null, ...over });
    expect(verdict(f)).toBe('rise_kept');
    expect(trialSoFarClause(f)).toBe(words);
    expect(signalHomeLine(f, null)?.count).toBe(words);
  });

  // The second look: a wrong number, not a lost one.
  it('a card saved as a fall, its count lost and its earlier count a wrong 0, is still a fall', () => {
    const f = fall({ pooledTrialCount: null, pooledBaselineCount: 0 });
    expect(verdict(f)).toBe('set_aside');
    expect(signalHomeLine(f, null)?.count).toBeNull();
  });

  it('a card saved as a fall with more in a longer trial stays set aside', () => {
    expect(verdict(fall({ pooledTrialCount: 9, pooledBaselineCount: 3, trialDayNumber: null }))).toBe('set_aside');
  });

  it('beside a running trial the title takes the phone’s own day', () => {
    const running = { startDay: '2026-09-01', identity: 'Rabbit trial', dayCounter: 30, targetDays: 56, foodLabel: null };
    for (const v of LOST) expect(signalTitle(trial({ trialDayNumber: v, targetDurationDays: v }), running)).toBe('Rabbit trial, day 30 of 56');
  });

  it('a lost target leaves the day, and a lost day leaves the trial', () => {
    expect(signalTitle(trial(), null)).toBe('Diet trial, day 30 of 56');
    for (const v of LOST) {
      expect(signalTitle(trial({ targetDurationDays: v }), null)).toBe('Diet trial, day 30');
      expect(signalTitle(trial({ trialDayNumber: v }), null)).toBe('Diet trial');
    }
  });
});

// Every card the engine could write, less any one or two of the fields it is judged by.
it('whatever one or two fields are lost, a rise is never dropped and a fall is never compared beside a span', () => {
  const FIELDS = ['comparisonDirection', ...NUMBERS];
  const losses = FIELDS.flatMap((a, i) => FIELDS.slice(i).map((b) => [a, b]));
  const masks = [masked([]), masked([ON_NOW]), masked([LONG_AGO]), unreadableMasking('vomit', 'vomiting')];
  let seen = 0;
  for (const day of [7, 30, 120, 300]) for (const t of [0, 1, 4, 9, 40]) for (const b of [0, 1, 8, 30]) {
    if (t / day === b / 49) continue;
    const rose = t / day > b / 49;
    const whole = { trialDayNumber: day, pooledTrialCount: t, pooledBaselineCount: b, comparisonDirection: rose ? 'more_during_trial' : 'fewer_during_trial' };
    for (const lost of losses) for (const v of [undefined, null, 'x', 1e12]) {
      const f = trial({ ...whole, ...Object.fromEntries(lost.map((k) => [k, v])) });
      if (lost.every((k) => k === 'comparisonDirection')) continue; // nothing the numbers need is lost
      const modes = masks.map((m) => findingMaskVerdict(f, m, TODAY, TODAY).mode);
      const at = JSON.stringify({ ...whole, lost, v, modes });
      if (rose) expect([at, modes.includes('set_aside'), signalHomeLine(f, null)?.count == null]).toEqual([at, false, false]);
      else expect([at, modes[1] === 'show', modes[3] === 'show']).toEqual([at, false, false]);
      seen += 1;
    }
  }
  expect(seen).toBeGreaterThan(3000);
});

describe('what the kept rise says', () => {
  const REST = "The weeks before the trial aren't compared here.";
  it.each([
    [{}, `6 episodes of vomiting in the trial's 30 days. ${REST}`],
    [{ trialDayNumber: null }, `6 episodes of vomiting in the trial. ${REST}`],
    [{ pooledTrialCount: 'x' }, `Vomiting was logged in the trial's 30 days, but how many times couldn't be read. ${REST}`],
    [{ pooledTrialCount: 'x', trialDayNumber: 1e12 }, `Vomiting was logged in the trial, but how many times couldn't be read. ${REST}`],
    // Nothing rises to none: the zero is the damaged number, and it is never said over a rise.
    [{ pooledTrialCount: 0 }, `How many times vomiting was logged in the trial's 30 days couldn't be read. ${REST}`],
  ])('%p', (over, words) => {
    expect(verdict(trial(over))).toBe('rise_kept');
    expect(riseKeptSentence(trial(over), 'vomiting')).toBe(words);
  });

  it('an earlier count that was read and is not none stays beside it', () => {
    expect(verdict(trial({ trialDayNumber: null, pooledBaselineCount: 2 }))).toBe('show');
  });

  it('Home always says a rise had vomiting, and half of a fall is not said', () => {
    expect(signalHomeLine(trial({ baselineWindowDays: null }), null)?.count).toBe("6 episodes of vomiting in the trial's 30 days");
    expect(signalHomeLine(trial({ pooledTrialCount: null }), null)?.count).toBe("Vomiting was logged in the trial's 30 days, but how many times couldn't be read");
    expect(signalHomeLine(fall({ pooledBaselineCount: null, pooledTrialCount: 0 }), null)?.count).toBeNull();
    expect(signalHomeLine(trial(), null)?.count).toBe('6 episodes of vomiting in the trial, 0 in the 49 days before, a longer stretch');
  });
});

describe('a calm card whose window was lost', () => {
  const reflection = (over: object) => ({ type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 1, priorCount: 5, direction: 'improving', windowDays: 7, ...over }) as CachedFinding['finding'];
  const stoodDown = (recencyDays: unknown) => ({ type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', recencyDays }) as CachedFinding['finding'];
  it.each(LOST)('%p: set aside beside a span, never thrown', (v) => {
    for (const f of [reflection({ windowDays: v }), reflection({ currentCount: v }), reflection({ priorCount: v }), stoodDown(v)]) {
      expect(verdict(f)).toBe('set_aside');
      expect(findingMaskVerdict(f, null, TODAY, TODAY).mode).toBe('show');
    }
  });

  it('the screen names the drug that covers today, or says it could not read the card', () => {
    const f = fall({ trialDayNumber: null });
    const lines = (courses: MaskCourse[]) => { const m = masked(courses); return setAsideLines(m, 'Nyx', f, findingMaskVerdict(f, m, TODAY, TODAY)); };
    expect(lines([ON_NOW]).slice(0, 2)).toEqual(['Cerenia from Jul 20 can hide vomiting.', "Part of this couldn't be read, so it is set aside for now."]);
    expect(lines([LONG_AGO])).toEqual(["Part of this couldn't be read, so it is set aside for now.", "If you're worried about Nyx, your vet is the best call."]);
  });
});

it('a stamp that is no day places the card from today', () => {
  expect(findingMaskVerdict(fall(), masked([ON_NOW]), TODAY, 'NaN-NaN-NaN').mode).toBe('set_aside');
});

describe('the list on the page before a visit', () => {
  const record: MaskingRecord = { courses: [ON_NOW], visitsOn: [] };
  const warning = { rank: 0, text: 'Itching for weeks.', finding: { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'itch', tier: 'standard', episodeCount: 9, activeWeeks: 5, windowDays: 56 } } as unknown as CachedFinding;
  it.each(damage)('%s is %p: the warning beside it stays, the rise stays, the fall does not come back', (field, v) => {
    const saved = [warning, { rank: 1, text: 'ROSE', finding: trial({ [field]: v }) }, { rank: 2, text: 'FELL', finding: fall({ [field]: v }) }];
    const read = readEntries(saved).findings;
    const texts = maskSignalRows(read, record, (f) => (f.type === 'trial_response' ? 'vomit' : null), () => 'vomiting', TODAY, TODAY).map((r) => r.text);
    expect(texts).toEqual(['Itching for weeks.', riseKeptSentence(trial({ [field]: v }), 'vomiting')]);
  });
});

describe('the rise’s own screen', () => {
  const nowMs = Date.now();
  const open = (finding: TrialResponseFinding, engineFlags: string[] | null) => {
    mockRow.mockReturnValue({ findings: [{ rank: 0, text: 'ROSE', finding }], engineFlags, generatedAt: new Date(nowMs).toISOString(), isBuilding: false });
    return loadSignalScreen('pet-1', 'trial_response', nowMs);
  };
  beforeEach(() => {
    usePetStore.setState({ pets: [{ id: 'pet-1', name: 'Nyx', species: 'cat', sex: 'female' }] as never });
    const started_at = toLocalDayKey(new Date(nowMs - 60 * 86_400_000));
    mockGetAllAsync.mockImplementation(async (sql: unknown) => (/FROM medications/.test(String(sql)) ? [{ drug_name: 'Cerenia', started_at, ended_at: null, status: 'active', generic_name: null, brand_name: null }] : []));
  });

  // CUL-3618: beside a pet not eating it is set aside, and it may be a rise, so it is never said to be fewer.
  it.each([
    ['nobody can tell', { trialLoggedDays: null, baselineLoggedDays: null, pooledTrialCount: 5, pooledBaselineCount: 10 }, 'set_aside'],
    ['a fall', { pooledTrialCount: 1, pooledBaselineCount: 12 }, 'withheld'],
    ['a rise', { pooledTrialCount: 6, pooledBaselineCount: 2 }, 'ready'],
  ])('its direction lost beside a decline, %s', async (_what, over, status) => {
    const decline = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 3, refusedFoodLabel: null, ratedMealsConsidered: 9 };
    const saved = [{ rank: 0, text: 'NOT EATING', finding: decline }, { rank: 1, text: 'PAIR', finding: trial({ comparisonDirection: null, ...over }) }];
    mockRow.mockReturnValue({ findings: saved, engineFlags: null, generatedAt: new Date(nowMs).toISOString(), isBuilding: false });
    const load = await loadSignalScreen('pet-1', 'trial_response', nowMs);
    expect(load.status).toBe(status);
    if (load.status === 'set_aside') expect(load.lines).toEqual(["Part of this couldn't be read, so it is set aside for now.", "If you're worried about Nyx, your vet is the best call."]);
  });

  it.each(damage)('%s is %p: it opens, masked or not', async (field, v) => {
    const finding = trial({ [field]: v, trialWindowDays: v });
    const plain = await open(finding, null);
    expect(plain.status).toBe('ready');
    if (plain.status === 'ready') expect(plain.model.title).not.toMatch(BROKEN);
    const beside = await open(finding, ['engines_v3_en10']);
    expect(beside.status).toBe('set_aside');
    if (beside.status === 'set_aside') expect(beside.lines).toContain(riseKeptSentence(finding, 'vomiting'));
  });
});
