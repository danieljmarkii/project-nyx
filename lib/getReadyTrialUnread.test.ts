// CUL-3545: a trial that could not be read, through the real builder, loaders and carry. Only the
// database, the Signal's cache and the eating check are stood in for; a failed read is a query
// that throws, as `expo-sqlite` throws it. The rows are the shapes `trialRecheck.test.ts` seeds.

jest.mock('./feedingArrangements', () => ({ getActiveArrangementsForPet: jest.fn().mockResolvedValue([]) }));
const mockDb = {
  trial: null as Record<string, unknown> | null,
  feedings: [] as Array<Record<string, unknown>>,
  events: [] as Array<Record<string, unknown>>,
  /** Set: the second read of the trial row throws. */
  failSecondTrialRead: null as { n: number } | null,
  /** Set: the first read of the trial row throws, and only that one. */
  failFirstTrialRead: false,
  /** A table name whose reads throw. */
  fails: [] as string[],
};
const mockList = { empty: false };
const mockAllowed = {
  food_item_id: 'f1', role: 'primary_diet', food_label: 'Royal Canin Rabbit', allowed_from: '2026-07-03', allowed_until: null,
  brand: 'Royal Canin', product_name: 'Rabbit', primary_protein: 'rabbit', proteins: '["rabbit"]',
};
const mockAsk = (sql: string) => {
  for (const f of mockDb.fails) if (sql.includes(f)) throw new Error('database is locked');
};
/** Vomits: ten before the trial, one in it: the falling pair. */
const mockEvents = [
  ...Array.from({ length: 10 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 5, 3 + i * 3, 9).toISOString() })),
  ...Array.from({ length: 50 }, (_, i) => ({ event_type: 'meal', occurred_at: new Date(2026, 4, 25 + i, 8).toISOString() })),
  { event_type: 'vomit', occurred_at: new Date(2026, 6, 5, 9).toISOString() },
];
jest.mock('./db', () => ({
  getDb: () => ({
    getFirstAsync: jest.fn(async (sql: string) => {
      mockAsk(sql);
      const nth = sql.includes('FROM diet_trials') ? mockDb.failSecondTrialRead : null;
      if (nth && ++nth.n === 2) throw new Error('database is locked');
      if (sql.includes('FROM diet_trials') && mockDb.failFirstTrialRead) {
        mockDb.failFirstTrialRead = false;
        throw new Error('database is locked');
      }
      return sql.includes('diet_trials') ? mockDb.trial : null; }),
    getAllAsync: jest.fn(async (sql: string) => {
      mockAsk(sql);
      if (sql.includes('diet_trial_foods')) return mockList.empty ? [] : [mockAllowed];
      if (sql.includes('FROM meals m')) return mockDb.feedings;
      if (sql.includes('SELECT event_type, occurred_at FROM events')) return mockDb.events;
      return [];
    }),
  }),
}));
jest.mock('./supabase', () => ({ supabase: { from: jest.fn() } }));
jest.mock('./sync', () => ({}));
jest.mock('./analytics', () => ({
  ...jest.requireActual('./analytics'),
  getIntakeDecline: jest.fn(async () => ({ status: 'none', flags: [] })),
}));
jest.mock('./trialContaminant', () => ({
  loadTrialProteinContext: jest.fn(async () => ({})),
  trialDietNote: jest.fn().mockReturnValue(null),
  antigenPausedNote: jest.fn(() => ({ title: 'paused', body: 'paused' })),
}));
jest.mock('../store/petStore', () => ({
  ...jest.requireActual('../store/petStore'),
  usePetStore: { getState: () => ({ pets: [{ id: 'pet-1', name: 'Mochi', species: 'cat', sex: 'female' }] }) },
}));
jest.mock('./signal', () => ({ readSignalCache: jest.fn(), lastAnsweredSignal: () => undefined }));
jest.mock('./getReadySignal', () => ({ readScreenSentences: jest.fn(async () => new Map()) }));
jest.mock('./screenMasking', () => ({ ...jest.requireActual('./screenMasking'), loadMaskingRecord: jest.fn(async () => null) }));

import { buildForAppointment } from './getReadyBuild';
import { carryUnanswered } from './worthRaisingCarry';
import { readSignalCache } from './signal';
import { readScreenSentences } from './getReadySignal';
import { getIntakeDecline } from './analytics';
import { clearTrialWarnings } from './trialWarningMemory';
import { loadDietTrialFacts } from './dietTrialFacts';
import { loadTrialProteinContext, trialDietNote } from './trialContaminant';
import type { WorthRaising } from './getReady';
import { rundownToPlainText, type Rundown } from './rundown';

const NOW = new Date(2026, 6, 12, 20);
const FALL = {
  rank: 0, text: 'Vomiting 1 in the trial’s 10 days · 10 before.',
  finding: { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'fewer_during_trial', trialDayNumber: 10, pooledTrialCount: 9, pooledBaselineCount: 10 },
};
const rundown = {
  petName: 'Mochi', generatedAtMs: NOW.getTime(), pastMedications: [],
  tiles: [{ key: 'weight', label: 'Weight', value: '9.1 lb', detail: '3 weigh-ins', tap: { kind: 'weight' } }],
  facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [] },
} as unknown as Rundown;

function seed(rating: string, id = 't1') {
  mockList.empty = false;
  mockDb.fails = [];
  mockDb.events = mockEvents;
  mockDb.failSecondTrialRead = null;
  mockDb.trial = {
    id, started_at: '2026-07-03', target_duration_days: 56, target_duration_days_initial: null, target_duration_set_at: null,
    status: 'active', ended_at: null, completed_at: null, stopped_reason: null, outcome: null, indication: 'gi',
    food_label: 'Royal Canin Rabbit', target_protein: null,
  };
  mockDb.feedings = Array.from({ length: 10 }, (_, i) => ({
    event_id: `m${i}`, occurred_at: new Date(2026, 6, 3 + i, 8).toISOString(), food_item_id: 'f1', brand: 'Royal Canin',
    product_name: 'Rabbit', food_type: 'meal', proteins: '["rabbit"]', intake_rating: rating,
  }));
}
const build = () => buildForAppointment(rundown, 'pet-1', 1, { current: 1 });
const clock = { petName: 'Mochi', nowMs: NOW.getTime() };
const said = (w: WorthRaising) => JSON.stringify(w.rows);

beforeEach(() => {
  clearTrialWarnings();
  (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (readSignalCache as jest.Mock).mockResolvedValue({ findings: [FALL], generatedAt: NOW.toISOString(), engineFlags: null });
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

const CALL = 'needs a call today';
const EARLIER = 'from the trial, read earlier';
const trialRows = (w: WorthRaising) => w.rows.filter((r) => r.source === 'trial');
const PARTS: Array<[string, string]> = [
  ['the feedings', 'FROM meals m'], ['the allowed list', 'diet_trial_foods'],
  ['the doses', 'medication_administrations'], ['the bowls', 'feeding_arrangements'],
];

describe('the trial itself could not be read', () => {
  it('a rebuild keeps the refusal and its call, marked as read earlier, and names the gap', async () => {
    seed('refused');
    const before = await build();
    expect(said(before)).toContain(CALL);
    expect(before.trialUnavailable).toBe(false);
    mockDb.fails = ['FROM diet_trials'];
    const next = await build();
    const out = carryUnanswered(before, next, clock);
    expect(out.trialUnavailable).toBe(true);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ sourceLabel: EARLIER, fromBefore: true, isSafety: true, recheck: { ask: 'call' } });
    expect(said(out)).toContain(CALL);
    // The rundown answered this time, so the weight is today's answer, never the earlier copy.
    expect(before.rows[0].recheck!.questions.map((q) => q.key)).toEqual(['eating', 'symptoms', 'weight']);
    expect(out.rows[0].recheck!.questions.map((q) => q.key)).toEqual(['eating', 'symptoms', 'weight']);
    expect(out.rows[0].recheck!.questions[2]).toBe(next.rows[0].recheck!.questions.find((q) => q.key === 'weight'));
    // It stays through a second failure, marked once.
    expect(carryUnanswered(out, await build(), clock).rows).toEqual(out.rows);
    const text = rundownToPlainText(rundown, [], out);
    expect(text).toContain(CALL);
    expect(text).toContain('Mochi’s diet trial couldn’t be read in full when this was copied. The line from it marked “read earlier” may be out of date');
  });

  it('on the first open the gap is named, no trial is claimed, and no falling vomit pair is raised', async () => {
    seed('refused');
    mockDb.fails = ['FROM diet_trials'];
    const out = await build();
    expect(out).toMatchObject({ rows: [], trialUnavailable: true });
    expect(rundownToPlainText(rundown, [], out)).toContain('This device couldn’t check for a diet trial when this was copied. If Mochi is on one,');
  });

  it('the day count alone is not carried', async () => {
    seed('all');
    const before = await build();
    expect(trialRows(before)[0].isSafety).toBe(false);
    mockDb.fails = ['FROM diet_trials'];
    expect(trialRows(carryUnanswered(before, await build(), clock))).toEqual([]);
  });
});

describe('the trial read, and what its refusal comes from did not', () => {
  it.each(PARTS)('%s: the refusal stays beside today’s row, and nothing reads as a fall', async (_name, table) => {
    seed('refused');
    const before = await build();
    mockDb.fails = [table];
    const first = await build();
    expect(first.trialUnavailable).toBe(true);
    // Before: "1 in the trial's 10 days · 10 in the 49 days before", over a cat refusing the food.
    expect(said(first)).not.toContain('before');
    const out = carryUnanswered(before, first, clock);
    expect(trialRows(out).map((r) => [r.isSafety, r.sourceLabel])).toEqual([[true, EARLIER]]);
    expect(said(out)).toContain(CALL);
    expect(new Set(out.rows.map((r) => r.id)).size).toBe(out.rows.length);
  });

  // Adversarial pass 2: the comparison goes, never the count that was read.
  it('9 vomits in 10 days against 10 in the 49 before: the count stays, without the comparison', async () => {
    seed('all');
    mockDb.events = [
      ...mockEvents.filter((e) => e.occurred_at < new Date(2026, 6, 3).toISOString() || e.event_type === 'meal'),
      ...Array.from({ length: 9 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, 4 + i, 9).toISOString() })),
    ];
    (readSignalCache as jest.Mock).mockResolvedValue(null);
    expect(said(await build())).toContain('Vomiting: 9 in the trial\'s 10 days · 10 in the 49 days before');
    mockDb.fails = ['FROM meals m'];
    const out = said(await build());
    expect(out).toContain('"Vomiting: 9 in the trial\'s 10 days."');
    expect(out).not.toContain('before');
  });

  it('a rise in vomiting is still raised', async () => {
    seed('refused');
    (readSignalCache as jest.Mock).mockResolvedValue({
      findings: [{ ...FALL, text: 'RISE', finding: { ...FALL.finding, comparisonDirection: 'more_during_trial' } }],
      generatedAt: NOW.toISOString(), engineFlags: null,
    });
    for (const f of ['FROM diet_trials', 'FROM meals m']) {
      mockDb.fails = [f];
      expect(said(await build())).toContain('RISE');
    }
  });

  it('the trial’s own eating check failed: its call under a decline stays', async () => {
    seed('all');
    const decline = { status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1, noGoodMeal24h: false }] };
    (getIntakeDecline as jest.Mock).mockResolvedValue(decline);
    const before = await build();
    expect(trialRows(before)[0].isSafety).toBe(true);
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const out = carryUnanswered(before, await build(), clock);
    expect(out).toMatchObject({ trialUnavailable: true, intakeUnavailable: true });
    expect(trialRows(out)[0]).toMatchObject({ isSafety: true, sourceLabel: EARLIER });
    // Today's check failing beside a call the row already makes adds no second row.
    (getIntakeDecline as jest.Mock).mockResolvedValue(decline);
    mockDb.fails = ['FROM meals m'];
    expect(trialRows(carryUnanswered(before, await build(), clock))).toHaveLength(1);
  });
});

// Adversarial pass 1: each of these fails alone and says nothing about eating, but loses a line.
describe('another part of the trial’s row did not read', () => {
  const COUNTS = 'SELECT event_type, occurred_at FROM events';
  /** Seven vomits in the trial's ten days, none before. */
  const rise = () => {
    seed('all');
    mockDb.events = [
      ...mockEvents.filter((e) => e.event_type === 'meal'),
      ...Array.from({ length: 7 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, 4 + i, 9).toISOString() })),
    ];
    (readSignalCache as jest.Mock).mockResolvedValue({ findings: [], generatedAt: NOW.toISOString(), engineFlags: null });
  };

  it.each([
    ['the vomiting counts', () => { mockDb.fails = [COUNTS]; }],
    ['the trial food’s own note', () => { 
      // How the real one fails: it swallows the error and answers null.
      (loadTrialProteinContext as jest.Mock).mockResolvedValueOnce(null);
     }],
  ])('%s: the gap is named', async (_name, fail) => {
    rise();
    const before = await build();
    expect(before.trialUnavailable).toBe(false);
    expect(said(before)).toContain('Vomiting: 7 in the trial');
    fail();
    expect((await build()).trialUnavailable).toBe(true);
  });

  it('the by-mouth doses, which are a second read of the trial: the gap is named', async () => {
    rise();
    const nth = { n: 0 };
    mockDb.failSecondTrialRead = nth;
    expect((await build()).trialUnavailable).toBe(true);
    expect(nth.n).toBe(2);
  });

  it('an earlier refusal is not kept beside a row whose feedings answered', async () => {
    seed('refused');
    const before = await build();
    seed('all');
    mockDb.fails = [COUNTS];
    const next = await build();
    expect(next.trialUnavailable).toBe(true);
    expect(carryUnanswered(before, next, clock)).toBe(next);
  });
});

describe('a read that answered is the record', () => {
  it.each([
    ['no trial', () => { mockDb.trial = null; }],
    ['the trial ended', () => { mockDb.trial = { ...mockDb.trial, status: 'completed', ended_at: '2026-07-12' }; }],
    ['the pet is eating', () => seed('all')],
  ])('%s: the old row goes and no gap is named', async (_name, change) => {
    seed('refused');
    const before = await build();
    change();
    const next = await build();
    expect(next.trialUnavailable).toBe(false);
    expect(carryUnanswered(before, next, clock)).toBe(next);
  });

  it('an ended trial read without its feedings: no gap in this list, and still no fall', async () => {
    seed('refused');
    mockDb.trial = { ...mockDb.trial, status: 'completed', ended_at: '2026-07-12' };
    mockDb.fails = ['FROM meals m'];
    expect(await build()).toMatchObject({ rows: [], trialUnavailable: false });
  });

  it('another trial, read in part: the earlier trial’s row does not come back over it', async () => {
    seed('refused');
    const before = await build();
    seed('refused', 't2');
    mockDb.fails = ['FROM meals m'];
    const out = carryUnanswered(before, await build(), clock);
    expect(trialRows(out).map((r) => [r.trialId, r.isSafety])).toEqual([['t2', false]]);
    expect(out.trialUnavailable).toBe(true);
  });
});

// CUL-3574: the page opened cold, after another screen found the warning.
describe('the trial’s own row could not be read, and a warning is known', () => {
  const elsewhere = () => loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, signalsV2: true, nowMs: NOW.getTime() });
  const watch = () => (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
  const checkFails = () => (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));

  it.each([['the eating check failing too', true], ['the eating check answering', false]])('a refusal, %s: its call is there, marked, and the gaps stay named', async (_n, failing) => {
    seed('refused');
    await elsewhere();
    mockDb.fails = ['FROM diet_trials'];
    if (failing) checkFails();
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety, r.sourceLabel, r.fromBefore])).toEqual([['trial', true, EARLIER, true]]);
    expect(said(out)).toContain(CALL);
    expect(out).toMatchObject({ trialUnavailable: true, intakeUnavailable: failing });
    // Nothing counted before comes back as today's, and no fall is raised: the count is marked, with its date
    // (CUL-3678).
    expect(said(out).match(/Vomiting[^"]*/g)).toEqual(["Vomiting logged: 1 in the trial's 10 days, on Jul 5 (read earlier)"]);
    expect(rundownToPlainText(rundown, [], out)).toContain('marked “read earlier” may be out of date');
    // Rebuilt, failing again: said once.
    expect(carryUnanswered(out, await build(), clock).rows).toHaveLength(1);
  });

  it('a decline held from before is said while the check fails, and goes when it answers', async () => {
    seed('all');
    watch();
    await elsewhere();
    mockDb.fails = ['FROM diet_trials'];
    checkFails();
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety, r.sourceLabel])).toEqual([['trial', true, EARLIER]]);
    expect(out).toMatchObject({ trialUnavailable: true, intakeUnavailable: true });
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    expect(await build()).toMatchObject({ rows: [], trialUnavailable: true, intakeUnavailable: false });
  });

  it('a decline held on a trial that has ended: the page says it itself, marked, and both gaps stay', async () => {
    seed('all');
    mockDb.trial = { ...mockDb.trial, status: 'completed', ended_at: '2026-07-12' };
    watch();
    await elsewhere();
    mockDb.fails = ['FROM diet_trials'];
    checkFails();
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety, r.fromBefore])).toEqual([['intake', true, true]]);
    expect(out.rows[0].text).toContain('Call your vet today.');
    expect(out).toMatchObject({ trialUnavailable: true, intakeUnavailable: true });
  });

  it('a rebuild keeps the fuller row it was showing, with its vomiting answer, over the warning alone', async () => {
    seed('refused');
    const before = await build();
    mockDb.fails = ['FROM diet_trials'];
    const next = await build();
    expect(said(next)).toContain('(read earlier)');
    const out = carryUnanswered(before, next, clock);
    expect(out.rows).toHaveLength(1);
    // The fuller row's own words, not the memory's copy of them.
    expect(said(out).match(/Vomiting logged[^"]*/g)).toEqual(["Vomiting logged: 1 in the trial's 10 days, on Jul 5"]);
    // Said once when today's check says the same decline: the fuller row, and the check's own row.
    seed('all');
    watch();
    const eating = await build();
    mockDb.fails = ['FROM diet_trials'];
    const again = carryUnanswered(eating, await build(), clock);
    expect(again.rows.map((r) => [r.source, r.fromBefore === true]).sort()).toEqual([['intake', false], ['trial', true]]);
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    // A decline read today is not what that row said: both are there.
    watch();
    const both = carryUnanswered(before, await build(), clock);
    expect(both.rows.filter((r) => r.source === 'trial')).toHaveLength(2);
  });

  it('a refusal the pet has since eaten past draws no trial, and takes no other row’s place', async () => {
    seed('refused');
    mockDb.trial = { ...mockDb.trial, started_at: '2026-06-03' };
    mockDb.feedings = Array.from({ length: 40 }, (_, i) => ({ ...mockDb.feedings[0], event_id: `m${i}`,
      occurred_at: new Date(2026, 5, 3 + i, 8).toISOString(), intake_rating: i < 26 ? 'refused' : 'all' }));
    mockAllowed.allowed_from = '2026-06-03';
    // No vomits: eleven in this trial would be a rise, which does draw it (CUL-3637).
    mockDb.events = mockEvents.filter((e) => e.event_type === 'meal');
    const held = await elsewhere();
    mockAllowed.allowed_from = '2026-07-03';
    expect(held.rangeRefusal).toBeTruthy();
    mockDb.fails = ['FROM diet_trials'];
    expect(await build()).toMatchObject({ rows: [], trialUnavailable: true });
  });

  it('an overdue weigh-in is still said after a rebuild', async () => {
    seed('refused');
    const overdue = { ...rundown, facts: { ...rundown.facts, lastVisitAt: '2026-07-01', weighIns: [{ weightKg: 4.1, occurredAt: new Date(2026, 5, 1, 12).toISOString() }] } } as unknown as Rundown;
    const page = () => buildForAppointment(overdue, 'pet-1', 1, { current: 1 });
    const before = await page();
    const LAST = 'Last weighed Jun 1';
    expect(JSON.stringify(before)).toContain(LAST);
    mockDb.fails = ['FROM diet_trials'];
    const out = carryUnanswered(before, await page(), clock);
    expect(out.rows.filter((r) => r.source === 'trial')).toHaveLength(1);
    expect(JSON.stringify(out)).toContain(LAST);
    expect(JSON.stringify(carryUnanswered(out, await page(), clock))).toContain(LAST);
  });

  it('an earlier Signal warning never takes the new trial row off the page', async () => {
    seed('refused');
    await elsewhere();
    mockDb.fails = ['FROM diet_trials'];
    const next = await build();
    const bare = { ...next, signalUnavailable: true, rows: next.rows.map((r) => ({ ...r, recheck: undefined })) } as WorthRaising;
    const signal = { ...next.rows[0], id: 's', source: 'signal', text: 'SIGNAL', trialId: undefined, trialRowUnread: undefined, recheck: undefined } as WorthRaising['rows'][number];
    const out = carryUnanswered({ ...next, rows: [signal] }, bare, clock);
    expect(out.rows.map((r) => r.source).sort()).toEqual(['signal', 'trial']);
  });

  it('a calm trial read before is never drawn from memory', async () => {
    seed('all');
    await elsewhere();
    mockDb.fails = ['FROM diet_trials'];
    checkFails();
    expect(await build()).toMatchObject({ rows: [], trialUnavailable: true, intakeUnavailable: true });
  });
});

describe('the shared rule (CUL-3554)', () => {
  it('the eating check failed: 9 vomits in 10 days against 10 in the 49 before keep their count', async () => {
    seed('all');
    mockDb.events = [
      ...mockEvents.filter((e) => e.occurred_at < new Date(2026, 6, 3).toISOString() || e.event_type === 'meal'),
      ...Array.from({ length: 9 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, 4 + i, 9).toISOString() })),
    ];
    (readSignalCache as jest.Mock).mockResolvedValue(null);
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const out = await build();
    expect(said(out)).toContain('"Vomiting: 9 in the trial\'s 10 days."');
    expect(said(out)).not.toContain('before');
    expect(out).toMatchObject({ trialUnavailable: true, intakeUnavailable: true });
  });

  it('an empty food list: the refusal other meals now hide stays, the gap is named, no fall is raised', async () => {
    seed('refused');
    mockDb.feedings.push(...Array.from({ length: 30 }, (_, i) => ({
      event_id: `t${i}`, occurred_at: new Date(2026, 6, 3 + Math.floor(i / 3), 10 + (i % 3)).toISOString(), food_item_id: 'f2',
      brand: 'Tuna Co', product_name: 'Tuna', food_type: 'meal', proteins: '["tuna"]', intake_rating: 'all',
    })));
    const before = await build();
    expect(said(before)).toContain(CALL);
    mockList.empty = true;
    const next = await build();
    expect(next.trialUnavailable).toBe(true);
    expect(said(next)).not.toContain('before');
    expect(said(carryUnanswered(before, next, clock))).toContain(CALL);
  });

  it.each([...PARTS, ['an empty list', ''] as [string, string]])('opened cold after another screen read the refusal, %s: the refusal and its call are there, marked', async (_n, table) => {
    seed('refused');
    mockDb.feedings.push(...Array.from({ length: 30 }, (_, i) => ({
      event_id: `t${i}`, occurred_at: new Date(2026, 6, 3 + Math.floor(i / 3), 10 + (i % 3)).toISOString(), food_item_id: 'f2',
      brand: 'Tuna Co', product_name: 'Tuna', food_type: 'meal', proteins: '["tuna"]', intake_rating: 'all',
    })));
    await loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, signalsV2: true, nowMs: NOW.getTime() });
    if (table) mockDb.fails = [table]; else mockList.empty = true;
    const out = await build();
    expect(trialRows(out).map((r) => [r.isSafety, r.sourceLabel, r.fromBefore])).toEqual([[true, EARLIER, true]]);
    expect(said(out)).toContain(CALL);
    expect(said(out)).not.toContain('before the');
    expect(rundownToPlainText(rundown, [], out)).toContain('marked “read earlier” may be out of date');
  });

  it('a decline another screen read, and both eating checks failing now: said once, by the trial row, marked', async () => {
    seed('all');
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
    await loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, signalsV2: true, nowMs: NOW.getTime() });
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety, r.sourceLabel])).toEqual([['trial', true, EARLIER]]);
    expect(out.intakeUnavailable).toBe(true);
  });

  // The refused trial food is the likeliest reason a trial ended (the second look on this change).
  it.each(['all', 'refused'])('a decline another screen read, on a trial that has since ended, its food %s: said by the page itself, marked', async (rating) => {
    seed(rating);
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
    await loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, signalsV2: true, nowMs: NOW.getTime() });
    mockDb.trial = { ...mockDb.trial, status: 'completed', ended_at: '2026-07-12' };
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety, r.fromBefore])).toEqual([['intake', true, true]]);
    expect(out.rows[0].sourceLabel).toContain(', read earlier');
    // The call, and no claim about the last 24 hours: nobody checked them.
    expect(out.rows[0].text).toBe('Mochi has eaten less than usual today. Call your vet today.');
    // The next rebuild, failing too, says it once.
    expect(carryUnanswered(out, await build(), clock).rows).toHaveLength(1);
  });
});

// CUL-3636, CUL-3637.
describe('the trial’s own row could not be read: the food note and a rise in vomiting', () => {
  const MARK = 'This is from the last time I could check.';
  const NOTE = { title: 'The trial food lists chicken', body: 'Worth a note for your vet.' };
  const RISE = "Vomiting: 7 in the trial's 10 days · 0 in the 49 days before, a longer stretch.";
  const elsewhere = () => loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, signalsV2: true, nowMs: NOW.getTime() });
  const rise = (rating = 'all') => {
    seed(rating);
    mockDb.events = [
      ...mockEvents.filter((e) => e.event_type === 'meal'),
      ...Array.from({ length: 7 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, 4 + i, 9).toISOString() })),
    ];
    (readSignalCache as jest.Mock).mockResolvedValue({ findings: [], generatedAt: NOW.toISOString(), engineFlags: null });
  };
  const rowFails = () => { mockDb.fails = ['FROM diet_trials']; };
  afterEach(() => { (trialDietNote as jest.Mock).mockReturnValue(null); });

  it.each(['rebuilt', 'opened cold'])('%s: a calm trial’s rise is there, marked, and the gap is named', async (how) => {
    rise();
    const before = how === 'rebuilt' ? await build() : null;
    if (before) expect(said(before)).toContain(RISE); else await elsewhere();
    rowFails();
    let out = carryUnanswered(before, await build(), clock);
    for (let n = 0; n < 2; n += 1) {
      expect(out.trialUnavailable).toBe(true);
      expect(out.rows.map((r) => [r.source, r.sourceLabel, r.fromBefore])).toEqual([['trial', EARLIER, true]]);
      expect(said(out)).toContain(`${RISE} ${MARK}`);
      expect(rundownToPlainText(rundown, [], out)).toContain(`${RISE} ${MARK}`);
      out = carryUnanswered(out, await build(), clock);
    }
  });

  it('opened cold under a held refusal: the call and the 7 vomits', async () => {
    rise('refused');
    await elsewhere();
    rowFails();
    const out = await build();
    expect(out.rows).toHaveLength(1);
    expect(said(out)).toContain(CALL);
    expect(said(out)).toContain('7 in the trial');
    expect(said(out)).toContain(MARK);
  });

  it('a note another screen found is there, marked', async () => {
    seed('all');
    (trialDietNote as jest.Mock).mockReturnValue(NOTE);
    await elsewhere();
    rowFails();
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety, r.sourceLabel])).toEqual([['trial', false, EARLIER]]);
    expect(said(out)).toContain(`${NOTE.title}. ${NOTE.body} ${MARK}`);
    expect(said(out)).not.toContain('Vomiting');
    expect(out.trialUnavailable).toBe(true);
  });

  it.each([['replaced', { id: 't2' }], ['ended', { status: 'completed', ended_at: '2026-07-12' }], ['gone', null]])('the page’s other read of the trial says it was %s: nothing of the old one', async (_n, over) => {
    rise();
    (trialDietNote as jest.Mock).mockReturnValue(NOTE);
    await elsewhere();
    // The first read of the row fails; the second answers.
    mockDb.failFirstTrialRead = true;
    mockDb.trial = over ? { ...mockDb.trial, ...over } : null;
    const out = await build();
    expect(out).toMatchObject({ rows: [], trialUnavailable: true });
  });

  it.each([
    ['replaced', { id: 't2' }, 'a rise'], ['ended', { status: 'completed', ended_at: '2026-07-12' }, 'a rise'], ['gone', null, 'a rise'],
    ['replaced', { id: 't2' }, 'a fall'], ['ended', { status: 'completed', ended_at: '2026-07-12' }, 'a fall'], ['gone', null, 'a fall'],
  ])('the same under a held refusal, the trial %s (case %#): its call stays and the old trial’s count does not come back', async (_n, over, counted) => {
    rise('refused');
    if (counted === 'a fall') mockDb.events = mockEvents;
    await elsewhere();
    mockDb.failFirstTrialRead = true;
    mockDb.trial = over ? { ...mockDb.trial, ...over } : null;
    const out = await build();
    expect(said(out)).toContain(CALL);
    expect(said(out)).not.toContain('Vomiting');
    // Nor on the next rebuilds, with every read of the trial failing; the call stays.
    rowFails();
    let next = out;
    for (let n = 0; n < 2; n += 1) {
      next = carryUnanswered(next, await build(), clock);
      expect(said(next)).toContain(CALL);
      expect(said(next)).not.toContain('Vomiting');
    }
  });

  it.each([['replaced', { id: 't2' }], ['ended', { status: 'completed', ended_at: '2026-07-12' }], ['gone', null]])('a row on screen drops the old trial’s count when the other read says it was %s', async (_n, over) => {
    rise('refused');
    const before = await build();
    expect(said(before)).toContain('7 in the trial');
    mockDb.failFirstTrialRead = true;
    mockDb.trial = over ? { ...mockDb.trial, ...over } : null;
    let out = carryUnanswered(before, await build(), clock);
    for (let n = 0; n < 2; n += 1) {
      expect(said(out)).toContain(CALL);
      expect(said(out)).not.toContain('Vomiting');
      rowFails();
      out = carryUnanswered(out, await build(), clock);
    }
  });

  it('the page was showing 1 vomit under a refusal, and another screen has since counted 7 and found a note', async () => {
    rise('refused');
    const all = mockDb.events;
    mockDb.events = all.filter((e, i) => e.event_type === 'meal' || i === all.length - 7);
    const before = await build();
    expect(said(before)).toContain('1 in the trial');
    mockDb.events = all;
    (trialDietNote as jest.Mock).mockReturnValue(NOTE);
    await elsewhere();
    rowFails();
    let out = carryUnanswered(before, await build(), clock);
    for (let n = 0; n < 2; n += 1) {
      expect(trialRows(out)).toHaveLength(1);
      expect(said(out)).toContain(CALL);
      expect(said(out)).toContain(`${RISE} ${MARK}`);
      expect(said(out)).not.toContain('1 in the trial');
      expect(JSON.stringify(out.rows[0].recheck).split(NOTE.title)).toHaveLength(2);
      out = carryUnanswered(out, await build(), clock);
    }
  });

  // The second adversarial pass: today's decline leaves the count off the new row, so the earlier one said it.
  it('the page was showing 1 vomit, 7 have been counted since, and today’s check finds a decline', async () => {
    rise('refused');
    const all = mockDb.events;
    mockDb.events = all.filter((e, i) => e.event_type === 'meal' || i === all.length - 7);
    const before = await build();
    mockDb.events = all;
    await elsewhere();
    rowFails();
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain(CALL);
    expect(said(out)).toContain(`${RISE} ${MARK}`);
    expect(said(out)).not.toContain('1 in the trial');
  });

  it.each([
    ['a day has gone by with none', [2], [2], 1, 'Vomiting logged: 1 in the trial\'s 10 days, on Jul 5'],
    ['two more, still fewer a day than before', [2], [2, 5, 6], 1, 'Vomiting logged: 3 in the trial\'s 11 days, the last on Jul 9 (read earlier)'],
    ['there are none now', [2], [], 1, null],
  ])('a carried row under a refusal, its count not a rise: %s', async (_n, before, after, days, line) => {
    seed('refused');
    (readSignalCache as jest.Mock).mockResolvedValue({ findings: [], generatedAt: NOW.toISOString(), engineFlags: null });
    const base = [
      ...mockEvents.filter((e) => e.event_type === 'meal'),
      ...Array.from({ length: 20 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 4, 20 + i * 2, 9).toISOString() })),
    ];
    const at = (offsets: number[]) => [...base, ...offsets.map((d) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, 3 + d, 9).toISOString() }))];
    mockDb.events = at(before);
    const first = await build();
    expect(said(first)).toContain('Vomiting logged: 1 in the trial');
    mockDb.events = at(after);
    const later = new Date(2026, 6, 12 + days, 20);
    jest.setSystemTime(later);
    await loadDietTrialFacts({ pet: { id: 'pet-1', name: 'Mochi', species: 'cat' }, signalsV2: true, nowMs: later.getTime() });
    rowFails();
    const out = carryUnanswered(first, await build(), { petName: 'Mochi', nowMs: later.getTime() });
    expect(said(out)).toContain(CALL);
    if (line) expect(said(out)).toContain(line);
    else expect(said(out)).not.toContain('Vomiting');
  });

  it('a rise the Signal’s own row says is not said again by the row carried beside it', async () => {
    rise();
    const own = { rank: 0, text: 'SIGNAL RISE', finding: { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', trialDayNumber: 10, pooledTrialCount: 7, pooledBaselineCount: 0 } };
    (readSignalCache as jest.Mock).mockResolvedValue({ findings: [own], generatedAt: NOW.toISOString(), engineFlags: null });
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
    const before = await build();
    (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain('SIGNAL RISE');
    expect(said(out)).not.toContain(RISE);
  });

  it('a carried row drops a rise and a note that a later read no longer found', async () => {
    rise('refused');
    (trialDietNote as jest.Mock).mockReturnValue(NOTE);
    const before = await build();
    expect(said(before)).toContain('7 in the trial');
    mockDb.events = mockDb.events.filter((e) => e.event_type === 'meal');
    (trialDietNote as jest.Mock).mockReturnValue(null);
    await elsewhere();
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain(CALL);
    expect(said(out)).not.toContain('7 in the trial');
    expect(JSON.stringify(out.rows.map((r) => r.recheck))).not.toContain(NOTE.title);
  });

  const decline = () => (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] });
  const eatingAgain = () => (getIntakeDecline as jest.Mock).mockResolvedValue({ status: 'none', flags: [] });

  it('an earlier decline’s row does not take the rise off the page', async () => {
    rise();
    decline();
    const before = await build();
    // The page read whole says the rise beside the decline (CUL-3660), as today's.
    expect(said(before)).toContain(RISE);
    expect(said(before)).not.toContain('read earlier');
    eatingAgain();
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain(CALL);
    expect(said(out)).toContain(RISE);
    expect(said(out)).toContain('from the trial, read earlier');
  });

  // Adversarial pass 1 (CUL-3660): today's rise carries no date, so it never takes the dated count off.
  it.each(['FROM diet_trials', 'FROM meals m'])('a refusal’s dated count stays beside today’s decline and its rise: %s failed', async (part) => {
    rise('refused');
    const before = await build();
    const dated = "Vomiting logged: 7 in the trial's 10 days, the last on Jul 10";
    expect(said(before)).toContain(dated);
    decline();
    mockDb.fails = [part];
    let out = carryUnanswered(before, await build(), clock);
    for (let n = 0; n < 2; n += 1) {
      expect(said(out)).toContain(CALL);
      expect(said(out).split(dated)).toHaveLength(2);
      expect(said(out).split(RISE)).toHaveLength(2);
      out = carryUnanswered(out, await build(), clock);
    }
  });

  it('a refusal’s count that has moved is the newer one, dated, before the rise', async () => {
    rise('refused');
    const all = mockDb.events;
    mockDb.events = all.filter((e, i) => e.event_type === 'meal' || i === all.length - 7);
    const before = await build();
    mockDb.events = all;
    await elsewhere();
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    const symptoms = out.rows.flatMap((r) => r.recheck?.questions ?? []).filter((q) => q.key === 'symptoms');
    expect(symptoms.map((q) => q.answers.map((a) => a.text))).toEqual([
      ["Vomiting logged: 7 in the trial's 10 days, the last on Jul 10 (read earlier)", `${RISE} ${MARK}`],
    ]);
  });

  // Adversarial pass 2 (CUL-3660).
  const signalRise = (n: number) => (readSignalCache as jest.Mock).mockResolvedValue({
    findings: [{ rank: 0, text: 'SIGNAL RISE', finding: { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', trialDayNumber: 10, pooledTrialCount: n, pooledBaselineCount: 0 } }],
    generatedAt: NOW.toISOString(), engineFlags: null,
  });
  it.each([['has not moved', false], ['has moved', true]])('a rise the Signal’s row said once comes back when that row goes: the count %s', async (_n, moves) => {
    rise('refused');
    const all = mockDb.events;
    if (moves) mockDb.events = all.filter((e, i) => e.event_type === 'meal' || i === all.length - 7);
    let out = await build();
    mockDb.events = all;
    await elsewhere();
    rowFails();
    signalRise(7);
    out = carryUnanswered(out, await build(), clock);
    expect(said(out)).toContain('SIGNAL RISE');
    expect(said(out)).not.toContain(RISE);
    expect(said(out)).toContain('Vomiting logged: 7');
    (readSignalCache as jest.Mock).mockResolvedValue({ findings: [], generatedAt: NOW.toISOString(), engineFlags: null });
    for (let n = 0; n < 2; n += 1) {
      out = carryUnanswered(out, await build(), clock);
      expect(said(out)).toContain(CALL);
      expect(said(out)).toContain('Vomiting logged: 7');
      expect(said(out).split(RISE)).toHaveLength(2);
    }
  });

  describe('a carried row, handed each page directly', () => {
    const at = { trialDayNumber: 84, trialCount: 9, trialLastEpisodeDayIndex: 20644, baselineCount: 8, trialLoggedDays: 84, baselineLoggedDays: 49, baselineWindowDays: 49, densityComparable: true };
    const COUNT = 'Vomiting logged: 9 in the trial\'s 84 days, the last on Jul 10 (read earlier)';
    const LONG = 'Vomiting: 9 in the trial\'s 84 days · 8 in the 49 days before.';
    type Page = Awaited<ReturnType<typeof build>>;
    type Answer = { text: string; label: null; role: 'fact'; dated?: true };
    const page = async (answers: Answer[] | null, counts: typeof at, latest: { riseLine: string | null; countLine: string | null }): Promise<Page> => {
      rise('refused');
      const whole = await build();
      const row = whole.rows.find((r) => r.source === 'trial')!;
      const others = row.recheck!.questions.filter((q) => q.key !== 'symptoms');
      const questions = answers ? [...others, { key: 'symptoms' as const, question: 'q', doseList: null, answers }] : others;
      return {
        ...whole, trialUnavailable: true,
        rows: [{ ...row, trialSaid: { counts, note: null }, trialSafetyRead: false, recheck: { ...row.recheck!, questions } }],
        trialLatest: { trialId: row.trialId ?? null, counts, note: null, ...latest },
      };
    };
    const none = (p: Page): Page => ({ ...p, rows: [] });
    const symptoms = (p: Page) => p.rows.flatMap((r) => r.recheck?.questions ?? []).filter((q) => q.key === 'symptoms').map((q) => q.answers.map((a) => a.text));
    const dated: Answer = { text: 'DATED', label: null, role: 'fact', dated: true };

    it('more in all but fewer a day is never added beside a refusal’s dated count', async () => {
      const latest = { riseLine: LONG, countLine: COUNT };
      const before = await page([dated], at, latest);
      expect(symptoms(carryUnanswered(before, none(before), clock))).toEqual([['DATED']]);
    });

    it('a dated count the carry added stays when today’s row says an undated rise', async () => {
      const before = await page(null, { ...at, trialCount: 1 }, { riseLine: null, countLine: null });
      const newer = await page(null, at, { riseLine: null, countLine: COUNT });
      const added = carryUnanswered(before, none(newer), clock);
      expect(symptoms(added)).toEqual([[COUNT]]);
      const today = await page([{ text: 'TODAY RISE', label: null, role: 'fact' }], at, { riseLine: LONG, countLine: COUNT });
      today.rows[0] = { ...today.rows[0], recheck: { ...today.rows[0].recheck!, questions: today.rows[0].recheck!.questions.filter((q) => q.key === 'symptoms') } };
      expect(symptoms(carryUnanswered(added, today, clock)).flat().sort()).toEqual(['TODAY RISE', COUNT].sort());
    });

    it('today’s own dated count takes the earlier one off', async () => {
      const latest = { riseLine: null, countLine: COUNT };
      const before = await page([dated], at, latest);
      const today = await page([{ ...dated, text: 'TODAY DATED' }], at, latest);
      today.rows[0] = { ...today.rows[0], recheck: { ...today.rows[0].recheck!, questions: today.rows[0].recheck!.questions.filter((q) => q.key === 'symptoms') } };
      expect(symptoms(carryUnanswered(before, today, clock))).toEqual([['TODAY DATED']]);
    });
  });

  it('a rise a day that a decline’s row left out is added to it, marked', async () => {
    rise();
    // Ten in the 49 days before, nine in the trial's ten.
    mockDb.events = [
      ...mockEvents,
      ...Array.from({ length: 8 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, i < 2 ? 3 + i : 4 + i, 9).toISOString() })),
    ];
    decline();
    const before = await build();
    expect(said(before)).not.toContain('Vomiting');
    eatingAgain();
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain(CALL);
    expect(said(out)).toContain(`Vomiting: 9 in the trial's 10 days. ${MARK}`);
  });

  // CUL-3678, CUL-3681, CUL-3686.
  const signalSays = (day: number, n: number, before: number) => (readSignalCache as jest.Mock).mockResolvedValue({
    findings: [{ rank: 0, text: 'SIGNAL RISE', finding: { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', trialDayNumber: day, pooledTrialCount: n, pooledBaselineCount: before } }],
    generatedAt: NOW.toISOString(), engineFlags: null,
  });
  const signalQuiet = () => (readSignalCache as jest.Mock).mockResolvedValue({ findings: [], generatedAt: NOW.toISOString(), engineFlags: null });
  const DATED = "Vomiting logged: 7 in the trial's 10 days, the last on Jul 10";
  /** Nine vomits in the trial's 84 days, eight in the 49 before: more in all, fewer a day. */
  const long = (rating = 'all') => {
    seed(rating);
    mockAllowed.allowed_from = '2026-04-20';
    mockDb.trial = { ...mockDb.trial, started_at: '2026-04-20' };
    const day = (i: number, h: number) => new Date(2026, 2, 2 + i, h).toISOString();
    mockDb.events = [
      ...Array.from({ length: 133 }, (_, i) => ({ event_type: 'meal', occurred_at: day(i, 8) })),
      ...Array.from({ length: 8 }, (_, i) => ({ event_type: 'vomit', occurred_at: day(3 + i * 5, 9) })),
      ...Array.from({ length: 9 }, (_, i) => ({ event_type: 'vomit', occurred_at: day(55 + i * 8, 9) })),
    ];
    mockDb.feedings = Array.from({ length: 84 }, (_, i) => ({ ...mockDb.feedings[0], event_id: `m${i}`, occurred_at: day(49 + i, 8) }));
    signalQuiet();
  };
  const BEFORE = '8 in the 49 days before';
  afterEach(() => { mockAllowed.allowed_from = '2026-07-03'; });

  it('a Signal card with the same counts leaves a refusal its count and last date', async () => {
    rise('refused');
    signalSays(10, 7, 0);
    const out = await build();
    expect(said(out)).toContain('SIGNAL RISE');
    expect(said(out)).toContain(DATED);
    expect(said(out)).not.toContain(RISE);
    expect(trialRows(out)[0].recheck!.questions.filter((q) => q.key === 'symptoms')).toHaveLength(1);
  });

  it.each([['the row', 'FROM diet_trials'], ['the meals', 'FROM meals m']])('that date stays when the trial then fails (%s), whether or not the Signal card stays', async (_n, part) => {
    rise('refused');
    signalSays(10, 7, 0);
    const before = await build();
    mockDb.fails = [part];
    let out = carryUnanswered(before, await build(), clock);
    for (let n = 0; n < 4; n += 1) {
      expect(said(out)).toContain(CALL);
      expect(said(out)).toContain(DATED);
      expect(said(out).split(RISE).length).toBeLessThan(3);
      if (n === 1) signalQuiet();
      out = carryUnanswered(out, await build(), clock);
    }
  });

  it('more in all, fewer a day: a calm trial read whole still compares, and a decline’s row says nothing', async () => {
    long();
    expect(said(await build())).toContain(`Vomiting: 9 in the trial's 84 days · ${BEFORE}`);
    decline();
    expect(said(await build())).not.toContain('Vomiting');
  });

  it('more in all, fewer a day: the decline’s row carried past a failed read gains the count alone', async () => {
    long();
    decline();
    const before = await build();
    eatingAgain();
    rowFails();
    let out = carryUnanswered(before, await build(), clock);
    for (let n = 0; n < 2; n += 1) {
      expect(said(out)).toContain(CALL);
      expect(said(out)).toContain(`Vomiting: 9 in the trial's 84 days. ${MARK}`);
      expect(said(out)).not.toContain(BEFORE);
      out = carryUnanswered(out, await build(), clock);
    }
  });

  it.each([['today', false], ['held from before', true]])('more in all, fewer a day, counted %s: only the pet’s own check finds the decline', async (_n, held) => {
    long();
    if (held) { await elsewhere(); rowFails(); }
    // The pet's own check asks first, then the trial's.
    const found = { status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] };
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked')).mockResolvedValueOnce(found);
    const out = await build();
    expect(out.rows.map((r) => [r.source, r.isSafety])).toEqual([['intake', true], ['trial', false]]);
    expect(said(out)).toContain(held ? `"Vomiting: 9 in the trial's 84 days. ${MARK}"` : `"Vomiting: 9 in the trial's 84 days."`);
    expect(said(out)).not.toContain(BEFORE);
  });

  it('a raw fall says nothing under a decline only the pet’s own check found', async () => {
    seed('all');
    signalQuiet();
    const found = { status: 'watch', flags: [{ trigger: 'consecutive_low', refusedFoodLabel: null, daysBelowBaseline: 1 }] };
    (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked')).mockResolvedValueOnce(found);
    const out = await build();
    expect(out.rows.map((r) => r.source)).toEqual(['intake', 'trial']);
    expect(said(out)).not.toContain('Vomiting');
  });

  it('more in all, fewer a day: a refusal held while the meals fail says its dated count once', async () => {
    long('refused');
    const before = await build();
    expect(said(before)).toContain("Vomiting logged: 9 in the trial's 84 days");
    mockDb.fails = ['FROM meals m'];
    const now = await build();
    for (const page of [now, carryUnanswered(before, now, clock)]) {
      expect(said(page)).toContain(CALL);
      expect(said(page).split("9 in the trial's 84 days")).toHaveLength(2);
      expect(said(page)).toContain('Vomiting logged: 9');
      expect(said(page)).not.toContain(BEFORE);
    }
  });

  it('more in all, fewer a day: a count that moved goes on dated, with no comparison', async () => {
    long('refused');
    const all = mockDb.events;
    mockDb.events = all.slice(0, -1);
    const before = await build();
    mockDb.events = all;
    await elsewhere();
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain("Vomiting logged: 9 in the trial's 84 days");
    expect(said(out)).not.toContain(BEFORE);
    expect(said(out)).not.toContain('Vomiting logged: 8');
    expect(said(out).split("9 in the trial's 84 days")).toHaveLength(2);
  });

  describe('a count another row said for one rebuild (CUL-3686)', () => {
    const three = "Vomiting logged: 3 in the trial's 10 days, the last on Jul 9 (read earlier)";
    const vomits = (days: number[]) => [
      ...mockEvents.filter((e) => e.event_type === 'meal'),
      ...Array.from({ length: 20 }, (_, i) => ({ event_type: 'vomit', occurred_at: new Date(2026, 4, 20 + i * 2, 9).toISOString() })),
      ...days.map((d) => ({ event_type: 'vomit', occurred_at: new Date(2026, 6, d, 9).toISOString() })),
    ];

    it('today’s calm row said it, and goes: the decline’s row has it, dated', async () => {
      rise();
      mockDb.events = vomits([5]);
      decline();
      const before = await build();
      expect(said(before)).not.toContain('Vomiting');
      mockDb.events = vomits([5, 7, 9]);
      eatingAgain();
      mockDb.fails = ['FROM meals m'];
      let out = carryUnanswered(before, await build(), clock);
      expect(said(out)).toContain(`"Vomiting: 3 in the trial's 10 days."`);
      expect(said(out)).toContain(three);
      rowFails();
      for (let n = 0; n < 2; n += 1) {
        out = carryUnanswered(out, await build(), clock);
        expect(said(out)).toContain(CALL);
        expect(said(out).split(three)).toHaveLength(2);
      }
    });

    it('today’s calm row said it as a true rise: the date is on the decline’s row from then on', async () => {
      rise();
      const all = mockDb.events;
      mockDb.events = all.slice(0, -6);
      decline();
      let out = await build();
      mockDb.events = all;
      eatingAgain();
      mockDb.fails = ['FROM meals m'];
      for (let n = 0; n < 3; n += 1) {
        out = carryUnanswered(out, await build(), clock);
        expect(said(out)).toContain(CALL);
        expect(said(out)).toContain(`${DATED} (read earlier)`);
        expect(said(out).split(RISE)).toHaveLength(2);
        rowFails();
      }
    });

    it('a count that did not move, said by both rows, and today’s goes: the earlier row has it, dated', async () => {
      rise();
      mockDb.events = vomits([5, 7, 9]);
      decline();
      await elsewhere();
      (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked'));
      let out = await build();
      expect(said(out)).toContain(CALL);
      expect(said(out)).toContain(`"Vomiting: 3 in the trial's 10 days."`);
      eatingAgain();
      mockDb.fails = ['FROM meals m'];
      for (let n = 0; n < 3; n += 1) {
        out = carryUnanswered(out, await build(), clock);
        expect(said(out)).toContain(CALL);
        expect(said(out)).toContain(three);
        rowFails();
      }
    });

    it('today’s row said it dated, and goes: the earlier row takes it back', async () => {
      rise('refused');
      const before = await build();
      const today = await build();
      const [row] = trialRows(today);
      const symptoms = row.recheck!.questions.filter((q) => q.key === 'symptoms');
      const next: WorthRaising = { ...today, trialUnavailable: true, rows: [{ ...row, trialSafetyRead: false, isSafety: false, recheck: { ...row.recheck!, questions: symptoms } }] };
      const mid = carryUnanswered(before, next, clock);
      expect(said(mid).split('Vomiting logged: 7')).toHaveLength(2);
      const again = carryUnanswered(mid, next, clock);
      expect(said(again).split('Vomiting logged: 7')).toHaveLength(2);
      rowFails();
      const out = carryUnanswered(again, { ...(await build()), rows: [] }, clock);
      expect(said(out)).toContain(`${DATED} (read earlier)`);
      expect(said(out)).toContain(RISE);
    });
  });

  it('two rows kept from earlier say one true rise once', async () => {
    rise('refused');
    let out = await build();
    decline();
    rowFails();
    out = carryUnanswered(out, await build(), clock);
    eatingAgain();
    for (let n = 0; n < 3; n += 1) {
      out = carryUnanswered(out, await build(), clock);
      expect(trialRows(out).length).toBeGreaterThan(1);
      expect(said(out).split(RISE)).toHaveLength(2);
      expect(said(out)).toContain(DATED);
    }
  });

  it.each([['more than before', 7], ['fewer than before', 1]])('a refusal whose vomits alone fail to read says the count this phone has, dated: %s', async (_n, n) => {
    rise('refused');
    if (n === 1) mockDb.events = mockEvents;
    let out = await build();
    const line = n === 1 ? "Vomiting logged: 1 in the trial's 10 days, on Jul 5" : DATED;
    expect(said(out)).toContain(line);
    for (const part of ['SELECT event_type, occurred_at FROM events', 'FROM diet_trials', 'SELECT event_type, occurred_at FROM events']) {
      mockDb.fails = [part];
      out = carryUnanswered(out, await build(), clock);
      expect(said(out)).toContain(CALL);
      expect(said(out).split(`${line} (read earlier)`)).toHaveLength(2);
      expect(said(out)).not.toContain('49 days before.');
    }
  });

  it('two rows kept from earlier say one dated count once, and the second takes it back when the first goes', async () => {
    rise('refused');
    const whole = await build();
    const [row] = trialRows(whole);
    rowFails();
    const next: WorthRaising = { ...(await build()), rows: [] };
    // The second row's count was itself added from an earlier read, so it says so.
    const other = { ...(JSON.parse(JSON.stringify(row).replace(DATED, `${DATED} (read earlier)`)) as typeof row), id: 'other' };
    const both = carryUnanswered({ ...whole, rows: [row, other] }, next, clock);
    expect(trialRows(both)).toHaveLength(2);
    expect(said(both).split(DATED)).toHaveLength(2);
    const again = carryUnanswered(both, next, clock);
    expect(said(again).split(DATED)).toHaveLength(2);
    const second = again.rows.filter((r) => !JSON.stringify(r).includes(DATED));
    expect(second).toHaveLength(1);
    expect(said(carryUnanswered({ ...again, rows: second }, next, clock))).toContain(DATED);
  });

  it('a count read while the page waits on the screens’ sentences is the one a kept row says', async () => {
    rise('refused');
    const all = mockDb.events;
    mockDb.events = all.slice(0, -1);
    const before = await build();
    expect(said(before)).toContain('Vomiting logged: 6');
    (readScreenSentences as jest.Mock).mockImplementationOnce(async () => {
      mockDb.fails = [];
      mockDb.events = all;
      await elsewhere();
      return new Map();
    });
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain(DATED);
    expect(said(out)).not.toContain('Vomiting logged: 6');
  });

  // Adversarial pass 2.
  it('a refusal known from another screen keeps its newest dated count when the trial’s row then fails', async () => {
    seed('refused');
    signalQuiet();
    const all = mockEvents;
    mockDb.events = all;
    await elsewhere();
    rowFails();
    let out = await build();
    expect(said(out)).toContain("Vomiting logged: 1 in the trial's 10 days, on Jul 5 (read earlier)");
    mockDb.events = [...all, { event_type: 'vomit', occurred_at: new Date(2026, 6, 9, 9).toISOString() }];
    mockDb.fails = [];
    await elsewhere();
    decline();
    mockDb.fails = ['FROM meals m'];
    out = carryUnanswered(out, await build(), clock);
    const two = "Vomiting logged: 2 in the trial's 10 days, the last on Jul 9 (read earlier)";
    expect(said(out)).toContain(two);
    rowFails();
    for (let n = 0; n < 2; n += 1) {
      out = carryUnanswered(out, await build(), clock);
      expect(said(out)).toContain(CALL);
      expect(said(out)).toContain(two);
      eatingAgain();
    }
  });

  it('a count that lands while the page waits is the one a refusal’s own row says', async () => {
    seed('refused');
    signalQuiet();
    await build();
    (readScreenSentences as jest.Mock).mockImplementationOnce(async () => {
      mockDb.fails = [];
      mockDb.events = [...mockEvents, { event_type: 'vomit', occurred_at: new Date(2026, 6, 9, 9).toISOString() }];
      await elsewhere();
      return new Map();
    });
    mockDb.fails = ['SELECT event_type, occurred_at FROM events'];
    const out = await build();
    expect(said(out)).toContain("Vomiting logged: 2 in the trial's 10 days, the last on Jul 9 (read earlier)");
    expect(said(out)).not.toContain('Vomiting logged: 1');
  });

  it.each([['the vomits', 'SELECT event_type, occurred_at FROM events'], ['the trial’s row', 'FROM diet_trials']])('a count that lands while the page waits replaces a held rise, dated: %s failed', async (_n, part) => {
    rise('refused');
    const all = mockDb.events;
    mockDb.events = all.slice(0, -4);
    await elsewhere();
    (readScreenSentences as jest.Mock).mockImplementationOnce(async () => {
      mockDb.fails = [];
      mockDb.events = all;
      await elsewhere();
      mockDb.fails = [part];
      return new Map();
    });
    mockDb.fails = [part];
    const out = await build();
    expect(said(out)).toContain(CALL);
    expect(said(out)).toContain(`${DATED} (read earlier)`);
    expect(said(out)).toContain(`${RISE} ${MARK}`);
    expect(said(out)).not.toContain('3 in the trial');
  });

  it('a refusal’s row that gains a rise gains its last date too', async () => {
    rise('refused');
    mockDb.fails = ['SELECT event_type, occurred_at FROM events'];
    const before = await build();
    expect(said(before)).not.toContain('Vomiting');
    mockDb.fails = [];
    await elsewhere();
    rowFails();
    const out = carryUnanswered(before, await build(), clock);
    expect(said(out)).toContain(`${DATED} (read earlier)`);
    expect(said(out)).toContain(`${RISE} ${MARK}`);
  });

  it('a row built on an older count does not take the newer one off a kept row', async () => {
    rise('refused');
    const whole = await build();
    const [row] = trialRows(whole);
    const older = { ...row.trialSaid!.counts!, trialCount: 3 };
    const text = "Vomiting logged: 3 in the trial's 10 days, the last on Jul 6";
    const today = {
      ...(JSON.parse(JSON.stringify(row).replace(DATED, text)) as typeof row), id: 'today', isSafety: false, trialSafetyRead: false, trialSaid: { counts: older, note: null },
    };
    today.recheck!.questions = today.recheck!.questions.filter((q) => q.key === 'symptoms');
    const out = carryUnanswered(whole, { ...whole, trialUnavailable: true, rows: [today] }, clock);
    expect(said(out)).toContain(text);
    expect(said(out)).toContain(DATED);
  });

  it('a count said from memory goes once another screen reads the trial as ended', async () => {
    seed('refused');
    signalQuiet();
    let out = await build();
    mockDb.fails = ['SELECT event_type, occurred_at FROM events'];
    out = carryUnanswered(out, await build(), clock);
    expect(said(out)).toContain('Vomiting logged: 1');
    mockDb.fails = [];
    mockDb.trial = { ...mockDb.trial, status: 'completed', ended_at: '2026-07-12' };
    await elsewhere();
    rowFails();
    out = carryUnanswered(out, await build(), clock);
    expect(said(out)).toContain(CALL);
    expect(said(out)).not.toContain('Vomiting');
  });

  // The three together: every order of two rebuilds after a refusal with a dated count.
  it('no order of rebuilds loses the date or the newer count, or prints a fall beside the warning', async () => {
    const steps: Record<string, () => void> = {
      row: rowFails,
      meals: () => { mockDb.fails = ['FROM meals m']; },
      counts: () => { mockDb.fails = ['SELECT event_type, occurred_at FROM events']; },
      check: () => { rowFails(); (getIntakeDecline as jest.Mock).mockRejectedValue(new Error('database is locked')); },
      declineRow: () => { decline(); rowFails(); },
      declineMeals: () => { decline(); mockDb.fails = ['FROM meals m']; },
    };
    const names = Object.keys(steps);
    const bad: string[] = [];
    for (const [seeded, day, n, base] of [[() => rise('refused'), 10, 7, 0], [() => long('refused'), 84, 9, 8]] as const) {
      for (const moves of [false, true]) for (const card of ['none', 'always', 'once']) {
        for (const a of names) for (const b of names) {
          clearTrialWarnings();
          seeded();
          eatingAgain();
          const all = mockDb.events;
          if (moves) mockDb.events = all.slice(0, -1);
          if (card !== 'none') signalSays(day, moves ? n - 1 : n, base);
          let out = await build();
          if (moves) { mockDb.events = all; await elsewhere(); if (card === 'always') signalSays(day, n, base); }
          for (const [i, step] of [a, b].entries()) {
            mockDb.fails = [];
            eatingAgain();
            if (i === 1 && card === 'once') signalQuiet();
            steps[step]();
            out = carryUnanswered(out, await build(), clock);
            const text = said(out);
            const ok = text.includes(CALL) && text.includes(`Vomiting logged: ${n} in`) && !text.includes(BEFORE) &&
              !text.includes(`: ${n - 1} in the trial`) && text.split(RISE).length < 3;
            if (!ok) bad.push([day, moves, card, a, b, i].join(' '));
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
