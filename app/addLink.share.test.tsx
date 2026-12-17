// Share to Culprit (Links PR-11, CUL-3195): the *Add to which log?* route opened by the share
// extension (`nyx:///add-link?src=share`). The route waits for the session decision, takes the
// App Group record once, and raises the same sheet; a cold open leaves to the tabs.

let mockParams: { src?: string; n?: string } = {};
let mockCanGoBack = true;
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), navigate: jest.fn(), canGoBack: () => mockCanGoBack };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));

const mockTakeShared = jest.fn();
jest.mock('../lib/sharedLink', () => ({ takeSharedLink: (...a: unknown[]) => mockTakeShared(...a) }));
const mockTakePasted = jest.fn(() => 'https://copied.example/v');
jest.mock('../lib/pastedLink', () => ({ takePastedLink: () => mockTakePasted() }));
jest.mock('../lib/logItNow', () => ({ holdLogItNow: jest.fn() }));
jest.mock('../lib/linkTargets', () => ({ olderLogsHistoryHref: (id: string) => `/history?pet=${id}` }));

// The sheet's props are what the route decides; the sheet itself has its own suite.
const mockSheetProps: { pasted: string | null; source?: string; onClose: () => void; onOlderLogs: (p: string) => void }[] = [];
jest.mock('../components/links/AddToLogSheet', () => {
  const { View } = require('react-native');
  return {
    AddToLogSheet: (p: { pasted: string | null; source?: string; onClose: () => void; onOlderLogs: (p: string) => void }) => {
      mockSheetProps.push(p);
      return <View testID="sheet" />;
    },
  };
});
// Presence without motion: the child shows while present, and leaving exits at once.
jest.mock('../components/motion/RisingSheet', () => {
  const React = require('react');
  return {
    SheetPresence: ({ children, onExited }: { children: unknown; onExited: () => void }) => {
      const had = React.useRef(false);
      React.useEffect(() => {
        if (children) had.current = true;
        else if (had.current) {
          had.current = false;
          onExited();
        }
      });
      return children;
    },
  };
});

import { act, render } from '@testing-library/react-native';

import { useAuthStore } from '../store/authStore';
import { usePetStore } from '../store/petStore';
import { useSnackbarStore } from '../store/snackbarStore';
import AddLinkRoute, { SHARED_LINK_NOT_ADDED, SHARE_PETS_WAIT_MS } from './add-link';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';

beforeEach(() => {
  jest.clearAllMocks();
  mockSheetProps.length = 0;
  mockParams = { src: 'share' };
  mockCanGoBack = true;
  mockTakeShared.mockReturnValue({ kind: 'link', address: DRIVE });
  useAuthStore.setState({ isLoading: false, user: { id: 'u1' } as never, session: { user: { id: 'u1' } } as never });
  usePetStore.setState({ petsLoaded: true });
});

describe('the shared route', () => {
  it('takes the shared link once, for this account, and raises the sheet with it', () => {
    const v = render(<AddLinkRoute />);
    expect(mockTakeShared).toHaveBeenCalledTimes(1);
    expect(mockTakeShared).toHaveBeenCalledWith('u1');
    expect(v.getByTestId('sheet')).toBeTruthy();
    const last = mockSheetProps[mockSheetProps.length - 1];
    expect(last.pasted).toBe(DRIVE);
    expect(last.source).toBe('shared');
    // The paste hand-off is never read on a share.
    expect(mockTakePasted).not.toHaveBeenCalled();
    v.rerender(<AddLinkRoute />);
    expect(mockTakeShared).toHaveBeenCalledTimes(1);
  });

  it('waits for the session decision before taking, and raises no sheet until then', () => {
    useAuthStore.setState({ isLoading: true, user: null, session: null });
    const v = render(<AddLinkRoute />);
    expect(mockTakeShared).not.toHaveBeenCalled();
    expect(v.queryByTestId('sheet')).toBeNull();
    act(() => { useAuthStore.setState({ isLoading: false, user: { id: 'u1' } as never, session: { user: { id: 'u1' } } as never }); });
    expect(mockTakeShared).toHaveBeenCalledWith('u1');
    expect(v.getByTestId('sheet')).toBeTruthy();
  });

  it('a share that was dropped reaches the sheet as nothing, which says so', () => {
    mockTakeShared.mockReturnValue({ kind: 'dropped', reason: 'other-account' });
    render(<AddLinkRoute />);
    const last = mockSheetProps[mockSheetProps.length - 1];
    expect(last.pasted).toBeNull();
    expect(last.source).toBe('shared');
  });

  it('opened cold by the share sheet, it puts the tabs under and opens again, taking nothing', () => {
    mockCanGoBack = false;
    mockParams = { src: 'share', n: 'nonce-1' };
    usePetStore.setState({ petsLoaded: false });
    const v = render(<AddLinkRoute />);
    expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)');
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/add-link', params: { src: 'share', n: 'nonce-1' } });
    expect(mockRouter.replace.mock.invocationCallOrder[0]).toBeLessThan(mockRouter.push.mock.invocationCallOrder[0]);
    expect(mockTakeShared).not.toHaveBeenCalled();
    expect(v.queryByTestId('sheet')).toBeNull();
  });

  it('waits for the pet list before taking, so a one-pet home is never read as none', () => {
    usePetStore.setState({ petsLoaded: false });
    const v = render(<AddLinkRoute />);
    expect(mockTakeShared).not.toHaveBeenCalled();
    expect(v.queryByTestId('sheet')).toBeNull();
    act(() => { usePetStore.setState({ petsLoaded: true }); });
    expect(mockTakeShared).toHaveBeenCalledTimes(1);
    expect(v.getByTestId('sheet')).toBeTruthy();
  });

  it('a pet list that never answers lets the sheet open after the bound', () => {
    jest.useFakeTimers();
    try {
      usePetStore.setState({ petsLoaded: false });
      render(<AddLinkRoute />);
      act(() => { jest.advanceTimersByTime(SHARE_PETS_WAIT_MS - 1); });
      expect(mockTakeShared).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(1); });
      expect(mockTakeShared).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a second share while the sheet is up re-takes, so the confirm saves the newer clip', () => {
    mockParams = { src: 'share', n: 'a' };
    const v = render(<AddLinkRoute />);
    expect(mockSheetProps[mockSheetProps.length - 1].pasted).toBe(DRIVE);
    mockTakeShared.mockReturnValue({ kind: 'link', address: 'https://www.dropbox.com/s/clip-b' });
    mockParams = { src: 'share', n: 'b' };
    v.rerender(<AddLinkRoute />);
    expect(mockTakeShared).toHaveBeenCalledTimes(2);
    expect(mockSheetProps[mockSheetProps.length - 1].pasted).toBe('https://www.dropbox.com/s/clip-b');
  });

  it('Older logs on a shared link says the link was not added', () => {
    useSnackbarStore.setState({ visible: false, payload: null });
    const show = jest.spyOn(useSnackbarStore.getState(), 'show');
    render(<AddLinkRoute />);
    act(() => { mockSheetProps[mockSheetProps.length - 1].onOlderLogs('p1'); });
    expect(mockRouter.navigate).toHaveBeenCalledWith('/history?pet=p1');
    expect(show).toHaveBeenCalledWith({ message: SHARED_LINK_NOT_ADDED }, expect.anything());
    show.mockRestore();
  });

  it('opened warm, closing goes back to where the owner was', () => {
    render(<AddLinkRoute />);
    act(() => { mockSheetProps[mockSheetProps.length - 1].onClose(); });
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe('the copied route is unchanged', () => {
  it('takes the paste, never the App Group', () => {
    mockParams = {};
    render(<AddLinkRoute />);
    expect(mockTakePasted).toHaveBeenCalledTimes(1);
    expect(mockTakeShared).not.toHaveBeenCalled();
    const last = mockSheetProps[mockSheetProps.length - 1];
    expect(last.pasted).toBe('https://copied.example/v');
    expect(last.source).toBe('copied');
  });
});
