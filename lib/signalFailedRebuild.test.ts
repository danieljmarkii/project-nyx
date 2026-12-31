// A rebuild that saved nothing still reads the saved Signal (CUL-3534), over the REAL shared row: only
// the network and the phone's own tables are stood in for. That read may add a warning. It never takes
// one down, never puts a calm line up, and never starts another build.
import { supabase } from './supabase';
import {
  cancelPendingSignalRegens, lastAnsweredSignal, onSignalAnswered, readSignalCache, regenerateSignal,
  signalThatCounts, triggerSignalRegenDebounced, type SignalFinding,
} from './signal';
import { notifySignedOut } from './signOutEpoch';
import { clearSignalUnseen } from './signalUnseen';
import { useSyncStore } from '../store/syncStore';

jest.mock('./supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));
jest.mock('./sync', () => ({
  syncPendingEvents: jest.fn(async () => undefined),
  syncPendingMeals: jest.fn(async () => undefined),
}));
jest.mock('./readCopy', () => ({ readNearBuild: jest.fn(async () => null) }));
jest.mock('./vetVisits', () => ({ visitMovedNearBuild: jest.fn(async () => null) }));
jest.mock('./signalUnseen', () => ({
  markSignalUnseen: jest.fn(async () => undefined),
  readSignalUnseenToken: jest.fn(async () => 'owed'),
  clearSignalUnseen: jest.fn(async () => undefined),
  visitPushInFlight: () => false,
}));

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const card = (finding: Record<string, unknown>) => ({ rank: 0, text: 'placeholder', finding });
const eating = (over: Record<string, unknown> = {}) => card({
  type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 2,
  refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: '2026-12-30T06:00:00.000Z', ...over,
});
const vomiting = card({ type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'vomit', currentCount: 5, currentDays: 4, priorCount: 1, priorDays: 1, trigger: 'more_episodes', tier: 'firm', windowDays: 7 });
const steady = card({ type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', direction: 'improving' });
const built = (hoursAgo: number, findings: unknown[], endsInHours = 1) => ({
  signal_text: null, is_building: false, findings, coverage: [], engine_flags: null,
  generated_at: iso(Date.now() - hoursAgo * HOUR), expires_at: iso(Date.now() + endsInHours * HOUR),
});

const from = supabase.from as jest.Mock;
const invoke = supabase.functions.invoke as jest.Mock;
const CONFLICT = { data: null, error: { message: 'Edge Function returned a non-2xx status code' } };
let saved: () => Promise<{ data: unknown; error: unknown }>;
const holds = (row: unknown) => { saved = async () => ({ data: row, error: null }); };
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const types = () => (lastAnsweredSignal('nyx')?.row?.findings ?? []).map((f) => f.finding.type);
const finding = (type: SignalFinding['type']) => lastAnsweredSignal('nyx')?.row?.findings.find((f) => f.finding.type === type)?.finding;

/** The phone holds `held`; another phone then saves `now`; this phone's rebuild fails. */
async function failsOver(held: unknown, now: unknown) {
  holds(held);
  await readSignalCache('nyx');
  holds(now);
  const before = lastAnsweredSignal('nyx');
  await regenerateSignal('nyx', 'log');
  await settle();
  return before;
}

let warn: jest.SpyInstance;
beforeEach(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  cancelPendingSignalRegens();
  useSyncStore.setState({ signalTick: 0, signalAcknowledging: {} });
  jest.clearAllMocks();
  invoke.mockResolvedValue(CONFLICT);
  from.mockImplementation(() => {
    const chain: Record<string, unknown> = {};
    for (const step of ['select', 'eq', 'order', 'limit']) chain[step] = () => chain;
    chain.maybeSingle = () => saved();
    return chain;
  });
});
afterEach(() => warn.mockRestore());

describe('what the read after a failed rebuild brings', () => {
  it.each([
    ['the server says a newer Signal was saved (409)', async () => CONFLICT],
    ['the request throws', async () => { throw new Error('network'); }],
    ['the cap was reached, so nothing was saved', async () => ({ data: { cap_reached: true }, error: null })],
  ])('the saved row\'s new warning is in hand at once: %s', async (_why, reply) => {
    invoke.mockImplementation(reply);
    await failsOver(built(5, []), built(1, [vomiting]));
    expect(types()).toEqual(['symptom_worsening']);
  });

  it('with no row in hand, its warnings show and its calm lines wait', async () => {
    holds(built(1, [vomiting, steady]));
    await regenerateSignal('nyx', 'log');
    await settle();
    expect(signalThatCounts(lastAnsweredSignal('nyx')!)?.findings.map((f) => f.finding.type)).toEqual(['symptom_worsening']);
  });

  it('a part it could not read is said, with no calm line beside it', async () => {
    await failsOver(built(5, [eating(), steady]), built(1, [null]));
    expect(lastAnsweredSignal('nyx')?.row?.findingsUnreadable).toBe(true);
    expect(types()).toEqual(['intake_decline']);
  });

  // CUL-3650: compared with when this read landed, not when it was asked.
  it('a part it could not read stays said until a whole read asked after it landed', async () => {
    const whole = built(1, [eating()]);
    const replies: ((row: unknown) => void)[] = [];
    holds(whole);
    await readSignalCache('nyx');
    saved = () => new Promise((resolve) => { replies.push((data) => resolve({ data, error: null })); });
    await regenerateSignal('nyx', 'log');
    await settle();
    const early = readSignalCache('nyx');
    replies[0]({ ...whole, findings: [null] });
    await settle();
    replies[1](whole);
    await early;
    expect([lastAnsweredSignal('nyx')?.row?.findingsUnreadable, types()]).toEqual([true, ['intake_decline']]);
    holds(whole);
    await readSignalCache('nyx');
    expect([lastAnsweredSignal('nyx')?.row?.findingsUnreadable, types()]).toEqual([undefined, ['intake_decline']]);
  });

  it('its damage never makes an ordinary read, asked before it, the last word with a calm line (CUL-3650)', async () => {
    const replies: ((row: unknown) => void)[] = [];
    holds(built(1, [null]));
    await readSignalCache('nyx');
    saved = () => new Promise((resolve) => { replies.push((data) => resolve({ data, error: null })); });
    const early = readSignalCache('nyx');
    await regenerateSignal('nyx', 'log');
    await settle();
    replies[1](built(1, [null]));
    await settle();
    replies[0](built(1, []));
    await early;
    expect(lastAnsweredSignal('nyx')).toMatchObject({ lastWord: false, row: { findingsUnreadable: true } });
  });

  it('the line coming off is not itself news, which a screen would take for a new answer: it goes with the next row kept (CUL-3650)', async () => {
    const replies: ((row: unknown) => void)[] = [];
    saved = () => new Promise((resolve) => { replies.push((data) => resolve({ data, error: null })); });
    await regenerateSignal('nyx', 'log');
    await settle();
    void readSignalCache('nyx');
    replies[0](built(1, [null]));
    await settle();
    void readSignalCache('nyx');
    replies[1](built(1, [steady]));
    await settle();
    const inHand = lastAnsweredSignal('nyx');
    expect(inHand).toMatchObject({ lastWord: true, row: { findingsUnreadable: true } });
    replies[2](built(5, []));
    await settle();
    expect(lastAnsweredSignal('nyx')).toBe(inHand);
    holds(built(1, [steady]));
    await readSignalCache('nyx');
    expect([lastAnsweredSignal('nyx')?.row?.findingsUnreadable, types()]).toEqual([undefined, ['reflection']]);
  });

  it('a part unread before a sign-out is not said of what is read after it (CUL-3650)', async () => {
    holds(built(1, [null]));
    await readSignalCache('nyx');
    cancelPendingSignalRegens();
    holds(built(1, [vomiting]));
    await regenerateSignal('nyx', 'log');
    await settle();
    expect([types(), lastAnsweredSignal('nyx')?.row?.findingsUnreadable]).toEqual([['symptom_worsening'], undefined]);
  });

  // CUL-3606: a cat's second food refused, whose call comes sooner, is not the first one said later.
  it('another food refused stands beside the one in hand, whichever call comes sooner', async () => {
    const turned = (refusedFoodLabel: string, hoursAgo: number) => eating({ trigger: 'refused_normal_food', refusedFoodLabel, lastGoodMealIso: iso(Date.now() - hoursAgo * HOUR) });
    for (const [held, now] of [[2, 20], [20, 2]]) {
      await failsOver(built(5, [turned('Salmon', held)]), built(1, [turned('Chicken', now)]));
      expect(lastAnsweredSignal('nyx')?.row?.findings.map((f) => (f.finding as { refusedFoodLabel?: string }).refusedFoodLabel).sort()).toEqual(['Chicken', 'Salmon']);
      cancelPendingSignalRegens();
    }
  });

  it('a warning both hold takes the form that asks for more, from either side', async () => {
    await failsOver(built(5, [eating()]), built(1, [eating({ daysBelowBaseline: 4 })]));
    expect(finding('intake_decline')).toMatchObject({ daysBelowBaseline: 4 });
    cancelPendingSignalRegens();
    await failsOver(built(5, [eating({ daysBelowBaseline: 4 })]), built(1, [eating()]));
    expect(finding('intake_decline')).toMatchObject({ daysBelowBaseline: 4 });
  });
});

describe('it never makes the phone say less', () => {
  it.each([
    ['nothing changed', [eating(), steady], [eating(), steady]],
    ['a warning is gone from the saved row', [eating(), steady], []],
    ['the saved row has a new calm line', [], [steady]],
    ['the same warning, from a later build', [eating(), steady], [eating()]],
    ['a calm row, over a calm row', [steady], []],
  ])('what is in hand is untouched, and no screen redraws: %s', async (_what, held, now) => {
    const heard = jest.fn();
    const undo = onSignalAnswered(heard);
    holds(built(5, held));
    await readSignalCache('nyx');
    heard.mockClear();
    const before = lastAnsweredSignal('nyx');
    holds(built(1, now));
    await regenerateSignal('nyx', 'log');
    await settle();
    undo();
    expect(from).toHaveBeenCalledTimes(2);
    expect(lastAnsweredSignal('nyx')).toBe(before);
    expect(heard).not.toHaveBeenCalled();
  });

  it('a new warning goes beside the one in hand, and no calm line stays with them', async () => {
    await failsOver(built(5, [eating(), steady]), built(1, [vomiting]));
    expect(types().sort()).toEqual(['intake_decline', 'symptom_worsening']);
    expect(lastAnsweredSignal('nyx')?.lastWord).toBe(false);
  });

  it('the next ordinary read takes the server\'s row whole, as before', async () => {
    await failsOver(built(5, [eating()]), built(1, [vomiting, steady]));
    await readSignalCache('nyx');
    expect(types()).toEqual(['symptom_worsening', 'reflection']);
    expect(lastAnsweredSignal('nyx')?.lastWord).toBe(true);
  });

  // Adversarial pass 1: a later good meal starts the cat's 24 hours again, so the newer card would turn
  // into a call hours after the one in hand.
  it.each([
    ['the one in hand calls first, though the saved one counts more days', 20, 2, 2, 4],
    ['the saved one calls first, though the one in hand counts more days', 2, 20, 4, 2],
  ])('a cat\'s card never calls later than it would have: %s', async (_what, heldHours, savedHours, heldDays, savedDays) => {
    const good = (hours: number) => iso(Date.now() - hours * HOUR);
    const held = eating({ lastGoodMealIso: good(heldHours), daysBelowBaseline: heldDays });
    const now = eating({ lastGoodMealIso: good(savedHours), daysBelowBaseline: savedDays });
    await failsOver(built(5, [held]), built(1, [now]));
    expect(types()).toEqual(['intake_decline']);
    expect(finding('intake_decline')).toEqual((heldHours === 20 ? held : now).finding);
  });

  it('when both already call, the one that says more stands, whichever meal was earlier', async () => {
    const card = (hours: number, daysBelowBaseline: number) => eating({ lastGoodMealIso: iso(Date.now() - hours * HOUR), daysBelowBaseline });
    await failsOver(built(5, [card(30, 6)]), built(1, [card(40, 2)]));
    expect(finding('intake_decline')).toMatchObject({ daysBelowBaseline: 6 });
  });

  it('an ordinary row that could not be read in full does not take what was added down', async () => {
    await failsOver(built(5, []), built(1, [vomiting]));
    holds(built(0, [null]));
    await readSignalCache('nyx');
    expect(types()).toEqual(['symptom_worsening']);
    expect(lastAnsweredSignal('nyx')?.row?.findingsUnreadable).toBe(true);
    holds(built(0, []));
    await readSignalCache('nyx');
    expect(types()).toEqual([]);
  });

  // Adversarial passes 1 and 2: the ordinary reads are ordered as if this one had never been made, so
  // each ends where main ends, with what was added still on top until one asked later brings a row.
  describe('with ordinary reads still out', () => {
    type Land = (row: unknown) => Promise<void>;
    /** An ordinary read, asked now and answered when told. */
    const ask = (): Land => {
      let land!: (v: { data: unknown; error: unknown }) => void;
      saved = () => new Promise((resolve) => { land = resolve; });
      const read = readSignalCache('nyx');
      return async (row) => { land({ data: row, error: null }); await read; await settle(); };
    };
    const adds = async (row: unknown) => { holds(row); await regenerateSignal('nyx', 'log'); await settle(); };
    const reads = async (row: unknown) => { holds(row); await readSignalCache('nyx'); await settle(); };

    it('one asked before it lands after: its row is taken, nothing is asked again', async () => {
      await reads(built(5, [eating()]));
      const out = ask();
      await adds(built(1, [vomiting, steady]));
      await out(built(3, [eating({ daysBelowBaseline: 3 })]));
      expect(types().sort()).toEqual(['intake_decline', 'symptom_worsening']);
      expect(finding('intake_decline')).toMatchObject({ daysBelowBaseline: 3 });
      expect(from).toHaveBeenCalledTimes(3);
    });

    it.each([
      ['an older build', built(3, [vomiting])],
      ['a calm one', built(0.5, [steady])],
    ])('nothing in hand, then the same row read twice, then %s from a read out all along: the warning stands', async (_what, late) => {
      const out = ask();
      await adds(built(1, [eating()]));
      const row = built(1, [eating()]);
      await reads(row);
      holds(row);
      await out(late);
      expect(types()).toContain('intake_decline');
    });

    it('a calm row in hand, then an older warning from a read out before it: both stand', async () => {
      const out = ask();
      await reads(built(5, []));
      await adds(built(1, [vomiting, steady]));
      await out(built(3, [eating()]));
      expect(types().sort()).toEqual(['intake_decline', 'symptom_worsening']);
    });

    it('one asked after it lands first, with a row that could not be read in full: the warning is still added', async () => {
      await reads(built(5, []));
      let land!: (v: { data: unknown; error: unknown }) => void;
      saved = () => new Promise((resolve) => { land = resolve; });
      await regenerateSignal('nyx', 'log');
      await reads(built(0, [null]));
      land({ data: built(1, [eating()]), error: null });
      await settle();
      expect(types()).toEqual(['intake_decline']);
      expect(lastAnsweredSignal('nyx')?.row?.findingsUnreadable).toBe(true);
    });

    it('"no row" from a read out all along: the next read is still the server\'s last word', async () => {
      const out = ask();
      const row = built(1, [vomiting, steady]);
      await adds(row);
      await out(null);
      expect(types()).toContain('symptom_worsening');
      await reads(row);
      expect(lastAnsweredSignal('nyx')?.lastWord).toBe(true);
      expect(types()).toEqual(['symptom_worsening', 'reflection']);
    });

    it('a second failed rebuild keeps what the first one added', async () => {
      await reads(built(5, []));
      await adds(built(3, [eating()]));
      await adds(built(1, [vomiting]));
      expect(types().sort()).toEqual(['intake_decline', 'symptom_worsening']);
      await reads(built(1, [vomiting]));
      expect(types()).toEqual(['symptom_worsening']);
    });
  });

  it('one that lands after a newer ordinary read brings nothing back', async () => {
    holds(built(5, []));
    await readSignalCache('nyx');
    let land!: (v: { data: unknown; error: unknown }) => void;
    saved = () => new Promise((resolve) => { land = resolve; });
    await regenerateSignal('nyx', 'log');
    holds(built(1, [steady]));
    await readSignalCache('nyx');
    const newer = lastAnsweredSignal('nyx');
    land({ data: built(2, [vomiting]), error: null });
    await settle();
    expect(lastAnsweredSignal('nyx')).toBe(newer);
  });

  it('a read that fails changes nothing', async () => {
    holds(built(5, [eating(), steady]));
    await readSignalCache('nyx');
    const before = lastAnsweredSignal('nyx');
    saved = async () => ({ data: null, error: { message: 'offline' } });
    await regenerateSignal('nyx', 'log');
    await settle();
    expect(from).toHaveBeenCalledTimes(2);
    expect(lastAnsweredSignal('nyx')).toBe(before);
  });
});

describe('it starts nothing', () => {
  it('every build answers 409: one build, one read, no tick, still owed', async () => {
    jest.useFakeTimers();
    try {
      holds(built(1, [vomiting]));
      triggerSignalRegenDebounced('nyx');
      await jest.advanceTimersByTimeAsync(10 * 60_000);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(from).toHaveBeenCalledTimes(1);
      expect(useSyncStore.getState().signalTick).toBe(0);
      expect(clearSignalUnseen).not.toHaveBeenCalled();
      expect(types()).toEqual(['symptom_worsening']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a read that hangs does not hold the next rebuild', async () => {
    saved = () => new Promise(() => {});
    await regenerateSignal('nyx', 'log');
    await regenerateSignal('nyx', 'log');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('a rebuild that saved reads nothing here: the tick does', async () => {
    invoke.mockResolvedValue({ data: {}, error: null });
    await regenerateSignal('nyx', 'log');
    await settle();
    expect(from).not.toHaveBeenCalled();
    expect(useSyncStore.getState().signalTick).toBe(1);
  });
});

describe('sign out', () => {
  it('during the rebuild: the read never runs under the next account', async () => {
    let fail!: (v: unknown) => void;
    invoke.mockReturnValue(new Promise((resolve) => { fail = resolve; }));
    const run = regenerateSignal('nyx', 'log');
    await settle();
    notifySignedOut();
    cancelPendingSignalRegens();
    fail(CONFLICT);
    await run;
    await settle();
    expect(from).not.toHaveBeenCalled();
  });

  it('while a second rebuild waits behind the first: neither reads', async () => {
    let fail!: (v: unknown) => void;
    invoke.mockReturnValue(new Promise((resolve) => { fail = resolve; }));
    const runs = [regenerateSignal('nyx', 'log'), regenerateSignal('nyx', 'log')];
    await settle();
    notifySignedOut();
    cancelPendingSignalRegens();
    fail(CONFLICT);
    await Promise.all(runs);
    await settle();
    expect(from).not.toHaveBeenCalled();
  });

  it('during the read: what lands is not kept', async () => {
    let land!: (v: { data: unknown; error: unknown }) => void;
    saved = () => new Promise((resolve) => { land = resolve; });
    await regenerateSignal('nyx', 'log');
    await settle();
    notifySignedOut();
    cancelPendingSignalRegens();
    land({ data: built(1, [vomiting]), error: null });
    await settle();
    expect(lastAnsweredSignal('nyx')).toBeUndefined();
  });
});
