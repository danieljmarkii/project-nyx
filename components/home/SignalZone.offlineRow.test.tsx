// The vet door over an old quiet row, end to end (CUL-3467, CUL-3490): the real card, the real hook and the
// real `lib/signal.ts`, with Home's own read failing, or finding
// no row, for a pet it has not drawn. The hook's cases
// are `hooks/useSignal.sharedRow.test.ts`; this pins what the owner sees.
import { DatabaseSync } from 'node:sqlite';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (cb: () => void | (() => void)) => require('react').useEffect(cb, [cb]),
}));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));
type Params = (string | number | null)[];
let mockDb: InstanceType<typeof DatabaseSync>;
jest.mock('../../lib/db', () => ({
  getDb: () => ({
    getAllSync: (sql: string, params: Params = []) => mockDb.prepare(sql).all(...params),
    getAllAsync: async (sql: string, params: Params = []) => mockDb.prepare(sql).all(...params),
    getFirstSync: (sql: string, params: Params = []) => mockDb.prepare(sql).get(...params) ?? null,
    getFirstAsync: async (sql: string, params: Params = []) => mockDb.prepare(sql).get(...params) ?? null,
  }),
}));
jest.mock('../../lib/emergencyDoorRead', () => ({ loadEmergencyRead: async () => ({ status: 'failed' }) }));
jest.mock('../../hooks/useFloorOn', () => ({ useFloorOn: () => false }));
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
jest.mock('../../lib/signalArrival', () => ({ hasPlayedArrival: async () => true, markArrivalPlayed: async () => {} }));
jest.mock('../../lib/haptics', () => ({ insightArrival: () => {} }));

import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { SIGNAL_DOOR_LABEL } from '../../lib/lookEmergency';
import { cancelPendingSignalRegens, readSignalCache, readSignalCacheOrLast } from '../../lib/signal';
import { QUIET_TOO_EARLY_HEADER } from '../../lib/signalCopy';
import { supabase } from '../../lib/supabase';
import { usePetStore } from '../../store/petStore';
import { useSyncStore } from '../../store/syncStore';
import { RowSpeechContext } from '../dayRow/rowSpeech';
import { SignalZone } from './SignalZone';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const PET = { id: 'pet-1', name: 'Pixel', species: 'cat' } as never;
const stoodDown = {
  rank: 0,
  text: 'this card has stood down', // known by its own words (CUL-3597),
  finding: {
    type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', recencyDays: 14, tier: 'firm',
    lastEpisodeIso: ago(16), stoodDownAt: ago(1), formerRank: 0,
  },
};
const recheck = {
  rank: 1,
  text: 'placeholder',
  finding: {
    type: 'weight_recheck', priorityClass: 'insight', loneLow: true,
    latest: { kg: 4.1, at: ago(2) }, highBefore: { kg: 4.6, at: ago(40) },
  },
};
const row = (findings: unknown[]) => ({
  signal_text: null, is_building: false, findings, coverage: [], engine_flags: null,
  generated_at: ago(1), expires_at: ago(-1),
});

let reply: () => Promise<{ data: unknown; error: unknown }>;
/** Another screen read this row; the server cannot be reached since. */
async function offlineOver(findings: unknown[]) {
  reply = async () => ({ data: row(findings), error: null });
  await readSignalCache('pet-1');
  reply = async () => ({ data: null, error: { message: 'offline' } });
}

beforeEach(async () => {
  cancelPendingSignalRegens();
  mockDb = new DatabaseSync(':memory:');
  mockDb.exec(BASE_SCHEMA_SQL);
  await applyColumnUpgrades(async (sql) => { mockDb.exec(sql); });
  const chain: Record<string, unknown> = { maybeSingle: () => reply() };
  for (const step of ['select', 'eq', 'order', 'limit']) chain[step] = () => chain;
  (supabase.from as jest.Mock).mockReturnValue(chain);
  usePetStore.setState({ pets: [PET], activePet: PET });
}, 60000);

it('keeps the vet door on screen, and never the old quiet line', async () => {
  await offlineOver([stoodDown]);
  render(<SignalZone />);
  expect(await screen.findByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
  expect(screen.getByText(QUIET_TOO_EARLY_HEADER)).toBeTruthy();
  expect(screen.queryByText(/not a diagnosis/i)).toBeNull();
});

it.each([
  ['while the rebuild runs', () => new Promise(() => {})],
  ['after the rebuild fails', async () => ({ data: null, error: { message: 'down' } })],
])('and when the server has no row, %s', async (_when, rebuild) => {
  await offlineOver([stoodDown]);
  reply = async () => ({ data: null, error: null });
  const invoke = (supabase.functions.invoke as jest.Mock).mockReset().mockImplementation(rebuild);
  render(<SignalZone />);
  expect(await screen.findByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(screen.getByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
  expect(screen.getByText(QUIET_TOO_EARLY_HEADER)).toBeTruthy();
  expect(screen.queryByText(/not a diagnosis/i)).toBeNull();
});

it('and when Home had drawn a weight warning, and the server lost the calm row read since (CUL-3528)', async () => {
  const weight = { rank: 0, text: 'placeholder', finding: { type: 'weight_loss', priorityClass: 'safety' } };
  reply = async () => ({ data: { ...row([weight]), generated_at: ago(2) }, error: null });
  (supabase.functions.invoke as jest.Mock).mockReset().mockImplementation(async () => ({ data: null, error: { message: 'down' } }));
  render(<SignalZone />);
  expect(await screen.findByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
  reply = async () => ({ data: row([stoodDown]), error: null });
  // Asked for with Home's own read, and answered first.
  const other = readSignalCache('pet-1');
  reply = async () => ({ data: null, error: null });
  act(() => useSyncStore.getState().bumpSignalTick());
  await act(async () => { await other; await new Promise((r) => setTimeout(r, 20)); });
  expect(screen.getByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
  expect(screen.queryByText(/not a diagnosis/i)).toBeNull();
});

it.each<[string, unknown[], RegExp, number]>([
  ['could not be read whole', [null], /Couldn.t read everything/i, 0],
  ['asks for a second weigh-in', [recheck], /Weigh again/i, 1],
  ['is empty', [], new RegExp(QUIET_TOO_EARLY_HEADER), 0],
])('and the moment a newer row that %s is in hand, though Home’s own read hangs (CUL-3528)', async (_what, lands, says, cards) => {
  reply = async () => ({ data: { ...row([stoodDown]), generated_at: ago(2) }, error: null });
  render(<SignalZone />);
  await screen.findByText(/not a diagnosis/i);
  reply = async () => ({ data: row(lands), error: null });
  const other = readSignalCache('pet-1');
  reply = () => new Promise(() => {});
  act(() => useSyncStore.getState().bumpSignalTick());
  await act(async () => { await other; await new Promise((r) => setTimeout(r, 20)); });
  expect(screen.getByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
  expect(screen.getAllByText(says).length).toBeGreaterThan(0);
  // One disclaimer for a card that is up: the weigh-again's own, and never the old line's.
  expect(screen.queryAllByText(/not a diagnosis/i)).toHaveLength(cards);
  expect(screen.queryAllByTestId('signal-row')).toHaveLength(cards);
});

it('control: online, the same row draws its line and no door', async () => {
  reply = async () => ({ data: row([stoodDown]), error: null });
  render(<SignalZone />);
  expect(await screen.findByText(/not a diagnosis/i)).toBeTruthy();
  expect(screen.queryByText(SIGNAL_DOOR_LABEL)).toBeNull();
});

it('a request to weigh again shows, and the door with it', async () => {
  await offlineOver([stoodDown, recheck]);
  expect((await readSignalCacheOrLast('pet-1')).fromLast).toBe(true);
  render(<SignalZone />);
  expect(await screen.findByText(/Weigh again/i)).toBeTruthy();
  expect(screen.getByText(SIGNAL_DOOR_LABEL)).toBeTruthy();
});

it('a warning the connection brings back is drawn and spoken, once', async () => {
  const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
  const text = 'Pixel has eaten less than usual for two days, worth a word with your vet.';
  const warning = {
    rank: 0,
    text,
    finding: {
      type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 2,
      refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: ago(0.1),
    },
  };
  const spoken = () => said.mock.calls.filter(([line]) => String(line).includes(text));
  await offlineOver([stoodDown]);
  render(
    <RowSpeechContext.Provider value={{ petName: 'Pixel', mayAnnounce: () => true } as never}>
      <SignalZone />
    </RowSpeechContext.Provider>,
  );
  await screen.findByText(SIGNAL_DOOR_LABEL);
  expect(spoken()).toHaveLength(0);
  reply = async () => ({ data: { ...row([warning]), generated_at: ago(0) }, error: null });
  act(() => useSyncStore.getState().bumpSignalTick());
  await waitFor(() => expect(spoken()).toHaveLength(1));
  act(() => useSyncStore.getState().bumpSignalTick());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(spoken()).toHaveLength(1);
  said.mockRestore();
});
