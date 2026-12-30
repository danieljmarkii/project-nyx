// CUL-2982: a page built with no pet routes its declines through `visitDeclinesFor`, so no decline
// reaches the visit page without its floor or its below-floor ask. Only the leaf reads are replaced;
// the builder and `visitDeclinesFor` are the real ones.

jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('./db', () => ({ getDb: () => ({}) }));
jest.mock('./sync', () => ({}));
jest.mock('./getReadySignal', () => ({ readScreenSentences: jest.fn(async () => new Map()) }));
jest.mock('./screenMasking', () => ({ ...jest.requireActual('./screenMasking'), loadMaskingRecord: jest.fn(async () => null) }));
const mockPets: object[] = [];
jest.mock('../store/petStore', () => ({
  ...jest.requireActual('../store/petStore'),
  usePetStore: { getState: () => ({ pets: mockPets }) },
}));
jest.mock('./signal', () => ({ ...jest.requireActual('./signal'), readSignalCache: jest.fn(async () => null) }));
jest.mock('./dietTrialFacts', () => ({
  ...jest.requireActual('./dietTrialFacts'),
  loadDietTrialFacts: jest.fn(),
  loadTrialPredicateFacts: jest.fn(),
}));
jest.mock('./getReadyIntake', () => {
  const actual = jest.requireActual('./getReadyIntake');
  return { ...actual, readVisitIntakeDecline: jest.fn(), visitDeclinesFor: jest.fn(actual.visitDeclinesFor) };
});
jest.mock('./getReady', () => {
  const actual = jest.requireActual('./getReady');
  return { ...actual, buildWorthRaising: jest.fn(() => ({ rows: [], signalUnavailable: false, intakeUnavailable: false })) };
});

import { buildForAppointment } from './getReadyBuild';
import { buildWorthRaising } from './getReady';
import { loadDietTrialFacts, loadTrialPredicateFacts } from './dietTrialFacts';
import { readScreenSentences } from './getReadySignal';
import { cancelPendingSignalRegens, lastAnsweredSignal, readSignalCache } from './signal';
import { loadMaskingRecord } from './screenMasking';
import { supabase } from './supabase';
import { carryUnanswered } from './worthRaisingCarry';
import { readVisitIntakeDecline, visitDeclinesFor } from './getReadyIntake';
import type { Rundown } from './rundown';

// This proves the ROUTE only. With no pet, production reads no trial input and no pet declines, so
// the real `visitDeclinesFor(null, null, …)` is `[]` today; the floor and ask a no-pet page would give
// a decline are proven in `lib/getReadyIntake.test.ts` ("no pet (species unknown)").
describe('a page built with no pet (CUL-2982)', () => {
  it('routes its declines through visitDeclinesFor, with the species unknown, and states what that returns', async () => {
    const floored = [{ trigger: null, refusedFoodLabel: null, headline: 'x.', floor: { sentence: 'x. Call your vet today.', signalTail: ' Call your vet today.' } }];
    (visitDeclinesFor as jest.Mock).mockReturnValueOnce(floored);
    const loadId = { current: 1 };
    await buildForAppointment({ petName: '' } as unknown as Rundown, 'pet-gone', 1, loadId);

    // No pet: no pet read and no trial read ran, and the page's one decline route did.
    expect(loadDietTrialFacts).not.toHaveBeenCalled();
    expect(readVisitIntakeDecline).not.toHaveBeenCalled();
    expect(visitDeclinesFor).toHaveBeenCalledWith(null, null, null, '');
    const input = (buildWorthRaising as jest.Mock).mock.calls[0][0];
    expect(input.intakeDecline).toBe(floored);
    expect(input.intakeUnavailable).toBe(true);
  });
});

// CUL-3471: a saved set read only in part is never a quiet record on the page before a vet.
it.each([[true, true], [undefined, false]])('findingsUnreadable %s: the Signal is said to be unread %s', async (findingsUnreadable, said) => {
  (readSignalCache as jest.Mock).mockResolvedValueOnce({ findings: [], findingsUnreadable, generatedAt: null, engineFlags: null });
  const out = await buildForAppointment({ petName: '' } as unknown as Rundown, 'pet-gone', 1, { current: 1 });
  expect(out.signalUnavailable).toBe(said);
});

// CUL-3537: the real `lib/signal.ts` over a server that answers each read in turn.
describe('a damaged reply, beside the row every screen shares', () => {
  const HOUR = 3_600_000;
  const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
  const burden = { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: false, tier: 'soon', windowDays: 7 };
  const chronic = { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'itch', episodeCount: 14, spanDays: 40, activeWeeks: 5, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: ago(960), tier: 'standard', windowDays: 56 };
  const fall = { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 1, priorCount: 5, direction: 'improving', windowDays: 14 };
  const card = (text: string, finding: object, rank = 0) => ({ rank, text, finding });
  let replies: unknown[] = [];
  const reads = () => (supabase.from as jest.Mock).mock.calls.length;
  const row = (hours: number, findings: unknown) => ({ signal_text: null, is_building: false, findings, coverage: [], engine_flags: null, generated_at: ago(hours), expires_at: ago(-1) });
  const build = () => buildForAppointment({ petName: 'Mochi', tiles: [], pastMedications: [], facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] } } as unknown as Rundown, 'pet-1', 1, { current: 1 });
  const lines = (w: Awaited<ReturnType<typeof build>>) => w.rows.map((r) => [r.text, r.sourceLabel, r.fromBefore === true]);
  const { readSignalCache: realRead } = jest.requireActual('./signal');
  const homeReads = async (data: unknown) => { replies = [data]; await realRead('pet-1'); };
  const [FROM, EARLIER] = ['from the Signal', 'from the Signal, read earlier'];

  beforeEach(() => {
    cancelPendingSignalRegens();
    mockPets.length = 0;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    (supabase.from as jest.Mock).mockReset().mockImplementation(() => {
      const chain: Record<string, unknown> = { maybeSingle: async () => { const next = replies.shift(); return next instanceof Error ? { data: null, error: next } : { data: next, error: null }; } };
      for (const k of ['select', 'eq', 'order', 'limit']) chain[k] = () => chain;
      return chain;
    });
    (readSignalCache as jest.Mock).mockImplementation(realRead);
    (buildWorthRaising as jest.Mock).mockImplementation(jest.requireActual('./getReady').buildWorthRaising);
  });

  it.each([['an entry', [null]], ['the whole list', 'damaged']])('%s is lost: the warning Home still shows is on the page, said to be from an earlier read, with the gap', async (_what, damaged) => {
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    replies = [row(1, damaged)];
    const before = reads();
    const out = await build();
    expect(lines(out)).toEqual([['Vomiting 5 times.', EARLIER, true]]);
    expect(out.signalUnavailable).toBe(true);
    // One read, its own, and nothing asked of a model.
    expect(reads()).toBe(before + 1);
  });

  it('what the reply still holds stays, unmarked, and the fall it was withheld from stays withheld', async () => {
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    replies = [row(1, [null, card('Itching for weeks.', chronic, 1), card('Vomiting is down.', fall, 2)])];
    const out = await build();
    expect(lines(out)).toEqual([['Vomiting 5 times.', EARLIER, true], ['Itching for weeks.', FROM, false]]);
    expect((buildWorthRaising as jest.Mock).mock.calls.at(-1)[0].withholdFallingVomit).toBe(true);
  });

  it('a warning both hold is said once, in the reply’s own words', async () => {
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    replies = [row(1, [null, card('Vomiting 6 times.', { ...burden, count: 6 }, 1)])];
    expect(lines(await build())).toEqual([['Vomiting 6 times.', FROM, false]]);
  });

  it.each([['calm', [], []], ['a warning of its own', [card('Itching for weeks.', chronic)], [['Itching for weeks.', FROM, false]]]])('a reply that could be read is used as it is, %s, whatever older row was in hand', async (_what, findings, said) => {
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    replies = [row(1, findings)];
    const out = await build();
    expect(lines(out)).toEqual(said);
    expect(out.signalUnavailable).toBe(false);
  });

  it('nor is an older row put beside it where the two still differ', async () => {
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    (readSignalCache as jest.Mock).mockResolvedValueOnce({ findings: [], coverage: [], signalText: null, isBuilding: false, generatedAt: ago(1), expiresAt: ago(-1), engineFlags: null });
    expect(await build()).toMatchObject({ rows: [], signalUnavailable: false });
  });

  it('nothing shared: a damaged reply reads as it did', async () => {
    replies = [row(1, [null, card('Itching for weeks.', chronic, 1)])];
    expect(lines(await build())).toEqual([['Itching for weeks.', FROM, false]]);
    expect(lastAnsweredSignal('pet-1')?.row?.findingsUnreadable).toBe(true);
  });

  it('a reply that a later whole row has passed keeps its own warning: never less than it said', async () => {
    (readSignalCache as jest.Mock).mockImplementationOnce(async (id: string) => {
      replies = [row(3, [null, card('Itching for weeks.', chronic, 1)])];
      const mine = await realRead(id);
      await homeReads(row(0, []));
      return mine;
    });
    const out = await build();
    expect(lines(out)).toEqual([['Itching for weeks.', FROM, false]]);
    expect(out.signalUnavailable).toBe(true);
  });

  it('a rebuild over a damaged reply says the warning once, and a whole one takes it down', async () => {
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    replies = [row(2, [card('Vomiting 5 times.', burden)])];
    const first = await build();
    replies = [row(1, [null])];
    const second = carryUnanswered(first, await build(), { petName: 'Mochi', nowMs: Date.now() });
    expect(lines(second)).toEqual([['Vomiting 5 times.', EARLIER, true]]);
    replies = [row(0, [])];
    expect(lines(carryUnanswered(second, await build(), { petName: 'Mochi', nowMs: Date.now() }))).toEqual([]);
  });

  // Adversarial pass 1: an older card never stands in for what the phone knows now.
  it('an older eating card sits beside the phone’s own decline, which a later rebuild still keeps with its call', async () => {
    mockPets.push({ id: 'pet-1', name: 'Mochi', species: 'cat', sex: 'female' });
    (loadDietTrialFacts as jest.Mock).mockRejectedValue(new Error('no trial table'));
    (loadTrialPredicateFacts as jest.Mock).mockRejectedValue(new Error('no trial table'));
    const eating = { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: ago(3) };
    const own = { trigger: 'consecutive_low', refusedFoodLabel: null, headline: 'Mochi has eaten less than usual today.' };
    const now = [{ ...own, floor: null, floorIfUnread: `${own.headline} Call your vet today.` }];
    (readVisitIntakeDecline as jest.Mock).mockResolvedValue(now);
    (visitDeclinesFor as jest.Mock).mockImplementation((mine: unknown) => mine ?? []);
    await homeReads(row(2, [card('OLD, a word with your vet if it carries on.', eating)]));
    const alone = await (async () => { replies = [row(3, [null])]; cancelPendingSignalRegens(); return build(); })();
    expect(alone.rows.map((r) => r.source)).toEqual(['intake']);

    cancelPendingSignalRegens();
    await homeReads(row(2, [card('OLD, a word with your vet if it carries on.', eating)]));
    replies = [row(1, [null])];
    const first = await build();
    expect(first.rows.find((r) => r.source === 'intake')).toEqual(alone.rows[0]);
    expect(lines(first).filter(([, from]) => from === EARLIER)).toHaveLength(1);

    // The next rebuild: a whole calm Signal, and the eating check does not answer.
    (readVisitIntakeDecline as jest.Mock).mockResolvedValue(null);
    replies = [row(0, [])];
    const clock = { petName: 'Mochi', nowMs: Date.now() };
    const next = await build();
    expect(carryUnanswered(first, next, clock).rows).toEqual(carryUnanswered(alone, next, clock).rows);
    expect(carryUnanswered(first, next, clock).rows.map((r) => r.text)).toEqual([expect.stringContaining('Call your vet today.')]);
  });

  it('older rises never push the reply’s own off the page', async () => {
    const gap = (symptomType: string) => ({ type: 'gap_shortening', priorityClass: 'insight', symptomType });
    const signs = ['itch', 'cough', 'sneeze', 'scratch'];
    await homeReads(row(2, signs.map((s, i) => card(`old ${s}`, gap(s), i))));
    replies = [row(1, [null, card('fresh', gap('vomit'), 4)])];
    const out = await build();
    expect(lines(out)).toEqual([['fresh', FROM, false], ...signs.map((s) => [`old ${s}`, EARLIER, true])]);
    expect(new Set(out.rows.map((r) => r.id)).size).toBe(5);
  });

  it('the page is built from the reply alone, and the older warnings only added to it', async () => {
    const reply = () => row(1, [null, card('Itching for weeks.', chronic, 1)]);
    replies = [reply()];
    const alone = await build();
    cancelPendingSignalRegens();
    await homeReads(row(2, [card('Vomiting 5 times.', burden)]));
    replies = [reply()];
    const out = await build();
    for (const r of alone.rows) expect(out.rows).toContainEqual(r);
    // Only the reply's own cards are asked for their screens: no read main did not make.
    const asked = (readScreenSentences as jest.Mock).mock.calls.at(-1)[1] as { text: string }[];
    expect(asked.map((f) => f.text)).toEqual(['Itching for weeks.']);
  });

  // Adversarial pass 2: a damaged day count made the mask throw, and the reply's own warning went with it.
  it.each(['x', undefined, {}, 1e18])('an older rise whose day count is %p never costs the page its own warning', async (trialDayNumber) => {
    const rise = { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', pooledTrialCount: 5, pooledBaselineCount: 1, baselineWindowDays: 49, trialDayNumber };
    await homeReads({ ...row(2, [card('Itching for weeks.', chronic), card('More vomiting in the trial.', rise, 1)]) });
    replies = [row(1, [null, card('Vomiting 5 times.', burden, 1)])];
    (loadMaskingRecord as jest.Mock).mockResolvedValueOnce('unreadable');
    const said = lines(await build());
    expect(said).toContainEqual(['Vomiting 5 times.', FROM, false]);
    expect(said).toContainEqual(['Itching for weeks.', EARLIER, true]);
  });

  it('anything else that breaks while adding leaves the page the reply built', async () => {
    await homeReads(row(2, [card('Itching for weeks.', chronic)]));
    replies = [row(1, [null, card('Vomiting 5 times.', burden, 1)])];
    const real = jest.requireActual('./getReady').buildWorthRaising;
    (buildWorthRaising as jest.Mock).mockImplementationOnce(real).mockImplementationOnce(() => { throw new Error('no'); });
    const out = await build();
    expect(lines(out)).toEqual([['Vomiting 5 times.', FROM, false]]);
    expect(out.signalUnavailable).toBe(true);
  });
});
