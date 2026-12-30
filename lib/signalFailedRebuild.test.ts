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

  it('a part it could not read is said', async () => {
    await failsOver(built(5, [steady]), built(1, [null]));
    expect(lastAnsweredSignal('nyx')?.row?.findingsUnreadable).toBe(true);
  });

  it('a warning both hold takes the form that asks for more, from either side', async () => {
    await failsOver(built(5, [eating()]), built(1, [eating({ daysBelowBaseline: 4 })]));
    expect(finding('intake_decline')).toMatchObject({ daysBelowBaseline: 4 });
    cancelPendingSignalRegens();
    await failsOver(built(5, [eating({ daysBelowBaseline: 4 })]), built(1, [eating()]));
    expect(finding('intake_decline')).toMatchObject({ daysBelowBaseline: 4 });
  });

  it('a warning added to a row past its expiry lasts as long as the build it came from', async () => {
    const now = built(1, [vomiting], 6);
    await failsOver(built(30, [], -1), now);
    expect(lastAnsweredSignal('nyx')?.row?.expiresAt).toBe(now.expires_at);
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
