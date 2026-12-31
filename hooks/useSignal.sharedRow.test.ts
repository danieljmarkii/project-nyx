// Home and the banner about another pet follow the row every screen shares (CUL-3453), over the
// REAL `lib/signal.ts`: only the network and the phone's own tables are stood in for.
import { act, renderHook } from '@testing-library/react-native';
import { usePetStore } from '../store/petStore';
import { useSyncStore } from '../store/syncStore';
import { cancelPendingSignalRegens, readSignalCache, regenerateSignal } from '../lib/signal';
import { supabase } from '../lib/supabase';
import { useCrossPetSafetyBanner, useSignal } from './useSignal';

let mockFocused = true;
jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => {
    const focused = mockFocused;
    require('react').useEffect(() => (focused ? cb() : undefined), [cb, focused]);
  },
}));
jest.mock('../lib/supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));
jest.mock('../lib/sync', () => ({
  syncPendingEvents: jest.fn(async () => undefined),
  syncPendingMeals: jest.fn(async () => undefined),
}));
jest.mock('../lib/readCopy', () => ({ readNearBuild: jest.fn(async () => null) }));
jest.mock('../lib/vetVisits', () => ({ visitMovedNearBuild: jest.fn(async () => null) }));
jest.mock('../lib/signalUnseen', () => ({
  markSignalUnseen: jest.fn(async () => undefined),
  readSignalUnseenToken: jest.fn(async () => null),
  clearSignalUnseen: jest.fn(async () => undefined),
  visitPushInFlight: () => false,
}));
jest.mock('../lib/db', () => ({
  getDb: () => ({ getAllSync: () => [{ total: 0, earliest: null, latest: null, latestLook: null }] }),
}));

const HOUR = 3_600_000;
const PET_A = { id: 'pet-a', name: 'Nyx' } as any;
const PET_B = { id: 'pet-b', name: 'Mochi' } as any;
const PET_C = { id: 'pet-c', name: 'Pip' } as any;
const warning = {
  rank: 0,
  text: 'placeholder',
  finding: {
    type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat',
    daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 9,
    lastGoodMealIso: new Date(Date.now() - 2 * HOUR).toISOString(),
  },
};
/** A server row built `hoursAgo`, holding these findings. */
const built = (hoursAgo: number, findings: unknown[]) => ({
  signal_text: null, is_building: false, findings, coverage: [], engine_flags: null,
  generated_at: new Date(Date.now() - hoursAgo * HOUR).toISOString(),
  expires_at: new Date(Date.now() + HOUR).toISOString(),
});
/** Not safety class, and still a rise. */
const rising = { rank: 0, text: 'placeholder', finding: { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial' } };
const falling = { ...rising, finding: { ...rising.finding, comparisonDirection: 'fewer_during_trial' } };
const steady = { rank: 1, text: 'placeholder', finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', direction: 'flat' } };
// A stand-down is known by its own words (CUL-3597).
const stoodDown = { rank: 0, text: 'this card has stood down', finding: { type: 'stood_down', priorityClass: 'insight' } };
const CALM = built(5, []);
const WARNED = built(1, [warning]);

type Reply = { data: unknown; error: unknown };
/** What the server answers for each pet: a row, no row, a failure, or nothing at all (`hang`). */
const server: Record<string, () => Promise<Reply>> = {};
const says = (data: unknown) => async () => ({ data, error: null });
const fails = async () => ({ data: null, error: { message: 'offline' } });
const hang = () => new Promise<Reply>(() => {});

beforeEach(() => {
  mockFocused = true;
  cancelPendingSignalRegens();
  server[PET_A.id] = says(CALM);
  server[PET_B.id] = says(CALM);
  (supabase.from as jest.Mock).mockImplementation(() => {
    let petId = '';
    const chain: any = {
      select: () => chain, order: () => chain, limit: () => chain,
      eq: (_col: string, id: string) => { petId = id; return chain; },
      maybeSingle: () => server[petId](),
    };
    return chain;
  });
  (supabase.functions.invoke as jest.Mock).mockReset().mockImplementation(hang);
  usePetStore.setState({ pets: [PET_A, PET_B], activePet: PET_A });
});

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
/** Another screen reads the pet's row; the server then goes quiet. */
async function anotherScreenReads(petId: string, row: unknown, then: () => Promise<Reply> = hang) {
  server[petId] = says(row);
  await act(async () => { await readSignalCache(petId); });
  server[petId] = then;
}
async function mount<T>(hook: () => T) {
  const view = renderHook(hook);
  await settle();
  const focus = async (on: boolean) => {
    mockFocused = on;
    view.rerender({});
    await settle();
  };
  return { ...view, focus };
}

describe('useSignal follows the row every screen shares', () => {
  it('Home reopened with its read hanging draws the warning another screen read', async () => {
    const { result, focus } = await mount(useSignal);
    expect(result.current.findings).toEqual([]);
    await focus(false);
    await anotherScreenReads(PET_A.id, WARNED);
    await focus(true);
    expect(result.current.findings).toEqual([warning]);
    expect(result.current.generatedAt).toBe(WARNED.generated_at);
  });

  it('a warning read while Home is in front and its own read hangs is drawn at once', async () => {
    server[PET_A.id] = hang;
    const { result } = await mount(useSignal);
    expect(result.current.isLoading).toBe(true);
    await anotherScreenReads(PET_A.id, WARNED);
    expect(result.current).toMatchObject({ findings: [warning], answered: true, isLoading: false });
  });

  it('draws nothing from the background, where its first insight would play over another screen', async () => {
    const { result, focus } = await mount(useSignal);
    await focus(false);
    await anotherScreenReads(PET_A.id, WARNED);
    expect(result.current.findings).toEqual([]);
  });

  it('a newer row that resolved the warning takes it down', async () => {
    server[PET_A.id] = says(WARNED);
    const { result, focus } = await mount(useSignal);
    expect(result.current.findings).toEqual([warning]);
    await focus(false);
    await anotherScreenReads(PET_A.id, built(0, []));
    await focus(true);
    expect(result.current.findings).toEqual([]);
  });

  // CUL-3528, adversarial pass 1: what is on the screen is not the row in hand, so it does not wait.
  it.each([
    ['one with an entry it could not read', [null], [], true],
    ['only a request to weigh again', [{ ...steady, finding: { type: 'weight_recheck', priorityClass: 'insight' } }], ['weight_recheck'], false],
    ['one with nothing in it', [], [], false],
    ['another calm one', [steady], [], false],
  ])('an old calm line goes the moment a newer row is in hand, though Home\'s read hangs: %s', async (_what, lands, shown, unread) => {
    server[PET_A.id] = says(built(5, [stoodDown]));
    const { result, focus } = await mount(useSignal);
    expect(result.current.findings).toEqual([stoodDown]);
    await focus(false);
    await anotherScreenReads(PET_A.id, built(1, lands));
    await focus(true);
    expect(result.current.findings.map((f) => f.finding.type)).toEqual(shown);
    expect(result.current.findingsUnreadable).toBe(unread);
  });

  it('a late whole read of one build leaves Home saying part was not read; a later one, or another pet, does not (CUL-3643)', async () => {
    const whole = built(1, [warning]);
    const damaged = { ...whole, findings: [warning, null] };
    let answer: (v: Reply) => void = () => undefined;
    server[PET_A.id] = () => new Promise<Reply>((r) => { answer = r; });
    const { result, focus } = await mount(useSignal);
    await anotherScreenReads(PET_A.id, damaged);
    await act(async () => { answer({ data: whole, error: null }); });
    await settle();
    expect(result.current).toMatchObject({ findings: [warning], findingsUnreadable: true });
    await focus(false);
    act(() => usePetStore.setState({ activePet: PET_B }));
    await focus(true);
    expect(result.current.findingsUnreadable).toBe(false);
    await focus(false);
    act(() => usePetStore.setState({ activePet: PET_A }));
    server[PET_A.id] = says(whole);
    await focus(true);
    expect(result.current).toMatchObject({ findings: [warning], findingsUnreadable: false });
  });

  it('the same when the damage took a card Home could read, and the read that settles it takes the line down (CUL-3650)', async () => {
    const whole = built(1, [warning]);
    let answer: (v: Reply) => void = () => undefined;
    server[PET_A.id] = () => new Promise<Reply>((r) => { answer = r; });
    const { result } = await mount(useSignal);
    const late = answer;
    let settling: (v: Reply) => void = () => undefined;
    await anotherScreenReads(PET_A.id, { ...whole, findings: [null] }, () => new Promise<Reply>((r) => { settling = r; }));
    await act(async () => { late({ data: whole, error: null }); });
    await settle();
    expect(result.current).toMatchObject({ findings: [warning], findingsUnreadable: true });
    await act(async () => { settling({ data: whole, error: null }); });
    await settle();
    expect(result.current).toMatchObject({ findings: [warning], findingsUnreadable: false });
  });

  it('the line up over a whole row makes nothing new of it: a calm line Home could not confirm stays away when a failed rebuild reads the same (CUL-3650)', async () => {
    (supabase.functions.invoke as jest.Mock).mockImplementation(fails);
    const warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const whole = built(1, [stoodDown]);
    const replies: ((v: Reply) => void)[] = [];
    server[PET_A.id] = () => new Promise<Reply>((r) => { replies.push(r); });
    await regenerateSignal(PET_A.id, 'log');
    void readSignalCache(PET_A.id);
    await settle();
    for (const [i, row] of [{ ...whole, findings: [null] }, whole].entries()) {
      replies[i]({ data: row, error: null });
      await settle();
    }
    server[PET_A.id] = fails;
    const { result } = await mount(useSignal);
    expect(result.current).toMatchObject({ findings: [], findingsUnreadable: true });
    server[PET_A.id] = says(whole);
    await act(async () => { await regenerateSignal(PET_A.id, 'log'); });
    await settle();
    expect(result.current).toMatchObject({ findings: [], findingsUnreadable: true });
    warned.mockRestore();
  });

  it('a rise that is not safety class is drawn for a pet Home has not drawn', async () => {
    await anotherScreenReads(PET_A.id, built(1, [rising, steady]));
    const { result } = await mount(useSignal);
    expect(result.current.findings).toEqual([rising]);
  });

  it('so is a shortening gap, which this build has no type for', async () => {
    const shortening = { rank: 0, text: 'placeholder', finding: { type: 'gap_shortening', priorityClass: 'insight' } };
    await anotherScreenReads(PET_A.id, built(1, [shortening]));
    const { result } = await mount(useSignal);
    expect(result.current.findings).toEqual([shortening]);
  });

  it.each([
    ['empty', []],
    ['falling', [falling, steady]],
    ['stood down', [stoodDown]],
    ['correlation', [{ rank: 0, text: 'placeholder', finding: { type: 'correlation', priorityClass: 'insight' } }]],
  ])('an old %s row never stands in for the first read of a pet Home has not drawn', async (_calm, findings) => {
    await anotherScreenReads(PET_A.id, built(5, findings));
    const { result } = await mount(useSignal);
    expect(result.current).toMatchObject({ answered: false, isLoading: true });
  });

  it('nor for a pet just switched to, after another has been drawn', async () => {
    await anotherScreenReads(PET_B.id, CALM);
    server[PET_A.id] = says(WARNED);
    const { result } = await mount(useSignal);
    expect(result.current.answered).toBe(true);
    act(() => usePetStore.setState({ activePet: PET_B }));
    await settle();
    expect(result.current).toMatchObject({ petId: PET_B.id, answered: false, isLoading: true });
  });

  // CUL-3467: the read did not hang, it failed, so there is no answer coming to correct the row.
  describe('its own read fails, for a pet Home has not drawn', () => {
    const recheck = { rank: 1, text: 'placeholder', finding: { type: 'weight_recheck', priorityClass: 'insight' } };
    const correlation = { rank: 0, text: 'placeholder', finding: { type: 'food_symptom_correlation', priorityClass: 'insight' } };
    const untyped = { rank: 0, text: 'placeholder', finding: { priorityClass: 'safety' } };
    const unclassed = { rank: 0, text: 'placeholder', finding: { ...warning.finding, priorityClass: undefined } };

    it.each([
      ['no row', null],
      ['an empty row', CALM],
      ['a stood down row', built(5, [stoodDown])],
      ['a correlation', built(5, [correlation])],
      ['a falling pair', built(5, [falling, steady])],
    ])('%s is never drawn as the answer, on a second focus either', async (_calm, row) => {
      await anotherScreenReads(PET_A.id, row, fails);
      const { result, focus } = await mount(useSignal);
      const held = { findings: [], isLoading: false };
      expect(result.current).toMatchObject(held);
      await focus(false);
      await focus(true);
      expect(result.current).toMatchObject(held);
    });

    it('nor for a pet just switched to, after another has been drawn', async () => {
      await anotherScreenReads(PET_B.id, built(5, [stoodDown]), fails);
      const { result } = await mount(useSignal);
      expect(result.current.answered).toBe(true);
      act(() => usePetStore.setState({ activePet: PET_B }));
      await settle();
      expect(result.current).toMatchObject({ petId: PET_B.id, findings: [], isLoading: false });
    });

    it.each([
      ['a warning', [warning, steady], [warning]],
      ['a rise that is not safety class', [rising, steady], [rising]],
      ['a warning stored without its class', [unclassed, steady], [warning]],
    ])('%s still draws, without the calm lines beside it (CUL-3528)', async (_loud, stored, findings) => {
      await anotherScreenReads(PET_A.id, built(5, stored), fails);
      const { result } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings, findingsUnreadable: false, answered: true, isLoading: false });
    });

    // CUL-3471: there is nothing in it to draw, so Home says it could not read it, and an old calm
    // line beside it stays held.
    it('a warning stored without its type is said to be unread', async () => {
      await anotherScreenReads(PET_A.id, built(5, [untyped, steady]), fails);
      const { result } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings: [], findingsUnreadable: true, isLoading: false });
    });

    it('a request to weigh again still shows, without the calm lines beside it', async () => {
      const row = built(5, [stoodDown, recheck]);
      await anotherScreenReads(PET_A.id, row, fails);
      const { result } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings: [recheck], generatedAt: row.generated_at });
    });

    it('a calm row another screen read since is held too, when Home is reopened and fails again', async () => {
      await anotherScreenReads(PET_A.id, null, fails);
      const { result, focus } = await mount(useSignal);
      await focus(false);
      await anotherScreenReads(PET_A.id, built(1, [stoodDown]), fails);
      await focus(true);
      expect(result.current).toMatchObject({ findings: [], isLoading: false });
    });

    it.each([
      ['a warning stored without its class', [unclassed], [warning]],
      ['a request to weigh again', [recheck], [recheck]],
      ['a correlation', [correlation], [correlation]],
    ])('%s that lands while Home is in front is drawn at once', async (_what, stored, findings) => {
      await anotherScreenReads(PET_A.id, built(5, [stoodDown]), fails);
      const { result } = await mount(useSignal);
      await anotherScreenReads(PET_A.id, built(0, stored), fails);
      expect(result.current.findings).toEqual(findings);
    });

    describe.each([
      ['Home is reopened', async (focus: (on: boolean) => Promise<void>, lands: () => Promise<void>) => { await focus(false); await lands(); await focus(true); }],
      ['a rebuild restarts the read', async (_focus: (on: boolean) => Promise<void>, lands: () => Promise<void>) => {
        act(() => useSyncStore.getState().bumpSignalTick());
        await settle();
        await lands();
      }],
    ])('and when %s with its read hanging', (_when, sequence) => {
      it.each([
        ['a warning stored without its class', [], [unclassed, steady], [warning]],
        ['a request to weigh again', [], [stoodDown, recheck], [recheck]],
        ['a calm row, over a held request to weigh again', [recheck], [stoodDown], []],
      ])('%s from another screen shows what it asks', async (_what, first, lands, shown) => {
        await anotherScreenReads(PET_A.id, built(5, [stoodDown, ...first]), fails);
        const { result, focus } = await mount(useSignal);
        expect(result.current.findings).toEqual(first);
        server[PET_A.id] = hang;
        await sequence(focus, () => anotherScreenReads(PET_A.id, built(1, lands)));
        expect(result.current.findings).toEqual(shown);
      });
    });

    it.each([
      ['a list', { ...built(5, []), findings: 'damaged' }],
      ['an entry', built(5, [null, stoodDown])],
    ])('%s it cannot read is held, never drawn', async (_what, row) => {
      await anotherScreenReads(PET_A.id, row, fails);
      const { result, focus } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings: [], findingsUnreadable: true });
      await focus(false);
      await anotherScreenReads(PET_A.id, built(1, [stoodDown]), fails);
      await focus(true);
      expect(result.current.findings).toEqual([]);
    });

    it('a newer empty row takes the held request to weigh again down', async () => {
      await anotherScreenReads(PET_A.id, built(5, [recheck]), fails);
      const { result } = await mount(useSignal);
      expect(result.current.findings).toEqual([recheck]);
      await anotherScreenReads(PET_A.id, built(0, []), fails);
      expect(result.current.findings).toEqual([]);
    });

    it('another pet’s row landing never draws the held one', async () => {
      await anotherScreenReads(PET_A.id, built(5, [stoodDown]), fails);
      const { result } = await mount(useSignal);
      await anotherScreenReads(PET_B.id, WARNED);
      expect(result.current).toMatchObject({ petId: PET_A.id, findings: [] });
    });

    it('the next read that answers draws what the server holds', async () => {
      await anotherScreenReads(PET_A.id, built(5, [stoodDown]), fails);
      const { result, focus } = await mount(useSignal);
      server[PET_A.id] = says(built(0, [steady]));
      await focus(false);
      await focus(true);
      expect(result.current).toMatchObject({ findings: [steady], answered: true });
    });
  });

  // CUL-3490: the server answers, with no row: it is between its delete and its insert, or the insert
  // was lost. The rebuild Home asks for may never come.
  describe('the server has no row, for a pet Home has not drawn', () => {
    const recheck = { rank: 1, text: 'placeholder', finding: { type: 'weight_recheck', priorityClass: 'insight' } };
    const correlation = { rank: 0, text: 'placeholder', finding: { type: 'food_symptom_correlation', priorityClass: 'insight' } };
    const invoke = supabase.functions.invoke as jest.Mock;
    const none = says(null);
    /** The rebuild ends this way, and the server then answers `then`. */
    const rebuild = (result: Reply, then?: () => Promise<Reply>) =>
      invoke.mockImplementation(async () => { if (then) server[PET_A.id] = then; return result; });
    const failed = { data: null, error: { message: 'down' } };

    const quiet: [string, unknown[]][] = [
      ['an empty row', []],
      ['a stood down row', [stoodDown]],
      ['a correlation', [correlation]],
      ['a falling pair', [falling, steady]],
    ];

    it.each(quiet)('%s is held while the rebuild runs', async (_what, findings) => {
      await anotherScreenReads(PET_A.id, built(5, findings), none);
      const { result } = await mount(useSignal);
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(result.current).toMatchObject({ findings: [], answered: true, isLoading: false });
    });

    it.each([
      ['fails, and the server still has no row', failed, undefined],
      ['fails, and the read after it fails too', failed, fails],
      ['is refused by the cap', { data: { cap_reached: true }, error: null }, undefined],
    ])('and after it %s, on a second focus either', async (_how, result, then) => {
      await anotherScreenReads(PET_A.id, built(5, [stoodDown]), none);
      rebuild(result, then);
      const view = await mount(useSignal);
      const held = { findings: [], isLoading: false };
      expect(view.result.current).toMatchObject(held);
      server[PET_A.id] = none;
      await view.focus(false);
      await view.focus(true);
      expect(view.result.current).toMatchObject(held);
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it('nor for a pet just switched to, after another has been drawn', async () => {
      await anotherScreenReads(PET_B.id, built(5, [stoodDown]), none);
      invoke.mockImplementation(async () => failed);
      const { result } = await mount(useSignal);
      act(() => usePetStore.setState({ activePet: PET_B }));
      await settle();
      expect(result.current).toMatchObject({ petId: PET_B.id, findings: [], isLoading: false });
    });

    it.each([
      ['succeeds', { data: {}, error: null }],
      ['fails here, though another build wrote', failed],
    ])('the row the server holds once the rebuild %s is drawn, a calm one included', async (_how, result) => {
      await anotherScreenReads(PET_A.id, built(5, [stoodDown]), none);
      rebuild(result, says(built(0, [steady])));
      const view = await mount(useSignal);
      expect(view.result.current).toMatchObject({ findings: [steady], answered: true, isLoading: false });
    });

    it.each([
      ['a warning', warning],
      ['a rise that is not safety class', rising],
    ])('%s still draws, without the calm lines beside it (CUL-3528), and stays when the rebuild fails', async (_loud, asks) => {
      await anotherScreenReads(PET_A.id, built(5, [asks, steady]), none);
      rebuild(failed);
      const { result } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings: [asks], answered: true, isLoading: false });
    });

    it('a request to weigh again shows, without the calm lines beside it', async () => {
      await anotherScreenReads(PET_A.id, built(5, [stoodDown, recheck]), none);
      rebuild(failed);
      const { result } = await mount(useSignal);
      expect(result.current.findings).toEqual([recheck]);
    });

    it('a slower read of the row the server deleted is not its answer; a newer build is', async () => {
      const row = built(5, [stoodDown]);
      await anotherScreenReads(PET_A.id, row, none);
      const { result } = await mount(useSignal);
      await anotherScreenReads(PET_A.id, row);
      expect(result.current.findings).toEqual([]);
      await anotherScreenReads(PET_A.id, built(0, [stoodDown]));
      expect(result.current.findings).toEqual([stoodDown]);
    });

    it.each([
      ['the read after the rebuild failed', async () => {}],
      ['Home was reopened with no connection', async (focus: (on: boolean) => Promise<void>) => { await focus(false); await focus(true); }],
    ])('nor is it once %s', async (_when, then) => {
      const row = built(5, [stoodDown]);
      await anotherScreenReads(PET_A.id, row, none);
      rebuild(failed, fails);
      const { result, focus } = await mount(useSignal);
      await then(focus);
      await anotherScreenReads(PET_A.id, row, fails);
      expect(result.current.findings).toEqual([]);
      await anotherScreenReads(PET_A.id, built(0, [stoodDown]), fails);
      expect(result.current.findings).toEqual([stoodDown]);
    });

    it.each([
      ['no row', null, []],
      ['a row with nothing in it', built(5, []), []],
      ['only a request to weigh again', built(5, [recheck]), [recheck]],
    ])('nor after Home was answered with %s, and another screen read the calm row since', async (_what, first, shown) => {
      server[PET_A.id] = says(first);
      rebuild(failed);
      const { result, focus } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings: shown, answered: true });
      await focus(false);
      await anotherScreenReads(PET_A.id, built(1, [stoodDown]), none);
      await focus(true);
      expect(result.current).toMatchObject({ findings: [], isLoading: false });
      await anotherScreenReads(PET_A.id, built(0, [warning]), none);
      expect(result.current.findings).toEqual([warning]);
    });

    it('a slow read of the deleted row never lands over an empty answer', async () => {
      let answer: (r: Reply) => void = () => {};
      server[PET_A.id] = () => new Promise((r) => { answer = r; });
      const { result, focus } = await mount(useSignal);
      await focus(false);
      server[PET_A.id] = none;
      rebuild(failed);
      await focus(true);
      await act(async () => answer({ data: built(5, [stoodDown]), error: null }));
      await settle();
      expect(result.current.findings).toEqual([]);
    });

    // CUL-3528: every way round the hold that three reviews of CUL-3490 found.
    describe('and no order of reads takes a deleted calm row as current', () => {
      /** Asks a read of this pet from another screen; the return answers it. */
      const slowRead = (petId: string) => {
        let answer: (r: Reply) => void = () => {};
        server[petId] = () => new Promise((r) => { answer = r; });
        void readSignalCache(petId);
        return async (row: unknown) => { await act(async () => answer({ data: row, error: null })); await settle(); };
      };
      const [old, newer] = [built(5, [stoodDown]), built(3, [stoodDown])];

      it('a slow read brings back another build it has deleted too', async () => {
        await anotherScreenReads(PET_A.id, old, none);
        rebuild(failed);
        const lands = slowRead(PET_A.id);
        server[PET_A.id] = none;
        const { result } = await mount(useSignal);
        await lands(newer);
        expect(result.current.findings).toEqual([]);
      });

      it('nor after a switch to another pet and back, with no connection', async () => {
        await anotherScreenReads(PET_A.id, old, none);
        rebuild(failed);
        const lands = slowRead(PET_A.id);
        server[PET_A.id] = none;
        const { result } = await mount(useSignal);
        server[PET_A.id] = fails;
        for (const activePet of [PET_B, PET_A]) {
          act(() => usePetStore.setState({ activePet }));
          await settle();
        }
        await lands(old);
        expect(result.current).toMatchObject({ petId: PET_A.id, findings: [] });
      });

      it('nor after a focus with no row and then one with no connection', async () => {
        // Nothing is kept yet, so there is no build to remember as gone.
        rebuild(failed);
        const lands = slowRead(PET_A.id);
        server[PET_A.id] = none;
        const { result, focus } = await mount(useSignal);
        await focus(false);
        server[PET_A.id] = fails;
        await focus(true);
        await lands(old);
        expect(result.current.findings).toEqual([]);
      });

      it('nor a rebuilt calm row stamped before it hands the deleted one back', async () => {
        await anotherScreenReads(PET_A.id, built(3, [stoodDown]), none);
        rebuild(failed, says(built(5, [steady])));
        const { result } = await mount(useSignal);
        expect(result.current.findings).toEqual([steady]);
      });

      const weight = { rank: 0, text: 'placeholder', finding: { type: 'weight_loss', priorityClass: 'safety' } };
      it.each([
        ['a weight loss', weight],
        ['a finding with no title', { rank: 0, text: 'placeholder', finding: { type: 'someday', priorityClass: 'insight' } }],
        ['a falling pair the card may withhold', falling],
      ])('nor one another screen read since Home drew %s, with no race at all', async (_what, first) => {
        server[PET_A.id] = says(built(5, [first]));
        rebuild(failed);
        const { result, focus } = await mount(useSignal);
        expect(result.current.findings).toHaveLength(1);
        await focus(false);
        await anotherScreenReads(PET_A.id, newer, none);
        await focus(true);
        expect(result.current.findings).toEqual([]);
      });
    });

    it('a pet Home has drawn keeps what it shows', async () => {
      server[PET_A.id] = says(built(1, [stoodDown]));
      const { result, focus } = await mount(useSignal);
      server[PET_A.id] = none;
      rebuild(failed);
      await focus(false);
      await focus(true);
      expect(result.current).toMatchObject({ findings: [stoodDown], answered: true });
    });

    it('a pet no screen has read a row for reads as it did: an empty answer, and one rebuild', async () => {
      server[PET_A.id] = none;
      rebuild(failed);
      const { result } = await mount(useSignal);
      expect(result.current).toMatchObject({ findings: [], answered: true, isLoading: false, generatedAt: null });
      expect(invoke).toHaveBeenCalledTimes(1);
    });
  });

  it('a pet Home has drawn keeps what it shows when its next read fails', async () => {
    server[PET_A.id] = says(built(1, [stoodDown]));
    const { result, focus } = await mount(useSignal);
    server[PET_A.id] = fails;
    await focus(false);
    await focus(true);
    expect(result.current).toMatchObject({ findings: [stoodDown], answered: true });
  });

  it('its own read brings an earlier stamped warning after a later calm row was read, and it is drawn (CUL-3465)', async () => {
    await anotherScreenReads(PET_A.id, built(0, []), says(WARNED));
    const { result } = await mount(useSignal);
    expect(result.current.findings).toEqual([warning]);
  });

  it('so a tap on the other pet’s banner never lands on a calm Home', async () => {
    await anotherScreenReads(PET_B.id, built(0, []), says(WARNED));
    const { result } = await mount(() => ({ home: useSignal(), banner: useCrossPetSafetyBanner() }));
    expect(result.current.banner?.petId).toBe(PET_B.id);
    server[PET_B.id] = hang;
    act(() => usePetStore.setState({ activePet: PET_B }));
    expect(result.current.home).toMatchObject({ petId: PET_B.id, findings: [warning] });
  });

  it('a switched pet’s own warning is drawn, and never the other pet’s', async () => {
    server[PET_A.id] = says(WARNED);
    server[PET_B.id] = hang;
    const { result } = await mount(useSignal);
    expect(result.current.findings).toEqual([warning]);
    act(() => usePetStore.setState({ activePet: PET_B }));
    expect(result.current.findings).toEqual([]);
    await anotherScreenReads(PET_A.id, WARNED);
    expect(result.current).toMatchObject({ petId: PET_B.id, findings: [], answered: false });
    await anotherScreenReads(PET_B.id, WARNED);
    expect(result.current.findings).toEqual([warning]);
  });
});

describe('the banner about another pet follows it too', () => {
  it.each([
    ['hangs', hang],
    ['fails', fails],
    ['lands between the server’s delete and its insert', says(null)],
    ['answers with an older row', says(CALM)],
  ])('keeps a warning already read when its own read %s', async (_how, reply) => {
    await anotherScreenReads(PET_B.id, WARNED, reply);
    const { result, focus } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_B.id);
    await focus(false);
    await focus(true);
    expect(result.current?.petId).toBe(PET_B.id);
  });

  it('draws one another screen reads while Home is in front', async () => {
    server[PET_B.id] = hang;
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current).toBeNull();
    await anotherScreenReads(PET_B.id, WARNED);
    expect(result.current?.petId).toBe(PET_B.id);
  });

  it('a newer row that resolved it takes it down', async () => {
    server[PET_B.id] = says(WARNED);
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_B.id);
    await anotherScreenReads(PET_B.id, built(0, []));
    expect(result.current).toBeNull();
  });

  it('one pet’s hanging read never keeps the next pet’s warning from being read', async () => {
    usePetStore.setState({ pets: [PET_A, PET_B, PET_C], activePet: PET_A });
    server[PET_B.id] = hang;
    server[PET_C.id] = says(WARNED);
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_C.id);
  });

  it('says the warning the server answers with, though a later stamped calm row was read first', async () => {
    await anotherScreenReads(PET_B.id, built(0, []), says(WARNED));
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_B.id);
    await anotherScreenReads(PET_B.id, built(-0.01, []));
    expect(result.current).toBeNull();
  });

  it.each([['hangs', hang], ['fails', fails]])('and keeps saying it when Home is reopened and the next read %s', async (_how, reply) => {
    await anotherScreenReads(PET_B.id, built(0, []), says(WARNED));
    const { result, focus } = await mount(useCrossPetSafetyBanner);
    server[PET_B.id] = reply;
    await focus(false);
    await focus(true);
    expect(result.current?.petId).toBe(PET_B.id);
    act(() => cancelPendingSignalRegens());
    expect(result.current).toBeNull();
  });

  it('a read still out at a switch never brings back a banner about the pet now in front', async () => {
    await anotherScreenReads(PET_B.id, WARNED);
    let answer: (r: Reply) => void = () => {};
    server[PET_B.id] = () => new Promise((r) => { answer = r; });
    const { result } = await mount(useCrossPetSafetyBanner);
    act(() => usePetStore.setState({ activePet: PET_B }));
    await act(async () => answer({ data: WARNED, error: null }));
    await settle();
    expect(result.current).toBeNull();
  });

  // CUL-3465: asked before the calm row another screen reads, and answered after it. The later start
  // wins (CUL-3501), so the warning is the newer build here.
  describe('a warning that lands when no one is waiting for it', () => {
    async function asked() {
      let answer: (r: Reply) => void = () => {};
      server[PET_B.id] = () => new Promise((r) => { answer = r; });
      const view = await mount(useCrossPetSafetyBanner);
      const lands = async () => { await act(async () => answer({ data: WARNED, error: null })); await settle(); };
      await anotherScreenReads(PET_B.id, built(2, []));
      return { ...view, lands };
    }

    it('just after Home blurs, is said when Home is reopened and the next read hangs', async () => {
      const { result, focus, lands } = await asked();
      await focus(false);
      await lands();
      expect(result.current).toBeNull();
      await focus(true);
      expect(result.current?.petId).toBe(PET_B.id);
    });

    it('after a rebuild restarted the read, is said at once', async () => {
      const { result, lands } = await asked();
      act(() => useSyncStore.getState().bumpSignalTick());
      await settle();
      await lands();
      expect(result.current?.petId).toBe(PET_B.id);
    });

    it('after a sign-out, is never said, though the pet has been read again since', async () => {
      const { result, lands } = await asked();
      act(() => cancelPendingSignalRegens());
      await anotherScreenReads(PET_B.id, built(0, []));
      await lands();
      expect(result.current).toBeNull();
    });
  });

  it('a read still out at sign-out draws nothing of the account that left', async () => {
    let answer: (r: Reply) => void = () => {};
    server[PET_B.id] = () => new Promise((r) => { answer = r; });
    const { result } = await mount(useCrossPetSafetyBanner);
    act(() => cancelPendingSignalRegens());
    await act(async () => answer({ data: WARNED, error: null }));
    await settle();
    expect(result.current).toBeNull();
  });

  it('hears nothing from the background', async () => {
    const { result, focus } = await mount(useCrossPetSafetyBanner);
    await focus(false);
    await anotherScreenReads(PET_B.id, WARNED);
    expect(result.current).toBeNull();
  });

  it('after a switch, a read of the pet now in front never brings back a banner about it', async () => {
    server[PET_B.id] = says(WARNED);
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_B.id);
    act(() => usePetStore.setState({ activePet: PET_B }));
    await settle();
    await anotherScreenReads(PET_B.id, WARNED);
    expect(result.current).toBeNull();
  });

  // CUL-3505: the engine's run is hours old, and a cat's 24 hours without a good meal run out since.
  describe('on the minute, while Home stays open', () => {
    /** `warning` with her last good meal `hours` ago, on `pet`. */
    const unfed = (hours: number) => ({ ...warning, finding: { ...warning.finding, lastGoodMealIso: new Date(Date.now() - hours * HOUR).toISOString() } });
    const minute = () => act(() => { jest.advanceTimersByTime(60_000); });
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }));
    afterEach(() => jest.useRealTimers());

    it('says the call when her 24 hours run out, with no new read and no focus', async () => {
      server[PET_B.id] = says(built(1, [unfed(24 - 1 / 120)]));
      const { result } = await mount(useCrossPetSafetyBanner);
      expect(result.current?.text).toMatch(/worth a look\.$/);
      const asked = () => [(supabase.from as jest.Mock).mock.calls.length, (supabase.functions.invoke as jest.Mock).mock.calls.length];
      const before = asked();
      minute();
      expect(result.current?.text).toBe('Mochi has eaten less than usual for 2 days — call your vet today.');
      expect(asked()).toEqual(before);
    });

    it('and a pet whose call is now due takes it from one who asks for less', async () => {
      usePetStore.setState({ pets: [PET_A, PET_B, PET_C], activePet: PET_A });
      server[PET_B.id] = says(built(1, [unfed(2)]));
      server[PET_C.id] = says(built(1, [unfed(24 - 1 / 120)]));
      const { result } = await mount(useCrossPetSafetyBanner);
      expect(result.current?.petId).toBe(PET_B.id);
      minute();
      expect(result.current?.petId).toBe(PET_C.id);
    });

    it('a minute that changes nothing redraws nothing', async () => {
      server[PET_B.id] = says(WARNED);
      let renders = 0;
      const { result } = await mount(() => { renders += 1; return useCrossPetSafetyBanner(); });
      const [shown, before] = [result.current, renders];
      expect(shown?.petId).toBe(PET_B.id);
      for (let i = 0; i < 5; i += 1) minute();
      expect(result.current).toBe(shown);
      expect(renders).toBe(before);
    });

    it('stops while Home is not in front', async () => {
      server[PET_B.id] = says(built(1, [unfed(24 - 1 / 120)]));
      const { result, focus } = await mount(useCrossPetSafetyBanner);
      await focus(false);
      const shown = result.current;
      minute();
      expect(result.current).toBe(shown);
    });
  });

  it.each([1.5, 2, 5])('on a phone %s minutes slow, a slow older read never puts a milder card over the newest, on Home or in the banner', async (slow) => {
    const now = Date.now();
    const eating = (over: object) => ({ ...warning, finding: { ...warning.finding, lastGoodMealIso: new Date(now - 40 * HOUR).toISOString(), noGoodMeal24h: true, ...over } });
    const answers: ((r: Reply) => void)[] = [];
    server[PET_B.id] = () => new Promise((r) => { answers.push(r); });
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now - slow * 60_000);
    const { result } = await mount(useCrossPetSafetyBanner);
    void readSignalCache(PET_B.id).catch(() => null);
    await act(async () => answers[0]({ data: { ...built(0, [eating({ allRefused: true })]), generated_at: new Date(now).toISOString() }, error: null }));
    const newest = result.current?.text;
    expect(newest).toMatch(/refused/i);
    await act(async () => answers[1]({ data: { ...built(0, [eating({})]), generated_at: new Date(now - HOUR).toISOString() }, error: null }));
    await settle();
    expect(result.current?.text).toBe(newest);
    clock.mockRestore();
  });

  it('a sign-out takes it down with the rows', async () => {
    server[PET_B.id] = says(WARNED);
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_B.id);
    act(() => cancelPendingSignalRegens());
    expect(result.current).toBeNull();
  });
});

// CUL-3537 (PM ruling A): a pet whose saved Signal lost something says so, only when nothing can be worded.
describe('the banner, over a Signal that lost something', () => {
  const LINE = "Couldn't read everything in Mochi's Signal";
  const three = () => usePetStore.setState({ pets: [PET_A, PET_B, PET_C], activePet: PET_A });

  it('says so on a cold start, and stops when a whole row lands', async () => {
    server[PET_B.id] = says(built(1, [null]));
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current).toMatchObject({ petId: PET_B.id, petName: 'Mochi', text: LINE });
    await anotherScreenReads(PET_B.id, built(0, []));
    expect(result.current).toBeNull();
  });

  it.each([['before', [PET_B, PET_C]], ['after', [PET_C, PET_B]]])('a warning that can be worded wins, the damaged pet %s it in the list', async (_where, others) => {
    usePetStore.setState({ pets: [PET_A, ...others], activePet: PET_A });
    server[PET_B.id] = says(built(1, [null]));
    server[PET_C.id] = says(WARNED);
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current).toMatchObject({ petId: PET_C.id });
    expect(result.current?.lead).toBeUndefined();
    // Its warning resolved, the loss is said again.
    await anotherScreenReads(PET_C.id, built(0, []));
    expect(result.current?.text).toBe(LINE);
  });

  it('the same pet’s own warning wins over what it lost beside it', async () => {
    server[PET_B.id] = says(built(1, [null, warning]));
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.text).toMatch(/^Mochi /);
  });

  it.each<[string, () => Promise<Reply>]>([['no row', says(null)], ['a read still out', hang], ['a read that failed', fails], ['a calm row', says(built(1, [steady]))]])('%s says nothing', async (_what, reply) => {
    three();
    server[PET_B.id] = reply;
    server[PET_C.id] = reply;
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current).toBeNull();
  });

  it('never about the pet whose Home this is, nor an archived one', async () => {
    server[PET_A.id] = says(built(1, [null]));
    await anotherScreenReads(PET_C.id, built(1, [null]));
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current).toBeNull();
  });
});

// CUL-3534: a rebuild that saved nothing reads the saved row, and what it adds reaches every screen.
describe('a rebuild that saved nothing', () => {
  const conflict = async () => ({ data: null, error: { message: 'A newer Signal was already saved' } });
  const rebuild = (petId: string) => act(async () => { await regenerateSignal(petId, 'refresh'); });
  const owed = jest.requireMock('../lib/signalUnseen').readSignalUnseenToken as jest.Mock;
  beforeEach(() => (supabase.functions.invoke as jest.Mock).mockImplementation(conflict));
  afterEach(() => owed.mockImplementation(async () => null));

  it('Home, open, shows the new warning with no reopening', async () => {
    server[PET_A.id] = says(built(5, [steady]));
    const { result } = await mount(useSignal);
    server[PET_A.id] = says(WARNED);
    await rebuild(PET_A.id);
    await settle();
    expect(result.current.findings.map((f) => f.finding.type)).toEqual(['intake_decline']);
  });

  it('so does the banner about another pet', async () => {
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current).toBeNull();
    server[PET_B.id] = says(WARNED);
    await rebuild(PET_B.id);
    await settle();
    expect(result.current?.petId).toBe(PET_B.id);
  });

  it.each([
    ['a warning', WARNED, built(0, [])],
    ['a calm line', built(5, [steady]), built(0, [])],
    ['nothing', CALM, built(0, [steady])],
  ])('Home showing %s reads exactly as it did when the saved row has no new warning', async (_what, held, now) => {
    server[PET_A.id] = says(held);
    const { result } = await mount(useSignal);
    const before = result.current;
    server[PET_A.id] = says(now);
    await rebuild(PET_A.id);
    await settle();
    expect(result.current).toEqual(before);
  });

  it('every build answers 409 with a rebuild owed: Home and the banner ask once each, never again', async () => {
    owed.mockImplementation(async () => 'owed');
    server[PET_A.id] = says(WARNED);
    server[PET_B.id] = says(WARNED);
    await mount(() => { useSignal(); useCrossPetSafetyBanner(); });
    for (let i = 0; i < 5; i++) await settle();
    const pets = (supabase.functions.invoke as jest.Mock).mock.calls.map((c) => c[1].body.petId).sort();
    expect(pets).toEqual([PET_A.id, PET_B.id]);
  });
});
