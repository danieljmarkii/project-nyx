// Links PR-14 (CUL-3223; spec docs/nyx-links-requirements.md §2.3 (A), §5.2, criterion 1):
// at the vet, a phone clip this phone holds plays in place from the visit page's block, with the
// BOOKING's pet in its caption (C-9). One held elsewhere never pretends to play; one whose file
// is gone opens its log. With `links` off, no file check and no keychain read run (criterion 8).

import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Modal } from 'react-native';
import type { VisitClipItem, VisitClipsRead } from '../../lib/visitClips';

let mockFlag = true;
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: (key: string) => key === 'links' && mockFlag }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));

const mockRead = jest.fn<Promise<VisitClipsRead>, [string]>();
jest.mock('../../lib/visitClips', () => ({
  ...jest.requireActual('../../lib/visitClips'),
  readVisitClips: (petId: string) => mockRead(petId),
}));

let mockFiles: Record<string, { video: string | null; thumb: string | null }> = {};
const mockFilesHere = jest.fn((id: string) => mockFiles[id] ?? { video: null, thumb: null });
const mockReadHolder = jest.fn(() => Promise.resolve('8ba2548d-25b7-4761-9f93-1720ca5a73ad'));
jest.mock('../../lib/clipWhere', () => ({
  ...jest.requireActual('../../lib/clipWhere'),
  clipFilesHere: (id: string) => mockFilesHere(id),
  readThisHolderId: () => mockReadHolder(),
}));
jest.mock('../../lib/phoneClips', () => ({ clipFile: jest.fn(), clipThumbFile: jest.fn(), existingHolderIdFor: jest.fn() }));

const mockUseVideoPlayer = jest.fn((_s: string, setup?: (p: { loop: boolean; play: () => void }) => void) => {
  const p = { loop: true, play: jest.fn() };
  setup?.(p);
  return p;
});
jest.mock('expo-video', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    useVideoPlayer: (s: string, setup?: (p: { loop: boolean; play: () => void }) => void) => mockUseVideoPlayer(s, setup),
    VideoView: (props: Record<string, unknown>) => <View testID="video" {...props} />,
  };
});

import { usePetStore } from '../../store/petStore';
import { ToShowTheVetBlock } from './ToShowTheVetBlock';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

const MINE = '8ba2548d-25b7-4761-9f93-1720ca5a73ad';
const at = (d: number, h = 9) => new Date(2026, 11, d, h, 0).toISOString();

function clipItem(id: string, over: Partial<VisitClipItem> = {}): VisitClipItem {
  return {
    id, event_id: `e-${id}`, source: 'device', url: null, title: null, label: null, kind: 'video',
    device_kind: 'iPhone', local_uri: `file:///doc/clips/${id}.mp4`, holder_id: MINE, created_at: at(14),
    event_type: 'cough', occurred_at: at(13, 15), notes: 'Three rounds of honking', intake_rating: null,
    food_type: null, position: 1, of: 1, ...over,
  };
}
const ready = (items: VisitClipItem[]): VisitClipsRead => ({ state: 'ready', window: { kind: 'fallback', firstDay: '2026-09-15' }, items });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag = true;
  mockFiles = {};
  usePetStore.setState({ pets: [{ id: 'pet-biscuit', name: 'Biscuit' }, { id: 'pet-nyx', name: 'Nyx' }], activePetId: 'pet-biscuit' } as never);
});

it('one tap plays a clip this phone holds, captioned with the booking’s pet, never the active one', async () => {
  mockFiles = { a: { video: 'file:///doc/clips/a.mp4', thumb: null } };
  mockRead.mockResolvedValue(ready([clipItem('a')]));
  const onOpenLog = jest.fn();
  render(<ToShowTheVetBlock petId="pet-nyx" onOpenLog={onOpenLog} />);
  await flush();
  expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
  fireEvent.press(screen.getByTestId('visit-clip-open-a'));
  expect(onOpenLog).not.toHaveBeenCalled();
  expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true);
  expect(mockUseVideoPlayer).toHaveBeenCalledWith('file:///doc/clips/a.mp4', expect.any(Function));
  expect(screen.getByText('Nyx · Cough · Sun 13 Dec, 3:00 PM')).toBeTruthy();
  expect(screen.getByText('“Three rounds of honking” · added Mon 14 Dec')).toBeTruthy();
  expect(screen.queryByText(/Biscuit/)).toBeNull();
  fireEvent.press(screen.getByTestId('clip-player-close'));
  expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
});

it('a clip whose file is gone from this phone says so and opens its log', async () => {
  mockRead.mockResolvedValue(ready([clipItem('g')]));
  const onOpenLog = jest.fn();
  render(<ToShowTheVetBlock petId="pet-nyx" onOpenLog={onOpenLog} />);
  await flush();
  expect(screen.getByText('This video isn’t on this phone any more.')).toBeTruthy();
  fireEvent.press(screen.getByTestId('visit-clip-open-g'));
  expect(onOpenLog).toHaveBeenCalledWith('e-g');
  expect(mockUseVideoPlayer).not.toHaveBeenCalled();
});

it('another phone’s clip never pretends to play', async () => {
  mockRead.mockResolvedValue(ready([clipItem('o', { local_uri: null, holder_id: '2f9d1c3e-6a1b-4c2d-9e8f-7a6b5c4d3e2f' })]));
  const onOpenLog = jest.fn();
  render(<ToShowTheVetBlock petId="pet-nyx" onOpenLog={onOpenLog} />);
  await flush();
  expect(screen.getByText('Saved on an iPhone, not this one')).toBeTruthy();
  fireEvent.press(screen.getByTestId('visit-clip-open-o'));
  expect(onOpenLog).toHaveBeenCalledWith('e-o');
  expect(mockUseVideoPlayer).not.toHaveBeenCalled();
});

it('flag off: no file check and no keychain read, over a fixture that would answer', async () => {
  mockFlag = false;
  mockFiles = { a: { video: 'file:///doc/clips/a.mp4', thumb: null } };
  mockRead.mockResolvedValue(ready([clipItem('a')]));
  render(<ToShowTheVetBlock petId="pet-nyx" onOpenLog={jest.fn()} />);
  await flush();
  expect(mockFilesHere).not.toHaveBeenCalled();
  expect(mockReadHolder).not.toHaveBeenCalled();
  expect(screen.queryByTestId('visit-show-vet')).toBeNull();
  // Non-vacuity: flag on, the same fixture is checked.
  mockFlag = true;
  render(<ToShowTheVetBlock petId="pet-nyx" onOpenLog={jest.fn()} />);
  await flush();
  expect(mockFilesHere).toHaveBeenCalledWith('a');
  expect(mockReadHolder).toHaveBeenCalled();
});
