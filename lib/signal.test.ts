import {
  cancelPendingSignalRegens,
  readSignalCacheOrLast,
  readSignalsAndRefresh,
  regenerateSignal,
  regenerateForLandedRead,
  landedReadRebuildKey,
  LANDED_READ_RACE_MS,
  triggerSignalRegenDebounced,
  isSignalCacheStale,
  lastAnsweredSignal,
  onSignalAnswered,
  type SignalCacheRow,
} from './signal';
import { supabase } from './supabase';
import { syncPendingEvents, syncPendingMeals } from './sync';
import { useSyncStore } from '../store/syncStore';
import { notifySignedOut } from './signOutEpoch';

// signal.ts imports the real supabase client (fail-fast env check) and the sync
// queue. Replace both before signal.ts resolves them — same pattern as
// lib/profile.test.ts (from-chain stand-in) + lib/account.test.ts (thin invoke).
// These pin readSignalsAndRefresh's load-bearing properties: per-pet ISOLATION
// (one pet's cache failure must not suppress another pet's banner) and the
// stale-only, OFF-PATH freshness regen (multi-pet §4).
jest.mock('./supabase', () => ({
  supabase: { from: jest.fn(), functions: { invoke: jest.fn() } },
}));
jest.mock('./sync', () => ({
  syncPendingEvents: jest.fn().mockResolvedValue(undefined),
  syncPendingMeals: jest.fn().mockResolvedValue(undefined),
}));

// CUL-1105: whether a read landed after the Signal was built is a local copy read
// (`lib/readCopy.ts`, tested on real SQLite there). Stubbed to none, so every older case here
// runs as before.
type Near = { updatedAt: string; afterBuild: boolean } | null;
const mockReadNear = jest.fn(async (_petId: string, _since: string, _margin: number): Promise<Near> => null);
jest.mock('./readCopy', () => ({
  readNearBuild: (petId: string, since: string, margin: number) => mockReadNear(petId, since, margin),
}));
// CUL-2842: the same backstop over a visit corrected to a contact or deleted (`lib/vetVisits.ts`
// `visitMovedNearBuild`, tested on real SQLite in lib/vetContacts.test.ts). Stubbed to none.
const mockVisitMoved = jest.fn(async (_petId: string, _since: string, _margin: number): Promise<Near> => null);
jest.mock('./vetVisits', () => ({
  visitMovedNearBuild: (petId: string, since: string, margin: number) => mockVisitMoved(petId, since, margin),
}));

// CUL-2846: the "rebuild owed" marker (`lib/signalUnseen.ts`, its SQL tested on real SQLite in
// lib/signalUnseen.test.ts). A stand-in store here, so these tests drive the WIRING: who sets
// it, who reads it, and which token a rebuild settles. `mockPetUnsent` stands in for its rule
// that a row still unsent keeps the debt.
const mockOwed = new Map<string, string>();
const mockPetUnsent = new Set<string>();
let mockOweSeq = 0;
let mockOwedReadFails = false;
jest.mock('./signalUnseen', () => ({
  markSignalUnseen: async (petId: string) => {
    mockOwed.set(petId, `t${++mockOweSeq}`);
  },
  readSignalUnseenToken: async (petId: string) => {
    if (mockOwedReadFails) throw new Error('db gone');
    return mockOwed.get(petId) ?? null;
  },
  clearSignalUnseen: async (petId: string, token: string) => {
    if (mockOwed.get(petId) === token && !mockPetUnsent.has(petId)) mockOwed.delete(petId);
  },
  visitPushInFlight: () => mockVisitPushing,
}));
let mockVisitPushing = false;

const mockedFrom = supabase.from as jest.Mock;
const mockedInvoke = supabase.functions.invoke as jest.Mock;

type SignalSelectRow = {
  signal_text: string | null;
  is_building: boolean;
  findings: unknown;
  coverage: unknown;
  expires_at: string;
};
type CacheResult = { data: SignalSelectRow | null; error: { message: string } | null };

// A minimal safety finding shaped like the cached contract (lib/signal CachedFinding).
const safetyFinding = (rank = 0) => ({
  rank,
  text: 'placeholder',
  finding: {
    type: 'intake_decline',
    priorityClass: 'safety',
    trigger: 'consecutive_low',
    species: 'cat',
    daysBelowBaseline: 2,
    refusedFoodLabel: null,
    ratedMealsConsidered: 9,
  },
});

const row = (over: Partial<SignalSelectRow> = {}): SignalSelectRow => ({
  signal_text: 'x',
  is_building: false,
  findings: [safetyFinding()],
  coverage: [],
  expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(), // fresh by default
  ...over,
});

// Drive readSignalCache's chain (.select().eq('pet_id', id).order().limit().maybeSingle())
// per pet, keyed off the id passed to .eq.
function installCaches(byPet: Record<string, CacheResult>) {
  mockedFrom.mockImplementation(() => {
    let petId = '';
    const maybeSingle = () =>
      Promise.resolve(byPet[petId] ?? { data: null, error: null });
    const limit = () => ({ maybeSingle });
    const order = () => ({ limit });
    const eq = (_col: string, val: string) => {
      petId = val;
      return { order };
    };
    const select = () => ({ eq });
    return { select };
  });
}

// Let the fire-and-forget regen chain (syncPendingEvents → syncPendingMeals →
// functions.invoke) drain before asserting on it.
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  jest.clearAllMocks();
  mockedInvoke.mockResolvedValue({ error: null });
  (syncPendingEvents as jest.Mock).mockResolvedValue(undefined);
  (syncPendingMeals as jest.Mock).mockResolvedValue(undefined);
});

describe('isSignalCacheStale', () => {
  const base: SignalCacheRow = {
    signalText: 'x',
    isBuilding: false,
    findings: [],
    coverage: [],
    generatedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  it('treats a missing row as stale (a regen is due)', () => {
    expect(isSignalCacheStale(null)).toBe(true);
  });
  it('is fresh before expiry, stale at/after it', () => {
    expect(isSignalCacheStale(base)).toBe(false);
    expect(isSignalCacheStale({ ...base, expiresAt: new Date(Date.now() - 1).toISOString() })).toBe(true);
  });
  it('treats an unparseable expiry as stale (never trusts a bad timestamp)', () => {
    expect(isSignalCacheStale({ ...base, expiresAt: 'not-a-date' })).toBe(true);
  });
});

describe('readSignalCacheOrLast — the offline open (CUL-1219, GAP-7)', () => {
  beforeEach(() => cancelPendingSignalRegens());

  it('a live read answers live', async () => {
    installCaches({ P: { data: row(), error: null } });
    const read = await readSignalCacheOrLast('P');
    expect(read.fromLast).toBe(false);
    expect(read.row?.findings).toHaveLength(1);
  });

  it('a failed read after an answered one draws the last answered row, and says so', async () => {
    installCaches({ P: { data: row(), error: null } });
    await readSignalCacheOrLast('P');
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    const read = await readSignalCacheOrLast('P');
    expect(read.fromLast).toBe(true);
    expect(read.row?.findings).toHaveLength(1);
  });

  it('"no row" is an answer too: offline it stays no row, never a throw', async () => {
    installCaches({ P: { data: null, error: null } });
    await readSignalCacheOrLast('P');
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    expect(await readSignalCacheOrLast('P')).toEqual({ row: null, lastWord: false, fromLast: true });
  });

  it('a failed read with nothing ever answered still throws (the screen says it could not open)', async () => {
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('P')).rejects.toBeTruthy();
  });

  it('the kept row is per pet: another pet’s answer never stands in', async () => {
    installCaches({ A: { data: row(), error: null } });
    await readSignalCacheOrLast('A');
    installCaches({ B: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('B')).rejects.toBeTruthy();
  });

  it('a read in flight across sign-out keeps nothing: the late answer never refills the map (rls-privacy-reviewer)', async () => {
    let release: ((v: CacheResult) => void) | null = null;
    mockedFrom.mockImplementation(() => ({
      select: () => ({ eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: () => new Promise((r) => (release = r)) }) }) }) }),
    }));
    const inFlight = readSignalCacheOrLast('PET_A');
    cancelPendingSignalRegens();
    release!({ data: row({ signal_text: 'A secret finding' }), error: null });
    await inFlight;
    installCaches({ PET_A: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('PET_A')).rejects.toBeTruthy();
  });

  it('sign-out (`cancelPendingSignalRegens`, from wipeLocalSession) drops every kept row', async () => {
    installCaches({ P: { data: row(), error: null } });
    await readSignalCacheOrLast('P');
    cancelPendingSignalRegens();
    installCaches({ P: { data: null, error: { message: 'offline' } } });
    await expect(readSignalCacheOrLast('P')).rejects.toBeTruthy();
  });
});

// CUL-3465, then CUL-3501: the server saves one Signal per pet and orders its builds by their start, so
// one row is kept, whole. Each read is asked and answered by hand.
describe('two builds that overlapped: the phone shows the row the server holds, whole', () => {
  type Reply = (v: { data: unknown; error: null }) => void;
  let asks: Reply[] = [];
  const at = (minute: number) => `2026-12-29T17:0${minute}:00.000Z`;
  const stamped = (generated_at: string | null, findings: unknown[]) => ({ data: { ...row({ findings }), generated_at }, error: null });
  const built = (minute: number, findings: unknown[]) => stamped(at(minute), findings);
  const ahead = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  /** Asks a read; its answer is what the caller is handed. */
  const ask = () => {
    const read = readSignalCacheOrLast('P');
    const reply = asks[asks.length - 1];
    return async (v: { data: unknown; error: null }) => { reply(v); return (await read).row; };
  };
  const held = () => lastAnsweredSignal('P')?.row?.findings ?? [];
  const kinds = () => held().map((f) => f.finding.type);
  const entry = (finding: object, text = 'x') => ({ rank: 0, text, finding: { priorityClass: 'safety', ...finding } });
  const other = entry({ type: 'symptom_chronicity', symptomType: 'vomit', tier: 'firm' });

  beforeEach(() => {
    cancelPendingSignalRegens();
    asks = [];
    mockedFrom.mockImplementation(() => {
      const chain: Record<string, unknown> = {};
      Object.assign(chain, { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle: () => new Promise((r) => asks.push(r as Reply)) });
      return chain;
    });
  });

  /** Two reads in flight together, answered in this order. */
  const together = async (first: ReturnType<typeof built>, second: ReturnType<typeof built>) => {
    const [a, b] = [ask(), ask()];
    await a(first);
    await b(second);
  };

  describe.each([['the later start lands last', false], ['the later start lands first', true]])('%s', (_name, laterFirst) => {
    /** Then the server answers whatever the phone asks to settle it. */
    const land = async (earlier: ReturnType<typeof built>, later: ReturnType<typeof built>) => {
      await (laterFirst ? together(later, earlier) : together(earlier, later));
      for (let i = 2; i < asks.length; i += 1) { asks[i](later); await flush(); }
      expect(asks.length).toBeLessThanOrEqual(3);
      expect(lastAnsweredSignal('P')?.lastWord).toBe(true);
    };

    it('a warning it holds is up', async () => {
      await land(built(1, []), built(2, [safetyFinding()]));
      expect(kinds()).toEqual(['intake_decline']);
    });
    it('a warning it no longer holds is down', async () => {
      await land(built(1, [safetyFinding()]), built(2, []));
      expect(held()).toEqual([]);
    });
    it('its own warning alone, never the earlier build’s beside it', async () => {
      await land(built(1, [safetyFinding()]), built(2, [other]));
      expect(held()).toEqual([other]);
    });
    it('two starts in one millisecond keep the server’s order, to the microsecond', async () => {
      await land(stamped('2026-12-29T17:01:00.123456+00:00', [other]), stamped('2026-12-29T17:01:00.1239+00:00', [safetyFinding()]));
      expect(kinds()).toEqual(['intake_decline']);
    });

    // The four on CUL-3477, "What stays wrong". The row the server holds is drawn as it was saved.
    const feeding = { type: 'intake_decline', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 9 };
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    const photo = { type: 'incident_red_flag', incidentType: 'vomit', flaggedIncidentCount: 1, tier: 'call_today' };
    it.each<[string, object, object]>([
      ['a milder count, refused then vomited', { ...feeding, trigger: 'refused_then_vomited', daysBelowBaseline: 3, lastGoodMealIso: hoursAgo(3), refusedThenVomited: { episodeCount: 1 } }, { ...feeding, trigger: 'refused_then_vomited', lastGoodMealIso: hoursAgo(3), refusedThenVomited: { episodeCount: 3 } }],
      ['a milder count, sustained refusal with no meal refused outright', { ...feeding, trigger: 'sustained_refusal', lastGoodMealIso: hoursAgo(30), sustainedRefusal: { meals: 4, refused: 0 } }, { ...feeding, trigger: 'sustained_refusal', lastGoodMealIso: hoursAgo(20), sustainedRefusal: { meals: 7, refused: 0 } }],
      ['a milder count, a rise in the trial', { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', pooledTrialCount: 7, pooledBaselineCount: 6 }, { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', pooledTrialCount: 6, pooledBaselineCount: 1 }],
      ['a milder count, a shortening gap', { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit', latestGapHours: 20, priorGapHours: 24 }, { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit', latestGapHours: 22, priorGapHours: 90 }],
      ['two flags over a sentence that names one', { ...photo, flags: ['foreign_material'], mostRecentFlaggedIso: hoursAgo(5) }, { ...photo, flags: ['blood'], mostRecentFlaggedIso: hoursAgo(2) }],
      ['"a photo" for flags from two', { ...photo, flags: ['blood'], mostRecentFlaggedIso: hoursAgo(5) }, { ...photo, flags: ['foreign_material'], mostRecentFlaggedIso: hoursAgo(2) }],
      ['not eaten well in 24 hours, when the newer row knew of a good meal', { ...feeding, lastGoodMealIso: hoursAgo(30), noGoodMeal24h: true }, { ...feeding, lastGoodMealIso: hoursAgo(2) }],
    ])('never %s', async (_what, earlier, later) => {
      const [was, is] = [entry(earlier, 'earlier'), entry(later, 'later')];
      await (laterFirst ? together(built(2, [is]), built(1, [was])) : together(built(1, [was]), built(2, [is])));
      // Before the server has answered, too: the newer card is up, and any beside it is another photo's,
      // each word for word as one build said it.
      const cards = held().map(({ text, finding }) => ({ rank: 0, text, finding }));
      expect(cards[0]).toEqual(is);
      expect(cards.slice(1)).toEqual((later as { type: string }).type === 'incident_red_flag' ? [was] : []);
      asks[2](built(2, [is]));
      await flush();
      expect(held()).toEqual([is]);
    });
  });

  it('a read asked after the kept row landed is what the server holds, though it is stamped earlier', async () => {
    await ask()(built(2, [other]));
    expect((await ask()(built(1, [safetyFinding()])))?.findings).toHaveLength(1);
    expect(kinds()).toEqual(['intake_decline']);
    expect(lastAnsweredSignal('P')).toMatchObject({ lastWord: true, row: { generatedAt: at(1) } });
  });

  it('a slow read of the row that one replaced never takes its warning down', async () => {
    const slow = ask();
    await ask()(built(2, []));
    await ask()(built(1, [safetyFinding()]));
    await slow(built(2, []));
    expect(kinds()).toEqual(['intake_decline']);
  });

  it.each([['a row built later', 3], ['one that started with it', 1]])('%s, calm and asked for after, takes a warning down', async (_name, minute) => {
    await ask()(built(1, [safetyFinding()]));
    await ask()(built(minute, []));
    expect(held()).toEqual([]);
  });

  it('a calm row stamped earlier takes no warning down, slow or asked for after; the kept row is no longer the last word', async () => {
    const slow = ask();
    await ask()(built(2, [safetyFinding()]));
    await slow(built(1, []));
    expect(lastAnsweredSignal('P')?.lastWord).toBe(true);
    await ask()(built(1, []));
    expect(kinds()).toEqual(['intake_decline']);
    expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
  });

  it('a slow read of the row in hand changes neither answer', async () => {
    let slow = ask();
    await ask()(built(2, []));
    await ask()(built(1, [safetyFinding()]));
    await slow(built(1, [safetyFinding()]));
    expect(lastAnsweredSignal('P')?.lastWord).toBe(true);

    cancelPendingSignalRegens();
    slow = ask();
    await ask()(built(2, [safetyFinding()]));
    await ask()(built(1, []));
    await slow(built(2, [safetyFinding()]));
    expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
  });

  it('an earlier calm row still in flight tells no screen anything, and asks for nothing', async () => {
    const slow = ask();
    await ask()(built(2, [safetyFinding()]));
    const heard = jest.fn();
    const stop = onSignalAnswered(heard);
    await slow(built(1, []));
    stop();
    expect(heard).not.toHaveBeenCalled();
    expect(asks).toHaveLength(2);
  });

  // An earlier start looks the same as one that replaced a row dated ahead, when this phone could not
  // tell it was. So a warning stays up while the server is asked, whichever of the two landed last.
  it.each([['the warning last', true], ['the calm row last', false]])('an earlier warning and a later calm row, %s: it is up until the server answers', async (_name, warnedLast) => {
    for (const [holds, up] of [[built(1, [safetyFinding()]), 1], [built(2, []), 0]] as const) {
      cancelPendingSignalRegens();
      asks = [];
      await (warnedLast ? together(built(2, []), built(1, [safetyFinding()])) : together(built(1, [safetyFinding()]), built(2, [])));
      expect(kinds()).toEqual(['intake_decline']);
      expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
      expect(asks).toHaveLength(3);
      asks[2](holds);
      await flush();
      expect(held()).toHaveLength(up);
      expect(lastAnsweredSignal('P')?.lastWord).toBe(true);
      expect(asks).toHaveLength(3);
    }
  });

  it('a question that hangs never keeps the next one from being asked', async () => {
    await together(built(1, [safetyFinding()]), built(2, []));
    expect(asks).toHaveLength(3); // and the third never answers
    await ask()(built(2, []));
    expect(held()).toEqual([]);
    asks = [];
    await together(built(3, [safetyFinding()]), built(4, []));
    expect(asks).toHaveLength(3);
  });

  it('one that lands while the question is out makes its answer doubtful, so it is asked once more, and then no more', async () => {
    const [one, two] = [ask(), ask()];
    await ask()(built(3, []));
    await one(built(1, [safetyFinding()]));
    await two(built(2, [other]));
    expect(asks).toHaveLength(4);
    asks[3](built(3, []));
    await flush();
    expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
    expect(asks).toHaveLength(5);
    asks[4](built(3, []));
    await flush();
    expect(lastAnsweredSignal('P')).toMatchObject({ lastWord: true, row: { generatedAt: at(3) } });
    expect(asks).toHaveLength(5);
  });

  it('a question that fails leaves the row in hand unconfirmed, and the next read settles it', async () => {
    const slow = ask();
    await ask()(built(2, []));
    await slow(built(1, [safetyFinding()]));
    asks[2]({ data: null, error: { message: 'offline' } } as never);
    await flush();
    expect(kinds()).toEqual(['intake_decline']);
    expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
    // And two more in flight ask again.
    await together(built(3, []), built(2, [other]));
    expect(asks).toHaveLength(6);
    asks[5](built(3, []));
    await flush();
    expect(lastAnsweredSignal('P')).toMatchObject({ lastWord: true, row: { findings: [], generatedAt: at(3) } });
  });

  it('after "no row", a slow earlier warning never takes the later one’s place', async () => {
    const slow = ask();
    await ask()(built(2, [other]));
    await ask()({ data: null, error: null });
    await slow(built(1, [safetyFinding()]));
    expect(kinds()).toEqual(['intake_decline', 'symptom_chronicity']);
  });

  describe('what lands while the phone is not sure', () => {
    const later = () => built(2, [safetyFinding()]);
    /** The earlier build held the same warning, so the later row stands alone and is asked about. */
    const unsure = async () => {
      const slow = [ask(), ask(), ask()];
      await slow[0](later());
      await slow[1](built(1, [safetyFinding()]));
      expect(asks).toHaveLength(4);
      return slow[2];
    };

    it('the same row, asked for before, does not make it sure', async () => {
      await (await unsure())(later());
      expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
    });

    it('one that lands before the answer makes that answer doubtful, though it is the row in hand', async () => {
      await (await unsure())(built(1, [safetyFinding()]));
      asks[3](later());
      await flush();
      expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
      expect(asks).toHaveLength(5);
      asks[4](later());
      await flush();
      expect(lastAnsweredSignal('P')?.lastWord).toBe(true);
      expect(asks).toHaveLength(5);
    });

    it('after the question failed, one asked for before it asks again', async () => {
      const slow = await unsure();
      asks[3]({ data: null, error: { message: 'offline' } } as never);
      await flush();
      await slow(built(1, [other]));
      expect(asks).toHaveLength(5);
    });
  });

  it('the build in hand read again, with an older card beside it, is known for the same: the older count never comes back', async () => {
    const chronic = (episodeCount: number) => entry({ type: 'symptom_chronicity', symptomType: 'vomit', tier: 'firm', episodeCount }, `${episodeCount}`);
    const slow = [ask(), ask(), ask(), ask()];
    await slow[0](built(1, [safetyFinding(), chronic(3)]));
    await slow[1](built(2, [chronic(6)]));
    await slow[2](built(2, [chronic(6)]));
    await slow[3](built(1, [safetyFinding(), chronic(3)]));
    expect(held().map((f) => f.text)).toEqual(['placeholder', '6']);
  });

  // CUL-3606: the server saves one refusal a trigger, so another food in the other row is another warning.
  describe('two foods refused', () => {
    const turned = (refusedFoodLabel: string) => entry({ type: 'intake_decline', trigger: 'refused_normal_food', species: 'cat', refusedFoodLabel, lastGoodMealIso: ahead(-3) }, refusedFoodLabel);
    const foods = () => held().map((f) => f.text).sort();

    it('a damaged reply holding one takes the other down only once a whole row does', async () => {
      await ask()(built(1, [turned('Salmon')]));
      await ask()(built(2, [null, turned('Chicken')]));
      expect(foods()).toEqual(['Chicken', 'Salmon']);
      await ask()(built(3, [turned('Chicken')]));
      expect(foods()).toEqual(['Chicken']);
    });

    it.each([['Salmon', 'Chicken'], ['Chicken', 'Salmon']])('two builds in flight together, %s then %s: both stand until the server answers', async (one, two) => {
      await together(built(1, [turned(one)]), built(2, [turned(two)]));
      expect(foods()).toEqual(['Chicken', 'Salmon']);
      asks[2](built(2, [turned('Chicken')]));
      await flush();
      expect(foods()).toEqual(['Chicken']);
    });
  });

  // A start seen not to order puts none of the reads still out in order either: the form that asks sooner
  // is up until the server answers, never the milder one its stamp would pick.
  describe('one card in two forms, where the starts do not order', () => {
    const burden = (tier: 'today' | 'soon') => entry({ type: 'symptom_burden', symptomType: 'vomit', tier, count: 4 }, tier);
    const tier = () => held().map((f) => f.text);

    it.each([['lands last', false], ['lands first', true]])('a row dated ahead, which %s', async (_name, aheadFirst) => {
      const [now, dated] = [built(1, [burden('today')]), stamped(ahead(0.2), [burden('soon')])];
      await (aheadFirst ? together(dated, now) : together(now, dated));
      expect(tier()).toEqual(['today']);
    });

    it('a third row, after two that started together', async () => {
      const slow = ask();
      await together(built(1, [burden('today')]), built(1, [burden('soon')]));
      await slow(built(2, [burden('soon')]));
      expect(tier()).toEqual(['today']);
    });

    it('a slow row, after the server was seen to hold an earlier start', async () => {
      const slow = ask();
      await ask()(built(2, []));
      await ask()(built(1, [burden('today')]));
      await slow(built(3, [burden('soon')]));
      expect(tier()).toEqual(['today']);
    });
  });

  // The save replaces a row dated over five minutes ahead with a build stamped earlier.
  describe('a row dated ahead of the clock does not order the others', () => {
    it.each([['asked for after', false], ['in flight with it', true]])('the warning that replaced a calm one is up, %s', async (_name, inFlight) => {
      const early = inFlight ? ask() : null;
      await ask()(stamped(ahead(5), []));
      await (early ?? ask())(built(1, [safetyFinding()]));
      expect(kinds()).toEqual(['intake_decline']);
    });
    it('and a slow read of the calm one never takes it down', async () => {
      const slow = ask();
      await ask()(stamped(ahead(5), []));
      await ask()(built(1, [safetyFinding()]));
      await slow(stamped(ahead(5), []));
      expect(kinds()).toEqual(['intake_decline']);
    });
    it('a warning dated ahead comes down once the server holds a calm row in its place', async () => {
      await ask()(stamped(ahead(5), [safetyFinding()]));
      await ask()(built(1, []));
      expect(held()).toEqual([]);
    });
    it('once one was seen, reads in flight with it are not ordered by their stamps either', async () => {
      const [first, second] = [ask(), ask()];
      await ask()(built(2, [other]));
      await first(stamped(ahead(5), []));
      const today = { ...safetyFinding(), finding: { ...safetyFinding().finding, species: 'cat', noGoodMeal24h: true, lastGoodMealIso: '2026-12-01T00:00:00.000Z' } };
      await second(built(1, [today]));
      expect(held().map((f) => f.finding.type)).toEqual(['intake_decline', 'symptom_chronicity']);
    });
  });

  it('equal starts and two warnings: both stay, each as its own row said it, until the next read', async () => {
    await together(built(1, [safetyFinding()]), built(1, [other]));
    expect(held().map((f) => f.finding)).toEqual([safetyFinding().finding, other.finding]);
    await ask()(built(1, [other]));
    expect(held()).toEqual([other]);
  });

  it.each([['equal starts', at(1)], ['no start', null], ['a start that cannot be read', 'soon']])('%s, in flight together: the warning stays until the next read', async (_name, start) => {
    for (const warnedFirst of [true, false]) {
      cancelPendingSignalRegens();
      const [warned, calm] = [stamped(start, [safetyFinding()]), stamped(start === at(1) ? start : at(1).replace('.000', '.123'), [])];
      await (warnedFirst ? together(warned, calm) : together(calm, warned));
      expect(held()).toHaveLength(1);
      expect(lastAnsweredSignal('P')?.lastWord).toBe(false);
      await ask()(calm);
      expect(held()).toEqual([]);
      expect(lastAnsweredSignal('P')?.lastWord).toBe(true);
    }
  });

  // CUL-3471.
  describe('a row that could not be read in full', () => {
    it('takes no warning down: it stays beside what could be read, as its own row said it', async () => {
      await ask()(built(1, [safetyFinding()]));
      await ask()(built(2, [null, other]));
      expect(held().map((f) => f.finding)).toEqual([safetyFinding().finding, other.finding]);
      expect(lastAnsweredSignal('P')?.row).toMatchObject({ findingsUnreadable: true, generatedAt: at(2) });
    });
    it('nor does the same row read again, or another one; a whole row does', async () => {
      await ask()(built(1, [safetyFinding()]));
      for (const minute of [2, 2, 3]) await ask()(built(minute, [null]));
      expect(kinds()).toEqual(['intake_decline']);
      await ask()(built(4, []));
      expect(held()).toEqual([]);
    });
    it('nor does it keep out an older warning that lands after it', async () => {
      const [one, two] = [ask(), ask()];
      await ask()(built(3, [null]));
      await one(built(1, [safetyFinding()]));
      await two(built(2, [other]));
      await ask()(built(3, [null]));
      expect(kinds()).toEqual(['intake_decline', 'symptom_chronicity']);
    });
    it('and runs out when the new row does', async () => {
      await ask()(built(1, [safetyFinding()]));
      const soon = new Date(Date.now() + 60_000).toISOString();
      const damaged = built(2, [null]);
      await ask()({ ...damaged, data: { ...damaged.data, expires_at: soon } });
      expect(lastAnsweredSignal('P')?.row?.expiresAt).toBe(soon);
    });

    // CUL-3643. The saved row damaged in place: one build, the same words, read whole and in part.
    describe('and the same build read whole', () => {
      const [whole, damaged] = [built(2, [other]), built(2, [other, null])];
      const unread = (pet = 'P') => lastAnsweredSignal(pet)?.row?.findingsUnreadable === true;

      it('asked before the damaged one, landing last, it does not take the mark down', async () => {
        const early = ask();
        await ask()(damaged);
        expect((await early(whole))?.findingsUnreadable).toBe(true);
        expect(unread()).toBe(true);
        expect(held()).toEqual([other]);
      });
      it('nor when the build was in hand whole before the damage, and this was asked in between', async () => {
        await ask()(whole);
        const [between, last] = [ask(), ask()];
        await last(damaged);
        await between(whole);
        expect(unread()).toBe(true);
      });
      it('nor when a second damaged read landed after it was asked', async () => {
        const second = ask();
        await ask()(damaged);
        const between = ask();
        await second(damaged);
        await between(whole);
        expect(unread()).toBe(true);
      });
      it('asked after the damaged one landed, it takes the mark down, however the damage arrived', async () => {
        await ask()(damaged);
        await ask()(whole);
        expect(unread()).toBe(false);
        await ask()(damaged);
        expect(unread()).toBe(true);
        await ask()(whole);
        expect(unread()).toBe(false);
        expect(lastAnsweredSignal('P')?.lastWord).toBe(true);
      });
      it('a mark that outlived a late read comes down with the next one', async () => {
        const early = ask();
        await ask()(damaged);
        await early(whole);
        await ask()(whole);
        expect(unread()).toBe(false);
      });
      it('the mark is one pet’s, and does not outlive a sign-out', async () => {
        const early = ask();
        await ask()(damaged);
        const theirs = readSignalCacheOrLast('Q');
        asks[asks.length - 1](whole);
        expect((await theirs).row?.findingsUnreadable).toBeUndefined();
        await early(whole);
        expect([unread(), unread('Q')]).toEqual([true, false]);
        cancelPendingSignalRegens();
        await ask()(whole);
        expect(unread()).toBe(false);
      });
    });

    // CUL-3650. The same line, where the words differ or the builds do.
    describe('and a whole read asked before it landed, by any other way in', () => {
      const unread = (pet = 'P') => lastAnsweredSignal(pet)?.row?.findingsUnreadable === true;
      const offline = { data: null, error: { message: 'offline' } } as never;
      const undated = (findings: unknown[]) => stamped(null, findings);

      it.each([
        ['the damage took an entry the phone could read', built(2, [other]), built(2, [null])],
        ['a later build', built(3, [other]), built(2, [null])],
        ['a row with no start', undated([other]), undated([null])],
      ])('leaves the line up, with its cards; the read that settles it takes it down: %s', async (_what, whole, damaged) => {
        for (const settles of [true, false]) {
          cancelPendingSignalRegens();
          const early = ask();
          await ask()(damaged);
          await early(whole);
          expect([unread(), held().map((f) => f.finding)]).toEqual([true, [other.finding]]);
          asks[asks.length - 1](settles ? whole : offline);
          await flush();
          expect(unread()).toBe(!settles);
          await ask()(built(4, [other]));
          expect([unread(), lastAnsweredSignal('P')?.lastWord]).toEqual([false, true]);
        }
      });

      it('leaves it up when a second damaged read landed since, with an older warning beside the first', async () => {
        await ask()(built(1, [safetyFinding()]));
        const second = ask();
        await ask()(built(2, [other, null]));
        const between = ask();
        await second(built(2, [other, null]));
        await between(built(2, [other]));
        expect([unread(), held()]).toEqual([true, [other]]);
        await ask()(built(2, [other]));
        expect([unread(), held()]).toEqual([false, [other]]);
      });

      it('and the row in hand counts as holding a possible warning, so an earlier calm build does not replace it', async () => {
        const early = ask();
        await ask()(built(2, [null]));
        await early(built(2, []));
        await ask()(built(1, []));
        expect(lastAnsweredSignal('P')).toMatchObject({ lastWord: false, row: { generatedAt: at(2), findingsUnreadable: true } });
        await ask()(built(3, []));
        expect(unread()).toBe(false);
      });

      it('goes up over a row that does not itself change, and the read that settles it takes it down', async () => {
        const slow = ask();
        await together(built(1, [safetyFinding()]), built(3, [other]));
        const cards = held();
        await slow(built(2, [null]));
        expect([unread(), held()]).toEqual([true, cards]);
        await ask()(built(3, [other]));
        expect([unread(), held()]).toEqual([false, [other]]);
      });

      it('is one pet’s, and a sign-out ends it', async () => {
        const early = ask();
        await ask()(built(2, [null]));
        await early(built(3, [other]));
        const theirs = readSignalCacheOrLast('Q');
        asks[asks.length - 1](built(3, [other]));
        await theirs;
        expect([unread(), unread('Q')]).toEqual([true, false]);
        cancelPendingSignalRegens();
        await ask()(built(3, [other]));
        expect(unread()).toBe(false);
      });
    });
  });
});

describe('readSignalsAndRefresh', () => {
  it('returns each pet\'s findings keyed by id', async () => {
    installCaches({
      A: { data: row({ findings: [safetyFinding(0)] }), error: null },
      B: { data: row({ findings: [] }), error: null },
    });
    const byPet = await readSignalsAndRefresh(['A', 'B']);
    expect(byPet.get('A')).toHaveLength(1);
    expect(byPet.get('B')).toEqual([]);
  });

  it('isolates a per-pet read failure — one pet erroring never drops another', async () => {
    // readSignalCache throws when the row carries an error; readSignalsAndRefresh
    // must catch PER pet so B's real finding still surfaces.
    installCaches({
      A: { data: null, error: { message: 'boom' } },
      B: { data: row({ findings: [safetyFinding(0)] }), error: null },
    });
    const byPet = await readSignalsAndRefresh(['A', 'B']);
    expect(byPet.get('A')).toEqual([]); // failed read → empty, not a throw
    expect(byPet.get('B')).toHaveLength(1); // unaffected
  });

  it('kicks an off-path regen only for a stale/missing cache, not a fresh one', async () => {
    installCaches({
      fresh: { data: row({ expires_at: new Date(Date.now() + 3_600_000).toISOString() }), error: null },
      stale: { data: row({ expires_at: new Date(Date.now() - 1_000).toISOString() }), error: null },
      missing: { data: null, error: null },
    });
    await readSignalsAndRefresh(['fresh', 'stale', 'missing']);
    await flush(); // let the fire-and-forget regens drain
    const regenned = mockedInvoke.mock.calls.map((c) => (c[1] as { body: { petId: string } }).body.petId);
    expect(regenned).toContain('stale');
    expect(regenned).toContain('missing');
    expect(regenned).not.toContain('fresh');
  });

  it('never throws and returns an entry for every pet even when all reads fail', async () => {
    installCaches({}); // every pet → {data:null,error:null} → [] (no throw)
    const byPet = await readSignalsAndRefresh(['A', 'B', 'C']);
    expect([...byPet.keys()].sort()).toEqual(['A', 'B', 'C']);
    expect(byPet.get('A')).toEqual([]);
  });
});

describe('regenerateSignal — signalTick on success (B-150 reactive refresh)', () => {
  it('bumps signalTick after a successful regen so the Signal + banner re-read', async () => {
    useSyncStore.setState({ signalTick: 0 });
    mockedInvoke.mockResolvedValue({ error: null });
    const { error } = await regenerateSignal('A');
    expect(error).toBeNull();
    expect(useSyncStore.getState().signalTick).toBe(1);
  });

  it('does NOT bump signalTick when the regen fails (no phantom refresh, no re-read loop)', async () => {
    useSyncStore.setState({ signalTick: 0 });
    mockedInvoke.mockResolvedValue({ error: { message: 'boom' } });
    const { error } = await regenerateSignal('A');
    expect(error).toBe('boom');
    expect(useSyncStore.getState().signalTick).toBe(0);
  });
});

describe('triggerSignalRegenDebounced — acknowledgment flag (SR-3 §5.3)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useSyncStore.setState({ signalAcknowledging: {} });
    mockedInvoke.mockResolvedValue({ error: null });
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('raises the ack the moment a log schedules a regen, before the debounce fires', () => {
    triggerSignalRegenDebounced('pet-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    // Per-pet — a background pet is never acked by this pet's log.
    expect(useSyncStore.getState().signalAcknowledging['pet-b']).toBeUndefined();
  });

  // CUL-1947 — the phone's own reads re-run on the write, never on the server's answer.
  it('bumps the record tick the moment a write schedules a regen, whether the regen never runs or fails', async () => {
    useSyncStore.setState({ recordTick: 0, signalTick: 0 });
    mockedInvoke.mockResolvedValue({ error: { message: 'offline' } });
    triggerSignalRegenDebounced('pet-a', 5000);
    // Before the debounce: the regen has not run at all.
    expect(useSyncStore.getState().recordTick).toBe(1);
    await jest.advanceTimersByTimeAsync(5000);
    // The regen ran and failed: no signalTick, and the record tick stands.
    expect(mockedInvoke).toHaveBeenCalled();
    expect(useSyncStore.getState().signalTick).toBe(0);
    expect(useSyncStore.getState().recordTick).toBe(1);
  });

  it('clears the ack when the debounced regen settles (the picture landed)', async () => {
    triggerSignalRegenDebounced('pet-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('clears the ack even when the regen FAILS (fail-quiet — never stranded up)', async () => {
    mockedInvoke.mockResolvedValue({ error: { message: 'boom' } });
    triggerSignalRegenDebounced('pet-a', 5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(5000);
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('a rapid second log keeps the ack up (debounce resets; only the final regen clears it)', async () => {
    triggerSignalRegenDebounced('pet-a', 5000);
    await jest.advanceTimersByTimeAsync(3000); // partway through the first debounce
    triggerSignalRegenDebounced('pet-a', 5000); // second log resets the timer
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(3000); // first timer would have fired here — it was cleared
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);
    await jest.advanceTimersByTimeAsync(2000); // the second debounce fires + settles
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('a SUPERSEDED overlapping regen does not clear a newer log\'s ack (generation guard)', async () => {
    // The race code-reviewer found: log A's debounce fires (its timer is deleted), then a
    // new log B arrives while A's regen network call is still in flight — clearTimeout
    // can't cancel it, so two regens run. A (the superseded call) settling first must NOT
    // clear the flag that now belongs to B.
    let resolveA!: (v: { error: null }) => void;
    mockedInvoke.mockReturnValueOnce(new Promise((r) => (resolveA = r))); // A's invoke hangs
    mockedInvoke.mockResolvedValue({ error: null }); // B's invoke resolves

    triggerSignalRegenDebounced('pet-a', 5000); // log A → generation 1
    await jest.advanceTimersByTimeAsync(5000); // A's debounce fires; regen A now in flight
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);

    triggerSignalRegenDebounced('pet-a', 5000); // log B → generation 2 (A's timer already gone)

    resolveA({ error: null }); // A settles FIRST
    await jest.advanceTimersByTimeAsync(0); // flush A's .finally — its generation (1) is stale
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true); // held for B

    await jest.advanceTimersByTimeAsync(5000); // B's debounce fires + settles → clears
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });

  it('the fail-quiet ceiling clears a hung regen, and each log renews it', async () => {
    mockedInvoke.mockReturnValue(new Promise(() => {})); // every regen hangs (never settles)
    triggerSignalRegenDebounced('pet-a', 5000); // ceiling at 5000 + 10000 = 15000
    await jest.advanceTimersByTimeAsync(5000); // debounce fires; regen hangs
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true);

    triggerSignalRegenDebounced('pet-a', 5000); // renews the ceiling (→ ~t=20000)
    await jest.advanceTimersByTimeAsync(11_000); // t=16000, PAST the first ceiling (15000)
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(true); // renewed, still up

    await jest.advanceTimersByTimeAsync(5000); // t=21000, past the renewed ceiling → fail-quiet
    expect(useSyncStore.getState().signalAcknowledging['pet-a']).toBe(false);
  });
});

// ── CUL-1105: a read that landed after the Signal was built ─────────────────────────────
describe('a read the Signal may not have seen rebuilds it, as a log, under one key (CUL-1105)', () => {
  const BUILT = '2026-11-11T02:00:05.000Z';
  const AFTER: Near = { updatedAt: '2026-11-11T02:00:40+00:00', afterBuild: true };
  // Written while the rebuild ran: before the row's generated_at, inside the margin.
  const RACE: Near = { updatedAt: '2026-11-11T02:00:03+00:00', afterBuild: false };
  const fresh = (generatedAt: string | null = BUILT): SignalCacheRow => ({
    signalText: null,
    isBuilding: false,
    findings: [],
    coverage: [],
    generatedAt,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const reasons = () => mockedInvoke.mock.calls.map((c) => (c[1] as { body: { petId: string; reason: string } }).body);
  const rebuild = async (petId: string, row: SignalCacheRow) => {
    const key = await landedReadRebuildKey(petId, row);
    if (key) await regenerateForLandedRead(petId, key);
    return key;
  };

  beforeEach(() => {
    cancelPendingSignalRegens();
    mockOwed.clear(); // CUL-2846: no debt carried in from another describe's triggers
    mockedInvoke.mockReset().mockResolvedValue({ data: {}, error: null });
    mockReadNear.mockReset().mockResolvedValue(null);
    mockVisitMoved.mockReset().mockResolvedValue(null);
  });
  afterEach(() => {
    mockReadNear.mockReset().mockResolvedValue(null);
    mockVisitMoved.mockReset().mockResolvedValue(null);
  });

  // CUL-2842 (adversarial pass 1): the visits drain's rebuild is an in-memory timer, and a push
  // that committed but lost its response never re-arms it. A visit corrected to a call after
  // the build is the backstop's to catch on the next open.
  it('a visit corrected to a call after the build rebuilds once per row, asked with the row’s generated_at', async () => {
    mockVisitMoved.mockResolvedValue(AFTER);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(mockVisitMoved).toHaveBeenCalledWith('nyx', BUILT, LANDED_READ_RACE_MS);
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('a visit moved inside the margin rebuilds once per visit version; none moved, none rebuilds', async () => {
    mockVisitMoved.mockResolvedValue(RACE);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:15.000Z'))).toBeNull();
    mockVisitMoved.mockResolvedValue(null);
    expect(await landedReadRebuildKey('milo', fresh())).toBeNull();
  });

  it('pass 2 (B1): a moved visit is asked on an EXPIRED row too, and keys a log rebuild', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    mockVisitMoved.mockResolvedValue(AFTER);
    const expired = { ...fresh(), expiresAt: new Date(Date.now() - 1000).toISOString() };
    expect(await rebuild('nyx', expired)).not.toBeNull();
    expect(mockReadNear).not.toHaveBeenCalled(); // a READ on an expired row stays the expiry's
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
  });

  it('pass 2 (B2): a failing read check falls through to the visit check', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockReadNear.mockRejectedValue(new Error('db gone'));
      mockVisitMoved.mockResolvedValue(AFTER);
      expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('a failed visit check keeps the cached Signal and does not throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockVisitMoved.mockRejectedValue(new Error('db gone'));
      await expect(landedReadRebuildKey('nyx', fresh())).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('asks the copy with the row’s own generated_at and the race margin', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
    expect(mockReadNear).toHaveBeenCalledWith('nyx', BUILT, LANDED_READ_RACE_MS);
    mockReadNear.mockResolvedValue(null);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('the margin covers a rebuild’s load-to-insert span (at least a minute)', () => {
    expect(LANDED_READ_RACE_MS).toBeGreaterThanOrEqual(60_000);
  });

  it('an expired or missing row is the expiry’s rebuild, not this one', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    expect(await landedReadRebuildKey('nyx', null)).toBeNull();
    expect(await landedReadRebuildKey('nyx', { ...fresh(), expiresAt: new Date(Date.now() - 1000).toISOString() })).toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh(null))).toBeNull();
    expect(mockReadNear).not.toHaveBeenCalled();
  });

  it('a failed local read keeps the cached Signal and does not throw', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockReadNear.mockRejectedValue(new Error('db gone'));
      await expect(landedReadRebuildKey('nyx', fresh())).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('the rebuild goes as a log, so the cap never turns it away (CUL-2059)', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    await rebuild('nyx', fresh());
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
  });

  it('after the build: once per row, so the tick its success bumps cannot loop it', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
    // Another pet's row at the same instant is its own key.
    expect(await landedReadRebuildKey('milo', fresh())).not.toBeNull();
  });

  it('the race (adversarial pass 2): a read written mid-rebuild, app killed in the debounce, rebuilds on the next open', async () => {
    // On the next launch the copy already holds the read, so the writer arms nothing; the
    // read sorts before the row that missed it.
    mockReadNear.mockResolvedValue(RACE);
    expect(await rebuild('nyx', fresh())).not.toBeNull();
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
  });

  it('the race rebuilds once per READ: the next row, still inside the margin of that read, does not chain', async () => {
    mockReadNear.mockResolvedValue(RACE);
    await rebuild('nyx', fresh());
    // The rebuild's own row, 10s later: the same read is still inside its margin.
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:15.000Z'))).toBeNull();
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:25.000Z'))).toBeNull();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    // A newer read is a new key.
    mockReadNear.mockResolvedValue({ updatedAt: '2026-11-11T02:00:20+00:00', afterBuild: false });
    expect(await landedReadRebuildKey('nyx', fresh('2026-11-11T02:00:25.000Z'))).not.toBeNull();
  });

  it('a rebuild that FAILED releases its key, so the next open asks again', async () => {
    mockReadNear.mockResolvedValue(RACE);
    mockedInvoke.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await rebuild('nyx', fresh());
    expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
  });

  it('a sign-out forgets every key (account state)', async () => {
    mockReadNear.mockResolvedValue(AFTER);
    await rebuild('nyx', fresh());
    cancelPendingSignalRegens();
    expect(await landedReadRebuildKey('nyx', fresh())).not.toBeNull();
  });

  it('the cross-pet banner rebuilds a fresh row that missed a read, as a log, and leaves the rest', async () => {
    const at = (iso: string) => ({ data: { ...row(), generated_at: iso } as SignalSelectRow, error: null });
    installCaches({ landed: at(BUILT), quiet: at('2026-11-11T02:00:06.000Z') });
    mockReadNear.mockImplementation(async (petId: string) => (petId === 'landed' ? AFTER : null));
    await readSignalsAndRefresh(['landed', 'quiet']);
    await flush();
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'landed', reason: 'log' })]);
  });

  it('a sign-out while the banner reads arms no rebuild for the outgoing account’s pets (CUL-642’s class)', async () => {
    const at = (iso: string) => ({ data: { ...row(), generated_at: iso } as SignalSelectRow, error: null });
    installCaches({
      landed: at(BUILT),
      expired: { data: row({ expires_at: new Date(Date.now() - 1_000).toISOString() }), error: null },
    });
    mockReadNear.mockImplementation(async () => {
      notifySignedOut(); // the wipe lands while the copy is being read
      return AFTER;
    });
    await readSignalsAndRefresh(['landed', 'expired']);
    await flush();
    expect(mockedInvoke).not.toHaveBeenCalled();
  });
});

// ── CUL-2846: a rebuild owed needs no clock ─────────────────────────────────────────────
// A phone running five minutes slow stamps a visit it corrected to a call BEFORE the Signal's
// server-stamped generated_at less the margin, so `visitMovedNearBuild` finds nothing (stubbed
// to null below, which is what it returns for that row). The rebuild the write armed is an
// in-memory timer; the app is killed inside its debounce. Only the debt on disk is left.
describe('a rebuild the phone still owes is caught on the next open, whatever its clock (CUL-2846)', () => {
  const BUILT = '2026-11-20T17:00:00.000Z';
  const fresh = (): SignalCacheRow => ({
    signalText: null,
    isBuilding: false,
    findings: [],
    coverage: [],
    generatedAt: BUILT,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const reasons = () => mockedInvoke.mock.calls.map((c) => (c[1] as { body: { petId: string; reason: string } }).body);
  // The app is swiped away: every timer and every in-memory key is gone, the disk is not.
  const killApp = () => {
    jest.clearAllTimers();
    cancelPendingSignalRegens();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    cancelPendingSignalRegens();
    mockOwed.clear();
    mockPetUnsent.clear();
    mockOwedReadFails = false;
    mockedInvoke.mockReset().mockResolvedValue({ data: {}, error: null });
    mockReadNear.mockReset().mockResolvedValue(null);
    mockVisitMoved.mockReset().mockResolvedValue(null); // the slow clock: no time check fires
  });
  afterEach(() => {
    killApp();
    jest.useRealTimers();
  });

  it('slow clock, app killed before the write’s own rebuild: the next open rebuilds, as a log', async () => {
    triggerSignalRegenDebounced('nyx'); // the visit drain, after the correction landed
    await jest.advanceTimersByTimeAsync(0);
    killApp(); // inside the 5s debounce
    expect(mockedInvoke).not.toHaveBeenCalled();

    const key = await landedReadRebuildKey('nyx', fresh());
    expect(key).toMatch(/^unseen\|nyx\|/);
    await regenerateForLandedRead('nyx', key as string);
    expect(reasons()).toEqual([expect.objectContaining({ petId: 'nyx', reason: 'log' })]);
    // Settled by the rebuild that read it: the next open asks nothing.
    expect(mockOwed.has('nyx')).toBe(false);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('the same on an EXPIRED row: the key makes it a log, which the cap never turns away', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    const expired = { ...fresh(), expiresAt: new Date(Date.now() - 1000).toISOString() };
    expect(await landedReadRebuildKey('nyx', expired)).toMatch(/^unseen\|/);
  });

  it('the write’s own rebuild, left to run, settles the debt (the app stayed alive)', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(5000);
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
    expect(mockOwed.has('nyx')).toBe(false);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('while this process has the rebuild armed, the backstop leaves it to that one', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });

  it('a write made while the rebuild runs is still owed after it succeeds', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    let land!: (v: unknown) => void;
    mockedInvoke.mockImplementationOnce(() => new Promise((r) => { land = r; }));
    const key = (await landedReadRebuildKey('nyx', fresh())) as string;
    const done = regenerateForLandedRead('nyx', key);
    await jest.advanceTimersByTimeAsync(0);
    triggerSignalRegenDebounced('nyx'); // a second correction, mid-rebuild
    await jest.advanceTimersByTimeAsync(0);
    land({ data: {}, error: null });
    await done;
    expect(mockOwed.has('nyx')).toBe(true);
  });

  it('a FAILED rebuild keeps the debt and releases its key, so the next open asks again', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockedInvoke.mockResolvedValue({ data: null, error: { message: 'offline' } });
    const key = (await landedReadRebuildKey('nyx', fresh())) as string;
    await regenerateForLandedRead('nyx', key);
    expect(mockOwed.has('nyx')).toBe(true);
    expect(await landedReadRebuildKey('nyx', fresh())).toBe(key);
  });

  it('pass 2: a rebuild that succeeds while a visits push runs settles nothing (it did not flush visits)', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockVisitPushing = true;
    try {
      const key = (await landedReadRebuildKey('nyx', fresh())) as string;
      await regenerateForLandedRead('nyx', key);
      expect(mockedInvoke).toHaveBeenCalledTimes(1);
      expect(mockOwed.has('nyx')).toBe(true);
    } finally {
      mockVisitPushing = false;
    }
  });

  it('a rebuild refused by the cap settles nothing', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockedInvoke.mockResolvedValue({ data: { cap_reached: true }, error: null });
    await regenerateSignal('nyx', 'refresh');
    expect(mockOwed.has('nyx')).toBe(true);
  });

  it('CUL-2845 not made worse: a debt the rebuild cannot settle (a row still unsent) rebuilds once per launch, never in a loop', async () => {
    triggerSignalRegenDebounced('nyx');
    await jest.advanceTimersByTimeAsync(0);
    killApp();
    mockPetUnsent.add('nyx');
    const key = (await landedReadRebuildKey('nyx', fresh())) as string;
    await regenerateForLandedRead('nyx', key);
    // Its success bumped the tick; the re-read it starts finds the same debt and holds.
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
    expect(mockedInvoke).toHaveBeenCalledTimes(1);
  });

  it('a failed read of the debt falls through to the time checks, which still run', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockOwedReadFails = true;
      mockVisitMoved.mockResolvedValue({ updatedAt: '2026-11-20T17:00:40+00:00', afterBuild: true });
      expect(await landedReadRebuildKey('nyx', fresh())).toBe(`row|nyx|${BUILT}`);
    } finally {
      warn.mockRestore();
    }
  });

  it('nothing owed and nothing moved: no rebuild', async () => {
    expect(await landedReadRebuildKey('nyx', fresh())).toBeNull();
  });
});
