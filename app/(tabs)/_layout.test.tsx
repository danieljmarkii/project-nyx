// The tabs layout reads the `record` switch once and names History's tab by it (CUL-3329):
// the title and the bar's icon follow the same answer, and the route never changes. What the
// bar draws with that answer is `components/nav/NyxTabBar.test.tsx`.
import { act, render } from '@testing-library/react-native';

const mockScreens: { name: string; title?: string }[] = [];
const mockBar = jest.fn((_props: Record<string, unknown>) => null);
jest.mock('expo-router', () => {
  const Tabs = ({ tabBar, children }: { tabBar: (p: object) => unknown; children: unknown }) => {
    const { Fragment, createElement } = require('react');
    return createElement(Fragment, null, children, tabBar({}));
  };
  Tabs.Screen = ({ name, options }: { name: string; options: { title?: string } }) => {
    mockScreens.push({ name, title: options.title });
    return null;
  };
  return { Tabs, Redirect: () => null };
});
jest.mock('../../components/nav/NyxTabBar', () => ({ NyxTabBar: (p: Record<string, unknown>) => mockBar(p) }));
jest.mock('../../components/log/FAB', () => ({
  FAB: () => null,
  HiddenUnderFabMenu: ({ children }: { children: unknown }) => children,
}));
jest.mock('../../components/ui', () => ({ SyncBanner: () => null }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../hooks/usePet', () => ({ usePet: () => undefined }));
jest.mock('../../hooks/useAiConsentPreload', () => ({ useAiConsentPreload: () => undefined }));
jest.mock('../../hooks/useLayoutClass', () => ({
  useTabRail: () => null,
  useSceneGutters: () => ({ left: 0, right: 0 }),
}));

import TabsLayout from './_layout';
import { __resetAppConfigForTest } from '../../hooks/useAppConfig';
import { ALLOWLIST_FLAGS_UNSET, APP_CONFIG_DEFAULTS } from '../../lib/appConfig';
import { useAuthStore } from '../../store/authStore';

const setRecord = (record: unknown) =>
  __resetAppConfigForTest({ values: APP_CONFIG_DEFAULTS, allowlist: { ...ALLOWLIST_FLAGS_UNSET, record } });
const lastTabs = () => mockScreens.slice(-4);
const OFF = [
  { name: 'index', title: 'Home' },
  { name: 'history', title: 'History' },
  { name: 'foods', title: 'Foods' },
  { name: 'profile', title: 'Pet' },
];

beforeEach(() => {
  mockScreens.length = 0;
  mockBar.mockClear();
  useAuthStore.setState({ user: { id: 'u1' } as never });
});
afterEach(() => {
  __resetAppConfigForTest();
  useAuthStore.setState({ user: null });
});

it.each([
  ['no row', undefined],
  ['the seeded row, off for everyone', { enabled: false, allowlist: [] }],
  ['another account on the list', { enabled: false, allowlist: ['u2'] }],
])('%s: the tab is History, and the bar is told so', (_name, record) => {
  setRecord(record);
  render(<TabsLayout />);
  expect(lastTabs()).toEqual(OFF);
  expect(mockBar).toHaveBeenLastCalledWith({ recordOpen: false });
});

it('this account on the list: the tab is Record on the same route, and no other tab moves', () => {
  setRecord({ enabled: false, allowlist: ['u1'] });
  render(<TabsLayout />);
  expect(lastTabs()).toEqual(OFF.map((t) => (t.name === 'history' ? { ...t, title: 'Record' } : t)));
  expect(mockBar).toHaveBeenLastCalledWith({ recordOpen: true });
});

it('the switch answering after the first frame renames the mounted tab', () => {
  setRecord(undefined);
  render(<TabsLayout />);
  act(() => setRecord({ enabled: true, allowlist: [] }));
  expect(lastTabs()[1]).toEqual({ name: 'history', title: 'Record' });
  expect(mockBar).toHaveBeenLastCalledWith({ recordOpen: true });
});
