// Links PR-14 (CUL-3223): Choose a video on the record. Spec docs/nyx-links-requirements.md
// §3.1, §5.1 to §5.4, §7.3; criteria 1, 4 and 14; mock round 5 §02.
//
// PR-13's plumbing (`lib/phoneClips`) is mocked at its seam, and which files this phone holds
// (`lib/clipWhere`'s `clipFilesHere`) is a fixture; where a clip stands is the real function.
// Under test: what the section draws and calls, and in which order.

const mockRead = jest.fn();
jest.mock('../../lib/liveClips', () => ({ readLiveEventLinks: (...a: unknown[]) => mockRead(...a) }));
jest.mock('../../lib/eventLinks', () => ({
  addEventLink: jest.fn(), removeEventLink: jest.fn(), undoRemoveEventLink: jest.fn(), updateEventLink: jest.fn(),
}));
jest.mock('../../lib/linkPreviewRun', () => ({
  startLinkRead: jest.fn(), applyLinkRead: jest.fn(), cachedThumbnailFor: () => null, dropCachedThumbnail: jest.fn(),
}));

const mockPick = jest.fn();
const mockSave = jest.fn();
const mockRemoveClip = jest.fn();
const mockDiscard = jest.fn();
const mockRestore = jest.fn();
jest.mock('../../lib/phoneClips', () => {
  class PhoneClipError extends Error {
    reason: string;
    constructor(r: string) { super(r); this.reason = r; }
  }
  return {
    PhoneClipError,
    pickPhoneClip: (...a: unknown[]) => mockPick(...a),
    savePhoneClip: (...a: unknown[]) => mockSave(...a),
    removePhoneClip: (...a: unknown[]) => mockRemoveClip(...a),
    discardRemovedPhoneClip: (...a: unknown[]) => mockDiscard(...a),
    restoreRemovedPhoneClip: (...a: unknown[]) => mockRestore(...a),
    clipSpaceIsLow: () => mockLowSpace,
    clipFile: jest.fn(), clipThumbFile: jest.fn(), existingHolderIdFor: jest.fn(),
  };
});
let mockLowSpace = false;

let mockFiles: Record<string, { video: string | null; thumb: string | null }> = {};
jest.mock('../../lib/clipWhere', () => ({
  ...jest.requireActual('../../lib/clipWhere'),
  clipFilesHere: (id: string) => mockFiles[id] ?? { video: null, thumb: null },
  readThisHolderId: () => Promise.resolve(mockMine),
}));

const mockCommitRoutine = jest.fn();
jest.mock('../../lib/haptics', () => ({ commitRoutine: () => mockCommitRoutine() }));
const mockFocus = jest.fn();
jest.mock('../../lib/a11yFocus', () => ({ focusAccessibility: (...a: unknown[]) => mockFocus(...a) }));
jest.mock('expo-clipboard', () => ({
  hasUrlAsync: jest.fn().mockResolvedValue(false), setStringAsync: jest.fn(), isPasteButtonAvailable: false,
  ClipboardPasteButton: () => null,
}));
jest.mock('expo-router', () => ({ useFocusEffect: () => undefined }));
jest.mock('../../hooks/useLinksOn', () => ({ useLinksOn: () => true }));
let mockReduced = false;
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReduced }));
jest.mock('../motion/RisingSheet', () => {
  const { View } = require('react-native');
  return {
    RisingSheet: ({ children, testID }: { children: unknown; testID?: string }) => <View testID={testID}>{children}</View>,
    SheetPresence: ({ children }: { children: unknown }) => children ?? null,
  };
});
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

const MINE = '8ba2548d-25b7-4761-9f93-1720ca5a73ad';
const mockMine = MINE;
const THEIRS = '2f9d1c3e-6a1b-4c2d-9e8f-7a6b5c4d3e2f';

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Animated, Modal } from 'react-native';

import type { LiveEventLink } from '../../lib/liveClips';
import { useAuthStore } from '../../store/authStore';
import { usePetStore } from '../../store/petStore';
import { useSnackbarStore } from '../../store/snackbarStore';
import { LinksSlot, __resetCopiesInFlightForTests } from './LinksSection';
import { pinSuiteClock } from '../../testUtils/pinnedClock';

// Fixtures here are 2026 dates, shown without a year only inside 2026: pin the year (CUL-3259).
pinSuiteClock();

function clip(over: Partial<LiveEventLink> = {}): LiveEventLink {
  return {
    id: 'c1', event_id: 'e1', pet_id: 'p-nyx', source: 'device', url: null, title: null, label: null,
    site_name: null, kind: 'video', preview_status: null, duration_s: 14, device_kind: 'iPhone',
    holder_id: MINE, local_uri: 'file:///doc/clips/c1.mp4', thumb_local_uri: 'file:///doc/clips/c1.jpg',
    created_at: new Date(2026, 11, 14, 8).toISOString(), ...over,
  };
}
const HERE = { video: 'file:///doc/clips/c1.mp4', thumb: 'file:///doc/clips/c1.jpg' };
const RECORD = { petId: 'p-nyx', logName: 'Cough', occurredAt: new Date(2026, 11, 13, 15, 12).toISOString() };
const PICKED = { uri: 'file:///tmp/picked.mov', durationMs: 14_000 };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function draw(note: string | null = null) {
  return render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={note} meal={false} record={RECORD} />);
}

// CUL-3243: the record's reveal; it answers at once here, and each message waits for it.
const mockReveal = jest.fn((_node: unknown) => Promise.resolve(true));
// The record's content-size listener (CUL-3243).
const mockWatchers = new Set<() => void>();
const mockWatch = jest.fn((cb: () => void) => { mockWatchers.add(cb); return () => { mockWatchers.delete(cb); }; });

beforeEach(() => {
  jest.clearAllMocks();
  __resetCopiesInFlightForTests();
  mockFiles = {};
  mockLowSpace = false;
  mockReduced = false;
  mockRead.mockResolvedValue([]);
  useSnackbarStore.setState({ visible: false, payload: null });
  useAuthStore.setState({ session: { user: { id: 'user-a' } } } as never);
  // The ACTIVE pet is Biscuit; the record is Nyx's (C-9).
  usePetStore.setState({
    pets: [{ id: 'p-biscuit', name: 'Biscuit' }, { id: 'p-nyx', name: 'Nyx' }],
    activePetId: 'p-biscuit',
  } as never);
});

describe('Choose a video (§3.1, criteria 1 and 14)', () => {
  it('picks, shows the card in place with the Tick while copying, then lands it once: one tick, the toast', async () => {
    const saving = deferred<string>();
    mockPick.mockResolvedValue(PICKED);
    mockSave.mockReturnValue(saving.promise);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });

    expect(mockSave).toHaveBeenCalledWith({ eventId: 'e1', userId: 'user-a', clip: PICKED });
    expect(v.getByTestId('clip-copying')).toBeTruthy();
    expect(v.getByText('Saving to this iPhone')).toBeTruthy();
    expect(v.getByTestId('clip-copying-tick', { includeHiddenElements: true })).toBeTruthy();
    // One copy at a time: no door while it runs.
    expect(v.queryByTestId('links-video-door')).toBeNull();
    expect(mockCommitRoutine).not.toHaveBeenCalled();

    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    await act(async () => { saving.resolve('c1'); });
    await waitFor(() => expect(v.getByTestId('link-card-c1')).toBeTruthy());
    expect(v.queryByTestId('clip-copying')).toBeNull();
    expect(v.getByTestId('link-card-thumb-c1').props.source).toEqual({ uri: HERE.thumb });
    expect(v.getByTestId('link-card-play-c1')).toBeTruthy();
    expect(v.getByTestId('link-card-length-c1').props.children).toBe('0:14');
    expect(v.getByText('Only on this iPhone')).toBeTruthy();
    // C5: no glyph tile beside the name under a thumbnail.
    expect(v.queryByTestId('link-card-mark-c1')).toBeNull();
    expect(mockCommitRoutine).toHaveBeenCalledTimes(1);
    expect(useSnackbarStore.getState().payload?.message).toBe('Added. At the vet, find it in History under With a video or link.');
  });

  it('the card develops once as it lands; under Reduce Motion it is a crossfade with no rise', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    for (const reduced of [false, true]) {
      timing.mockClear();
      mockReduced = reduced;
      mockPick.mockResolvedValue(PICKED);
      mockSave.mockResolvedValue('c1');
      mockRead.mockResolvedValue([]);
      const v = draw();
      await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
      mockFiles = { c1: HERE };
      mockRead.mockResolvedValue([clip()]);
      await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });
      await waitFor(() => expect(v.getByTestId('link-card-thumb-c1')).toBeTruthy());
      const targets = timing.mock.calls.map((c) => c[1].toValue);
      // Opacity to 1, always; the rise to 0 only with motion on.
      expect(targets.filter((t) => t === 1).length).toBeGreaterThanOrEqual(1);
      expect(timing.mock.calls.length).toBe(reduced ? 1 : 2);
      v.unmount();
      mockFiles = {};
    }
    timing.mockRestore();
  });

  it('a card already on the record when it opens does not develop', async () => {
    const timing = jest.spyOn(Animated, 'timing');
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('link-card-thumb-c1')).toBeTruthy());
    expect(timing).not.toHaveBeenCalled();
    timing.mockRestore();
  });

  it('cancelling the picker changes nothing', async () => {
    mockPick.mockResolvedValue(null);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });
    expect(mockSave).not.toHaveBeenCalled();
    expect(v.queryByTestId('clip-copying')).toBeNull();
    expect(v.getByTestId('links-video-door')).toBeTruthy();
  });

  it('Stop on the copying card leaves it off the log: removed the moment it lands, no card, no tick, no Undo row', async () => {
    const saving = deferred<string>();
    mockPick.mockResolvedValue(PICKED);
    mockSave.mockReturnValue(saving.promise);
    mockRemoveClip.mockResolvedValue({ id: 'c1', source: 'device' });
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });
    fireEvent.press(v.getByTestId('clip-copying-more'));
    expect(v.getByText('Stop')).toBeTruthy();
    fireEvent.press(v.getByTestId('link-menu-stop'));
    expect(v.queryByTestId('clip-copying')).toBeNull();
    await act(async () => { saving.resolve('c1'); });
    expect(mockRemoveClip).toHaveBeenCalledWith('c1');
    expect(mockDiscard).toHaveBeenCalledWith('c1', { id: 'c1', source: 'device' });
    expect(mockCommitRoutine).not.toHaveBeenCalled();
    expect(v.queryByTestId('links-undo-c1')).toBeNull();
  });

  it('after Stop the door stays away until the copy settles, and a copy that then fails says nothing', async () => {
    const { PhoneClipError } = jest.requireMock('../../lib/phoneClips') as { PhoneClipError: new (r: string) => Error };
    const saving = deferred<string>();
    mockPick.mockResolvedValue(PICKED);
    mockSave.mockReturnValue(saving.promise);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });
    fireEvent.press(v.getByTestId('clip-copying-more'));
    fireEvent.press(v.getByTestId('link-menu-stop'));
    // No door to tap into a copy still running.
    expect(v.queryByTestId('links-video-door')).toBeNull();
    await act(async () => { saving.reject(new PhoneClipError('copy_failed')); });
    expect(v.queryByTestId('clip-failed')).toBeNull();
    expect(v.getByTestId('links-video-door')).toBeTruthy();
  });

  it('leaving the record mid-copy and coming back shows the same card in place, then the clip, never a second door', async () => {
    const saving = deferred<string>();
    mockPick.mockResolvedValue(PICKED);
    mockSave.mockReturnValue(saving.promise);
    const first = draw();
    await waitFor(() => expect(first.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(first.getByTestId('links-video-door')); });
    first.unmount();

    const back = draw();
    await waitFor(() => expect(back.getByTestId('clip-copying')).toBeTruthy());
    expect(back.queryByTestId('links-video-door')).toBeNull();
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    await act(async () => { saving.resolve('c1'); });
    await waitFor(() => expect(back.getByTestId('link-card-c1')).toBeTruthy());
    expect(back.queryByTestId('clip-copying')).toBeNull();
    // The tick belongs to the screen the card landed on; the first one had gone.
    expect(mockCommitRoutine).not.toHaveBeenCalled();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('a clip over a minute settles to its own line, with Choose again and Remove', async () => {
    const { PhoneClipError } = jest.requireMock('../../lib/phoneClips') as { PhoneClipError: new (r: string) => Error };
    mockPick.mockResolvedValue({ uri: PICKED.uri, durationMs: 180_000 });
    mockSave.mockRejectedValue(new PhoneClipError('too_long'));
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });
    expect(v.getByText('That video is longer than a minute')).toBeTruthy();
    // It names its fix: the picker's trim (§3.1).
    expect(v.getByText('Nothing was kept. Choose it again and trim it to a minute.')).toBeTruthy();
    expect(v.queryByTestId('clip-copying')).toBeNull();
    expect(mockCommitRoutine).not.toHaveBeenCalled();

    mockPick.mockResolvedValue(null);
    await act(async () => { fireEvent.press(v.getByTestId('clip-failed-again')); });
    expect(mockPick).toHaveBeenCalledTimes(2);
  });

  it('a failed copy says the video did not save here; Remove clears the line', async () => {
    const { PhoneClipError } = jest.requireMock('../../lib/phoneClips') as { PhoneClipError: new (r: string) => Error };
    mockPick.mockResolvedValue(PICKED);
    mockSave.mockRejectedValue(new PhoneClipError('copy_failed'));
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-video-door')); });
    expect(v.getByText('That video didn’t save here')).toBeTruthy();
    fireEvent.press(v.getByTestId('clip-failed-remove'));
    expect(v.queryByTestId('clip-failed')).toBeNull();
  });

  it('below the free-space floor the video door says so and the link door stands alone (R-g)', async () => {
    mockLowSpace = true;
    const v = draw();
    await waitFor(() => expect(v.getByTestId('links-low-space')).toBeTruthy());
    expect(v.queryByTestId('links-video-door')).toBeNull();
    expect(v.getByText(/Free up space on this iPhone/)).toBeTruthy();
    expect(v.getByText('Paste a link')).toBeTruthy();
  });
});

describe('plays in place (§5.2, criterion 1)', () => {
  it('a tap plays the file full screen, captioned with the RECORD’s pet, the log, the name and the day', async () => {
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const v = draw('Three rounds of honking');
    await waitFor(() => expect(v.getByTestId('link-card-open-c1')).toBeTruthy());
    expect(v.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    fireEvent.press(v.getByTestId('link-card-open-c1'));
    expect(v.UNSAFE_getByType(Modal).props.visible).toBe(true);
    expect(mockUseVideoPlayer).toHaveBeenCalledWith(HERE.video, expect.any(Function));
    // It starts at once.
    expect(mockUseVideoPlayer.mock.results.at(-1)?.value.play).toHaveBeenCalled();
    expect(v.getByTestId('video').props.nativeControls).toBe(true);
    expect(v.getByText('Nyx · Cough · Sun 13 Dec, 3:12 PM')).toBeTruthy();
    expect(v.getByText('“Three rounds of honking” · added Mon 14 Dec')).toBeTruthy();
    expect(v.queryByText(/Biscuit/)).toBeNull();
    fireEvent.press(v.getByTestId('clip-player-close'));
    expect(v.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
  });

  it('Play in the ⋯ plays it too', async () => {
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('link-card-more-c1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-c1'));
    expect(v.getByText('Only on this iPhone · 0:14')).toBeTruthy();
    fireEvent.press(v.getByTestId('link-menu-play'));
    expect(v.UNSAFE_getByType(Modal).props.visible).toBe(true);
  });
});

describe('the ⋯ and VoiceOver (criterion 4)', () => {
  it('every clip action is behind a visible ⋯ and is an accessibility action on the card', async () => {
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('link-card-open-c1')).toBeTruthy());
    const body = v.getByTestId('link-card-open-c1');
    expect(body.props.accessibilityActions.map((a: { label: string }) => a.label)).toEqual(['Play', 'Rename', 'Remove video']);
    expect(body.props.accessibilityLabel).toBe('Video. 14 seconds. Only on this iPhone. Added Monday 14 December');
    expect(v.getByTestId('link-card-more-c1').props.accessibilityLabel).toBe('More for Video');
    fireEvent(body, 'accessibilityAction', { nativeEvent: { actionName: 'play' } });
    expect(v.UNSAFE_getByType(Modal).props.visible).toBe(true);
  });

  it('Remove leaves an in-place Undo, focus on it; the file stays until the Undo lapses, then goes', async () => {
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const held = { id: 'c1', source: 'device' };
    mockRemoveClip.mockResolvedValue(held);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('link-card-more-c1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-c1'));
    mockRead.mockResolvedValue([]);
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    expect(mockRemoveClip).toHaveBeenCalledWith('c1');
    expect(v.getByTestId('links-undo-c1')).toBeTruthy();
    expect(v.getByText('Video removed.')).toBeTruthy();
    expect(v.getByText('Your Photos are untouched.')).toBeTruthy();
    expect(mockFocus).toHaveBeenCalled();
    expect(mockDiscard).not.toHaveBeenCalled();
    v.unmount();
    expect(mockDiscard).toHaveBeenCalledWith('c1', held);
  });

  it('Stop on a copying card restored after leaving the record is heard: the clip never lands', async () => {
    const saving = deferred<string>();
    mockPick.mockResolvedValue(PICKED);
    mockSave.mockReturnValue(saving.promise);
    mockRemoveClip.mockResolvedValue({ id: 'c1', source: 'device' });
    const first = draw();
    await waitFor(() => expect(first.getByTestId('links-video-door')).toBeTruthy());
    await act(async () => { fireEvent.press(first.getByTestId('links-video-door')); });
    first.unmount();
    const back = draw();
    await waitFor(() => expect(back.getByTestId('clip-copying')).toBeTruthy());
    fireEvent.press(back.getByTestId('clip-copying-more'));
    fireEvent.press(back.getByTestId('link-menu-stop'));
    await act(async () => { saving.resolve('c1'); });
    expect(mockRemoveClip).toHaveBeenCalledWith('c1');
    expect(mockDiscard).toHaveBeenCalledWith('c1', { id: 'c1', source: 'device' });
  });

  it('a second tap on Undo writes once; leaving mid-Undo never discards the file under the restore', async () => {
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const held = { id: 'c1', source: 'device' };
    mockRemoveClip.mockResolvedValue(held);
    const restoring = deferred<string>();
    mockRestore.mockReturnValue(restoring.promise);
    const v = draw();
    await waitFor(() => expect(v.getByTestId('link-card-more-c1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-c1'));
    mockRead.mockResolvedValue([]);
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    await act(async () => {
      fireEvent.press(v.getByTestId('links-undo-button-c1'));
      fireEvent.press(v.getByTestId('links-undo-button-c1'));
    });
    expect(mockRestore).toHaveBeenCalledTimes(1);
    v.unmount();
    expect(mockDiscard).not.toHaveBeenCalled();
    await act(async () => { restoring.resolve('c2'); });
    expect(mockDiscard).not.toHaveBeenCalled();
  });

  it('Undo brings the clip back through PR-13, and its file is never discarded', async () => {
    mockFiles = { c1: HERE };
    mockRead.mockResolvedValue([clip()]);
    const held = { id: 'c1', source: 'device' };
    mockRemoveClip.mockResolvedValue(held);
    mockRestore.mockResolvedValue('c2');
    const v = draw();
    await waitFor(() => expect(v.getByTestId('link-card-more-c1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-c1'));
    mockRead.mockResolvedValue([]);
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    mockFiles = { c2: { video: 'file:///doc/clips/c2.mp4', thumb: 'file:///doc/clips/c2.jpg' } };
    mockRead.mockResolvedValue([clip({ id: 'c2' })]);
    await act(async () => { fireEvent.press(v.getByTestId('links-undo-button-c1')); });
    expect(mockRestore).toHaveBeenCalledWith('c1', held);
    await waitFor(() => expect(v.getByTestId('link-card-c2')).toBeTruthy());
    v.unmount();
    expect(mockDiscard).not.toHaveBeenCalled();
  });
});

describe('a clip this phone cannot play (§5.1, §5.4, T-11)', () => {
  it('a file gone from here: a neutral mark, the plain line, Remove in the ⋯; a tap opens the ⋯', async () => {
    mockRead.mockResolvedValue([clip()]);
    const v = draw();
    await waitFor(() => expect(v.getByText('This video isn’t on this phone any more.')).toBeTruthy());
    expect(v.getByTestId('link-card-mark-c1')).toBeTruthy();
    expect(v.queryByTestId('link-card-play-c1')).toBeNull();
    fireEvent.press(v.getByTestId('link-card-open-c1'));
    expect(v.getByTestId('link-menu-sheet')).toBeTruthy();
    expect(v.queryByTestId('link-menu-play')).toBeNull();
    expect(v.getByTestId('link-menu-remove')).toBeTruthy();
    expect(v.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
  });

  it('another phone’s clip never pretends to play: a tap says where it is in one line', async () => {
    mockRead.mockResolvedValue([clip({ local_uri: null, thumb_local_uri: null, holder_id: THEIRS })]);
    const v = draw();
    await waitFor(() => expect(v.getByText('Saved on an iPhone, not this one')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-open-c1'));
    // CUL-3243: the line waits for the record to bring the card clear of the Snackbar's band.
    await waitFor(() => expect(useSnackbarStore.getState().payload?.message).toBe('This video is saved on an iPhone, not this one.'));
    expect(mockReveal).toHaveBeenCalledTimes(1);
    expect(v.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
    expect(mockUseVideoPlayer).not.toHaveBeenCalled();
  });
});

describe('two clips under one name', () => {
  it('are numbered on the card', async () => {
    mockFiles = { a: HERE, b: HERE };
    mockRead.mockResolvedValue([
      clip({ id: 'a', created_at: new Date(2026, 11, 14, 8).toISOString() }),
      clip({ id: 'b', created_at: new Date(2026, 11, 14, 9).toISOString() }),
    ]);
    const v = draw('Honking');
    await waitFor(() => expect(v.getByText('“Honking” · 2 of 2')).toBeTruthy());
    expect(v.getByText('“Honking” · 1 of 2')).toBeTruthy();
  });
});
