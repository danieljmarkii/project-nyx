// Home's render order (CUL-903 VV-5; vet-visits spec §4.1 A2, §7 AC 3).
//
// AC 3 says the appointment strip sits "under the Signal and any safety or intake
// card", and that is a SAFETY rule rather than a layout preference: Principle 3 gives
// safety and concern insights the lead, and an appointment is context — a visit three
// days out must never sit above a card saying the cat has finished 2 of 8 meals.
//
// The strip's own suite can only prove what the strip draws. This file is the other
// half: every zone is replaced by a marker and the ORDER of the markers is asserted.
//
// It deliberately pins the whole sequence and not just the strip's neighbours. A
// reorder that moved the strip above the Signal would almost certainly arrive as a
// reorder of several rows at once, and a two-element assertion would report the wrong
// one as the offender.

jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
// The window (CUL-2239): jest's default is 750pt, which is regular, so each case names
// the width it means. A phone is the default; the regular cases set the unfolded Duo.
let mockWindowWidth = 390;
jest.mock('../../hooks/useLayoutClass', () => {
  const actual = jest.requireActual('../../hooks/useLayoutClass');
  return { ...actual, useCanvas: () => actual.canvasFor(mockWindowWidth) };
});
jest.mock('expo-router', () => ({
  useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }),
}));

// Each zone becomes a marker carrying its own name. `testID` rather than text so the
// assertion reads the STRUCTURE and cannot be satisfied by a string that happens to
// appear somewhere else in the tree.
const marker = (name: string) => {
  const { View } = require('react-native');
  const React = require('react');
  return () => React.createElement(View, { testID: `zone-${name}` });
};
jest.mock('../../components/home/HomeHeader', () => ({ HomeHeader: marker('header') }));
jest.mock('../../components/home/PullToRefreshSky', () => ({ PullToRefreshSky: marker('sky') }));
jest.mock('../../components/home/CrossPetSafetyBanner', () => ({
  CrossPetSafetyBanner: marker('cross-pet-safety'),
}));
// Engines v3 PR-36: the follow-up line is dark behind EN-14 and has its own suite.
jest.mock('../../components/home/FollowUpLine', () => ({ FollowUpLine: () => null }));
// Links PR-15 (CUL-3224): the copied-link offer, after the Signal (P3; never above a safety
// or concern card) and before the context strips.
jest.mock('../../components/home/CopiedLinkOffer', () => ({ CopiedLinkOfferSlot: marker('copied-link-offer') }));
jest.mock('../../components/home/SignalZone', () => ({ SignalZone: marker('signal') }));
jest.mock('../../components/vetvisits/AppointmentStrip', () => ({
  AppointmentStrip: marker('appointment'),
}));
jest.mock('../../components/home/TrialStrip', () => ({ TrialStrip: marker('trial') }));
jest.mock('../../components/home/LookExits', () => ({
  LookExits: marker('look-exits'),
  exitVisibility: () => ({}),
  lookRectInPage: () => null,
}));
// D2-4 (CUL-1066) — the gate, OFF here: this file pins the shipped order. The Design
// v2 surfaces are markers too, so a flag-on order can be pinned beside it below without
// mounting the spine's reads. The hook is mocked at the module boundary because its
// real import reaches `lib/supabase`, which throws at import with no env.
jest.mock('../../components/surfaces/home/TodayCard', () => ({ TodayCard: marker('today-v2') }));
jest.mock('../../components/surfaces/home/CoverageDoor', () => ({
  CoverageDoor: marker('coverage-door'),
}));

jest.mock('../../hooks/useEvents', () => ({
  useEvents: () => ({ todayEvents: [], loadTodayEvents: jest.fn() }),
}));
// CUL-1975: Home's own eating check, answered "no decline" so this suite keeps its subject
// and never touches SQLite. `index.intakeDecline.test.tsx` owns what the read does.
jest.mock('../../lib/dietTrialFacts', () => ({
  readIntakeDecline: jest.fn(async () => []),
  vomitLineMayReassure: jest.requireActual('../../lib/dietTrialFacts').vomitLineMayReassure,
}));
jest.mock('../../hooks/useDietTrial', () => ({
  useDietTrial: () => ({ input: null, inputIsForPet: true }),
}));
// One med strip, so the order below exercises the real sequence rather than a Home
// with a hole in it: `resolveMedStrips` returns an empty array for a pet with no
// courses, and an absent row proves nothing about where it would have gone.
jest.mock('../../lib/sync', () => ({ syncNow: jest.fn() }));
jest.mock('../../lib/signal', () => ({ regenerateSignal: jest.fn() }));
jest.mock('../../store/syncStore', () => {
  const state = { hydrationTick: 0, bumpHydrationTick: jest.fn() };
  return {
    useSyncStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
  };
});
jest.mock('../../store/petStore', () => {
  const pet = { id: 'p1', name: 'Mochi', species: 'cat' };
  const state = { activePet: pet, pets: [pet] };
  return {
    usePetStore: Object.assign(
      (selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state),
      { getState: () => state },
    ),
  };
});

import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import HomeScreen from './index';

type ReactTestInstance = ReturnType<ReturnType<typeof render>['getByTestId']>;

/** Every `zone-*` marker in the rendered tree, in render order. */
function zoneOrder(tree: unknown, out: string[] = []): string[] {
  if (tree === null || typeof tree !== 'object') return out;
  if (Array.isArray(tree)) {
    for (const child of tree) zoneOrder(child, out);
    return out;
  }
  const node = tree as { props?: Record<string, unknown>; children?: unknown };
  const id = node.props?.testID;
  if (typeof id === 'string' && id.startsWith('zone-')) out.push(id.slice(5));
  zoneOrder(node.children, out);
  return out;
}

describe('AC 3 — the appointment strip sits under the Signal, in the context register', () => {
  it('renders the zones in the ruled order', () => {
    const order = zoneOrder(render(<HomeScreen />).toJSON());

    // The non-vacuity floor: a marker set that resolved to nothing would make every
    // ordering assertion below true of an empty list.
    expect(order.length).toBeGreaterThan(6);

    expect(order).toEqual([
      'header',
      'sky',
      // A DIFFERENT pet's safety finding — above everything, because it belongs to an
      // animal this screen is not about (multi-pet §4).
      'cross-pet-safety',
      // This pet's Signal: every safety and intake card lives in here.
      'signal',
      // Links PR-15: a copied link, offered after every safety and concern card.
      'copied-link-offer',
      // CUL-903 — context, never an insight.
      'appointment',
      'trial',
      // D2-4 (GA by CUL-1071): Today is the spine with the look as its header inside the
      // card; the medication strip's write is retired (a dose is a fact on the spine once
      // logged), the Trend card is retired, and the coverage door is the last row
      // (left-aligned, C-5).
      'today-v2',
      'coverage-door',
      'look-exits',
    ]);
  });

  it('puts the strip BELOW the Signal and ABOVE the trial strip specifically', () => {
    // Stated twice on purpose. The equality above is the pin; this is the sentence
    // AC 3 actually makes, so a future reorder reads its failure as the rule it broke
    // rather than as a list that no longer matches.
    const order = zoneOrder(render(<HomeScreen />).toJSON());
    expect(order.indexOf('appointment')).toBeGreaterThan(order.indexOf('signal'));
    expect(order.indexOf('appointment')).toBeLessThan(order.indexOf('trial'));
    expect(order.indexOf('appointment')).toBeGreaterThan(order.indexOf('cross-pet-safety'));
  });
});

// CUL-2239 — at regular Home lays out across the canvas in two columns. Principle 3 is the
// row's one safety line: the Signal's column is the FIRST one, so a safety or concern card
// leads at the top of it, and nothing that is context sits above or beside it as the
// column read first.
describe('Principle 3 at regular — the Signal leads the first column', () => {
  afterEach(() => {
    mockWindowWidth = 390;
  });

  it('a phone stacks the two columns into one, so a fold restyles the feed and never remounts it', () => {
    const view = render(<HomeScreen />);
    expect(StyleSheet.flatten(view.getByTestId('home-split').props.style).flexDirection).toBeUndefined();
    mockWindowWidth = 890;
    view.rerender(<HomeScreen />);
    expect(StyleSheet.flatten(view.getByTestId('home-split').props.style).flexDirection).toBe('row');
  });

  it('the unfolded Duo upright (626pt) keeps the one column: beside the tab rail it is the column', () => {
    mockWindowWidth = 626;
    const view = render(<HomeScreen />);
    expect(StyleSheet.flatten(view.getByTestId('home-split').props.style).flexDirection).toBeUndefined();
  });

  it('the unfolded Duo on its side (890pt) leads with the Signal column, Today beside it', () => {
    mockWindowWidth = 890;
    const view = render(<HomeScreen />);
    expect(StyleSheet.flatten(view.getByTestId('home-split').props.style).flexDirection).toBe('row');
    const regular = zoneOrder(view.toJSON());
    // Non-vacuity: the split drew, and the zones are all there.
    expect(view.getByTestId('home-split')).toBeTruthy();
    expect(regular.length).toBeGreaterThan(6);

    // Each column's markers, read off the host Views (a composite repeats its host's testID).
    const column = (id: string) => [
      ...new Set(
        view
          .getByTestId(id)
          .findAll((n: ReactTestInstance) => typeof n.props.testID === 'string' && n.props.testID.startsWith('zone-'))
          .map((n: ReactTestInstance) => (n.props.testID as string).slice(5)),
      ),
    ];
    expect(column('home-column-lead')).toEqual(['cross-pet-safety', 'signal', 'copied-link-offer', 'appointment', 'trial']);
    expect(column('home-column-today')).toEqual(['today-v2', 'coverage-door']);

    // The first column is the first child of the split, so it is read first and sits left.
    const split = view.getByTestId('home-split');
    expect((split.children[0] as { props: { testID?: string } }).props.testID).toBe('home-column-lead');

    // The order a screen reader walks is the phone's.
    mockWindowWidth = 390;
    const phone = zoneOrder(render(<HomeScreen />).toJSON());
    expect(regular).toEqual(phone);
  });
});

