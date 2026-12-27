import { act, fireEvent, render } from '@testing-library/react-native';
import { openingHandover, endHandover } from '../../components/motion/openingHandover';
import OpeningTestRoute from './opening';

jest.mock('../../lib/storage', () => ({}));
jest.mock('../../lib/haptics', () => ({ selectChip: jest.fn() }));
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: () => true }));
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockPush = jest.fn();
type Routes = { name: string; state?: { index: number } }[];
const ON_HOME: Routes = [{ name: '(tabs)', state: { index: 0 } }, { name: 'dev/opening' }];
let mockRoutes: Routes = ON_HOME;
let mockReturned: string | undefined;
jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    router: {
      back: () => mockBack(),
      dismissTo: (to: string) => mockDismissTo(to),
      push: (to: unknown) => mockPush(to),
    },
    useLocalSearchParams: () => ({ returned: mockReturned }),
    useNavigation: () => ({ getState: () => ({ routes: mockRoutes }) }),
    Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text>,
  };
});
const mockBar = jest.fn();
jest.mock('expo-status-bar', () => ({
  StatusBar: (props: { style: string }) => {
    mockBar(props.style);
    return null;
  },
  useVerticalBarEdgeIOS: () => null,
}));
let mockSession: object | null = {};
jest.mock('../../store/authStore', () => ({
  useAuthStore: (pick: (s: { session: object | null }) => unknown) => pick({ session: mockSession }),
}));

let mockWindow = { width: 393, height: 852, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));

const HIDDEN = { includeHiddenElements: true } as const;
const plus = () => (openingHandover.plus as unknown as { __getValue: () => number }).__getValue();

describe('the opening test screen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockRoutes = ON_HOME;
    mockReturned = undefined;
    mockSession = {};
  });
  afterEach(() => {
    jest.useRealTimers();
    endHandover();
  });

  it('a release build draws none of it', () => {
    const dev = __DEV__;
    (globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;
    try {
      const view = render(<OpeningTestRoute />);
      expect(view.getByText('redirect /')).toBeTruthy();
      expect(view.queryByText('Replay')).toBeNull();
      expect(view.queryByTestId('opening-film', HIDDEN)).toBeNull();
      expect(mockPush).not.toHaveBeenCalled();
      expect(plus()).toBe(1);
    } finally {
      (globalThis as unknown as { __DEV__: boolean }).__DEV__ = dev;
    }
  });

  it('opened over Home it stays there, so Home is never reloaded', () => {
    expect(render(<OpeningTestRoute />).getByText('Replay')).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it.each<[string, Routes]>([
    ['a cold start', [{ name: 'dev/opening' }]],
    ['another tab', [{ name: '(tabs)', state: { index: 2 } }, { name: 'dev/opening' }]],
    ['another screen', [{ name: '(tabs)' }, { name: 'settings' }, { name: 'dev/opening' }]],
  ])('opened from %s it goes Home, gives it time to load, and comes back once', (_from, routes) => {
    mockRoutes = routes;
    const view = render(<OpeningTestRoute />);
    view.rerender(<OpeningTestRoute />);
    expect(mockDismissTo.mock.calls).toEqual([['/(tabs)']]);
    expect(mockPush).not.toHaveBeenCalled();
    // Going Home closes this screen; it still comes back.
    view.unmount();
    act(() => { jest.advanceTimersByTime(3500); });
    expect(mockPush.mock.calls).toEqual([['/dev/opening?returned=1']]);
    mockReturned = '1';
    expect(render(<OpeningTestRoute />).getByText('Replay')).toBeTruthy();
    expect(mockDismissTo).toHaveBeenCalledTimes(1);
  });

  it('says to log in when there is no Home to stand on', () => {
    mockRoutes = [{ name: 'dev/opening' }];
    mockSession = null;
    const view = render(<OpeningTestRoute />);
    expect(view.getByText(/Log in first/)).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it('plays with the controls away, and a tap brings them back with the + in place', () => {
    const view = render(<OpeningTestRoute />);
    expect(view.queryByTestId('opening-film', HIDDEN)).toBeNull();
    expect(mockBar).toHaveBeenLastCalledWith('dark');
    fireEvent.press(view.getByText('Replay'));
    expect(view.getByTestId('opening-film', HIDDEN)).toBeTruthy();
    expect(view.queryByText('Replay')).toBeNull();
    expect(plus()).toBe(0);
    expect(mockBar).toHaveBeenLastCalledWith('light');
    fireEvent.press(view.getByTestId('opening-show-controls'));
    expect(view.queryByTestId('opening-film', HIDDEN)).toBeNull();
    expect(view.getByText('Replay')).toBeTruthy();
    expect(plus()).toBe(1);
    expect(mockBar).toHaveBeenLastCalledWith('dark');
  });

  it('Busy app holds the thread only while a film plays', () => {
    const view = render(<OpeningTestRoute />);
    // Each look at the clock is 40ms later, so a 120ms block is a few looks and ends.
    let now = 0;
    const looks = jest.spyOn(Date, 'now').mockImplementation(() => (now += 40));
    const looksOver = (ms: number) => {
      looks.mockClear();
      act(() => { jest.advanceTimersByTime(ms); });
      return looks.mock.calls.length;
    };
    try {
      act(() => { fireEvent(view.getByLabelText('Busy app'), 'valueChange', true); });
      const idle = looksOver(200);
      fireEvent.press(view.getByText('Short'));
      expect(looksOver(200)).toBeGreaterThan(idle + 20);
      fireEvent.press(view.getByTestId('opening-show-controls'));
      looksOver(200);
      expect(looksOver(200)).toBeLessThanOrEqual(idle);
    } finally {
      looks.mockRestore();
    }
  });

  it('a fold mid film ends it, since the + and the dot have moved', () => {
    const view = render(<OpeningTestRoute />);
    fireEvent.press(view.getByText('Replay'));
    expect(view.getByTestId('opening-film', HIDDEN)).toBeTruthy();
    const phone = mockWindow;
    mockWindow = { ...phone, width: 678 };
    view.rerender(<OpeningTestRoute />);
    expect(view.queryByTestId('opening-film', HIDDEN)).toBeNull();
    expect(plus()).toBe(1);
    mockWindow = phone;
  });

  it('closes back to Home', () => {
    fireEvent.press(render(<OpeningTestRoute />).getByText('Close'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
