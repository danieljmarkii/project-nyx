// CUL-606 — the R1 named card, rendered.
//
// The lib layer owns the DECISIONS (which sentence, which time-edit shape):
// lib/completionCard.test.ts. The store owns the hand-off and the tone→haptic
// routing: store/momentStore.test.ts. What only a rendered card can answer, and
// what this suite owns:
//   • the sentence actually reaches the screen — the retired takeover's failure
//     was that it KNEW what it had saved and printed "Logged" anyway, so an
//     assertion that the words appear is the regression guard for the whole PR;
//   • the calm tone draws no gold — the visual half of "never celebrate a
//     worrying event", which no store test can see;
//   • Change time is withheld on a bounded window rather than rendered as a
//     control that cannot express the record;
//   • the ground is a DIM that takes no touches — Home stays live for the dwell;
//   • the card names the RECORD's pet, not a since-switched active one.

// CUL-802 — the card now reads the ROUTE (where it is being shown) and the safe
// area (how low it can sit there). Both come from providers this suite renders the
// card bare of, so both are stubbed. `mockPathname` is the knob the offset describe
// turns; every other test leaves it on a tabs route, which is the shipped geometry.
let mockPathname = '/(tabs)';
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
  router: { back: (...a: unknown[]) => mockBack(...a) },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
// CUL-3256: the Undo asks the record for its live videos and links at the tap. Zero by
// default, so every case below reads as a log that carries none; the cases that land one
// set it. The reader itself is `lib/removeLinkCounts.test.ts`'s.
const mockUndoLinkCounts = jest.fn();
jest.mock('../../lib/removeLinkCounts', () => ({
  readUndoLinkCounts: (...a: unknown[]) => mockUndoLinkCounts(...a),
}));
beforeEach(() => { mockUndoLinkCounts.mockReset().mockResolvedValue({ videos: 0, links: 0 }); });
const mockOpenRaised = jest.fn();
jest.mock('./openRaisedRead', () => ({ openRaisedRead: (...a: unknown[]) => mockOpenRaised(...a) }));
jest.mock('../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../lib/db', () => ({
  updateEvent: jest.fn().mockResolvedValue(undefined),
  // Default 'exif' so the provenance-preservation assertions below are meaningful:
  // a stub returning 'manual' would pass whether or not the card preserves it.
  getEventSource: jest.fn().mockResolvedValue('exif'),
}));
jest.mock('../../lib/sync', () => ({
  syncPendingEvents: jest.fn().mockResolvedValue(undefined),
  syncPendingWeightChecks: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
// The Signal's refresh edge (CUL-1948), stubbed so a time edit's regen is assertable and
// arms no real timer. The rest of the module stays real.
const mockRegen = jest.fn();
jest.mock('../../lib/signal', () => ({
  ...jest.requireActual('../../lib/signal'),
  triggerSignalRegenDebounced: (...a: unknown[]) => mockRegen(...a),
}));
jest.mock('../../lib/haptics', () => ({
  commitRoutine: jest.fn(), commitSymptom: jest.fn(), selectChip: jest.fn(),
  destructiveConfirm: jest.fn(),
}));

import { act, fireEvent, render, within } from '@testing-library/react-native';
import { Animated, LayoutAnimation, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { NamedCompletionCard } from './NamedCompletionCard';
import * as actionWhere from '../../constants/actionWhereCopy';
import { useMomentStore } from '../../store/momentStore';
import { usePetStore } from '../../store/petStore';
import { theme } from '../../constants/theme';
import { formatTime } from '../../lib/utils';
import { updateEvent, getEventSource } from '../../lib/db';
import { reverseLoggedEvent } from '../../lib/undoLog';
import { destructiveConfirm } from '../../lib/haptics';
import { Alert } from 'react-native';
import { OPAQUE_HEX, shadowedGrounds } from '../../testUtils/tree';
import { useReducedMotionStore } from '../../store/reducedMotionStore';
import { COMPLETION_MOTION } from '../motion/completionMotion';
import { FOLD_MOTION } from '../motion/foldMotion';
import { REMOVED_DURATION_MS } from '../../store/momentStore';


// jest-expo's default window is 750pt, which is regular width: pinned to a phone, with each
// regular case stating its own (CUL-2267).
// The edge iOS reports for its vertical bar: null wherever its bars lie flat.
const mockBarEdge = jest.fn<'leading' | 'trailing' | null, []>(() => null);
jest.mock('expo-status-bar', () => ({ useVerticalBarEdgeIOS: () => mockBarEdge() }));

let mockWindowWidth = 390;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWindowWidth, height: 844, scale: 3, fontScale: 1 }),
}));


// Minimal structural stand-in for react-test-renderer's ReactTestInstance:
// @types/react-test-renderer is not a dependency here, and three style predicates
// do not justify adding one. findAll's parameter is bivariant, so a narrower
// shape is accepted.
type StyledNode = { props: { style?: unknown; pointerEvents?: string } };

type NamedOver = Partial<Parameters<ReturnType<typeof useMomentStore.getState>['showNamed']>[0]>;

// Local components (B-514): the sentence's day phrase reads LOCAL midnight, so a
// UTC literal would make "today" a statement about the runner's clock.
const OCCURRED = new Date(2026, 5, 7, 17, 33);

function seed(over: NamedOver = {}, activePetId = 'p1') {
  usePetStore.setState({
    pets: [{ id: 'p1', name: 'Biscuit' }, { id: 'p2', name: 'Mochi' }] as never,
    activePet: { id: activePetId, name: activePetId === 'p1' ? 'Biscuit' : 'Mochi' } as never,
  });
  act(() => {
    useMomentStore.getState().showNamed({
      tone: 'calm',
      eventId: 'e1',
      petId: 'p1',
      occurredAt: OCCURRED.toISOString(),
      record: { kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null },
      ...over,
    });
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  // Pin "now" to the fixture's own local day. Fake timers leave the system clock
  // at the real date, which would make the sentence's day phrase ("today") a
  // statement about when the suite happens to run. Local components, not a UTC
  // literal, for the B-514 reason in the OCCURRED comment above.
  jest.setSystemTime(new Date(2026, 5, 7, 18, 0));
  jest.clearAllMocks();
  // Every test starts over a tabs screen — the shipped case — so a describe that
  // moves the card onto a record has to say so explicitly.
  mockPathname = '/(tabs)';
  useMomentStore.getState().hide();
  useMomentStore.setState({ payload: null, removed: false });
  (reverseLoggedEvent as jest.Mock).mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => { useMomentStore.getState().hide(); });
  jest.useRealTimers();
});

describe('NamedCompletionCard — what it says', () => {
  it('renders nothing until a named payload arrives', () => {
    const { toJSON } = render(<NamedCompletionCard />);
    expect(toJSON()).toBeNull();
  });

  it('renders nothing for a meal payload (the cards never cross)', () => {
    const { toJSON } = render(<NamedCompletionCard />);
    act(() => {
      useMomentStore.getState().showMeal({
        eventId: 'm1', petId: 'p1', occurredAt: OCCURRED.toISOString(),
        foodType: 'meal', intakeRating: null,
      });
    });
    expect(toJSON()).toBeNull();
  });

  // THE REGRESSION GUARD FOR THIS PR. The takeover printed "Logged" over a record
  // that named itself.
  it('speaks the record’s sentence, never a bare "Logged"', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    view.getByText(`Vomit · today at ${formatTime(OCCURRED)}`);
    expect(view.queryByText('Logged')).toBeNull();
  });

  it('renders the open-ended window as "found by", not a point', () => {
    const view = render(<NamedCompletionCard />);
    seed({
      record: {
        kind: 'event', typeLabel: 'Vomit', confidence: 'window',
        earliest: null, latest: OCCURRED.toISOString(),
      },
    });
    view.getByText(`Vomit · found by ${formatTime(OCCURRED)}`);
  });

  it('names the weight value the owner just typed', () => {
    const view = render(<NamedCompletionCard />);
    seed({ record: { kind: 'weight', weightKg: 5.62 } });
    view.getByText('Weight · 12.4 lb');
  });

  it('says where the record went, naming the pet', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    view.getByText('Saved to Biscuit’s record');
  });

  // The multi-pet queue-then-switch guard: the write landed on p1, so the card
  // must say Biscuit even though Mochi is now the active pet. A clinical
  // confirmation naming the wrong animal is worse than one naming none.
  it('names the RECORD’s pet, not a since-switched active pet', () => {
    const view = render(<NamedCompletionCard />);
    seed({}, 'p2');
    view.getByText('Saved to Biscuit’s record');
    expect(view.queryByText('Saved to Mochi’s record')).toBeNull();
  });

  // `pets` holds only non-archived pets, so archiving the record's pet makes the
  // lookup miss. It must fall to the anonymous form — the `?? activePet?.name` rung
  // this card carried would have named Mochi here, and that rung had no correct
  // case: every store mutator keeps activePet inside `pets`, so it could only fire
  // when the record's pet was NOT the active pet (CUL-659; the meal and dose cards
  // pin the same case).
  it('falls to the anonymous form when the record’s pet is gone, never to the active one', () => {
    const view = render(<NamedCompletionCard />);
    seed({}, 'p2');
    act(() => {
      usePetStore.setState({ pets: [{ id: 'p2', name: 'Mochi' }] as never });
    });
    view.getByText('Saved to your pet’s record');
    expect(view.queryByText('Saved to Mochi’s record')).toBeNull();
  });
});

describe('NamedCompletionCard — tone', () => {
  // The halo is drawn inside the mark (CUL-1691); a calm beat renders no halo node.
  function haloOf(view: ReturnType<typeof render>) {
    return within(view.getByTestId('named-card-check')).queryByTestId('completion-mark-halo');
  }

  // The visual half of the rule the haptic layer enforces with its soft tap: we
  // acknowledge a 2am vomit, we never congratulate it.
  it('a CALM commit draws no gold halo', () => {
    const view = render(<NamedCompletionCard />);
    seed({ tone: 'calm' });
    expect(haloOf(view)).toBeNull();
  });

  it('a CELEBRATE commit draws the warm-gold halo', () => {
    const view = render(<NamedCompletionCard />);
    seed({ tone: 'celebrate' });
    expect(haloOf(view)).not.toBeNull();
  });

  // A weight check is neutral clinical data — never a celebration of the number.
  it('a weight check carries no gold', () => {
    const view = render(<NamedCompletionCard />);
    seed({ tone: 'calm', record: { kind: 'weight', weightKg: 5.62 } });
    expect(haloOf(view)).toBeNull();
  });
});

// ── CUL-802: THE CARD READS THE ROUTE ───────────────────────────────────────
//
// The card can now be shown over the incident record, which has no tab bar and no
// FAB. The 80pt of clearance that keeps it off the tab bar would leave it floating
// in the middle of nothing there, so the offset asks where it is.
//
// The offset is asserted off the RENDERED style rather than by restating the
// tokens (CUL-612's lesson): a test that recomputed TAB_BAR_HEIGHT + 64 would pass
// against a component that had stopped applying it at all.
describe('NamedCompletionCard — where it sits (CUL-802)', () => {
  /** The animated wrapper's flattened style — the node that owns `bottom`. The
   *  scrim is absolutely positioned too and its absoluteFill sets bottom:0, so the
   *  inset gutter (which only the card wrapper has) is what tells them apart. */
  function wrapperStyle(view: ReturnType<typeof render>) {
    const nodes = view.UNSAFE_root.findAll((n: StyledNode) => {
      const st = StyleSheet.flatten(n.props?.style as StyleProp<ViewStyle>) as
        { position?: string; bottom?: number; left?: number } | undefined;
      return st?.position === 'absolute'
        && typeof st?.bottom === 'number'
        && st?.left === theme.space2;
    });
    // Animated.View surfaces the same style at more than one level of the tree
    // (the file's existing scrim predicate takes [0] for the same reason); assert
    // they agree so this never silently reads a different node's geometry.
    const bottoms = nodes.map(
      (n: StyledNode) => (StyleSheet.flatten(n.props.style as StyleProp<ViewStyle>) as { bottom: number }).bottom,
    );
    expect(new Set(bottoms).size).toBe(1);
    return StyleSheet.flatten(nodes[0].props.style) as { bottom: number };
  }

  it('clears the tab bar and the FAB on a tabs screen — the shipped berth', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    // 80 (iOS tab bar) + 64 (FAB clearance). Stated as the literal it has always
    // been so a silent change to either constant is visible in the diff.
    expect(wrapperStyle(view).bottom).toBe(80 + 64);
  });

  it('sits at the safe-area inset over the record, where there is no tab bar', () => {
    mockPathname = '/event/e1';
    const view = render(<NamedCompletionCard />);
    seed();
    // 34 (the stubbed home indicator) + the standard gutter every other
    // bottom-anchored surface uses. Neither half of the tabs offset survives:
    // there is no tab bar and no FAB to clear.
    expect(wrapperStyle(view).bottom).toBe(34 + theme.space2);
  });

  // Fail toward the SHIPPED geometry: /event/ is the only non-tabs destination a
  // log path can reach, and anything else — a route added later, a modal — keeps
  // the tab-bar offset rather than inheriting the record's.
  it('keeps the tabs berth on any other route', () => {
    mockPathname = '/day-summary';
    const view = render(<NamedCompletionCard />);
    seed();
    expect(wrapperStyle(view).bottom).toBe(80 + 64);
  });

  // CUL-2267, CUL-2703 — where the bar is a rail in the system strip there is no bottom bar
  // and the + stands in the rail: the card sits at the bottom inset, held to the column,
  // which is already clear of the rail on a tab and a pushed screen alike.
  it('the unfolded Duo on its side: at the bottom inset, in the column, never over the rail', () => {
    mockWindowWidth = 951;
    mockBarEdge.mockReturnValue('trailing');
    mockPathname = '/history';
    try {
      const view = render(<NamedCompletionCard />);
      seed();
      const node = view.UNSAFE_root.findAll((n: StyledNode) => {
        const st = StyleSheet.flatten(n.props?.style as StyleProp<ViewStyle>) as { zIndex?: number; position?: string } | undefined;
        return st?.position === 'absolute' && st?.zIndex === 50;
      })[0];
      const st = StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>) as { bottom: number; left: number; right: number };
      // No safe-area provider here, so the bottom inset reads 0.
      expect(st.bottom).toBe(theme.space2);
      expect(st.left).toBe(theme.space2);
      expect(st.right).toBe(theme.space2);
    } finally {
      mockWindowWidth = 390;
      mockBarEdge.mockReturnValue(null);
    }
  });

  // D2 = A: unfolded and upright the bar is along the bottom, so the berth that clears it
  // stands, as on a phone.
  it('the unfolded Duo upright keeps the tabs berth: the bottom bar is there', () => {
    mockWindowWidth = 669;
    try {
      const view = render(<NamedCompletionCard />);
      seed();
      expect(wrapperStyle(view).bottom).toBe(80 + 64);
    } finally {
      mockWindowWidth = 390;
    }
  });
});

// ── CUL-802 / G5: A SCREEN NEVER SHOWS A ROW THAT IS NO LONGER IN THE RECORD ──
//
// Over the incident record the card is sitting on top of the very event it just
// soft-deleted: the hero photo, the read, the observations below it all describe
// something the owner has removed. So the record dismisses and the removal line
// lands on Home, where it lands from every other log path.
describe('NamedCompletionCard — Undo over the record (CUL-802)', () => {
  it('dismisses the record once the reversal lands', async () => {
    mockPathname = '/event/e1';
    const view = render(<NamedCompletionCard />);
    seed();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    // Counted, not matched: a second dismiss would pop past Home (CUL-170).
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(view.getByText('Removed')).toBeTruthy();
  });

  it('stays put when the reversal FAILED — the row is still there to look at', async () => {
    mockPathname = '/event/e1';
    (reverseLoggedEvent as jest.Mock).mockRejectedValue(new Error('nope'));
    const view = render(<NamedCompletionCard />);
    seed();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(mockBack).not.toHaveBeenCalled();
  });

  // The reversal is AWAITED, so the owner can leave the record while it is in
  // flight (Back is never blocked — the spec's own rule for the pending read). A
  // dismissal decided from the render closure would then pop a screen they had
  // already left, taking them off Home. Proved by mutation: reading `overRecord`
  // instead of the ref reds exactly this test.
  it('does not dismiss if the owner already left the record mid-reversal', async () => {
    mockPathname = '/event/e1';
    let release: () => void = () => {};
    (reverseLoggedEvent as jest.Mock).mockReturnValue(new Promise<void>((r) => { release = r; }));
    const view = render(<NamedCompletionCard />);
    seed();
    act(() => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });

    // The owner taps Back themselves while the soft delete is still writing.
    mockPathname = '/(tabs)';
    view.rerender(<NamedCompletionCard />);
    await act(async () => { release(); });

    expect(mockBack).not.toHaveBeenCalled();
  });

  // QA (1.2.0). The card outlives navigation: log A, open record B while A's card
  // dwells, tap Undo. A is removed, and B is still in the record, so B is not this
  // card's to dismiss. The dismissal used to key on "some record is open" and popped B.
  it('does not dismiss a DIFFERENT record that happens to be open', async () => {
    mockPathname = '/event/e2';
    const view = render(<NamedCompletionCard />);
    seed();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(view.getByText('Removed')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('never navigates from a tabs screen — there is nothing to dismiss', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(mockBack).not.toHaveBeenCalled();
    expect(view.getByText('Removed')).toBeTruthy();
  });
});

describe('NamedCompletionCard — the ground', () => {
  // The trade that buys the 5s dwell: the dim is decoration, so ignoring the card
  // costs the owner nothing. A blocking 5s scrim would be worse than the 1.4s
  // flash it replaced.
  it('dims with a scrim that never takes a touch', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    const scrims = view.UNSAFE_root.findAll((n: StyledNode) => {
      const s = StyleSheet.flatten(n.props?.style as StyleProp<ViewStyle>) as { backgroundColor?: string } | undefined;
      return s?.backgroundColor === theme.colorScrim;
    });
    expect(scrims.length).toBeGreaterThan(0);
    expect(scrims[0].props.pointerEvents).toBe('none');
  });

  // D1 (CUL-1691): a daylight bottom card over a dimmed Home, never a full-screen
  // white takeover. The takeover's defining failure was a solid-white full screen in
  // a dark bedroom; the white now lives only on the card, and the card is OPAQUE
  // under its shadow (spec §1, the #1125 grain). Keyed on shadowColor, never
  // elevation: the wrapper carries elevation for Android stacking and has no ground,
  // and the scrim is translucent by design, so "every backgroundColor is opaque"
  // would be the wrong rule.
  it('paints white only on the shadowed card, opaque, never a full-screen takeover', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    const flat = (n: StyledNode) =>
      StyleSheet.flatten(n.props?.style as StyleProp<ViewStyle>) as
        | { backgroundColor?: string; shadowColor?: string; position?: string; top?: number; bottom?: number }
        | undefined;
    const grounds = shadowedGrounds(view.UNSAFE_root);
    expect(grounds.length).toBeGreaterThan(0);
    for (const g of grounds) expect(g).toMatch(OPAQUE_HEX);
    const white = view.UNSAFE_root.findAll((n: StyledNode) => flat(n)?.backgroundColor === theme.colorSurface);
    expect(white.length).toBeGreaterThan(0);
    for (const n of white) {
      expect(flat(n)?.shadowColor).toBeDefined();
      // Never an absoluteFill: the white is a card, not a screen.
      expect(flat(n)?.position).not.toBe('absolute');
    }
  });
});

describe('NamedCompletionCard — Change time', () => {
  // The weight card names the VALUE and no time, so a picker would edit a field
  // the owner can see neither before nor after — and a back-date desyncs the
  // pets.weight_kg snapshot. The takeover offered no time edit at all, so this
  // withholds nothing anyone had.
  it('withholds Change time on a weight check', () => {
    const view = render(<NamedCompletionCard />);
    seed({ record: { kind: 'weight', weightKg: 5.62 } });
    expect(view.queryByLabelText('Change time of this log')).toBeNull();
  });

  it('offers Change time on a witnessed record', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    view.getByLabelText('Change time of this log');
  });

  // Withheld, not broken: one datetime control cannot express two bounds, and
  // every single-value reading would discard or invent an edge.
  it('withholds Change time on a BOUNDED window', () => {
    const view = render(<NamedCompletionCard />);
    seed({
      record: {
        kind: 'event', typeLabel: 'Loose stool', confidence: 'window',
        earliest: new Date(2026, 5, 7, 14, 0).toISOString(),
        latest: OCCURRED.toISOString(),
      },
    });
    expect(view.queryByLabelText('Change time of this log')).toBeNull();
  });

  it('offers Change time on an open-ended window', () => {
    const view = render(<NamedCompletionCard />);
    seed({
      record: {
        kind: 'event', typeLabel: 'Vomit', confidence: 'window',
        earliest: null, latest: OCCURRED.toISOString(),
      },
    });
    view.getByLabelText('Change time of this log');
  });

  // THE ADVERSARIAL-REVIEWER'S COUNTEREXAMPLE, at the surface the owner touches.
  // On a "found by" record the value written is the DISCOVERY bound, so a sheet
  // asking "When did this happen?" invites an answer about occurrence and stores
  // it as discovery — destroying the found-at time, narrowing the window, and
  // moving occurred_at earlier toward the preceding meal. The confidence class
  // never changes, which is why every class-based guard missed it.
  it('asks about DISCOVERY, not occurrence, on a found-by record', () => {
    const view = render(<NamedCompletionCard />);
    seed({
      record: {
        kind: 'event', typeLabel: 'Vomit', confidence: 'window',
        earliest: null, latest: OCCURRED.toISOString(),
      },
    });
    fireEvent.press(view.getByLabelText('Change time of this log'));
    view.getByText('When did you find it?');
    expect(view.queryByText('When did this happen?')).toBeNull();
  });

  it('asks about occurrence on a witnessed record', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    view.getByText('When did this happen?');
  });

  // A peek-and-save (Save is live with nothing scrubbed) must not restate the
  // provenance of a symptom logged from a photo — the card's own rule against
  // restating fields it was not told about, applied to occurred_at_source.
  it('preserves EXIF provenance when the time did not change', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(getEventSource).toHaveBeenCalledWith('e1');
    expect((updateEvent as jest.Mock).mock.calls[0][1].occurred_at_source).toBe('exif');
  });

  // The over-claim guard, end to end through the component: a witnessed row's
  // time edit must reach updateEvent with NO confidence key, so the three B-010
  // columns keep exactly what is stored (B-448).
  it('a witnessed time edit writes no confidence at all', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    const fields = (updateEvent as jest.Mock).mock.calls[0][1];
    expect(fields).not.toHaveProperty('confidence');
    expect(fields.occurred_at).toBe(OCCURRED.toISOString());
  });

  // The other half of the provenance rule: an actual correction DOES claim
  // 'manual', so preserving 'exif' above is a peek rule, not a refusal to update.
  it('stamps manual once the time actually moves', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    const moved = new Date(2026, 5, 7, 16, 5);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, moved);
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    const fields = (updateEvent as jest.Mock).mock.calls[0][1];
    expect(fields.occurred_at).toBe(moved.toISOString());
    expect(fields.occurred_at_source).toBe('manual');
  });

  // CUL-1947 — this card's time edit schedules no Signal regen, and Home stays focused
  // under it, so the moved vomit re-reads Home's gap warning through the local record
  // tick alone. A peek-and-save moved no gap and owes no re-read.
  it('a moved time bumps the record tick, after the write; a peek-and-save does not', async () => {
    const { useSyncStore } = require('../../store/syncStore');
    useSyncStore.setState({ recordTick: 0 });
    let tickAtWrite = -1;
    (updateEvent as jest.Mock).mockImplementationOnce(async () => {
      tickAtWrite = useSyncStore.getState().recordTick;
    });
    const peek = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(peek.getByLabelText('Change time of this log'));
    await act(async () => { fireEvent.press(peek.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(1);
    expect(useSyncStore.getState().recordTick).toBe(0);
    peek.unmount();

    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    const moved = new Date(2026, 5, 7, 16, 5);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, moved);
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect((updateEvent as jest.Mock).mock.calls[1][1].occurred_at).toBe(moved.toISOString());
    expect(tickAtWrite).toBe(0);
    expect(useSyncStore.getState().recordTick).toBe(1);
  });

  // CUL-3653: a vomiting warning kept in memory follows the moved time.
  it('a moved time moves the vomit in a kept warning', async () => {
    const memory = require('../../lib/gapWarningMemory') as typeof import('../../lib/gapWarningMemory');
    const view = render(<NamedCompletionCard />);
    seed();
    const id = 'e1';
    memory.keepGapAnswer('p', { vomits: [{ id, ms: 1, confidence: null }], logs: [{ id, ms: 1 }] }, memory.beginGapRead());
    fireEvent.press(view.getByLabelText('Change time of this log'));
    const moved = new Date(2026, 5, 7, 16, 5);
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, moved);
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    const ms = Date.parse((updateEvent as jest.Mock).mock.calls[0][1].occurred_at);
    expect(memory.keptGapAnswer('p')?.rows).toEqual({ vomits: [{ id, ms, confidence: null }], logs: [{ id, ms }] });
    memory.clearGapWarnings();
  });

  // Adversarial pass 2: the write can land and its floor marker then throw. The re-read
  // still runs, so a moved vomit never waits for the next focus behind the error.
  it('a moved time whose save throws still bumps the record tick', async () => {
    const { useSyncStore } = require('../../store/syncStore');
    useSyncStore.setState({ recordTick: 0 });
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
    (updateEvent as jest.Mock).mockRejectedValueOnce(new Error('marker insert failed'));
    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 16, 5));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(alert).toHaveBeenCalled();
    expect(useSyncStore.getState().recordTick).toBe(1);
    err.mockRestore();
    alert.mockRestore();
  });

  // CUL-1948 — the server half of a moved time. The edit screen rebuilds the Signal when the
  // instant moved (app/edit-event.tsx, `engineInputMoved`); this card did not, so every
  // server-built finding kept counting the record at its old time. The regen is for the
  // RECORD's pet (the active pet here is another one), only after the write has landed,
  // and never for a peek-and-save, which would spend a daily cap unit on nothing (CUL-1087).
  it('a moved time schedules the Signal regen for the record\'s pet after the write lands; a peek-and-save schedules none', async () => {
    const peek = render(<NamedCompletionCard />);
    seed({}, 'p2');
    fireEvent.press(peek.getByLabelText('Change time of this log'));
    await act(async () => { fireEvent.press(peek.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(1);
    expect(mockRegen).not.toHaveBeenCalled();
    peek.unmount();

    let writeLanded = false;
    let landedAtRegen: boolean | null = null;
    (updateEvent as jest.Mock).mockImplementationOnce(async () => { writeLanded = true; });
    (mockRegen as jest.Mock).mockImplementationOnce(() => { landedAtRegen = writeLanded; });
    const view = render(<NamedCompletionCard />);
    seed({}, 'p2');
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(updateEvent).toHaveBeenCalledTimes(2);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('p1');
    expect(landedAtRegen).toBe(true);
  });

  // A write that lands and then throws (anything after it in the try) has still moved the
  // record, so the regen still goes; a write that never landed asks for nothing.
  it('a moved time whose save lands then throws still schedules the regen; one that never lands does not', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { syncPendingEvents } = require('../../lib/sync');
    (syncPendingEvents as jest.Mock).mockImplementationOnce(() => { throw new Error('push refused'); });
    const view = render(<NamedCompletionCard />);
    seed({}, 'p2');
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('p1');
    view.unmount();

    (updateEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    const failed = render(<NamedCompletionCard />);
    seed({}, 'p2');
    fireEvent.press(failed.getByLabelText('Change time of this log'));
    await act(async () => {
      fireEvent(failed.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 45));
    });
    await act(async () => { fireEvent.press(failed.getByText('Save')); });
    expect(alert).toHaveBeenCalledTimes(2);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    err.mockRestore();
    alert.mockRestore();
  });

  // The floor wrapper can throw after the write ran (the marker or the COMMIT failing). Since
  // CUL-2955 the write is rolled back with it, but the card cannot tell, so the regen still
  // goes (an extra one errs loud), which holds only while `landed` is set INSIDE the
  // wrapper's closure (adversarial review, CUL-1948: set after the wrapper, it survived).
  it('a moved time whose floor marker throws after the write still schedules the regen', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const floor = jest.spyOn(require('../../lib/incidentFloorQueue'), 'writeOwingFloorCheck')
      .mockImplementationOnce(async (...a: unknown[]) => {
        await (a[1] as () => Promise<unknown>)();
        throw new Error('marker insert failed');
      });
    const view = render(<NamedCompletionCard />);
    seed({}, 'p2');
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => {
      fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 5, 7, 9, 30));
    });
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    expect(floor).toHaveBeenCalledTimes(1);
    expect(updateEvent).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledTimes(1);
    expect(mockRegen).toHaveBeenCalledWith('p1');
    floor.mockRestore();
    err.mockRestore();
    alert.mockRestore();
  });

  // The /log flow writes an owner-typed note on both of this card's paths, and
  // updateEvent used to write `notes` unconditionally — so a Change time tap
  // would have silently deleted what the owner typed thirty seconds earlier.
  // The edit must name the time and nothing else.
  it('a time edit never restates notes or severity', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    const fields = (updateEvent as jest.Mock).mock.calls[0][1];
    expect(fields).not.toHaveProperty('notes');
    expect(fields).not.toHaveProperty('severity');
  });

  // ...and a "found by" edit DOES restate the window, moving the discovery bound
  // with the point so the row cannot end up self-contradictory.
  it('a found-by time edit moves the window with the point', async () => {
    const view = render(<NamedCompletionCard />);
    seed({
      record: {
        kind: 'event', typeLabel: 'Vomit', confidence: 'window',
        earliest: null, latest: OCCURRED.toISOString(),
      },
    });
    fireEvent.press(view.getByLabelText('Change time of this log'));
    await act(async () => { fireEvent.press(view.getByText('Save')); });
    const fields = (updateEvent as jest.Mock).mock.calls[0][1];
    expect(fields.confidence).toEqual({
      value: 'window', earliest: null, latest: fields.occurred_at,
    });
  });
});


// ── Undo (CUL-612 · §5) ──────────────────────────────────────────────────────
//
// momentStore.test.ts owns the reversal's mechanics. What only a rendered card
// can answer, and what this block owns: that the control is REACHABLE on every
// record, that the removal line replaces the card rather than sitting beside a
// live control, and that a failure never shows a reversal that did not happen.
describe('NamedCompletionCard — Undo', () => {
  async function pressUndo(view: ReturnType<typeof render>) {
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
  }

  it('removes the just-written event and swaps the card to its removal line', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    await pressUndo(view);
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    view.getByText('Removed');
    view.getByText('Taken out of Biscuit’s record');
  });

  // The important half of the layout rule. Change time is WITHHELD on a weight and
  // on a two-sided window (one datetime control cannot express two bounds), and
  // those are precisely the records with no other in-place way back. An affordance
  // that disappears on the records that need it most is not a safety net.
  it('renders on a weight check, where Change time deliberately does not', () => {
    const view = render(<NamedCompletionCard />);
    seed({ record: { kind: 'weight', weightKg: 5.6 } });
    view.getByLabelText('Undo — remove this log');
    expect(view.queryByLabelText('Change time of this log')).toBeNull();
  });

  it('renders on a two-sided window, where Change time deliberately does not', () => {
    const view = render(<NamedCompletionCard />);
    seed({
      record: {
        kind: 'event', typeLabel: 'Loose stool', confidence: 'window',
        earliest: new Date(2026, 5, 7, 14, 0).toISOString(),
        latest: OCCURRED.toISOString(),
      },
    });
    view.getByLabelText('Undo — remove this log');
    expect(view.queryByLabelText('Change time of this log')).toBeNull();
  });

  it('the removal line REPLACES the card — no mark, no controls left over', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    await pressUndo(view);
    // A "Change time" beside the word "Removed" would offer to edit a row that is
    // no longer in the record; an Undo would offer to remove it twice.
    expect(view.queryByLabelText('Change time of this log')).toBeNull();
    expect(view.queryByLabelText('Undo — remove this log')).toBeNull();
    // And the sentence is gone with them — the card is now about the reversal.
    expect(view.queryByText(`Vomit · today at ${formatTime(OCCURRED)}`)).toBeNull();
    expect(view.queryByText('Saved to Biscuit’s record')).toBeNull();
  });

  it('names the RECORD’s pet, not a since-switched active one', async () => {
    const view = render(<NamedCompletionCard />);
    seed({}, 'p2'); // logged for Biscuit (p1) while Mochi (p2) is active
    await pressUndo(view);
    view.getByText('Taken out of Biscuit’s record');
  });

  it('announces the reversal politely — its only confirmation for a screen reader', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    await pressUndo(view);
    const node = view.getByLabelText('Removed. Taken out of Biscuit’s record');
    expect(node.props.accessibilityLiveRegion).toBe('polite');
  });

  it('on a FAILED write, keeps the card intact and says so', async () => {
    // The one unrecoverable lie this surface could tell: the word "Removed" over a
    // row that is still in the record.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (reverseLoggedEvent as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    const view = render(<NamedCompletionCard />);
    seed();
    await pressUndo(view);
    expect(view.queryByText('Removed')).toBeNull();
    view.getByText(`Vomit · today at ${formatTime(OCCURRED)}`);
    // And the message names the other way in — the row is still there to remove.
    expect(alert.mock.calls[0][0]).toBe('Could not remove that log');
    expect(alert.mock.calls[0][1]).toContain('History');
    alert.mockRestore();
  });

  it('stays SILENT on a no-op tap — an error for a tap that did nothing wrong teaches distrust', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed();
    await pressUndo(view);
    // Second press lands on the removal line, where the control is already gone —
    // drive the store directly to prove the 'ignored' path never alerts.
    await act(async () => { await useMomentStore.getState().undo('e1'); });
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
  });
});


// The touch-target rule (CUL-612). On every record but one, Undo has no confirming
// dialog — the tap IS the destructive confirm — so a mistouch aimed at Change time
// must not be able to resolve to it. (CUL-645 later gated the one record that
// carries a photo; the geometry still has to hold, because the other records did
// not gain a dialog and a mistouch on them is still immediate.) Found by code review: symmetric hitSlop wide enough to be
// comfortable reached across the 8pt gap from both sides, and the winner was
// z-order. Asserted structurally rather than left to a device pass, because an
// overlap is invisible in a screenshot.
describe('NamedCompletionCard — the action pair cannot overlap', () => {
  it('each control yields the edge that faces its neighbour', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    const undo = view.getByLabelText('Undo — remove this log').props.hitSlop;
    const change = view.getByLabelText('Change time of this log').props.hitSlop;
    // Half the 8pt gap each: they meet at the midpoint and never cross.
    expect(undo.right + change.left).toBeLessThanOrEqual(theme.space1);
    // …while keeping the outward and vertical reach that carries the 44pt floor
    // alongside minHeight.
    expect(undo.left).toBeGreaterThanOrEqual(12);
    expect(change.right).toBeGreaterThanOrEqual(12);
    expect(undo.top).toBeGreaterThanOrEqual(12);
    expect(change.bottom).toBeGreaterThanOrEqual(12);
  });
});


// ── The attachment gate (CUL-645) ────────────────────────────────────────────
//
// Undo stays one tap for everything the owner can simply log again. A record
// carrying a PHOTO is the exception: the event is re-loggable from what the owner
// still knows, the photo is not, and no surface in the app exposes a soft-deleted
// event. So the gate is scoped to exactly that record, and this block owns the
// four things that make it a safety net rather than ceremony — it fires only on an
// attachment, it SAYS what is being lost, the haptic waits for the confirm, and the
// card survives long enough for the confirm to land.
describe('NamedCompletionCard — Undo asks first when a photo rides along', () => {
  function tapUndo(view: ReturnType<typeof render>) {
    return act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
  }
  // The dialog's buttons, as presented. Driving these rather than a synthetic press
  // is the only way to assert WHICH branch does what.
  function buttonsFrom(alert: jest.SpyInstance) {
    return (alert.mock.calls[0][2] ?? []) as { text?: string; onPress?: () => void }[];
  }
  function press(alert: jest.SpyInstance, label: string) {
    const btn = buttonsFrom(alert).find((b) => b.text === label);
    if (!btn) throw new Error(`no "${label}" button in the dialog`);
    return act(async () => { btn.onPress?.(); });
  }

  it('does not remove anything on the tap alone — the tap opens the question', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    // And the card is untouched underneath: no premature removal line.
    expect(view.queryByText('Removed')).toBeNull();
    view.getByText(`Vomit · today at ${formatTime(OCCURRED)}`);
    alert.mockRestore();
  });

  // The reason this gate is not the generic "Are you sure?" the other destructive
  // actions use. After CUL-612's asymmetric hitSlop the mistouch is closed; what is
  // left is an owner reversing a mis-logged event with no idea the photo goes too.
  // The body carrying that fact IS the feature — an extra tap alone would be pure
  // friction, and this assertion is what stops it decaying into one.
  it('names the photo, so the dialog delivers the one fact the owner lacks', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    expect(alert.mock.calls[0][0]).toBe('Remove this vomit?');
    expect(alert.mock.calls[0][1]).toContain('photo');
    alert.mockRestore();
  });

  it('removes it once the owner confirms', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    await press(alert, 'Remove');
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    view.getByText('Removed');
    alert.mockRestore();
  });

  it('leaves the log in the record on "Keep it"', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    await press(alert, 'Keep it');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    expect(view.queryByText('Removed')).toBeNull();
    view.getByText(`Vomit · today at ${formatTime(OCCURRED)}`);
    alert.mockRestore();
  });

  // The 95% path is untouched — this is what keeps the gate from being option D.
  it('still removes on ONE tap when the record carries no photo', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    expect(alert).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    view.getByText('Removed');
    alert.mockRestore();
  });

  // §5.6 puts the rigid tap on the destructive CONFIRM. On the ungated path the tap
  // is the confirm, so it fires there; here a live "Keep it" is on screen, and a
  // haptic beside it would say something was destroyed while the owner can still
  // back out — the same reason History and the detail screen withhold theirs until
  // the alert's confirm.
  it('holds the rigid haptic until the confirm, not the tap that opens the dialog', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    expect(destructiveConfirm).not.toHaveBeenCalled();
    await press(alert, 'Remove');
    expect(destructiveConfirm).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });

  // THE TRAP THIS GATE WOULD OTHERWISE CREATE. This card never wired the dwell
  // pause (only the chip-bearing meal and dose cards did), so its 5s runs from the
  // REVEAL and the Undo tap does not reset it. Without an explicit hold, an owner
  // who taps at 4.5s and reads the dialog for a second confirms against a card that
  // has already dismissed — undo() refuses on `!visible` and the log silently
  // survives a removal the owner authorised. A gate that loses the removal is worse
  // than no gate.
  it('holds the card open while the dialog is up, so a slow confirm still lands', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    // Well past the 5s dwell the card was revealed with.
    await act(async () => { jest.advanceTimersByTime(12000); });
    await press(alert, 'Remove');
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    view.getByText('Removed');
    alert.mockRestore();
  });

  // And if it ever does time out anyway (the pause carries a ~20s ceiling by
  // design), the owner is told. 'ignored' is deliberately silent on a bare tap —
  // a second tap did nothing wrong — but after an explicit confirm, silence is the
  // one thing UndoResult's contract says must never read as "removed".
  it('speaks up if the confirm arrives after the card is gone', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    await tapUndo(view);
    // Force the timeout the ceiling would eventually produce.
    act(() => { useMomentStore.getState().hide(); });
    await press(alert, 'Remove');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    expect(alert.mock.calls[1][0]).toBe('That log is still saved');
    expect(alert.mock.calls[1][1]).toContain('History');
    alert.mockRestore();
  });
});

// ── The NOTE gate (CUL-869 / N-3) ────────────────────────────────────────────
//
// The photo's sibling, and it exists for the identical reason: Undo is one tap
// because the tap IS the confirm, and that holds for everything this card can remove
// EXCEPT something the owner cannot make again. A look's note is the second such
// thing — her own sentence about what she saw, written in a moment she will not
// reconstruct, and no surface in the app shows a removed one.
//
// Nothing SETS `hasNote` yet: the Home card that writes a look is CUL-871's, and
// `guards/completionCard.test.ts` pins `insertLook` at exactly zero call sites until
// it lands. The gate is built and proven here anyway, because the alternative is a
// field arriving with its first caller and its behaviour never being checked at all.
describe('Undo — the note gate (CUL-869)', () => {
  function buttonsFrom(alert: jest.SpyInstance) {
    return (alert.mock.calls[0][2] ?? []) as { text: string; onPress?: () => void }[];
  }
  async function tapUndo(view: ReturnType<typeof render>) {
    await act(async () => { fireEvent.press(view.getByText('Undo')); });
  }
  async function press(alert: jest.SpyInstance, label: string) {
    const btn = buttonsFrom(alert).find((b) => b.text === label);
    if (!btn) throw new Error(`no "${label}" button in the dialog`);
    return act(async () => { btn.onPress?.(); });
  }

  it('a note-less record is still ONE TAP — the gate never widens to everything', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    expect(alert).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    alert.mockRestore();
  });

  it('a note-bearing record confirms, and the body NAMES the note', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasNote: true });
    await tapUndo(view);
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][0]).toBe('Remove this vomit?');
    expect(alert.mock.calls[0][1]).toBe('The note you wrote goes with it.');
    alert.mockRestore();
  });

  it('removes it once the owner confirms', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasNote: true });
    await tapUndo(view);
    await press(alert, 'Remove');
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    alert.mockRestore();
  });

  it('a record carrying BOTH names both, in one sentence', async () => {
    // No shipped path produces this today (a look has no photo affordance), which is
    // exactly why it is pinned: a body that silently dropped one of two facts is the
    // defect this gate exists to prevent, and it would ship unnoticed.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true, hasNote: true });
    await tapUndo(view);
    expect(alert.mock.calls[0][1])
      .toBe('The photo you attached and the note you wrote go with it.');
    alert.mockRestore();
  });
});

// ── CUL-1275 — the card SPEAKS on iOS ─────────────────────────────────────────
//
// The summary node carried `accessibilityLiveRegion="polite"`, which is Android-only:
// on an iPhone every save and every Undo was confirmed in silence. The fix is the iOS
// half (`useLiveRegionAnnouncement`), so these cases pin what it is handed — the SAME
// string as the node's label — and that it stays off Android, where the live region
// already speaks and a second channel would double-speak.
// CUL-3256: a link can land on the log while this card and its Undo are up. Log it now
// writes the held link after the log's own confirm (`app/log.tsx` → `lib/logItNow.ts`);
// Share to Culprit lands a shared link on the confirmed log. So the card asks the record at
// the Undo tap, as both Removes do, and names what it finds with Remove's words (CUL-3244).
describe('NamedCompletionCard — a video or link on the log, read at the Undo tap (CUL-3256)', () => {
  async function tapUndo(view: ReturnType<typeof render>) {
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
  }
  function buttons(alert: jest.SpyInstance) {
    return alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
  }

  // CUL-3264 (PM ruling (b), 2026-12-21): a link is recreatable, so a link alone keeps the
  // one-tap Undo and the Removed line names it instead of a confirm asking first.
  it('Log it now: a lone link that lands after the card is up goes on the one tap, and the Removed line names it', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed();
    expect(mockUndoLinkCounts).not.toHaveBeenCalled();
    // Log it now's write lands on this log while the card is on screen.
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 1 });
    await tapUndo(view);
    expect(mockUndoLinkCounts).toHaveBeenCalledWith('e1');
    expect(alert).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    view.getByText('Removed');
    view.getByText('Taken out of Biscuit’s record. Its link went with it.');
    alert.mockRestore();
  });

  it('several links go on the one tap too, counted on the Removed line', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 2 });
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    expect(alert).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    view.getByText('Taken out of Biscuit’s record. Its 2 links went with it.');
    alert.mockRestore();
  });

  it('a phone clip still asks first, in today’s words, alone or beside a link', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockUndoLinkCounts.mockResolvedValue({ videos: 1, links: 0 });
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    expect(alert.mock.calls[0][0]).toBe('Remove this vomit?');
    expect(alert.mock.calls[0][1]).toBe('Its video goes with it.');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    view.unmount();
    alert.mockClear();
    mockUndoLinkCounts.mockResolvedValue({ videos: 1, links: 1 });
    const again = render(<NamedCompletionCard />);
    seed({ eventId: 'e2' });
    await tapUndo(again);
    expect(alert.mock.calls[0][1]).toBe('Its 2 videos and links go with it.');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    await act(async () => { buttons(alert).find((b) => b.text === 'Remove')?.onPress?.(); });
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e2', { purgePhotos: true });
    // The confirm already said what goes: the Removed line reads as it always has.
    again.getByText('Taken out of Biscuit’s record');
    alert.mockRestore();
  });

  it('Share to Culprit: a link on the confirmed log is named beside its photo and note', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 1 });
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true, hasNote: true });
    await tapUndo(view);
    expect(alert.mock.calls[0][1]).toBe('The photo you attached, the note you wrote and its link go with it.');
    alert.mockRestore();
  });

  it('a log with none still removes on the one tap, after asking', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    expect(mockUndoLinkCounts).toHaveBeenCalledWith('e1');
    expect(alert).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    view.getByText('Taken out of Biscuit’s record');
    alert.mockRestore();
  });

  it('a count that could not be read asks, hedged, rather than removing in one tap', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockUndoLinkCounts.mockResolvedValue(null);
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    expect(alert.mock.calls[0][1]).toBe('Any videos or links on it go with it.');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('a card replaced during the read asks nothing and removes nothing', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let answer: (v: { videos: number; links: number }) => void = () => {};
    mockUndoLinkCounts.mockImplementation(() => new Promise((r) => { answer = r; }));
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    seed({ eventId: 'e2' });
    await act(async () => { answer({ videos: 0, links: 1 }); });
    expect(alert).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it('holds the card open while the count is read, and a second tap raises nothing twice', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let answer: (v: { videos: number; links: number }) => void = () => {};
    mockUndoLinkCounts.mockImplementation(() => new Promise((r) => { answer = r; }));
    const view = render(<NamedCompletionCard />);
    seed();
    await tapUndo(view);
    await tapUndo(view);
    expect(mockUndoLinkCounts).toHaveBeenCalledTimes(1);
    // Well past the card's dwell: the read paused it, so the card is still the one on screen.
    act(() => { jest.advanceTimersByTime(15000); });
    expect(useMomentStore.getState().visible).toBe(true);
    await act(async () => { answer({ videos: 1, links: 0 }); });
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => { buttons(alert).find((b) => b.text === 'Remove')?.onPress?.(); });
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    alert.mockRestore();
  });
});

describe('NamedCompletionCard — the VoiceOver announcement (CUL-1275)', () => {
  const { AccessibilityInfo, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
  // The literal sentence, not the helper: rewording the shared line must red here (CUL-3277).
  const SAVED = `Vomit · today at ${formatTime(OCCURRED)}. Saved to Biscuit’s record. Undo is at the bottom of the screen.`;
  let announce: jest.SpyInstance;
  const prevOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'ios';
    // RN's jest preset already makes this a `jest.fn`, and `spyOn` over a mock returns
    // THAT mock, calls and all — so every earlier render in the file is still on it.
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    announce.mockClear();
  });
  afterEach(() => {
    announce.mockRestore();
    Platform.OS = prevOS;
  });

  it('speaks what was saved and whose record it went to, the moment the card appears', () => {
    render(<NamedCompletionCard />);
    expect(announce).not.toHaveBeenCalled();
    seed();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(SAVED);
  });

  it('speaks exactly the summary node’s label — one string, never two descriptions', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    const node = view.getByLabelText(SAVED);
    // `accessible` is what makes the label apply at all (CUL-682's finding on the sheet):
    // without it VoiceOver reads the two lines as separate stops and the label is dead.
    expect(node.props.accessible).toBe(true);
    expect(announce.mock.calls[0][0]).toBe(node.props.accessibilityLabel);
  });

  it('speaks the reversal when Undo lands — the removal line’s only confirmation', async () => {
    const view = render(<NamedCompletionCard />);
    seed();
    announce.mockClear();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(announce).toHaveBeenCalledWith('Removed. Taken out of Biscuit’s record');
    expect(view.getByLabelText('Removed. Taken out of Biscuit’s record').props.accessible).toBe(true);
  });

  it('speaks the links a one-tap Undo took, in the same label the line carries (CUL-3264)', async () => {
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 1 });
    const view = render(<NamedCompletionCard />);
    seed();
    announce.mockClear();
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    const spoken = 'Removed. Taken out of Biscuit’s record. Its link went with it.';
    expect(announce).toHaveBeenCalledWith(spoken);
    expect(view.getByLabelText(spoken).props.accessible).toBe(true);
  });

  it('names the RECORD’s pet in what it speaks, not a since-switched active one', () => {
    render(<NamedCompletionCard />);
    seed({}, 'p2'); // logged for Biscuit while Mochi is active
    expect(announce).toHaveBeenCalledWith(SAVED);
  });

  it('speaks a second save even when its sentence is word-for-word the first', () => {
    render(<NamedCompletionCard />);
    seed();
    seed({ eventId: 'e2' }); // same type, same minute, still on screen: a new confirmation
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it('says nothing for a payload it does not paint (a meal card’s)', () => {
    render(<NamedCompletionCard />);
    act(() => {
      useMomentStore.getState().showMeal({
        eventId: 'm1', petId: 'p1', occurredAt: OCCURRED.toISOString(),
        foodType: 'meal', intakeRating: null,
      });
    });
    expect(announce).not.toHaveBeenCalled();
  });

  it('is silent on Android — the live region already speaks there', () => {
    Platform.OS = 'android';
    const view = render(<NamedCompletionCard />);
    seed();
    expect(announce).not.toHaveBeenCalled();
    expect(view.getByLabelText(SAVED).props.accessibilityLiveRegion).toBe('polite');
  });
});

// ── CUL-1691 PR 3: the motion, the touch-finish, the leaving body ──────────────────

const LINE = {
  eventId: 'v1', vomitAt: '2026-06-07T13:00:00.000Z', tier: 'call_today', self: false, device: true, petId: 'p1',
  raised: [{ eventId: 'v1', tier: 'call_today' }],
} as never;

function haloLayer(view: ReturnType<typeof render>) {
  return view.queryByTestId('completion-mark-halo-layer', { includeHiddenElements: true });
}
/** The live value of a node's Animated opacity, read off the composite that carries it. */
function liveOpacity(host: { props: { style?: unknown }; parent: unknown }): number {
  let n = host as { props: { style?: unknown }; parent: unknown } | null;
  while (n) {
    const styles = ([] as unknown[]).concat(n.props.style ?? []).flat(Infinity) as { opacity?: unknown }[];
    for (const st of styles) {
      const o = st?.opacity as { __getValue?: () => number } | undefined;
      if (o && typeof o.__getValue === 'function') return o.__getValue();
    }
    n = n.parent as typeof n;
  }
  throw new Error('no animated opacity');
}
function advance(ms: number) {
  act(() => { jest.advanceTimersByTime(ms); });
}
const HALO_REST_MS = COMPLETION_MOTION.haloDelayMs + COMPLETION_MOTION.haloFadeMs + COMPLETION_MOTION.valveSlackMs + 10;

describe('NamedCompletionCard — the arrival (CUL-1691 §2.1)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  it('a celebrate commit rises on its spring and the gold arrives; its valve pins it at 1', () => {
    const spring = jest.spyOn(Animated, 'spring');
    try {
      const view = render(<NamedCompletionCard />);
      seed({ tone: 'celebrate' });
      expect(spring).toHaveBeenCalledTimes(1);
      advance(HALO_REST_MS);
      expect(liveOpacity(haloLayer(view)!)).toBe(1);
    } finally {
      spring.mockRestore();
    }
  });

  it('a symptom and a weight check: the same motion, no gold at any frame', () => {
    for (const over of [{ tone: 'calm' as const }, { tone: 'calm' as const, record: { kind: 'weight', weightKg: 5.6 } as never }]) {
      const view = render(<NamedCompletionCard />);
      seed(over);
      for (const ms of [0, 100, 200, 300, 500]) {
        advance(ms);
        expect(haloLayer(view)).toBeNull();
      }
      view.unmount();
      act(() => { useMomentStore.getState().hide(); });
    }
  });

  it('a celebrate commit carrying a vet-call line is calm', () => {
    const view = render(<NamedCompletionCard />);
    seed({ tone: 'celebrate', floorLine: LINE });
    advance(HALO_REST_MS);
    expect(haloLayer(view)).toBeNull();
  });

  it('the dim fades with the card and leaves with it', () => {
    const timing = jest.spyOn(Animated, 'timing');
    try {
      const view = render(<NamedCompletionCard />);
      seed();
      const scrim = view.getByTestId('named-card-scrim');
      const surface = view.getByTestId('named-card-surface');
      // The native clock never steps in the test renderer: at the reveal both are at 0,
      // and a touch pins the arrival's end, where both are at 1.
      expect(liveOpacity(scrim)).toBe(0);
      act(() => { fireEvent(surface, 'touchStart'); });
      expect(liveOpacity(scrim)).toBe(1);
      expect(liveOpacity(scrim)).toBe(liveOpacity(surface));
      timing.mockClear();
      act(() => { useMomentStore.getState().hide(); });
      expect(timing).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ toValue: 1, duration: COMPLETION_MOTION.exitMs }),
      );
    } finally {
      timing.mockRestore();
    }
  });
});

describe('NamedCompletionCard — the touch-finish (CUL-1691 §2.3)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  it('a touch during the arrival pins every beat at its end', () => {
    const view = render(<NamedCompletionCard />);
    seed({ tone: 'calm' });
    const words = view.getByLabelText(/^Vomit/);
    expect(liveOpacity(words)).toBe(0);
    act(() => { fireEvent(view.getByTestId('named-card-surface'), 'touchStart'); });
    expect(liveOpacity(words)).toBe(1);
  });

  it('lifting the touch settles a celebrate card\'s gold toward 1 over haloFadeMs', () => {
    const timing = jest.spyOn(Animated, 'timing');
    try {
      const view = render(<NamedCompletionCard />);
      seed({ tone: 'celebrate' });
      advance(50);
      const surface = view.getByTestId('named-card-surface');
      act(() => { fireEvent(surface, 'touchStart'); });
      timing.mockClear();
      act(() => { fireEvent(surface, 'touchEnd'); });
      // The native driver never steps a value here: assert the settle it starts.
      expect(timing).toHaveBeenCalledWith(
        expect.anything(), expect.objectContaining({ toValue: 1, duration: COMPLETION_MOTION.haloFadeMs }),
      );
      expect(haloLayer(view)).not.toBeNull();
    } finally {
      timing.mockRestore();
    }
  });
});

describe('NamedCompletionCard — Reduce Motion (CUL-1691 §2.3)', () => {
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  for (const setting of [true, null] as const) {
    it(`reduceMotion ${String(setting)}: a crossfade, nothing springs`, () => {
      useReducedMotionStore.setState({ reduceMotion: setting });
      const spring = jest.spyOn(Animated, 'spring');
      const timing = jest.spyOn(Animated, 'timing');
      try {
        render(<NamedCompletionCard />);
        seed({ tone: 'celebrate' });
        expect(spring).not.toHaveBeenCalled();
        expect(timing).toHaveBeenCalledWith(
          expect.anything(), expect.objectContaining({ toValue: 1, duration: COMPLETION_MOTION.crossfadeMs }),
        );
      } finally {
        spring.mockRestore();
        timing.mockRestore();
      }
    });
  }
});

describe('NamedCompletionCard — the leaving body after Undo (CUL-1691 §2.3)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); mockOpenRaised.mockClear(); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  const HIDDEN = { includeHiddenElements: true } as const;
  type Node = { props: Record<string, unknown>; parent: Node | null };
  function controls(view: ReturnType<typeof render>) {
    let time: Node | null = view.getByLabelText('Change time of this log', HIDDEN) as unknown as Node;
    while (time && typeof time.props.onPress !== 'function') time = time.parent;
    const floor = view.UNSAFE_root.findAll((n: Node) =>
      typeof n.props.onOpen === 'function' && n.props.line !== undefined)[0] as unknown as Node;
    return {
      changeTime: () => (time!.props.onPress as () => void)(),
      openRead: () => (floor.props.onOpen as () => void)(),
    };
  }
  function assertNothingOpened(view: ReturnType<typeof render>) {
    expect(mockOpenRaised).not.toHaveBeenCalled();
    expect(view.queryByText('When did this happen?', HIDDEN)).toBeNull();
    expect(updateEvent).not.toHaveBeenCalled();
  }

  it('from the tap, before the reversal lands: Change time and the floor line are refused, nothing visual changes', async () => {
    (reverseLoggedEvent as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    const view = render(<NamedCompletionCard />);
    seed({ floorLine: LINE });
    const c = controls(view);
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(useMomentStore.getState().undoing).toBe('e1');
    expect(view.getByTestId('named-card-body').props.accessibilityElementsHidden).toBeUndefined();
    expect(view.getByTestId('named-card-surface').props.pointerEvents).toBe('none');
    await act(async () => { c.changeTime(); c.openRead(); });
    assertNothingOpened(view);
  });

  it('while leaving: hidden from assistive tech, no live region, the header still speaks the logged sentence', async () => {
    const view = render(<NamedCompletionCard />);
    seed({ floorLine: LINE });
    const c = controls(view);
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(useMomentStore.getState().removed).toBe(true);
    const body = view.getByTestId('named-card-body', HIDDEN);
    expect(body.props.pointerEvents).toBe('none');
    expect(body.props.accessibilityElementsHidden).toBe(true);
    expect(body.props.importantForAccessibility).toBe('no-hide-descendants');
    const header = view.getByLabelText(/^Vomit.*Saved to Biscuit’s record\. Undo is at the bottom of the screen\.$/, HIDDEN);
    expect(header.props.accessibilityLiveRegion).toBeUndefined();
    expect(view.queryByText('Removed', HIDDEN)).toBeNull();
    await act(async () => { c.changeTime(); c.openRead(); });
    assertNothingOpened(view);
  });

  it('"Removed" lands under FOLD_LAYOUT and holds 2.4s from there, on a card that carried a vet-call line', async () => {
    const configureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
    const real = useMomentStore.getState().armRemovedDwell;
    const armed: number[] = [];
    useMomentStore.setState({ armRemovedDwell: (id: string) => { armed.push(Date.now()); real(id); } });
    try {
      const view = render(<NamedCompletionCard />);
      seed({ floorLine: LINE });
      await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
      advance(COMPLETION_MOTION.unwriteMs + 10);
      expect(configureNext).toHaveBeenCalled();
      expect(view.getByLabelText('Removed. Taken out of Biscuit’s record').props.accessibilityLiveRegion).toBe('polite');
      expect(view.queryByTestId('named-card-body', HIDDEN)).toBeNull();
      advance(FOLD_MOTION.landDelayMs + FOLD_MOTION.landMs + 20);
      expect(armed).toHaveLength(1);
      const sinceLanding = Date.now() - armed[0];
      advance(REMOVED_DURATION_MS - sinceLanding - 1);
      expect(useMomentStore.getState().visible).toBe(true);
      advance(1);
      expect(useMomentStore.getState().visible).toBe(false);
    } finally {
      configureNext.mockRestore();
      useMomentStore.setState({ armRemovedDwell: real });
    }
  });
});

describe('NamedCompletionCard — a vet-call line patched in after the reveal (CUL-1691 §2.3)', () => {
  beforeEach(() => { useReducedMotionStore.setState({ reduceMotion: false }); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  it('finishes the arrival, fires FOLD_LAYOUT, and takes a standing gold away', () => {
    const configureNext = jest.spyOn(LayoutAnimation, 'configureNext').mockImplementation(() => {});
    try {
      const view = render(<NamedCompletionCard />);
      seed({ tone: 'celebrate' });
      advance(HALO_REST_MS);
      expect(haloLayer(view)).not.toBeNull();
      act(() => { useMomentStore.getState().patchFloorLine('e1', LINE); });
      expect(configureNext).toHaveBeenCalled();
      advance(HALO_REST_MS);
      expect(haloLayer(view)).toBeNull();
    } finally {
      configureNext.mockRestore();
    }
  });
});

// CUL-1835, frame D0 — the card offers a photographed vomit or stool's read to an owner who
// has not answered. It opens the record; it never asks the question itself.
describe('NamedCompletionCard — the read offer (frame D0)', () => {
  it('offers the read and opens the record through the shared door', () => {
    mockPathname = '/event/e1';
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true, offerRead: true });
    expect(view.getByText('Photo saved. Want an AI to describe it?')).toBeTruthy();
    fireEvent.press(view.getByTestId('named-card-read-offer'));
    expect(mockOpenRaised).toHaveBeenCalledWith('e1', '/event/e1', expect.any(Function));
    // No answer is ever given on the card.
    expect(view.queryByText('Allow')).toBeNull();
    expect(view.queryByText("Don't allow")).toBeNull();
  });

  it('absent unless the log path asks for it', () => {
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true });
    expect(view.queryByTestId('named-card-read-offer')).toBeNull();
  });

  it('a call keeps the slot: never beside a floor line', () => {
    const view = render(<NamedCompletionCard />);
    seed({ hasAttachment: true, offerRead: true, floorLine: LINE });
    expect(view.queryByTestId('named-card-read-offer')).toBeNull();
  });
});

// CUL-3277: under assistive tech the card dwells 30 s (CUL-3274), so its spoken label ends
// by saying where Undo is, in the Undo toast's own sentence read from one shared helper.
describe('NamedCompletionCard — where Undo is, said to a screen reader (CUL-3277)', () => {
  const SAID = 'Undo is at the bottom of the screen.';

  it('ends the header’s spoken label with the toast’s sentence, and never draws it', () => {
    const view = render(<NamedCompletionCard />);
    seed();
    const header = view.getByLabelText(/^Vomit · /);
    expect(header.props.accessibilityLabel.endsWith(` ${SAID}`)).toBe(true);
    expect(view.queryByText(/bottom of the screen/)).toBeNull();
  });

  it('reads the sentence from the one helper the toast reads, handed its own Undo word', () => {
    const spy = jest.spyOn(actionWhere, 'actionAtBottomLine').mockImplementation((label) => `<<${label}>>`);
    try {
      const view = render(<NamedCompletionCard />);
      seed();
      expect(view.getByLabelText(/^Vomit · /).props.accessibilityLabel.endsWith('. <<Undo>>')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('says nothing about Undo once Removed: the body is hidden and the announcement is the notice', async () => {
    const { AccessibilityInfo } = jest.requireActual<typeof import('react-native')>('react-native');
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    try {
      const view = render(<NamedCompletionCard />);
      seed();
      announce.mockClear();
      await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
      expect(view.queryByLabelText(/bottom of the screen/)).toBeNull();
      // Non-vacuous: the removal was spoken, and it was the notice, nothing about Undo.
      expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Removed\. /));
      for (const [line] of announce.mock.calls) expect(String(line)).not.toMatch(/Undo/);
    } finally {
      announce.mockRestore();
    }
  });
});

// CUL-3288 — on iOS a plain announcement interrupts speech in progress. A card that arrives
// carrying its "worth a call" floor line speaks twice in one commit, the floor line first
// (the child's effect), so the card's own line must queue behind it, never cut it off.
describe('NamedCompletionCard — the floor line is never talked over (CUL-3288)', () => {
  const { AccessibilityInfo, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
  const SAVED = `Vomit · today at ${formatTime(OCCURRED)}. Saved to Biscuit’s record. Undo is at the bottom of the screen.`;
  const prevOS = Platform.OS;
  let spoken: { how: 'plain' | 'queued'; text: string }[];
  let plain: jest.SpyInstance;
  let withOptions: jest.SpyInstance;

  beforeEach(() => {
    Platform.OS = 'ios';
    spoken = [];
    plain = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation((text: string) => { spoken.push({ how: 'plain', text }); });
    withOptions = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      .mockImplementation((text: string, o: { queue?: boolean }) => {
        spoken.push({ how: o?.queue === true ? 'queued' : 'plain', text });
      });
  });
  afterEach(() => {
    plain.mockRestore();
    withOptions.mockRestore();
    Platform.OS = prevOS;
  });

  it('arriving with its floor line: the floor line speaks first, and the card’s own line queues behind it', () => {
    const view = render(<NamedCompletionCard />);
    seed({ floorLine: LINE });
    expect(spoken).toHaveLength(2);
    const [floor, summary] = spoken;
    // The floor line, whole: the words its link carries, said before anything else.
    expect(floor.how).toBe('plain');
    expect(floor.text).toMatch(/vet/i);
    const link = view.getByLabelText(/vet/i);
    expect(String(link.props.accessibilityLabel).startsWith(`${floor.text} `)).toBe(true);
    // Nothing after it in the same commit interrupts it.
    expect(summary).toEqual({ how: 'queued', text: SAVED });
  });

  it('with no floor line, the card announces exactly as today: one plain line', () => {
    render(<NamedCompletionCard />);
    seed();
    expect(spoken).toEqual([{ how: 'plain', text: SAVED }]);
    expect(withOptions).not.toHaveBeenCalled();
  });

  it('a floor line patched in later speaks alone: the card’s line is not said again', () => {
    render(<NamedCompletionCard />);
    seed();
    spoken = [];
    act(() => {
      const p = useMomentStore.getState().payload!;
      useMomentStore.setState({ payload: { ...p, floorLine: LINE } as never });
    });
    expect(spoken).toHaveLength(1);
    expect(spoken[0].how).toBe('plain');
    expect(spoken[0].text).toMatch(/vet/i);
  });

  it('an Undo while the floor line is laid queues its Removed line too: the floor line is never cut off', async () => {
    const view = render(<NamedCompletionCard />);
    seed({ floorLine: LINE });
    spoken = [];
    await act(async () => { fireEvent.press(view.getByLabelText('Undo — remove this log')); });
    expect(spoken).toContainEqual({ how: 'queued', text: 'Removed. Taken out of Biscuit’s record' });
    expect(spoken.filter((s) => s.how === 'plain')).toEqual([]);
  });

  it('is silent on Android, floor line or not: the live regions speak there', () => {
    Platform.OS = 'android';
    render(<NamedCompletionCard />);
    seed({ floorLine: LINE });
    expect(spoken).toEqual([]);
  });
});
