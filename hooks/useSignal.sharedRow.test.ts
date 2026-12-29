// Home and the banner about another pet follow the row every screen shares (CUL-3453), over the
// REAL `lib/signal.ts`: only the network and the phone's own tables are stood in for.
import { act, renderHook } from '@testing-library/react-native';
import { usePetStore } from '../store/petStore';
import { cancelPendingSignalRegens, readSignalCache } from '../lib/signal';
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
  (supabase.functions.invoke as jest.Mock).mockImplementation(hang);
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

  it('an old calm row never stands in for the first read of a pet Home has not drawn', async () => {
    await anotherScreenReads(PET_A.id, CALM);
    const { result } = await mount(useSignal);
    expect(result.current).toMatchObject({ answered: false, isLoading: true });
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

  it('a sign-out takes it down with the rows', async () => {
    server[PET_B.id] = says(WARNED);
    const { result } = await mount(useCrossPetSafetyBanner);
    expect(result.current?.petId).toBe(PET_B.id);
    act(() => cancelPendingSignalRegens());
    expect(result.current).toBeNull();
  });
});
