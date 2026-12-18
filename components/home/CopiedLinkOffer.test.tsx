// Links PR-15 (CUL-3224): the copied link, offered on Home. Spec
// docs/nyx-links-requirements.md §3.3, criterion 15.
//
// Retired at go-live (CUL-3265): the flag-off differential (zero clipboard calls with `links`
// off, C-36). Links is on for every account, so the one gate left is Apple's paste button,
// and its zero-call cases below stay (Android, no paste button).

const mockHasUrl = jest.fn();
let mockPasteAvailable = true;
const mockClipboard = {
  hasStringAsync: jest.fn(),
  getStringAsync: jest.fn(),
  getUrlAsync: jest.fn(),
  addClipboardListener: jest.fn(),
  ClipboardPasteButton: jest.fn(),
};
// Every seam the module offers, each one that WOULD answer (a link is on the clipboard).
jest.mock('expo-clipboard', () => ({
  __esModule: true,
  hasUrlAsync: (...a: unknown[]) => mockHasUrl(...a),
  hasStringAsync: (...a: unknown[]) => mockClipboard.hasStringAsync(...a),
  getStringAsync: (...a: unknown[]) => mockClipboard.getStringAsync(...a),
  getUrlAsync: (...a: unknown[]) => mockClipboard.getUrlAsync(...a),
  addClipboardListener: (...a: unknown[]) => mockClipboard.addClipboardListener(...a),
  get isPasteButtonAvailable() { return mockPasteAvailable; },
  ClipboardPasteButton: (p: unknown) => mockClipboard.ClipboardPasteButton(p),
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const react = require('react');
  return {
    useRouter: () => ({ push: mockPush }),
    useFocusEffect: (cb: () => void | (() => void)) => react.useEffect(() => cb(), [cb]),
  };
});

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AppState, Platform, Pressable, View } from 'react-native';

import { __resetPastedLinkOfferForTest, pastedLinkOfferAway } from '../../lib/copiedLinkOffer';
import { takePastedLink } from '../../lib/pastedLink';
import { ADD_LINK_ROUTE, CopiedLinkOfferSlot, OFFER_TITLE } from './CopiedLinkOffer';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';

type PasteProps = { onPress: (d: { type: 'text'; text: string }) => void; testID?: string };

const appStateListeners: ((s: string) => void)[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  __resetPastedLinkOfferForTest();
  takePastedLink();
  appStateListeners.length = 0;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, fn) => {
    appStateListeners.push(fn as (s: string) => void);
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  mockHasUrl.mockResolvedValue(true);
  mockClipboard.hasStringAsync.mockResolvedValue(true);
  mockClipboard.getStringAsync.mockResolvedValue(DRIVE);
  mockClipboard.getUrlAsync.mockResolvedValue(DRIVE);
  mockClipboard.addClipboardListener.mockReturnValue({ remove: jest.fn() });
  mockPasteAvailable = true;
  mockClipboard.ClipboardPasteButton.mockImplementation(({ onPress, testID }: PasteProps) => (
    <Pressable testID={testID} onPress={() => onPress({ type: 'text', text: DRIVE })} />
  ));
  Platform.OS = 'ios';
});

function emit(state: string) {
  act(() => { for (const fn of appStateListeners) fn(state); });
}

describe('on every account', () => {
  it('draws the card and asks the clipboard once', async () => {
    const on = render(<View testID="host"><CopiedLinkOfferSlot /></View>);
    await waitFor(() => expect(on.getByTestId('copied-link-offer')).toBeTruthy());
    expect(on.getByText(OFFER_TITLE)).toBeTruthy();
    expect(mockHasUrl).toHaveBeenCalledTimes(1);
    // It knows yes or no, nothing else: the address is never read before the owner pastes.
    expect(mockClipboard.getStringAsync).not.toHaveBeenCalled();
    expect(mockClipboard.getUrlAsync).not.toHaveBeenCalled();
  });

  it('shows nothing when the clipboard holds no link', async () => {
    mockHasUrl.mockResolvedValue(false);
    const v = render(<CopiedLinkOfferSlot />);
    await act(async () => { await Promise.resolve(); });
    expect(mockHasUrl).toHaveBeenCalledTimes(1);
    expect(v.queryByTestId('copied-link-offer')).toBeNull();
  });

  it('shows nothing on Android, and asks nothing', async () => {
    Platform.OS = 'android';
    const v = render(<CopiedLinkOfferSlot />);
    await act(async () => { await Promise.resolve(); });
    expect(v.queryByTestId('copied-link-offer')).toBeNull();
    expect(mockHasUrl).not.toHaveBeenCalled();
  });

  it('shows nothing where Apple’s paste button is unavailable, and asks nothing', async () => {
    mockPasteAvailable = false;
    const v = render(<CopiedLinkOfferSlot />);
    await act(async () => { await Promise.resolve(); });
    expect(v.queryByTestId('copied-link-offer')).toBeNull();
    expect(mockHasUrl).not.toHaveBeenCalled();
  });

  it('Paste hands the address to the route in memory and opens it; the address is not in the route', async () => {
    const v = render(<CopiedLinkOfferSlot />);
    await waitFor(() => expect(v.getByTestId('copied-link-paste')).toBeTruthy());
    fireEvent.press(v.getByTestId('copied-link-paste'));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith(ADD_LINK_ROUTE);
    expect(JSON.stringify(mockPush.mock.calls)).not.toContain('drive.google.com');
    expect(takePastedLink()).toBe(DRIVE);
    expect(v.queryByTestId('copied-link-offer')).toBeNull();
  });

  it('dismissed, it stays away on the next focus, and returns after the app has been in the background', async () => {
    const first = render(<CopiedLinkOfferSlot />);
    await waitFor(() => expect(first.getByTestId('copied-link-dismiss')).toBeTruthy());
    fireEvent.press(first.getByTestId('copied-link-dismiss'));
    expect(first.queryByTestId('copied-link-offer')).toBeNull();
    expect(pastedLinkOfferAway()).toBe(true);
    first.unmount();

    // Home regains focus (another tab, back): still away, and the clipboard is not asked.
    mockHasUrl.mockClear();
    const again = render(<CopiedLinkOfferSlot />);
    await act(async () => { await Promise.resolve(); });
    expect(again.queryByTestId('copied-link-offer')).toBeNull();
    expect(mockHasUrl).not.toHaveBeenCalled();

    // The app goes to the background and returns: offered again.
    emit('background');
    emit('active');
    await waitFor(() => expect(again.getByTestId('copied-link-offer')).toBeTruthy());
  });

  it('a used paste keeps it away too, until the next return from the background', async () => {
    const v = render(<CopiedLinkOfferSlot />);
    await waitFor(() => expect(v.getByTestId('copied-link-paste')).toBeTruthy());
    fireEvent.press(v.getByTestId('copied-link-paste'));
    expect(pastedLinkOfferAway()).toBe(true);
  });
});
