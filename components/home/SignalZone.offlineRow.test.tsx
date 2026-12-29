// The vet door over an old quiet row, end to end (CUL-3467): the real card, the real hook and the
// real `lib/signal.ts`, with Home's own read failing for a pet it has not drawn. The hook's cases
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

import { render, screen } from '@testing-library/react-native';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { SIGNAL_DOOR_LABEL } from '../../lib/lookEmergency';
import { cancelPendingSignalRegens, readSignalCache, readSignalCacheOrLast } from '../../lib/signal';
import { QUIET_TOO_EARLY_HEADER } from '../../lib/signalCopy';
import { supabase } from '../../lib/supabase';
import { usePetStore } from '../../store/petStore';
import { SignalZone } from './SignalZone';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const PET = { id: 'pet-1', name: 'Pixel', species: 'cat' } as never;
const stoodDown = {
  rank: 0,
  text: 'placeholder',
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
