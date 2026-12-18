// Links PR-04 (CUL-3182): the record's Videos and links section. Spec
// docs/nyx-links-requirements.md §2.1, §3.2, §5.2, §5.3; criteria 2, 3, 4, 9, 11 and 14.
//
// The reads and writers are mocked at the links module's own seams (`lib/liveClips`,
// `lib/eventLinks`, `lib/linkPreviewRun`); what is under test is the section: what it draws,
// what it calls, and in which order.

const mockRead = jest.fn();
jest.mock('../../lib/liveClips', () => ({ readLiveEventLinks: (...a: unknown[]) => mockRead(...a) }));

const mockAdd = jest.fn();
const mockRemove = jest.fn();
const mockUndo = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../../lib/eventLinks', () => ({
  addEventLink: (...a: unknown[]) => mockAdd(...a),
  removeEventLink: (...a: unknown[]) => mockRemove(...a),
  undoRemoveEventLink: (...a: unknown[]) => mockUndo(...a),
  updateEventLink: (...a: unknown[]) => mockUpdate(...a),
}));

const mockStartRead = jest.fn();
const mockApply = jest.fn();
jest.mock('../../lib/linkPreviewRun', () => ({
  startLinkRead: (...a: unknown[]) => mockStartRead(...a),
  applyLinkRead: (...a: unknown[]) => mockApply(...a),
  cachedThumbnailFor: () => null,
  dropCachedThumbnail: jest.fn(),
}));

const mockCommitRoutine = jest.fn();
jest.mock('../../lib/haptics', () => ({ commitRoutine: () => mockCommitRoutine() }));

const mockFocus = jest.fn();
jest.mock('../../lib/a11yFocus', () => ({ focusAccessibility: (...a: unknown[]) => mockFocus(...a) }));

jest.mock('expo-clipboard', () => ({
  hasUrlAsync: jest.fn().mockResolvedValue(false),
  setStringAsync: jest.fn().mockResolvedValue(true),
  isPasteButtonAvailable: false,
  ClipboardPasteButton: () => null,
}));

jest.mock('expo-router', () => ({ useFocusEffect: () => undefined }));

let mockFlag = true;
jest.mock('../../hooks/useLinksOn', () => ({ useLinksOn: () => mockFlag }));

// The sheets present through a Modal; render their content in place.
jest.mock('../motion/RisingSheet', () => {
  const { View } = require('react-native');
  return {
    RisingSheet: ({ children, testID }: { children: unknown; testID?: string }) => <View testID={testID}>{children}</View>,
    SheetPresence: ({ children }: { children: unknown }) => children ?? null,
  };
});

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';

import { useSnackbarStore } from '../../store/snackbarStore';
import { LinksSlot } from './LinksSection';
import type { LiveEventLink } from '../../lib/liveClips';

// CUL-3243: the record's reveal; it answers at once here, and each message waits for it.
const mockReveal = jest.fn((_node: unknown) => Promise.resolve(true));
// The record's content-size listener: tests call `recordGrew()` to say the record moved.
const mockWatchers = new Set<() => void>();
const mockWatch = jest.fn((cb: () => void) => { mockWatchers.add(cb); return () => { mockWatchers.delete(cb); }; });
function recordGrew() { for (const w of [...mockWatchers]) w(); }

function revealedIds(): Array<string | undefined> {
  return mockReveal.mock.calls.map(([n]) => (n as { props?: { testID?: string } } | null)?.props?.testID);
}

const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGh/view';

function link(over: Partial<LiveEventLink> = {}): LiveEventLink {
  return {
    id: 'l1', event_id: 'e1', pet_id: 'p1', source: 'link', url: DRIVE, title: null, label: null,
    site_name: 'Google Drive', kind: 'unknown', preview_status: 'private', duration_s: null,
    device_kind: null, holder_id: null, local_uri: null, thumb_local_uri: null,
    created_at: new Date(2026, 11, 14, 8).toISOString(),
    ...over,
  };
}

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag = true;
  mockRead.mockResolvedValue([]);
  mockStartRead.mockImplementation((address: string) => ({ address, epoch: 0, result: never() }));
  mockApply.mockReturnValue(never());
  useSnackbarStore.setState({ visible: false, payload: null });
});

describe('the doors (§2.1)', () => {
  it('a symptom shows Choose a video first, and the link door quiet under it (PR-14)', async () => {
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('links-paste-door')).toBeTruthy());
    expect(v.getByText('Choose a video')).toBeTruthy();
    expect(v.getByText('or paste a link')).toBeTruthy();
    const order = v.getByTestId('links-doors').children
      .map((n: string | { props: { testID?: string } }) => (typeof n === 'string' ? null : n.props.testID));
    expect(order).toEqual(['links-video-door', 'links-paste-door']);
  });

  it('a meal shows one quiet row that opens in place to the doors', async () => {
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal />);
    await waitFor(() => expect(v.getByTestId('links-meal-door')).toBeTruthy());
    expect(v.getByText('Add a video or link')).toBeTruthy();
    fireEvent.press(v.getByTestId('links-meal-door'));
    expect(v.getByTestId('links-paste-door')).toBeTruthy();
  });

  it('at ten items the cap line replaces the door', async () => {
    mockRead.mockResolvedValue(Array.from({ length: 10 }, (_, i) => link({ id: `l${i}`, url: `${DRIVE}${i}` })));
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('links-cap')).toBeTruthy());
    expect(v.queryByTestId('links-add-another')).toBeNull();
    expect(v.queryByTestId('links-paste-door')).toBeNull();
  });

  it('past three cards it shows three and All N', async () => {
    mockRead.mockResolvedValue(Array.from({ length: 5 }, (_, i) => link({
      id: `l${i}`, url: `${DRIVE}${i}`, created_at: new Date(2026, 11, 14, 8, i).toISOString(),
    })));
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('links-all')).toBeTruthy());
    expect(v.getByText('All 5')).toBeTruthy();
    expect(v.queryByTestId('link-card-l3')).toBeNull();
    fireEvent.press(v.getByTestId('links-all'));
    expect(v.getByTestId('link-card-l4')).toBeTruthy();
  });
});

describe('adding (§3.2, criteria 2, 3, 11, 14)', () => {
  async function openSheetAndPaste(v: ReturnType<typeof render>, text: string) {
    await waitFor(() => expect(v.getByTestId('links-paste-door')).toBeTruthy());
    fireEvent.press(v.getByTestId('links-paste-door'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.changeText(v.getByTestId('link-add-field'), text);
  }

  it('leads with How to get a link when the clipboard holds no link', async () => {
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('links-paste-door')).toBeTruthy());
    fireEvent.press(v.getByTestId('links-paste-door'));
    await waitFor(() => expect(v.getByTestId('link-how-to')).toBeTruthy());
    expect(v.getByText('How to get a link')).toBeTruthy();
  });

  it('refuses a non-web address in host-neutral words and keeps Add off', async () => {
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await openSheetAndPaste(v, 'ftp://files.example.com/x');
    expect(v.getByText(/doesn’t look like a web link/)).toBeTruthy();
    fireEvent.press(v.getByTestId('link-add-confirm'));
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('Add never waits on the preview: the row is written while the read is still in flight', async () => {
    mockAdd.mockResolvedValue('new-1');
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note="Three rounds of honking" meal={false} />);
    await openSheetAndPaste(v, DRIVE);
    // The read starts under the field once the paste settles, and never answers.
    await act(async () => { await new Promise((r) => setTimeout(r, 450)); });
    expect(mockStartRead).toHaveBeenCalledWith(DRIVE);
    expect(v.getByTestId('link-add-preview')).toBeTruthy();
    expect(v.getByText('Google Drive')).toBeTruthy();
    mockRead.mockResolvedValue([link({ id: 'new-1', preview_status: 'pending' })]);
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
    expect(mockAdd).toHaveBeenCalledWith({ eventId: 'e1', address: DRIVE });
    // One tick, with commitRoutine (criterion 14), on Add only.
    expect(mockCommitRoutine).toHaveBeenCalledTimes(1);
    // The card landed as the host card, the note leading its name (D-V3).
    await waitFor(() => expect(v.getByTestId('link-card-new-1')).toBeTruthy());
    expect(v.getByText('“Three rounds of honking”')).toBeTruthy();
    expect(v.getByTestId('link-card-tick-new-1', { includeHiddenElements: true })).toBeTruthy();
    // The read's answer is applied to the row Add made.
    expect(mockApply).toHaveBeenCalledWith('new-1', expect.objectContaining({ address: DRIVE }), { thumbnail: true });
  });

  it('the toast says once where it will be at the vet, in its History form (criterion 11)', async () => {
    jest.useFakeTimers();
    try {
      mockAdd.mockResolvedValue('new-1');
      const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
      await openSheetAndPaste(v, DRIVE);
      mockRead.mockResolvedValue([link({ id: 'new-1' })]);
      await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
      await act(async () => { jest.advanceTimersByTime(1000); });
      // CUL-3243: the record revealed the new card before the toast rose.
      expect(revealedIds()).toEqual(['links-card-new-1']);
      const { payload } = useSnackbarStore.getState();
      expect(payload?.message).toBe('Added. At the vet, find it in History under With a video or link.');
      expect(payload?.actionLabel).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a second tap on Add adds once', async () => {
    mockAdd.mockReturnValue(never());
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await openSheetAndPaste(v, DRIVE);
    // Two taps inside one frame: the sheet is still up for the second.
    const add = v.getByTestId('link-add-confirm');
    act(() => {
      fireEvent.press(add);
      fireEvent.press(add);
    });
    expect(mockAdd).toHaveBeenCalledTimes(1);
  });

  it('a failed Add keeps the sheet up with the paste in it, and can be tried again', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockAdd.mockRejectedValueOnce(new Error('disk')).mockResolvedValueOnce('new-1');
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await openSheetAndPaste(v, DRIVE);
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
    expect(Alert.alert).toHaveBeenCalledWith('That link wasn’t saved. Try again.');
    expect(v.getByTestId('link-add-field').props.value).toBe(DRIVE);
    expect(mockCommitRoutine).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
    expect(mockAdd).toHaveBeenCalledTimes(2);
    expect(mockCommitRoutine).toHaveBeenCalledTimes(1);
  });

  it('a link added past the fold lands in view, never behind All N', async () => {
    const four = Array.from({ length: 4 }, (_, i) => link({
      id: `l${i}`, url: `${DRIVE}${i}`, created_at: new Date(2026, 11, 14, 8, i).toISOString(),
    }));
    mockRead.mockResolvedValue(four);
    mockAdd.mockResolvedValue('new-1');
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('links-add-another')).toBeTruthy());
    // Add another offers both doors in place (§2.1); the link door opens the sheet.
    fireEvent.press(v.getByTestId('links-add-another'));
    fireEvent.press(v.getByTestId('links-paste-door'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.changeText(v.getByTestId('link-add-field'), 'https://youtu.be/abcdefg');
    mockRead.mockResolvedValue([...four, link({ id: 'new-1', url: 'https://youtu.be/abcdefg', created_at: new Date(2026, 11, 14, 9).toISOString() })]);
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
    await waitFor(() => expect(v.getByTestId('link-card-new-1')).toBeTruthy());
    expect(v.queryByTestId('links-all')).toBeNull();
  });

  it('a duplicate of a live link on the log is refused with one line', async () => {
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('links-add-another')).toBeTruthy());
    // Add another offers both doors in place (§2.1); the link door opens the sheet.
    fireEvent.press(v.getByTestId('links-add-another'));
    fireEvent.press(v.getByTestId('links-paste-door'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.changeText(v.getByTestId('link-add-field'), DRIVE);
    expect(v.getByText('This link is already on this log.')).toBeTruthy();
  });
});

describe('the card (§5.1, criteria 2, 4, 9)', () => {
  it('shows the host, where it opens and the day; a private link opens in its host', async () => {
    mockRead.mockResolvedValue([link()]);
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    expect(v.getByText('Google Drive link')).toBeTruthy();
    expect(v.getByText('Google Drive · opens in Drive')).toBeTruthy();
    expect(v.getByText(/^Added /)).toBeTruthy();
    fireEvent.press(v.getByTestId('link-card-open-l1'));
    expect(openURL).toHaveBeenCalledWith(DRIVE);
    openURL.mockRestore();
  });

  it('a fetched title is shown only marked as the page’s own', async () => {
    mockRead.mockResolvedValue([link({ url: 'https://youtu.be/abcdefg', title: 'Cat asthma or hairball?', preview_status: 'ok', kind: 'video' })]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-page-title-l1')).toBeTruthy());
    expect(v.getByText('From the page: Cat asthma or hairball?')).toBeTruthy();
    expect(v.getByText('YouTube video')).toBeTruthy();
  });

  it('every action is behind a visible ⋯ and is an accessibility action', async () => {
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-more-l1')).toBeTruthy());
    const body = v.getByTestId('link-card-open-l1');
    expect(body.props.accessibilityActions.map((a: { label: string }) => a.label))
      .toEqual(['Open in Drive', 'Rename', 'Copy link', 'Remove link']);
    expect(body.props.accessibilityLabel).not.toContain('1AbCdEfGh');
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    expect(v.getByTestId('link-menu-sheet')).toBeTruthy();
    expect(v.getByText('Remove takes it off this log. The video stays in Google Drive.')).toBeTruthy();
  });

  it('Rename opens empty, never prefilled, and a name leads the card', async () => {
    mockRead.mockResolvedValue([link()]);
    mockUpdate.mockResolvedValue(undefined);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note="A note" meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-name-it-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-name-it-l1'));
    expect(v.getByTestId('link-rename-field').props.value).toBe('');
    expect(v.getByText('Only in Culprit. The file in Google Drive keeps its own name.')).toBeTruthy();
    fireEvent.changeText(v.getByTestId('link-rename-field'), 'Cough before the vomit');
    mockRead.mockResolvedValue([link({ label: 'Cough before the vomit' })]);
    await act(async () => { fireEvent.press(v.getByTestId('link-rename-save')); });
    expect(mockUpdate).toHaveBeenCalledWith('l1', { label: 'Cough before the vomit' });
    await waitFor(() => expect(v.getByText('Cough before the vomit')).toBeTruthy());
    expect(v.queryByTestId('link-card-name-it-l1')).toBeNull();
  });

  it('clearing a saved name restores the display name', async () => {
    mockRead.mockResolvedValue([link({ label: 'Mine' })]);
    mockUpdate.mockResolvedValue(undefined);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note="A note" meal={false} />);
    await waitFor(() => expect(v.getByText('Mine')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    fireEvent.press(v.getByTestId('link-menu-rename'));
    mockRead.mockResolvedValue([link({ label: null })]);
    await act(async () => { fireEvent.press(v.getByTestId('link-rename-save')); });
    expect(mockUpdate).toHaveBeenCalledWith('l1', { label: null });
    await waitFor(() => expect(v.getByText('“A note”')).toBeTruthy());
  });
});

describe('remove and the in-place Undo (§5.2, criterion 4)', () => {
  it('no confirm; the slot keeps an Undo row, focus moves to it, and Undo writes a new row', async () => {
    const held = { event_id: 'e1', source: 'link', url: DRIVE };
    mockRead.mockResolvedValue([link()]);
    mockRemove.mockResolvedValue(held);
    mockUndo.mockResolvedValue('l9');
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-more-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    mockRead.mockResolvedValue([]);
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    expect(mockRemove).toHaveBeenCalledWith('l1');
    await waitFor(() => expect(v.getByTestId('links-undo-l1')).toBeTruthy());
    expect(v.getByText('Link removed.')).toBeTruthy();
    expect(v.getByText('The video is still in Google Drive.')).toBeTruthy();
    expect(mockFocus).toHaveBeenCalled();
    // No toast carries the Undo.
    expect(useSnackbarStore.getState().payload?.actionLabel).toBeUndefined();
    mockRead.mockResolvedValue([link({ id: 'l9' })]);
    await act(async () => { fireEvent.press(v.getByTestId('links-undo-button-l1')); });
    expect(mockUndo).toHaveBeenCalledWith(held);
    await waitFor(() => expect(v.getByTestId('link-card-l9')).toBeTruthy());
    expect(v.queryByTestId('links-undo-l1')).toBeNull();
  });

  it('a failed Undo keeps its row, so the link is not lost', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockRead.mockResolvedValue([link()]);
    mockRemove.mockResolvedValue({ event_id: 'e1', source: 'link', url: DRIVE });
    mockUndo.mockRejectedValueOnce(new Error('gone'));
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-more-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    mockRead.mockResolvedValue([]);
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    await waitFor(() => expect(v.getByTestId('links-undo-l1')).toBeTruthy());
    await act(async () => { fireEvent.press(v.getByTestId('links-undo-button-l1')); });
    expect(Alert.alert).toHaveBeenCalledWith('That link didn’t come back. Try Undo again.');
    expect(v.getByTestId('links-undo-l1')).toBeTruthy();
  });

  it('a Remove that fails says so and keeps the card', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockRead.mockResolvedValue([link()]);
    mockRemove.mockRejectedValueOnce(new Error('disk'));
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-more-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    expect(Alert.alert).toHaveBeenCalledWith('That link wasn’t removed. Try again.');
    expect(v.getByTestId('link-card-l1')).toBeTruthy();
    expect(v.queryByTestId('links-undo-l1')).toBeNull();
  });

  it('the fold counts items, not Undo rows: remove from five shows All 4 and the Undo in view', async () => {
    const five = Array.from({ length: 5 }, (_, i) => link({
      id: `l${i}`, url: `${DRIVE}${i}`, created_at: new Date(2026, 11, 14, 8, i).toISOString(),
    }));
    mockRead.mockResolvedValue(five);
    mockRemove.mockResolvedValue({ event_id: 'e1', source: 'link', url: `${DRIVE}1` });
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByText('All 5')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    mockRead.mockResolvedValue(five.filter((r) => r.id !== 'l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    await waitFor(() => expect(v.getByText('All 4')).toBeTruthy());
    expect(v.getByTestId('links-undo-l1')).toBeTruthy();
    expect(v.queryByTestId('link-card-l1')).toBeNull();
  });

  it('the Undo stays until the owner leaves the record: unmount lapses it', async () => {
    const { dropCachedThumbnail } = jest.requireMock('../../lib/linkPreviewRun') as { dropCachedThumbnail: jest.Mock };
    mockRead.mockResolvedValue([link()]);
    mockRemove.mockResolvedValue({ event_id: 'e1', source: 'link', url: DRIVE });
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-more-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    mockRead.mockResolvedValue([]);
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-remove')); });
    await waitFor(() => expect(v.getByTestId('links-undo-l1')).toBeTruthy());
    expect(dropCachedThumbnail).not.toHaveBeenCalled();
    v.unmount();
    expect(dropCachedThumbnail).toHaveBeenCalledWith('l1');
  });
});

// CUL-3243 (spec §2.3, GAP-3): a message about a card waits until the record has brought that
// card, and the read and call line above it, clear of the Snackbar's band. The geometry is the
// screen's (`app/event/linksToastReveal.test.tsx`); here, the section's half: which card it hands
// over, that nothing rises first, and that the message is never dropped.
describe('each message waits for its card to be revealed (CUL-3243)', () => {
  async function openSheetAndPaste(v: ReturnType<typeof render>, text: string) {
    await waitFor(() => expect(v.getByTestId('links-paste-door')).toBeTruthy());
    fireEvent.press(v.getByTestId('links-paste-door'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.changeText(v.getByTestId('link-add-field'), text);
  }

  function deferred() {
    let resolve: (v: boolean) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<boolean>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  it('Copy link: the card goes to the reveal, and Link copied rises only once it answers', async () => {
    const d = deferred();
    mockReveal.mockReturnValueOnce(d.promise);
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(revealedIds()).toEqual(['links-card-l1']));
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(useSnackbarStore.getState().visible).toBe(false);
    await act(async () => { d.resolve(true); });
    await waitFor(() => expect(useSnackbarStore.getState().payload?.message).toBe('Link copied.'));
  });

  it('Add: nothing rises before the new card is drawn and revealed', async () => {
    const d = deferred();
    mockReveal.mockReturnValueOnce(d.promise);
    mockAdd.mockResolvedValue('new-1');
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await openSheetAndPaste(v, DRIVE);
    mockRead.mockResolvedValue([link({ id: 'new-1' })]);
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
    await waitFor(() => expect(revealedIds()).toEqual(['links-card-new-1']));
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(useSnackbarStore.getState().visible).toBe(false);
    await act(async () => { d.resolve(true); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
  });

  it('a reveal that leaves the card short of clear is tried once more before the message rises', async () => {
    mockReveal.mockResolvedValueOnce(false);
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().payload?.message).toBe('Link copied.'));
    expect(revealedIds()).toEqual(['links-card-l1', 'links-card-l1']);
  });

  it('a reveal that fails still raises the message: it is never dropped', async () => {
    mockReveal.mockRejectedValueOnce(new Error('unmeasurable'));
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().payload?.message).toBe('Link copied.'));
  });

  it('an owner who leaves before the card is drawn still hears where it will be, with no reveal', async () => {
    mockAdd.mockResolvedValue('new-1');
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await openSheetAndPaste(v, DRIVE);
    // The re-read never answers, so the card is never drawn here.
    mockRead.mockReturnValue(never());
    await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
    v.unmount();
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    expect(mockReveal).not.toHaveBeenCalled();
  });

  it('a card that is never drawn: the section itself is revealed, then the message rises after the wait', async () => {
    jest.useFakeTimers();
    try {
      mockAdd.mockResolvedValue('new-1');
      const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
      await openSheetAndPaste(v, DRIVE);
      mockRead.mockReturnValue(never());
      await act(async () => { fireEvent.press(v.getByTestId('link-add-confirm')); });
      await act(async () => { jest.advanceTimersByTime(1900); });
      expect(useSnackbarStore.getState().visible).toBe(false);
      await act(async () => { jest.advanceTimersByTime(200); });
      expect(useSnackbarStore.getState().visible).toBe(true);
      // The read and call line above the section are still brought clear (adversarial pass 1).
      expect(revealedIds()).toEqual(['links-section']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('while its message is up, anything above that grows (a read landing) brings a second reveal', async () => {
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    const section = v.getByTestId('links-section');
    const layoutAt = (y: number) => fireEvent(section, 'layout', { nativeEvent: { layout: { x: 0, y, width: 390, height: 200 } } });
    layoutAt(400);
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    expect(revealedIds()).toEqual(['links-card-l1']);
    // The read lands above and pushes the section down 300pt while Link copied is up.
    layoutAt(700);
    expect(revealedIds()).toEqual(['links-card-l1', 'links-card-l1']);
    // Once the message has gone, a later growth reveals nothing.
    act(() => { useSnackbarStore.getState().hide(); });
    layoutAt(900);
    expect(revealedIds()).toHaveLength(2);
  });

  it('a growth while another screen’s line is up is not this section’s to chase', async () => {
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    const section = v.getByTestId('links-section');
    const layoutAt = (y: number) => fireEvent(section, 'layout', { nativeEvent: { layout: { x: 0, y, width: 390, height: 200 } } });
    layoutAt(400);
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    act(() => { useSnackbarStore.getState().show({ message: 'Something else.' }); });
    layoutAt(700);
    expect(revealedIds()).toHaveLength(1);
  });

  it('a growth anywhere in the record (a hero photo resolving above the body) re-reveals while the message is up', async () => {
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    expect(revealedIds()).toEqual(['links-card-l1']);
    await act(async () => { recordGrew(); });
    expect(revealedIds()).toEqual(['links-card-l1', 'links-card-l1']);
    act(() => { useSnackbarStore.getState().hide(); });
    await act(async () => { recordGrew(); });
    expect(revealedIds()).toHaveLength(2);
  });

  it('a growth while the first reveal is still running is chased before the message rises', async () => {
    const first = deferred();
    mockReveal.mockReturnValueOnce(first.promise);
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(revealedIds()).toHaveLength(1));
    // The read lands mid-reveal, then CallAnswers mounts under it: two moves, one mark.
    await act(async () => { recordGrew(); recordGrew(); });
    expect(revealedIds()).toHaveLength(1);
    await act(async () => { first.resolve(true); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    // One more reveal after the moves, and it finished before the message rose.
    expect(revealedIds()).toEqual(['links-card-l1', 'links-card-l1']);
  });

  it('a move while a re-reveal runs is never spent: it runs once more when that one ends', async () => {
    mockRead.mockResolvedValue([link()]);
    const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
    await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
    fireEvent.press(v.getByTestId('link-card-more-l1'));
    await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
    await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
    const second = deferred();
    mockReveal.mockReturnValueOnce(second.promise);
    await act(async () => { recordGrew(); });
    await act(async () => { recordGrew(); });
    expect(revealedIds()).toHaveLength(2);
    await act(async () => { second.resolve(true); });
    await waitFor(() => expect(revealedIds()).toHaveLength(3));
  });

  it('a card that can never be wholly clear is retried once, never chased forever', async () => {
    mockReveal.mockImplementation(() => Promise.resolve(false));
    try {
      mockRead.mockResolvedValue([link()]);
      const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
      await waitFor(() => expect(v.getByTestId('link-card-l1')).toBeTruthy());
      fireEvent.press(v.getByTestId('link-card-more-l1'));
      await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
      await waitFor(() => expect(useSnackbarStore.getState().visible).toBe(true));
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(revealedIds()).toHaveLength(2);
      // A move under the message gets its own reveal and one retry, then stops.
      await act(async () => { recordGrew(); });
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(revealedIds()).toHaveLength(4);
    } finally {
      mockReveal.mockImplementation((_node: unknown) => Promise.resolve(true));
    }
  });

  it('a move while the delayed message has yet to rise is chased, however late its timer fires', async () => {
    jest.useFakeTimers();
    try {
      mockRead.mockResolvedValue([link()]);
      const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
      await act(async () => { await jest.runOnlyPendingTimersAsync(); });
      fireEvent.press(v.getByTestId('link-card-more-l1'));
      await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
      await act(async () => { await Promise.resolve(); });
      expect(revealedIds()).toHaveLength(1);
      // The sheet's exit is still running: the message is scheduled, not up.
      expect(useSnackbarStore.getState().visible).toBe(false);
      // The clock runs on past the rise while the bar's timer has not fired (a stalled thread).
      jest.setSystemTime(Date.now() + 5000);
      await act(async () => { recordGrew(); });
      expect(revealedIds()).toHaveLength(2);
      await act(async () => { jest.advanceTimersByTime(1000); });
      expect(useSnackbarStore.getState().payload?.message).toBe('Link copied.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('a message replaced before it rose is no longer chased', async () => {
    jest.useFakeTimers();
    try {
      mockRead.mockResolvedValue([link()]);
      const v = render(<LinksSlot reveal={mockReveal} watchRecord={mockWatch} eventId="e1" note={null} meal={false} />);
      await act(async () => { await jest.runOnlyPendingTimersAsync(); });
      fireEvent.press(v.getByTestId('link-card-more-l1'));
      await act(async () => { fireEvent.press(v.getByTestId('link-menu-copy')); });
      await act(async () => { await Promise.resolve(); });
      expect(revealedIds()).toHaveLength(1);
      act(() => { useSnackbarStore.getState().show({ message: 'Something else.' }); });
      await act(async () => { recordGrew(); });
      expect(revealedIds()).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
