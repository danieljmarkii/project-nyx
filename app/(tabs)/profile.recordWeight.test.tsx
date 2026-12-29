// The Pet tab with `record` open for the account and not (CUL-3354; docs/nyx-weight-log-requirements.md
// §4 and §7 criterion 15). Off, the tab is what it was; on, the weight card is gone, nothing
// stands in its place and nothing else moved. The REAL card is drawn over stubbed reads.
//
// THE COMPARISON (C-36). What the switch does here is take something away, so the code's absence
// is the tab that never asks the switch: every way of being off must equal that. And the off
// tree with the card lifted out must equal the on tree, so a line left behind, or anything else
// the switch changed, breaks it. THE FLOOR: the off tree holds the card with its numbers.

const mockParams: { focus?: string; med?: string; ts?: string } = {};
let mockRecord: unknown = false;
/** The switch as if it had never been written: asked, it answers nothing about `record`. */
let mockNoSwitch = false;
jest.mock('../../hooks/useAppConfig', () => {
  const actual = jest.requireActual('../../hooks/useAppConfig');
  const { resolveAllowlistFlag } = jest.requireActual('../../lib/appConfig');
  return {
    ...actual,
    useAllowlistFlag: (key: string) => key === 'record' && !mockNoSwitch && resolveAllowlistFlag(mockRecord, 'u1', false),
  };
});
jest.mock('react-native-gifted-charts', () => ({ LineChart: () => null }));
const mockWeightReads = jest.fn();
jest.mock('../../lib/weight', () => ({
  ...jest.requireActual('../../lib/weight'),
  getWeightHistory: async (petId: string) => {
    mockWeightReads(petId);
    return [5.0, 4.8].map((weightKg, i) => ({ weightKg, occurredAt: new Date(2026, 5, 1 + i, 9).toISOString() }));
  },
  getWeightReadingCount: async () => 2,
}));

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('expo-router', () => {
  const React = require('react');
  return {
    router: { push: jest.fn() },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => {
      React.useEffect(() => cb(), []);
    },
  };
});
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  MediaTypeOptions: { Images: 'Images' },
}));

const mockTables: Record<string, unknown[]> = {};
jest.mock('../../lib/supabase', () => {
  const make = (table: string) => {
    const result = Promise.resolve({ data: mockTables[table] ?? [], error: null });
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'in', 'or', 'order', 'limit', 'gte', 'lte', 'neq']) {
      chain[m] = jest.fn(() => chain);
    }
    Object.assign(chain, { then: result.then.bind(result), catch: result.catch.bind(result) });
    return chain;
  };
  return {
    supabase: {
      from: jest.fn((table: string) => make(table)),
      auth: { getUser: jest.fn(() => Promise.resolve({ data: { user: { id: 'u1' } } })) },
    },
  };
});
jest.mock('../../lib/storage', () => ({
  uploadPhoto: jest.fn(),
  compressForUpload: jest.fn(),
  // CUL-1856: pet photos sign through lib/storage.ts. A signing that never
  // answers keeps every disc on its initial, which is all this suite needs.
  getPetPhotoUrl: () => new Promise(() => {}),
  peekPetPhotoUrl: () => null,
  evictPetPhotoUrl: () => {},
  petPhotoVersion: () => 0,
  subscribePetPhotoVersions: () => () => {},
  markPetPhotoChanged: jest.fn(),
  PET_PHOTOS_BUCKET: 'nyx-pet-photos',
  getSignedUrls: jest.fn(() => Promise.resolve(new Map())),
}));

jest.mock('../../components/vetfiles/VetFilesCard', () => ({ VetFilesCard: () => null }));
jest.mock('../../components/profile/EditPetModal', () => ({ EditPetModal: () => null }));
jest.mock('../../components/profile/AddConditionModal', () => ({ AddConditionModal: () => null }));
jest.mock('../../components/profile/AddMedicationModal', () => ({ AddMedicationModal: () => null }));
jest.mock('../../components/profile/StartTrialModal', () => ({ StartTrialModal: () => null }));
jest.mock('../../components/profile/ArchivePetSheet', () => ({ ArchivePetSheet: () => null }));
jest.mock('../../components/profile/TrialCompletionSheet', () => ({ TrialCompletionSheet: () => null }));
jest.mock('../../components/profile/PastMedicationsSection', () => ({ PastMedicationsSection: () => null }));

// The no-trial start card. It still FORWARDS an anchor, so a trial focus re-wired onto the
// card (retired at TS-GA) would land and red the retired-doorway case below.
jest.mock('../../components/profile/DietTrialCard', () => {
  const { View } = require('react-native');
  return {
    DietTrialCard: ({ onLayout }: { onLayout?: (e: unknown) => void }) => (
      <View testID="trial-anchor" onLayout={onLayout} />
    ),
  };
});
jest.mock('../../lib/dietTrialCard', () => ({ resolveTrialCard: () => ({ kicker: 'Diet trial' }) }));

let mockTrialLoading = false;
jest.mock('../../hooks/useDietTrial', () => ({
  useDietTrial: () => ({ input: { trial: null }, isLoading: mockTrialLoading, reload: jest.fn(), inputIsForPet: true }),
}));
jest.mock('../../hooks/useWidgetSlotLabel', () => ({ useWidgetSlotLabel: () => null }));

let mockReducedMotion = false;
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReducedMotion }));
jest.mock('../../lib/vetFilesEntry', () => ({ VET_FILES_ENTRY_ENABLED: false }));
jest.mock('../../lib/vetDocumentLibrary', () => ({
  readVetLibrary: jest.fn(() => Promise.resolve([])),
  buildVetFilesCardModel: () => ({}),
  VET_DOCUMENT_SIGNED_URL_TTL_SEC: 60,
}));
jest.mock('../../store/momentStore', () => {
  const state = { removedEventId: null, showMedication: jest.fn() };
  return {
    useMomentStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
  };
});
jest.mock('../../store/authStore', () => {
  const state = { user: { id: 'u1', email: 'd@example.test' } };
  return {
    useAuthStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
  };
});
const MOCHI = { id: 'p1', name: 'Mochi', species: 'cat', photo_path: 'a.jpg', weight_kg: 4.1 };
const mockPetState = { activePet: MOCHI, pets: [MOCHI], updatePet: jest.fn() };
jest.mock('../../store/petStore', () => ({
  usePetStore: Object.assign(
    (selector?: (s: unknown) => unknown) => (selector ? selector(mockPetState) : mockPetState),
    { getState: () => mockPetState },
  ),
}));

import { act, render } from '@testing-library/react-native';
import ProfileScreen from './profile';

type Node = { type: string; props: Record<string, unknown>; children: (Node | string)[] | null };

const ON = { enabled: false, allowlist: ['u1'] };

async function drawn(record: unknown, noSwitch = false): Promise<{ tree: Node; text: string; reads: number }> {
  mockRecord = record;
  mockNoSwitch = noSwitch;
  mockWeightReads.mockClear();
  const view = render(<ProfileScreen />);
  await act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
  const tree = JSON.parse(plain(view.toJSON())) as Node;
  view.unmount();
  return { tree, text: JSON.stringify(tree), reads: mockWeightReads.mock.calls.length };
}

/** What is drawn, as text: a prop can hold an element, which closes a circle. */
function plain(json: unknown): string {
  const path: unknown[] = [];
  return JSON.stringify(json, function (this: unknown, key: string, value: unknown) {
    while (path.length > 0 && path[path.length - 1] !== this) path.pop();
    if (typeof value !== 'object' || value === null) return value;
    if (key === '_owner' || path.includes(value)) return undefined;
    path.push(value);
    return value;
  });
}

const CARD_ACTION = 'Log a weigh-in for Mochi';
const isNode = (n: Node | string): n is Node => typeof n !== 'string';
/** The innermost list of siblings where one of them holds the card and Conditions is another. */
function liftCard(tree: Node): { tree: Node; next: string } {
  let next = '';
  const walk = (n: Node): Node => {
    const kids = n.children;
    if (!kids) return n;
    const at = kids.findIndex((k) => JSON.stringify(k).includes(CARD_ACTION) && !JSON.stringify(k).includes('Conditions'));
    if (at < 0) return { ...n, children: kids.map((k) => (isNode(k) ? walk(k) : k)) };
    next = JSON.stringify(kids[at + 1]);
    return { ...n, children: kids.filter((_, i) => i !== at) };
  };
  return { tree: walk(tree), next };
}

it.each([undefined, false, 'yes', { enabled: false, allowlist: ['someone-else'] }, { enabled: 'true' }])(
  'off (%j): the tab is what it is with no such switch, the card and its numbers included',
  async (record) => {
    const without = await drawn(ON, true);
    const off = await drawn(record);
    expect(off.tree).toEqual(without.tree);
    expect(off.reads).toBe(without.reads);
    // The floor.
    expect(off.text).toContain(CARD_ACTION);
    expect(off.text).toContain('10.6');
    expect(off.reads).toBeGreaterThan(0);
  },
);

it('on: the card is gone, nothing stands in its place, and nothing else moved', async () => {
  const off = await drawn(false);
  const on = await drawn(ON);
  const lifted = liftCard(off.tree);
  expect(lifted.next).toContain('Conditions');
  expect(on.tree).toEqual(lifted.tree);
  expect(on.tree).not.toEqual(off.tree);
});

it('on: no weight is shown and none is read', async () => {
  const on = await drawn(ON);
  expect(on.text).toContain('Conditions');
  // Drawn words and labels only: `fontWeight` is a style.
  const words: string[] = [];
  const walk = (n: Node | string): void => {
    if (!isNode(n)) { words.push(n); return; }
    for (const key of ['accessibilityLabel', 'accessibilityHint']) if (typeof n.props[key] === 'string') words.push(n.props[key] as string);
    n.children?.forEach(walk);
  };
  walk(on.tree);
  expect(words.length).toBeGreaterThan(5);
  expect(words.filter((w) => /\bweigh|\blbs?\b|\bkg\b/i.test(w))).toEqual([]);
  expect(on.reads).toBe(0);
});
