// Share to Culprit (Links PR-11, CUL-3195): the *Add to which log?* route opened by the share
// extension (`nyx:///add-link?src=share`). The route waits for the session decision, takes the
// App Group record once, and raises the same sheet; a cold open leaves to the tabs.

let mockParams: { src?: string } = {};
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
const mockSheetProps: { pasted: string | null; source?: string; onClose: () => void }[] = [];
jest.mock('../components/links/AddToLogSheet', () => {
  const { View } = require('react-native');
  return {
    AddToLogSheet: (p: { pasted: string | null; source?: string; onClose: () => void }) => {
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
import AddLinkRoute from './add-link';

const DRIVE = 'https://drive.google.com/file/d/1AbC/view';

beforeEach(() => {
  jest.clearAllMocks();
  mockSheetProps.length = 0;
  mockParams = { src: 'share' };
  mockCanGoBack = true;
  mockTakeShared.mockReturnValue({ kind: 'link', address: DRIVE });
  useAuthStore.setState({ isLoading: false, user: { id: 'u1' } as never, session: { user: { id: 'u1' } } as never });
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

  it('opened cold by the share sheet, closing goes to the tabs, never back into nothing', () => {
    mockCanGoBack = false;
    render(<AddLinkRoute />);
    act(() => { mockSheetProps[mockSheetProps.length - 1].onClose(); });
    expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)');
    expect(mockRouter.back).not.toHaveBeenCalled();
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
