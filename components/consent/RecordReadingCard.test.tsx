// Settings' switch for AI reading the record, and the note box's line about it (CUL-3339;
// docs/nyx-record-requirements.md §5, §6.4).
jest.mock('expo-router', () => ({ useFocusEffect: (cb: () => void) => require('react').useEffect(cb, [cb]) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
let mockFlags: Record<string, boolean>;
jest.mock('../../hooks/useAppConfig', () => ({ useAllowlistFlag: (k: string) => mockFlags[k] === true }));
type Row = { granted: boolean; copyVersion: string; source: string; decidedAt: string } | null;
let mockRow: Row | 'fails';
let mockLands = true;
const mockWrites: [boolean, string][] = [];
const mockReads = jest.fn();
jest.mock('../../lib/recordReading', () => ({
  ...jest.requireActual('../../lib/recordReading'),
  fetchRecordReading: async () => {
    mockReads();
    return mockRow === 'fails' ? { status: 'error' } : { status: 'ok', row: mockRow };
  },
  writeRecordReading: async (_u: string, granted: boolean, source: string) => {
    mockWrites.push([granted, source]);
    if (mockLands) mockRow = { granted, source, copyVersion: jest.requireActual('../../constants/aiConsentCopy').RECORD_READING_COPY_VERSION, decidedAt: new Date(2026, 11, 30, 12).toISOString() };
    return mockLands ? mockRow : null;
  },
}));
let mockBoundary: 'fails' | 'throws' | null = null;
jest.mock('../../lib/aiConsent', () => ({ fetchAiConsent: async () => {
  if (mockBoundary === 'throws') throw new Error('x');
  return mockBoundary === 'fails' ? { status: 'error' } : { status: 'ok', row: null };
} }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { RECORD_READING_COPY_VERSION } from '../../constants/aiConsentCopy';
import { useNoteAiReads } from '../../hooks/useRecordReading';
import { useAiConsentStore } from '../../store/aiConsentState';
import { useAuthStore } from '../../store/authStore';
import { useRecordReadingStore } from '../../store/recordReadingStore';
import { RecordReadingCard } from './RecordReadingCard';

const row = (granted: boolean, copyVersion = RECORD_READING_COPY_VERSION) => ({ granted, copyVersion, source: 'backstop', decidedAt: new Date(2026, 11, 28, 12).toISOString() });
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
async function open(boundaryOn = true) {
  render(<RecordReadingCard petName="Nyx" boundaryOn={boundaryOn} />);
  await settle();
}
const card = () => screen.queryByTestId('record-reading-settings');
const isOn = () => screen.getByTestId('record-reading-switch').props.value as boolean;
const press = async (id: string) => { fireEvent.press(screen.getByTestId(id)); await settle(); };

beforeEach(() => {
  mockFlags = { record_ai: true };
  mockRow = null;
  mockLands = true;
  mockWrites.length = 0;
  mockReads.mockClear();
  useAuthStore.setState({ user: { id: 'u' } } as never);
  useAiConsentStore.setState({ userId: 'u', row: row(true) });
  useRecordReadingStore.getState().reset();
});

describe('the switch', () => {
  it('a yes is given to the whole ask, never to the switch alone; a no is one tap', async () => {
    await open();
    expect(isOn()).toBe(false);
    fireEvent(screen.getByTestId('record-reading-switch'), 'valueChange', true);
    await settle();
    expect(mockWrites).toEqual([]);
    await press('record-reading-yes');
    expect(mockWrites).toEqual([[true, 'settings']]);
    expect(isOn()).toBe(true);
    expect(screen.getByText('On since 30 Dec 2026.')).toBeTruthy();
    fireEvent(screen.getByTestId('record-reading-switch'), 'valueChange', false);
    await settle();
    expect(mockWrites[1]).toEqual([false, 'settings']);
    expect(isOn()).toBe(false);
  });

  it('stays where the server is when a write fails, and says so', async () => {
    mockRow = row(true);
    mockLands = false;
    await open();
    fireEvent(screen.getByTestId('record-reading-switch'), 'valueChange', false);
    await settle();
    expect(isOn()).toBe(true);
    expect(screen.getByText("That didn't save. Check your connection and try again.")).toBeTruthy();
  });

  it('a yes to older words reads as off, and says why', async () => {
    mockRow = row(true, '2026-01-01');
    await open();
    expect(isOn()).toBe(false);
    expect(screen.getByText(/has changed since you said yes/)).toBeTruthy();
  });

  it('with the flag off it is nowhere, unless there is a yes to take back', async () => {
    mockFlags = { ask_enabled: true };
    await open();
    expect(card()).toBeNull();
    screen.unmount();
    mockRow = row(true);
    await open();
    expect(isOn()).toBe(true);
    screen.unmount();
    mockRow = row(false);
    await open();
    expect(card()).toBeNull();
  });

  it('while AI reading is off the words can be read and no yes can be given', async () => {
    await open(false);
    expect(screen.queryByTestId('record-reading-switch')).toBeNull();
    await press('record-reading-whats-sent');
    expect(screen.queryByTestId('record-reading-yes')).toBeNull();
    expect(screen.getByTestId('record-reading-done')).toBeTruthy();
  });

  it('a failed read is said, with a retry, whatever the flag, and is never an answer', async () => {
    mockFlags = {};
    mockRow = 'fails';
    await open();
    expect(card()).toBeNull();
    expect(screen.getByText("Couldn't load your AI reading setting.")).toBeTruthy();
    mockRow = row(true);
    fireEvent.press(screen.getByText('Try again'));
    await settle();
    expect(isOn()).toBe(true);
  });
});

describe('whether AI may read a note', () => {
  const reads = async () => {
    const { result } = renderHook(() => useNoteAiReads());
    await settle();
    return result.current;
  };
  it('is a yes under either feature, with both permissions standing', async () => {
    mockRow = row(true);
    for (const flags of [{ record_ai: true }, { ask_enabled: true }] as Record<string, boolean>[]) {
      mockFlags = flags;
      expect(await reads()).toBe(true);
    }
    for (const boundary of [row(false), null]) {
      useAiConsentStore.setState({ userId: 'u', row: boundary });
      expect(await reads()).toBe(false);
    }
  });
  it('is a no without a yes, and unsure when the answer could not be read', async () => {
    expect(await reads()).toBe(false);
    mockRow = row(false);
    expect(await reads()).toBe(false);
    useRecordReadingStore.getState().reset();
    mockRow = 'fails';
    expect(await reads()).toBe('unsure');
  });
  it('is unsure while the answer is still being read, and after AI reading’s own read throws', async () => {
    const { result } = renderHook(() => useNoteAiReads());
    expect(result.current).toBe('unsure');
    await settle();
    expect(result.current).toBe(false);
    jest.spyOn(console, 'error').mockImplementationOnce(() => {});
    useAiConsentStore.getState().reset();
    useRecordReadingStore.getState().reset();
    mockRow = row(true);
    mockBoundary = 'throws';
    expect(await reads()).toBe('unsure');
    expect(useRecordReadingStore.getState().row).toEqual(row(true));
    mockBoundary = null;
    mockFlags = {};
    expect(await reads()).toBe(false);
  });
  it('is unsure too when AI reading’s own answer could not be read, with or without a yes to this', async () => {
    mockBoundary = 'fails';
    for (const mine of [row(true), 'fails'] as const) {
      useAiConsentStore.getState().reset();
      useRecordReadingStore.getState().reset();
      mockRow = mine;
      expect(await reads()).toBe('unsure');
    }
    mockBoundary = null;
  });
  it('asks nothing with both features off', async () => {
    mockFlags = {};
    mockRow = row(true);
    expect(await reads()).toBe(false);
    expect(mockReads).not.toHaveBeenCalled();
  });
});
