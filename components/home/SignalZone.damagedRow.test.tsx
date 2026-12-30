// A damaged saved entry, end to end (CUL-3471): the real card, banner and vet contact check over the
// real `lib/signal.ts`. One damaged entry never hides a real warning, in either order, and alone it is
// a possible warning: never calm, never a crash, and never a warning's words.
import { DatabaseSync } from 'node:sqlite';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (cb: () => void | (() => void)) => require('react').useEffect(cb, [cb]),
}));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), functions: { invoke: jest.fn() } } }));
type Params = (string | number | null)[];
let mockDb: InstanceType<typeof DatabaseSync>;
jest.mock('../../lib/db', () => ({
  countRecordGaps: async () => ({ unsent: 0, refused: 0 }),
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

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BASE_SCHEMA_SQL, applyColumnUpgrades } from '../../lib/localSchema';
import { SIGNAL_DOOR_LABEL } from '../../lib/lookEmergency';
import { cancelPendingSignalRegens } from '../../lib/signal';
import { NO_PATTERN_HEADLINE, QUIET_TOO_EARLY_HEADER } from '../../lib/signalCopy';
import { supabase } from '../../lib/supabase';
import { petHasOpenWarning } from '../../lib/vetContactMoment';
import { usePetStore } from '../../store/petStore';
import { useSyncStore } from '../../store/syncStore';
import { CrossPetSafetyBanner } from './CrossPetSafetyBanner';
import { SignalZone } from './SignalZone';

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
/** One stamp: a row whose stamp moves on every read is a new build, which each card reads again. */
const BUILT = ago(0);
const PIXEL = { id: 'pet-1', name: 'Pixel', species: 'dog' } as never;
const MOCHI = { id: 'pet-2', name: 'Mochi', species: 'dog' } as never;
const real = {
  rank: 1, text: 'placeholder',
  finding: { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'vomit', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 1, tier: 'standard', windowDays: 7 },
};
const REAL_ASK = /worth a word with your vet/i;
const eating = { type: 'intake_decline', trigger: 'consecutive_low', species: 'dog', daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: ago(3) };
const burden = { type: 'symptom_burden', symptomType: 'itch', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: false, tier: 'soon', windowDays: 7 };
const steady = { rank: 2, text: 'placeholder', finding: { type: 'reflection', priorityClass: 'insight', symptomType: 'itch', currentCount: 3, priorCount: 3, direction: 'flat', windowDays: 14 } };
const entry = (finding: unknown) => ({ rank: 0, text: 'STORED', finding });

/** Nothing in these can be drawn. */
const LOST: [string, unknown][] = [
  ['an empty entry', null],
  ['an entry with no finding', { rank: 0, text: 'STORED' }],
  ['a finding with no type', entry({ priorityClass: 'safety' })],
  ['a week whose count is no number', entry({ ...steady.finding, currentCount: {} })],
  ['a type and class this build does not know', entry({ type: 'new_lane', priorityClass: 'urgent' })],
];
/** These are still warnings: what each asks, and whether the page also says it could not read everything. */
const UNCLASSED: [string, unknown, RegExp, boolean][] = [
  ['an eating warning with no class', entry(eating), /if it carries on/i, false],
  ['a burden warning with no class', entry(burden), /worth booking a vet visit soon/i, false],
  ['a burden warning stored as an insight', entry({ ...burden, priorityClass: 'insight' }), /worth booking a vet visit soon/i, true],
  ['a burden warning with no tier', entry({ ...burden, priorityClass: 'safety', tier: undefined }), /worth a call to your vet today/i, true],
];

const saved: Record<string, unknown> = {};
beforeAll(async () => {
  mockDb = new DatabaseSync(':memory:');
  mockDb.exec(BASE_SCHEMA_SQL);
  await applyColumnUpgrades(async (sql) => { mockDb.exec(sql); });
}, 60000);
beforeEach(() => {
  cancelPendingSignalRegens();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {}); // no trial table in this database
  (supabase.functions.invoke as jest.Mock).mockReset().mockImplementation(() => new Promise(() => {}));
  (supabase.from as jest.Mock).mockImplementation(() => {
    let petId = '';
    const chain: Record<string, unknown> = {
      select: () => chain, order: () => chain, limit: () => chain,
      eq: (_col: string, id: string) => { petId = id; return chain; },
      maybeSingle: async () => ({
        data: { signal_text: null, is_building: false, findings: saved[petId], coverage: [], engine_flags: null, generated_at: BUILT, expires_at: ago(-1) },
        error: null,
      }),
    };
    return chain;
  });
  usePetStore.setState({ pets: [PIXEL, MOCHI], activePet: PIXEL });
  saved['pet-1'] = [];
  saved['pet-2'] = [];
});
const open = async (node: React.ReactElement) => {
  render(node);
  await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
};
const again = () => act(async () => { useSyncStore.getState().bumpSignalTick(); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const unread = () => screen.queryByText("Couldn't read everything in Pixel's Signal just now, so this isn't an all-clear.");
const calm = () => screen.queryByText(NO_PATTERN_HEADLINE) ?? screen.queryByText(QUIET_TOO_EARLY_HEADER);
const door = () => screen.queryByText(SIGNAL_DOOR_LABEL);

describe('Home', () => {
  it.each([...LOST, ['a list that is not one', undefined] as [string, unknown]])('%s alone is said to be unread, with the vet door: not calm, and no warning’s words', async (name, damaged) => {
    saved['pet-1'] = name.startsWith('a list') ? 'damaged' : [damaged];
    await open(<SignalZone />);
    expect(unread()).toBeTruthy();
    expect(calm()).toBeNull();
    expect(door()).toBeTruthy();
    expect(screen.queryByText(/STORED|undefined|NaN/)).toBeNull();
  });

  it.each(LOST.flatMap(([name, d]) => [[`${name}, then a warning`, [d, real]], [`a warning, then ${name}`, [real, d]]] as [string, unknown[]][]))('%s: the warning is drawn, and the line under it', async (_name, findings) => {
    saved['pet-1'] = findings;
    await open(<SignalZone />);
    expect(screen.getByText(REAL_ASK)).toBeTruthy();
    expect(unread()).toBeTruthy();
    expect(door()).toBeTruthy();
  });

  it('beside an insight too, so the calm card never stands alone', async () => {
    saved['pet-1'] = [steady, null];
    await open(<SignalZone />);
    expect(unread()).toBeTruthy();
    expect(door()).toBeTruthy();
  });

  it.each(UNCLASSED.flatMap(([name, d, ask, says]) => [[name, [d], ask, says], [`${name}, then a warning`, [d, real], ask, says], [`a warning, then ${name}`, [real, d], ask, says]] as [string, unknown[], RegExp, boolean][]))('%s is drawn as the warning it is', async (_name, findings, ask, says) => {
    saved['pet-1'] = findings;
    await open(<SignalZone />);
    expect(screen.getByText(ask)).toBeTruthy();
    if (findings.length > 1) expect(screen.getByText(REAL_ASK)).toBeTruthy();
    expect(unread() !== null).toBe(says);
  });

  it('a request to weigh again stored without its class is still asked', async () => {
    saved['pet-1'] = [entry({ type: 'weight_recheck', loneLow: true, latest: { kg: 4, at: ago(48) }, highBefore: { kg: 5, at: ago(960) } })];
    await open(<SignalZone />);
    expect(screen.getByText(/Weigh again/i)).toBeTruthy();
    expect(door()).toBeTruthy();
  });

  it('a warning whose rank is lost is drawn above the calm cards it was stored under', async () => {
    saved['pet-1'] = [{ ...steady, rank: 1 }, { ...entry({ ...burden, priorityClass: 'safety' }), rank: null }];
    await open(<SignalZone />);
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn.indexOf('vet visit soon')).toBeGreaterThan(0);
    expect(drawn.indexOf('vet visit soon')).toBeLessThan(drawn.indexOf('week over week'));
  });

  it('a rise whose rank is lost never goes above a warning', async () => {
    const rise = { type: 'trial_response', priorityClass: 'insight', comparisonDirection: 'more_during_trial', trialDayNumber: 20, targetDurationDays: 56, trialLoggedDays: 18, baselineLoggedDays: 40, baselineWindowDays: 49, pooledTrialCount: 9, pooledBaselineCount: 2 };
    saved['pet-1'] = [entry({ ...burden, priorityClass: 'safety', tier: 'today', persistenceArm: true }), { rank: null, text: 'placeholder', finding: rise }];
    await open(<SignalZone />);
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn.indexOf('call to your vet today')).toBeGreaterThan(0);
    expect(drawn.indexOf('call to your vet today')).toBeLessThan(drawn.indexOf('Diet trial, day 20'));
  });

  it('a warning in hand stays when the row is read again damaged, until one that can be read whole lands', async () => {
    saved['pet-1'] = [real];
    await open(<SignalZone />);
    expect(unread()).toBeNull();
    for (const damaged of [[null], 'damaged']) {
      saved['pet-1'] = damaged;
      await again();
      expect(screen.getByText(REAL_ASK)).toBeTruthy();
      expect(unread()).toBeTruthy();
    }
    saved['pet-1'] = [];
    await again();
    expect(screen.queryByText(REAL_ASK)).toBeNull();
    expect(unread()).toBeNull();
  });

  it('a photo whose call is lost says call today beside the unread line, and never now (PM ruling A, CUL-3537)', async () => {
    const photo = { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'stool', flags: ['blood'], flaggedIncidentCount: 1, mostRecentFlaggedIso: ago(4), tierIso: ago(4), tierReadIso: ago(4), windowDays: 14 };
    saved['pet-1'] = [entry({ ...photo, tier: 'someday' })];
    await open(<SignalZone />);
    expect(screen.getByText(/call your vet today/i)).toBeTruthy();
    expect(unread()).toBeTruthy();
    expect(screen.queryByText(/call your vet now/i)).toBeNull();
  });

  it('Try again rebuilds the saved set', async () => {
    saved['pet-1'] = [null];
    await open(<SignalZone />);
    await act(async () => { fireEvent.press(screen.getByTestId('signal-unread-retry')); });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('generate-signal', expect.anything());
  });

  it('control: an empty set is quiet', async () => {
    await open(<SignalZone />);
    expect(unread()).toBeNull();
    expect(calm()).toBeTruthy();
  });
});

describe('the banner about another pet', () => {
  it.each([...LOST, ...UNCLASSED].flatMap(([name, d]) => [[`${name}, then a warning`, [d, real]], [`a warning, then ${name}`, [real, d]]] as [string, unknown[]][]))('%s', async (_name, findings) => {
    saved['pet-2'] = findings;
    await open(<CrossPetSafetyBanner />);
    expect(screen.getByLabelText(/^Mochi has /)).toBeTruthy();
  });

  it('a third pet’s damaged entry does not take it down', async () => {
    usePetStore.setState({ pets: [PIXEL, { id: 'pet-3', name: 'Pip', species: 'cat' } as never, MOCHI] });
    saved['pet-3'] = [null];
    saved['pet-2'] = [real];
    await open(<CrossPetSafetyBanner />);
    expect(screen.getByLabelText(/^Mochi has /)).toBeTruthy();
  });

  it('a warning in hand stays when the row is read again damaged', async () => {
    saved['pet-2'] = [real];
    await open(<CrossPetSafetyBanner />);
    saved['pet-2'] = [null];
    await again();
    expect(screen.getByLabelText(/^Mochi has /)).toBeTruthy();
  });

  // CUL-3537 (PM ruling A). It said nothing here before.
  it.each([...LOST, ['a list that is not one', undefined] as [string, unknown]])('%s alone says it could not be read, and goes when a whole row lands', async (name, damaged) => {
    saved['pet-2'] = name.startsWith('a list') ? 'damaged' : [damaged];
    await open(<CrossPetSafetyBanner />);
    expect(screen.getByLabelText("Couldn't read everything in Mochi's Signal")).toBeTruthy();
    expect(screen.queryByText(/STORED|undefined|NaN|vet/)).toBeNull();
    saved['pet-2'] = [];
    await again();
    expect(screen.toJSON()).toBeNull();
  });
});

describe('after a vet contact', () => {
  it.each([...LOST, ...UNCLASSED].map(([name, d]) => [name, d] as [string, unknown]))('%s counts as open', async (_name, damaged) => {
    saved['pet-1'] = [damaged];
    expect(await petHasOpenWarning('pet-1')).toBe(true);
    saved['pet-1'] = [steady, damaged];
    expect(await petHasOpenWarning('pet-1')).toBe(true);
  });
  it('so does a list that cannot be read, and a set that is only steady does not', async () => {
    saved['pet-1'] = { not: 'a list' };
    expect(await petHasOpenWarning('pet-1')).toBe(true);
    cancelPendingSignalRegens();
    saved['pet-1'] = [steady];
    expect(await petHasOpenWarning('pet-1')).toBe(false);
  });
});
