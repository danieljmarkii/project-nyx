// B-745 PR 3 — the one-surface confirm. This pins the two ruled ACs:
//   AC-CHIP  — the Saw it / Found it chips never wrap/squeeze/truncate; the pair
//              drops to its own row on narrow widths; and (CUL-756) once the pair
//              alone overruns THAT line, the chips stack one per row rather than
//              clipping off the sheet. The layout-less test asserts the structural
//              CONTRACT that guarantees all three states (numberOfLines=1 +
//              flexShrink:0 on the chips, flexWrap on the row AND on the pair); the
//              visual check at 320pt + max accessibility font is QA spine #3
//              (on-device).
//   AC-FOUND — the window state set: witnessed / open-ended / bounded, each writing
//              exactly the right occurred_at_confidence + bounds, and the pill wording
//              at History parity.

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
// Foreground state drives the CUL-576 re-derive, so drive it explicitly rather
// than through a real AppState event (the components/ui/TextField.test.tsx shape).
jest.mock('../../hooks/useAppActive', () => ({ useAppActive: jest.fn(() => true) }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

const mockInsert = jest.fn().mockResolvedValue({
  eventId: 'e1', occurredAtIso: '2026-08-13T17:33:00.000Z', now: '2026-08-13T17:33:00.000Z',
});
jest.mock('../../lib/simpleEvent', () => ({
  insertSimpleEvent: (...a: unknown[]) => mockInsert(...a),
}));

jest.mock('../../lib/haptics', () => ({ selectChip: jest.fn() }));
// The confirm reads the moment register (CUL-3162: the check comes off on Undo), whose
// import chain reaches the Supabase client; nothing here talks to it.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));

import { render, fireEvent, waitFor, act, within } from '@testing-library/react-native';
import { StyleSheet, Alert, Animated, Text } from 'react-native';
import { commonAncestor, facing, flat, owningTouchable, touchableToken } from '../../testUtils/tree';
import * as ImagePicker from 'expo-image-picker';
import { SimpleEventConfirm } from './SimpleEventConfirm';
import { theme } from '../../constants/theme';
import { useAppActive } from '../../hooks/useAppActive';
import { formatTime } from '../../lib/utils';
import { selectChip } from '../../lib/haptics';
import { useReducedMotionStore } from '../../store/reducedMotionStore';

const mockedAppActive = useAppActive as jest.Mock;

function renderConfirm(type: any = 'vomit') {
  const onBack = jest.fn();
  const onLogged = jest.fn();
  const onDraftChange = jest.fn();
  const utils = render(
    <SimpleEventConfirm
      type={type} petId="p1" petName="Nyx"
      onBack={onBack} onLogged={onLogged} onDraftChange={onDraftChange}
    />,
  );
  return { ...utils, onBack, onLogged, onDraftChange };
}

/** The most recent draft the confirm reported up (CUL-612). */
function latestDraft(onDraftChange: jest.Mock) {
  return onDraftChange.mock.calls[onDraftChange.mock.calls.length - 1][0];
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedAppActive.mockReturnValue(true);
});

describe('SimpleEventConfirm — header + default (witnessed) state', () => {
  // The header still reads "{Type} — {Pet}"; CUL-726 split it across two Texts so the
  // type can yield first, so it is asserted per half plus the one announcement that
  // rejoins them, rather than as a single node.
  it('names the record "{Type} — {Pet}" and defaults to a witnessed pill', () => {
    const { getByTestId, getByText } = renderConfirm('vomit');
    expect(getByTestId('confirm-header-type').props.children).toContain('Vomit');
    expect(getByTestId('confirm-header-pet').props.children).toBe('Nyx');
    expect(getByTestId('confirm-header-title').props.accessibilityLabel).toBe('Vomit — Nyx');
    // The pill IS the save: "Vomit · today at {time}".
    expect(getByText(/^Vomit · today at /)).toBeTruthy();
  });

  it('Other reads "Other — Nyx"', () => {
    const { getByTestId } = renderConfirm('other');
    expect(getByTestId('confirm-header-type').props.children).toContain('Other');
    expect(getByTestId('confirm-header-pet').props.children).toBe('Nyx');
    expect(getByTestId('confirm-header-title').props.accessibilityLabel).toBe('Other — Nyx');
  });
});

// R6-1 = P1 (CUL-726). The header used to be one numberOfLines={1} Text, so the
// ellipsis sat on the tail and the PET's name was always what got cut — on the last
// surface before the write, where that name is the write-time identity and the event
// type is already stated three times over.
//
// Each of these was proved by MUTATION against the fixed tree (CUL-613), not by
// reading: breaking the one property it names turns exactly this test red.
describe('R6-1 — the header yields the type, never the pet (CUL-726)', () => {
  it("the pet's name never shrinks, so a tight row wraps instead of cutting it", () => {
    const { getByTestId } = renderConfirm();
    const pet = StyleSheet.flatten(getByTestId('confirm-header-pet').props.style);
    expect(pet.flexShrink).toBe(0);
    expect(getByTestId('confirm-header-pet').props.numberOfLines).toBe(1);
  });

  it('the type is the only shrinkable half — it is what this surface repeats', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('confirm-header-type').props.style).flexShrink).toBe(1);
  });

  // CUL-755 — the confirm has to be able to GIVE HEIGHT UP, or the sheet's cap has
  // nothing to bite on and the summary pill (the save) lands below the clamped box
  // with no way to scroll to it. The grid's sibling ScrollView was given this on
  // purpose and this one never was; that asymmetry was the whole tell.
  //
  // The two levels are SEPARATE tests, not two expects in one, because shrinking
  // stops at the first level that refuses — a shrinkable container holding an
  // unshrinkable scroll view overflows exactly as before. Split, deleting either
  // flexShrink reds its own named test and leaves the other green, which is what
  // makes them two facts rather than one restated twice. Both mutations were run
  // (CUL-613); together in one `it` they were indistinguishable in the output.
  it('the confirm container shrinks into the sheet', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('confirm-container').props.style).flexShrink).toBe(1);
  });

  it('and the scroll view shrinks inside the container', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('confirm-scroll').props.style).flexShrink).toBe(1);
  });

  it('the row wraps, so the name drops to its own line whole (the AC-CHIP shape)', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('confirm-header-stack').props.style).flexWrap).toBe('wrap');
  });

  // The floor under flexShrink:0 — without it a name that alone overruns its line
  // OVERFLOWS the sheet rather than ellipsing. Found by drawing the mock, not by
  // reasoning about it.
  it('a name that alone overruns its line still ellipses, against the full column', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('confirm-header-pet').props.style).maxWidth).toBe('100%');
  });

  // Refactor-safety, not a guard: the split must change LAYOUT and nothing else. It is
  // here because the first draft of the fix silently dropped the shared face off both
  // halves — the header would have rendered at RN's default 14px regular instead of
  // 17px semibold Geist. Types pass, every other test passes, and no guard in the repo
  // looks at a ThemedText's size, because ThemedText always injects SOME family.
  it('the split changed the layout, not the typography', () => {
    const { getByTestId } = renderConfirm();
    for (const id of ['confirm-header-type', 'confirm-header-pet']) {
      const style = StyleSheet.flatten(getByTestId(id).props.style);
      expect(style.fontSize).toBe(theme.textLG);
      // ThemedText resolves the weight token into its own family and drops the weight.
      expect(style.fontFamily).toBe(theme.fontBodySemibold);
      expect(style.color).toBe(theme.colorTextPrimary);
    }
  });

  // Splitting one Text into two would otherwise fragment the announcement into two
  // stops. This is not CUL-726's originally-requested label: a truncated Text already
  // announces its full string, so that one would have been inert. This one pays for
  // the split, and is pinned to exactly the visible halves so it cannot drift.
  it('the split still announces as ONE node carrying the whole sentence', () => {
    const { getByTestId } = renderConfirm('diarrhea');
    const title = getByTestId('confirm-header-title');
    expect(title.props.accessible).toBe(true);
    expect(title.props.accessibilityLabel).toBe('Loose stool — Nyx');
    const type = getByTestId('confirm-header-type').props.children;
    const pet = getByTestId('confirm-header-pet').props.children;
    // The label is the two visible halves rejoined — never a second, drifting copy.
    expect(title.props.accessibilityLabel).toBe(`${[].concat(type).join('')} ${pet}`);
  });
});

describe('AC-CHIP — the chips never wrap/squeeze/truncate', () => {
  it('renders both chip labels in full', () => {
    const { getByText } = renderConfirm();
    expect(getByText('Saw it')).toBeTruthy();
    expect(getByText('Found it')).toBeTruthy();
  });

  it('each chip label is single-line (numberOfLines=1)', () => {
    const { getByText } = renderConfirm();
    expect(getByText('Saw it').props.numberOfLines).toBe(1);
    expect(getByText('Found it').props.numberOfLines).toBe(1);
  });

  it('each chip and the chip pair are flexShrink:0 (never squeezed)', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('chip-saw').props.style).flexShrink).toBe(0);
    expect(StyleSheet.flatten(getByTestId('chip-found').props.style).flexShrink).toBe(0);
    expect(StyleSheet.flatten(getByTestId('confirm-chip-pair').props.style).flexShrink).toBe(0);
  });

  it('the time row wraps, so the chip pair drops to its own line when tight', () => {
    const { getByTestId } = renderConfirm();
    expect(StyleSheet.flatten(getByTestId('confirm-time-row').props.style).flexWrap).toBe('wrap');
  });
});

describe('AC-FOUND — witnessed / open-ended / bounded', () => {
  it('witnessed (default) → Log it writes confidence witnessed, no bounds', async () => {
    const { getByText, onLogged } = renderConfirm('vomit');
    fireEvent.press(getByText('Log it'));
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    const arg = mockInsert.mock.calls[0][0];
    expect(arg).toMatchObject({ eventType: 'vomit', petId: 'p1', confidence: 'witnessed', earliest: null, latest: null });
    // CUL-614 — the result carries the RECORD as written, so the host's beat derives
    // its sentence from the same buildTimeFields output the pill and the write used.
    expect(onLogged).toHaveBeenCalledWith({
      eventId: 'e1',
      occurredAtIso: '2026-08-13T17:33:00.000Z',
      record: { kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null },
      // CUL-802 — reported up so the host can decide where the owner lands. False
      // here: nothing was attached, so this vomit goes back to Home as it always has.
      hasAttachment: false,
      // CUL-964 — its sibling, for the beat's Undo gate: whether this removal would
      // take a note the owner cannot re-write. False for the same reason.
      hasNote: false,
    });
  });

  it('Found it → open-ended window: pill reads "found by …", writes window w/ latest only', async () => {
    const { getByText, onLogged } = renderConfirm('vomit');
    fireEvent.press(getByText('Found it'));
    // Pill + row shift to the History-parity open-ended wording — NOT "since this morning".
    expect(getByText(/^Vomit · found by /)).toBeTruthy();
    expect(getByText(/^Found by /)).toBeTruthy();

    fireEvent.press(getByText('Log it'));
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    const arg = mockInsert.mock.calls[0][0];
    expect(arg.confidence).toBe('window');
    expect(arg.earliest).toBeNull();          // open-ended: no fabricated lower bound
    expect(arg.latest).toBeInstanceOf(Date);

    // CUL-614 — the record handed to the host mirrors what was WRITTEN, bounds and
    // all. This is the case the sentence rule exists for: the beat must be able to say
    // "found by 5:33 PM" rather than "Logged", and it can only do that honestly if the
    // window travels with the result. A record that flattened to `witnessed` here would
    // let the beat assert the owner saw it happen (the B-448 over-claim direction).
    const passed = onLogged.mock.calls[0][0].record;
    expect(passed).toMatchObject({ kind: 'event', typeLabel: 'Vomit', confidence: 'window', earliest: null });
    expect(passed.latest).toBe(arg.latest.toISOString());
  });

  it('Found it → Adjust window → Between: pill reads "between … and …", writes both edges', async () => {
    const { getByText, getByTestId } = renderConfirm('diarrhea');
    fireEvent.press(getByText('Found it'));
    fireEvent.press(getByTestId('confirm-time-main')); // opens the window editor
    fireEvent.press(getByText('Between two times'));    // seeds earliest = latest − 2h

    expect(getByText(/^Loose stool · between /)).toBeTruthy();

    fireEvent.press(getByText('Log it'));
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    const arg = mockInsert.mock.calls[0][0];
    expect(arg.confidence).toBe('window');
    expect(arg.earliest).toBeInstanceOf(Date);
    expect(arg.latest).toBeInstanceOf(Date);
    expect(arg.earliest.getTime()).toBeLessThanOrEqual(arg.latest.getTime());
  });

  it('the window editor opens inside the confirm (no navigation) with both modes', () => {
    const { getByText, getByTestId, queryByText } = renderConfirm();
    expect(queryByText('Between two times')).toBeNull(); // collapsed by default
    fireEvent.press(getByText('Found it'));
    fireEvent.press(getByTestId('confirm-time-main'));
    expect(getByText('Sometime before')).toBeTruthy();
    expect(getByText('Between two times')).toBeTruthy();
  });
});

describe('SimpleEventConfirm — photo copy (clinical-guardrails)', () => {
  it('promises a read only for the types that actually get one (vomit)', () => {
    const { getByText } = renderConfirm('vomit');
    expect(getByText('Optional — I can read it for signs')).toBeTruthy();
  });

  it('does NOT promise a read for a type with no analyze function (itch)', () => {
    const { getByText, queryByText } = renderConfirm('itch');
    expect(queryByText('Optional — I can read it for signs')).toBeNull();
    expect(getByText('Optional')).toBeTruthy();
  });
});

describe('SimpleEventConfirm — double-submit guard', () => {
  it('a second Log it tap does not write twice', async () => {
    const { getByText } = renderConfirm('vomit');
    const pill = getByText('Log it');
    fireEvent.press(pill);
    fireEvent.press(pill);
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });
});


// ── What the discard guard is told (CUL-612 · §5) ────────────────────────────
//
// The guard itself is EventTypeSheet's; the predicate and copy are
// lib/discardGuard.test.ts's. This block owns the DERIVATION — and the derivation
// is the half a hand-set flag would get wrong. `timeTouched` is computed against
// the values the sheet opened with rather than set at each of the six sites that
// can move the time, so the cases below are what that buys.
describe('SimpleEventConfirm — the draft it reports up', () => {
  it('opens CLEAN — the defaults are the app\u2019s claim, not the owner\u2019s work', () => {
    const { onDraftChange } = renderConfirm();
    expect(latestDraft(onDraftChange)).toEqual({
      hasPhoto: false, timeTouched: false, hasNote: false,
    });
  });

  it('a typed note is work; whitespace is not', () => {
    const { getByPlaceholderText, onDraftChange } = renderConfirm();
    const input = getByPlaceholderText('Add a note (optional)');
    fireEvent.changeText(input, '   ');
    expect(latestDraft(onDraftChange).hasNote).toBe(false);
    fireEvent.changeText(input, 'threw up on the rug');
    expect(latestDraft(onDraftChange).hasNote).toBe(true);
  });

  it('reports the note UP with the write, on the same trim the row was written with', async () => {
    // CUL-964 — the beat's Undo gate names what a removal would take with it, and this
    // is the only component that knows a note was typed. Asserted on the SAME
    // expression the write uses (`notes.trim()`), because a gate that named a note the
    // row does not hold teaches the owner to distrust what the dialog says — and one
    // that missed a real note destroys her sentence without a word.
    const { getByPlaceholderText, getByText, onLogged } = renderConfirm('vomit');
    fireEvent.changeText(getByPlaceholderText('Add a note (optional)'), '   ');
    fireEvent.press(getByText('Log it'));
    await waitFor(() => expect(onLogged).toHaveBeenCalled());
    expect(onLogged.mock.calls[0][0].hasNote).toBe(false);

    const second = renderConfirm('vomit');
    fireEvent.changeText(second.getByPlaceholderText('Add a note (optional)'), 'threw up on the rug');
    fireEvent.press(second.getByText('Log it'));
    await waitFor(() => expect(second.onLogged).toHaveBeenCalled());
    expect(second.onLogged.mock.calls[0][0].hasNote).toBe(true);
  });

  it('switching to "Found it" counts — it changes the confidence that gets written', () => {
    const { getByText, onDraftChange } = renderConfirm();
    fireEvent.press(getByText('Found it'));
    expect(latestDraft(onDraftChange).timeTouched).toBe(true);
  });

  it('adjusting the window to two bounds counts', () => {
    const { getByText, onDraftChange } = renderConfirm('diarrhea');
    fireEvent.press(getByText('Found it'));
    fireEvent.press(getByText('Adjust window'));
    fireEvent.press(getByText('Between two times'));
    expect(latestDraft(onDraftChange).timeTouched).toBe(true);
  });

  it('merely OPENING the window editor does NOT count — looking is not editing', () => {
    // A guard here would put a dialog in front of an owner who expanded a
    // disclosure and changed nothing.
    const { getByText, onDraftChange } = renderConfirm();
    fireEvent.press(getByText('Found it'));
    const beforeOpen = latestDraft(onDraftChange).timeTouched;
    fireEvent.press(getByText('Adjust window'));
    // "Found it" already made it dirty; what this pins is that opening the editor
    // adds nothing of its own on the witnessed path.
    expect(beforeOpen).toBe(true);

    const fresh = renderConfirm();
    fireEvent.press(fresh.getByTestId('confirm-time-main')); // opens the point picker
    expect(latestDraft(fresh.onDraftChange).timeTouched).toBe(false);
  });

  it('returning to the opening state clears it — re-confirming a default is not work', () => {
    const { getByText, onDraftChange } = renderConfirm();
    fireEvent.press(getByText('Found it'));
    expect(latestDraft(onDraftChange).timeTouched).toBe(true);
    fireEvent.press(getByText('Saw it'));
    expect(latestDraft(onDraftChange).timeTouched).toBe(false);
  });
});

// ── CUL-576 — the clock default: whose claim is it, and when is it re-derived ──
//
// Two defects with one root: `occurred_at` starts as the app's assumption at mount
// and was then (a) labelled as the OWNER's manual choice and (b) never revisited,
// however long the sheet stayed open. Both reach the vet report — (a) as a
// provenance the record does not hold, (b) as a timestamp on the correlation
// engine's key. The fix re-derives on re-entry rather than re-stamping at save,
// because this surface SHOWS the value (§0: the summary pill IS the save).
describe('SimpleEventConfirm — the clock default (CUL-576)', () => {
  // Local components, not UTC literals: the pill renders in the device zone, so a
  // UTC literal would make these assertions a statement about the runner (B-514).
  const opened = new Date(2026, 7, 24, 17, 33);
  const returned = new Date(2026, 7, 24, 18, 5);

  function renderAt(when: Date) {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(when);
    const onDraftChange = jest.fn();
    // A FRESH element each render: React bails out of re-rendering a subtree it is
    // handed a referentially identical element for, which would mean the mocked
    // useAppActive never gets re-read and this helper silently tests nothing.
    const el = () => (
      <SimpleEventConfirm
        type="vomit" petId="p1" petName="Nyx"
        onBack={jest.fn()} onLogged={jest.fn()} onDraftChange={onDraftChange}
      />
    );
    const utils = render(el());
    /** Background the app, move the clock, bring it back — the restored sheet. */
    const reenter = (at: Date) => {
      mockedAppActive.mockReturnValue(false);
      utils.rerender(el());
      jest.setSystemTime(at);
      mockedAppActive.mockReturnValue(true);
      utils.rerender(el());
    };
    return { ...utils, reenter, onDraftChange };
  }

  afterEach(() => { jest.useRealTimers(); });

  it('writes source "now" when untouched — the app’s clock, not the owner’s claim', async () => {
    // The mislabel this replaces: every symptom logged on the default clock wrote
    // 'manual', which is the app asserting a human picked that timestamp.
    const { getByText } = renderAt(opened);
    fireEvent.press(getByText('Log it'));
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    expect(mockInsert.mock.calls[0][0].source).toBe('now');
  });

  it('writes source "manual" once the owner moves the picker', async () => {
    const view = renderAt(opened);
    fireEvent.press(view.getByTestId('confirm-time-main'));
    fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, new Date(2026, 7, 24, 14, 0));
    fireEvent.press(view.getByText('Log it'));
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    expect(mockInsert.mock.calls[0][0].source).toBe('manual');
  });

  it('re-derives the untouched time when the sheet is re-entered', () => {
    // The pill is the assertion on purpose: it is what the owner reads, and §0
    // makes it the save. A pill still reading 5:33 PM at 6:05 is the whole defect.
    const { reenter, getByText } = renderAt(opened);
    expect(getByText(`Vomit · today at ${formatTime(opened)}`)).toBeTruthy();
    reenter(returned);
    expect(getByText(`Vomit · today at ${formatTime(returned)}`)).toBeTruthy();
  });

  it('leaves an owner-set time alone across a re-entry', () => {
    // The asymmetry that makes the re-derive safe: the clock may replace the app's
    // own assumption and nothing else. Backgrounding must never silently re-date a
    // time the owner deliberately backfilled.
    const chosen = new Date(2026, 7, 24, 14, 0);
    const view = renderAt(opened);
    fireEvent.press(view.getByTestId('confirm-time-main'));
    fireEvent(view.UNSAFE_getByType('DateTimePicker' as never), 'change', {}, chosen);
    expect(view.getByText(`Vomit · today at ${formatTime(chosen)}`)).toBeTruthy();
    view.reenter(returned);
    expect(view.getByText(`Vomit · today at ${formatTime(chosen)}`)).toBeTruthy();
  });

  it('a re-derive while in "Found it" moves neither the window nor the draft', () => {
    // The found path derives occurred_at from the window's LATEST edge, not from
    // the point — so a re-derive of the point must be invisible here. If it leaked
    // into the window it would widen a discovery bound the owner already asserted,
    // which is a stronger claim than the record holds (the B-448 direction).
    const { reenter, getByText, onDraftChange } = renderAt(opened);
    fireEvent.press(getByText('Found it'));
    const before = getByText(/^Vomit · found by /).props.children;
    const dirtyBefore = latestDraft(onDraftChange).timeTouched;
    reenter(returned);
    expect(getByText(/^Vomit · found by /).props.children).toEqual(before);
    expect(latestDraft(onDraftChange).timeTouched).toBe(dirtyBefore);
  });

  it('a re-derive does not make the sheet dirty — the discard guard stays quiet', () => {
    // CUL-612's guard reads `timeTouched`. If the app moving its own assumption
    // counted as the owner's work, a backdrop tap on a sheet nobody edited would
    // put a discard dialog in front of them.
    const { reenter, onDraftChange } = renderAt(opened);
    expect(latestDraft(onDraftChange).timeTouched).toBe(false);
    reenter(returned);
    expect(latestDraft(onDraftChange).timeTouched).toBe(false);
  });
});

// ── CUL-577 — the sheet is actually wired to the per-source chooser ───────────
//
// The RULE (which permission is asked for, what a denial says) is owned and pinned
// by lib/photoSource.test.ts. What these three add is that this surface reaches it
// — the half a shared module cannot prove about its callers, and the half that was
// wrong here for the whole life of the feature.
describe('SimpleEventConfirm — photo permissions (CUL-577)', () => {
  /** Press a button on the most recent Alert.alert by its label. */
  function pressAlert(label: string) {
    const spy = Alert.alert as unknown as jest.Mock;
    const buttons = spy.mock.calls[spy.mock.calls.length - 1][2] as { text: string; onPress?: () => void }[];
    const btn = buttons.find((b) => b.text === label);
    if (!btn) throw new Error(`no "${label}" button on the alert`);
    btn.onPress?.();
  }

  const askCamera = ImagePicker.requestCameraPermissionsAsync as jest.Mock;
  const askLibrary = ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock;
  const launchCamera = ImagePicker.launchCameraAsync as jest.Mock;
  const launchLibrary = ImagePicker.launchImageLibraryAsync as jest.Mock;

  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    // clearAllMocks wipes call data but NOT implementations, so a per-test denial
    // would leak into the next test as a granted-looking mock that quietly denies.
    askCamera.mockResolvedValue({ status: 'granted' });
    askLibrary.mockResolvedValue({ status: 'granted' });
    launchCamera.mockResolvedValue({ canceled: true });
    launchLibrary.mockResolvedValue({ canceled: true });
  });
  afterEach(() => { (Alert.alert as unknown as jest.Mock).mockRestore?.(); });

  it('Take photo asks only for camera — a library denial no longer blocks it', async () => {
    // The defect: the library grant gated the chooser itself, so an owner who had
    // said no to Photos could never take a camera shot — on a vomit/stool confirm
    // that is the payload the per-incident AI read runs on.
    askLibrary.mockResolvedValue({ status: 'denied' });
    const { getByText } = renderConfirm('vomit');
    fireEvent.press(getByText('Add a photo'));
    pressAlert('Take photo');
    await waitFor(() => expect(launchCamera).toHaveBeenCalled());
    expect(askCamera).toHaveBeenCalled();
    expect(askLibrary).not.toHaveBeenCalled();
  });

  it('Choose from library opens the picker with no permission ask (CUL-1840)', async () => {
    const { getByText } = renderConfirm('vomit');
    fireEvent.press(getByText('Add a photo'));
    pressAlert('Choose from library');
    await waitFor(() => expect(launchLibrary).toHaveBeenCalled());
    expect(askLibrary).not.toHaveBeenCalled();
    expect(askCamera).not.toHaveBeenCalled();
  });

  it('a denial points at the other source, which now actually works', async () => {
    askCamera.mockResolvedValue({ status: 'denied' });
    const { getByText } = renderConfirm('vomit');
    fireEvent.press(getByText('Add a photo'));
    pressAlert('Take photo');
    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith(
        'Camera access needed',
        'Allow camera access in Settings, or choose a photo from your library instead.',
      );
    });
    expect(launchCamera).not.toHaveBeenCalled();
  });
});

// CUL-802 — the host routes a PHOTOGRAPHED vomit/stool onto its record, and only
// this component knows whether a photo was attached. So the flag it reports up is
// asserted in both directions: the false case rides the witnessed-write test above
// (a bare assertion that a photoless log reports false), and this is the true case.
// Without both, a hard-coded `false` would pass the suite and silently delete the
// route for the sheet's entire entry point.
describe('SimpleEventConfirm — the attachment flag the host routes on (CUL-802)', () => {
  const launchCamera = ImagePicker.launchCameraAsync as jest.Mock;

  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
    launchCamera.mockResolvedValue({ canceled: true });
  });
  afterEach(() => { (Alert.alert as unknown as jest.Mock).mockRestore?.(); });

  /** Press a button on the most recent Alert.alert by its label. */
  function pressAlert(label: string) {
    const spy = Alert.alert as unknown as jest.Mock;
    const buttons = spy.mock.calls[spy.mock.calls.length - 1][2] as { text: string; onPress?: () => void }[];
    buttons.find((b) => b.text === label)?.onPress?.();
  }

  it('reports the photo up once one is attached', async () => {
    // No EXIF on the asset: the point stays the clock default, so this test is about
    // the flag and nothing else (the EXIF path is its own subject above).
    launchCamera.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///tmp/vomit.jpg', width: 3024, height: 4032, exif: {} }],
    });
    const { getByText, onLogged } = renderConfirm('vomit');
    fireEvent.press(getByText('Add a photo'));
    pressAlert('Take photo');
    await waitFor(() => expect(getByText('Photo attached · tap to replace')).toBeTruthy());

    fireEvent.press(getByText(/^Vomit · today at /));
    await waitFor(() => expect(onLogged).toHaveBeenCalled());
    expect(onLogged.mock.calls[0][0].hasAttachment).toBe(true);
  });

  it('reports false when the picker was cancelled — an opened chooser is not a photo', async () => {
    const { getByText, onLogged } = renderConfirm('vomit');
    fireEvent.press(getByText('Add a photo'));
    pressAlert('Take photo');
    await waitFor(() => expect(launchCamera).toHaveBeenCalled());

    fireEvent.press(getByText(/^Vomit · today at /));
    await waitFor(() => expect(onLogged).toHaveBeenCalled());
    expect(onLogged.mock.calls[0][0].hasAttachment).toBe(false);
  });
});

// ── Witnessed-by-construction leaves (D10, CUL-675 — cough / sneeze) ─────────
// There is nothing to "find" about a cough, so the confirm renders no Saw it /
// Found it pair — a window claim is unwritable by construction (the B-448 leak
// class) — and no photo row (hasPhoto false: no visual evidence to photograph).
// The witnessed time row's "Change time" covers late logging.
describe('witnessed-by-construction leaves (D10 — cough / sneeze)', () => {
  it('cough renders no Saw it / Found it pair, and keeps the Change-time affordance', () => {
    const { queryByTestId, queryByText, getByText } = renderConfirm('cough');
    expect(queryByTestId('confirm-chip-pair')).toBeNull();
    expect(queryByText('Saw it')).toBeNull();
    expect(queryByText('Found it')).toBeNull();
    expect(getByText('Change time')).toBeTruthy();
  });

  it('cough renders no photo row at all', () => {
    const { queryByText } = renderConfirm('cough');
    expect(queryByText('Add a photo')).toBeNull();
  });

  it('the pill reads "Cough · today at …" and Log it writes witnessed with no bounds', async () => {
    const { getByText, onLogged } = renderConfirm('cough');
    expect(getByText(/^Cough · today at /)).toBeTruthy();
    fireEvent.press(getByText('Log it'));
    await waitFor(() => expect(mockInsert).toHaveBeenCalled());
    expect(mockInsert.mock.calls[0][0]).toMatchObject({
      eventType: 'cough', petId: 'p1', confidence: 'witnessed', earliest: null, latest: null,
    });
    // CUL-614 — the record the beat derives from says exactly what the row holds.
    expect(onLogged).toHaveBeenCalledWith(
      expect.objectContaining({
        record: { kind: 'event', typeLabel: 'Cough', confidence: 'witnessed', earliest: null, latest: null },
      }),
    );
  });

  it('sneeze carries the same contract', () => {
    const { queryByTestId, queryByText, getByText } = renderConfirm('sneeze');
    expect(queryByTestId('confirm-chip-pair')).toBeNull();
    expect(queryByText('Add a photo')).toBeNull();
    expect(getByText(/^Sneeze · today at /)).toBeTruthy();
  });

  it('an artifact leaf keeps both affordances — the pre-W1 confirms are untouched (FL-1)', () => {
    const { getByTestId, getByText } = renderConfirm('lethargy');
    expect(getByTestId('confirm-chip-pair')).toBeTruthy();
    expect(getByText('Add a photo')).toBeTruthy();
  });
});

// ── CUL-688 — two adjacent-control pairs in this sheet claimed reach into each other. ──
//
// Both are the witnessed-vs-discovered classifier (B-448), one nested inside the
// other: the chips choose Saw it / Found it, and the radios refine a Found window
// into open-ended vs two-sided. A boundary tap resolving by z-order files one
// confidence class as another, and the vet report prints the difference.
//
// The CLAUDE.md CUL-612 arithmetic is `gap >= facing(a) + facing(b)`. Both pairs
// sat in a 4pt gap carrying 8pt of facing slop each — a 12pt shared band, twice.
// The two fixes differ because the geometry differs (the CUL-579 rule: pick the
// tool by the geometry, not by habit), so each is asserted on its own terms.
//
// Every assertion reads the RENDERED geometry and walks up from the label to its
// owning touchable. Restating the tokens in the test would assert only that two
// constants the test itself names still add up (CUL-621), and `fireEvent.press`
// cannot prove any of this — it can reach a handler by DESCENDING from an
// enclosing composite, so it goes green on the unfixed tree (CUL-613, learned
// the hard way in TimeConfidenceField.test.tsx).

/** Open Found it → Adjust window, where the two radio rows live. */
function openWindowEditor() {
  const utils = renderConfirm();
  fireEvent.press(utils.getByText('Found it'));
  fireEvent.press(utils.getByTestId('confirm-time-main'));
  return utils;
}

const RADIO_LABELS = ['Sometime before', 'Between two times'] as const;

describe('CUL-688 — the found-mode radio rows', () => {
  // The fix here is to GROW THE BOX. The rows were minHeight 40 — under the 44pt
  // floor — so unlike the CUL-579/CUL-657 pairs the slop was doing real vertical
  // work and could not simply be deleted. Taking the row to 44 clears the floor by
  // construction and removes the overlap in the same edit, which is the shape
  // `menuAction` and `logForChip` already use.
  it('each row carries the 44pt floor in its own box, not in slop', () => {
    const { getByText } = openWindowEditor();
    for (const label of RADIO_LABELS) {
      const row = owningTouchable(getByText(label));
      expect(row).not.toBeNull();
      expect(flat(row).minHeight).toBeGreaterThanOrEqual(44);
    }
  });

  // Asserting the ABSENCE, because the instinct on reading "44pt floor" is to add
  // it back — the same reason TimeConfidenceField pins its three rows.
  it('neither row claims reach into the other', () => {
    const { getByText } = openWindowEditor();
    for (const label of RADIO_LABELS) {
      const row = owningTouchable(getByText(label));
      expect(row).not.toBeNull();
      expect(row!.props.hitSlop).toBeUndefined();
    }
  });

  // Pins the geometry the rule rests on: the panel's gap is small (4pt), which is
  // precisely why no slop fits in it. If a redesign opens that gap up, this is the
  // line that makes re-deriving the rule a decision rather than an accident.
  it('the panel gap is never crossed — facing reach fits inside it', () => {
    const { getByText } = openWindowEditor();
    const before = owningTouchable(getByText('Sometime before'));
    const between = owningTouchable(getByText('Between two times'));
    expect(touchableToken(before)).not.toBe(touchableToken(between));

    const panel = commonAncestor(before, between);
    const gap = flat(panel).rowGap ?? flat(panel).gap ?? 0;
    expect(facing(before, 'bottom') + facing(between, 'top')).toBeLessThanOrEqual(gap);
  });

  it('each row still selects the found-mode it names', () => {
    const { getByText, queryByText } = openWindowEditor();
    // "Sometime before" is the default, so drive the one that changes state and
    // read the mode back off the surface the owner actually sees.
    fireEvent.press(getByText('Between two times'));
    expect(queryByText('Found it by')).toBeNull();
    expect(getByText('From')).toBeTruthy();
    expect(getByText('To')).toBeTruthy();

    fireEvent.press(getByText('Sometime before'));
    expect(getByText('Found it by')).toBeTruthy();
    expect(queryByText('From')).toBeNull();
  });
});

describe('CUL-688 — the Saw it / Found it chips', () => {
  // The fix here is the OPPOSITE tool, because the geometry is the opposite. The
  // chip is a 32pt pill (the design-locked FilterChip register), so its vertical
  // slop is what carries the 44pt floor and deleting it would drop the control
  // below the floor. Growing it to 44 would change the register the round-4 mock
  // fixed. So each chip keeps its vertical and OUTWARD reach and yields only the
  // edge facing its neighbour — the lib/completionCard HITSLOP_ACTION_* shape.
  it('each chip still clears the 44pt floor through its vertical reach', () => {
    const { getByTestId } = renderConfirm();
    for (const id of ['chip-saw', 'chip-found']) {
      const chip = getByTestId(id);
      const box = flat(chip).minHeight ?? 0;
      expect(box + facing(chip, 'top') + facing(chip, 'bottom')).toBeGreaterThanOrEqual(44);
    }
  });

  it('the pair yields the facing edge — the gap between them is never crossed', () => {
    const { getByTestId } = renderConfirm();
    const saw = getByTestId('chip-saw');
    const found = getByTestId('chip-found');
    const gap = flat(getByTestId('confirm-chip-pair')).columnGap
      ?? flat(getByTestId('confirm-chip-pair')).gap ?? 0;

    expect(facing(saw, 'right') + facing(found, 'left')).toBeLessThanOrEqual(gap);
  });

  // The pair's OUTWARD left edge is not free space: `timeMain` is flexGrow:1, so it
  // eats the row's slack and the chipPair's `marginLeft: 'auto'` resolves to zero —
  // the two abut. The Change-time control carries no slop of its own, so every
  // point the chip claims there is taken from a control that opens the picker.
  // Flush neighbours get no slop at all (CUL-579): there is no gap to spend.
  it('the left chip claims nothing from the flush Change-time control', () => {
    const { getByTestId } = renderConfirm();
    const row = getByTestId('confirm-time-row');
    const rowGap = flat(row).columnGap ?? flat(row).gap ?? 0;
    const timeMain = getByTestId('confirm-time-main');

    expect(facing(getByTestId('chip-saw'), 'left') + facing(timeMain, 'right'))
      .toBeLessThanOrEqual(rowGap);
  });

  // The other direction of the same reach. Once the pair wraps to its own line
  // (AC-CHIP), `timeRow`'s rowGap is the whole of what separates these chips from
  // the Change-time control above them — so the vertical slop that carries the 44pt
  // floor in the test above is, in this state, reach toward a neighbour. It held by
  // coincidence: the reach and the gap were two independently-written 8s. Pinned
  // here so narrowing the row's gap fails the build rather than silently reopening
  // the defect in the wrapped state alone, where nothing else was looking.
  it('the wrapped pair does not reach up into the Change-time control', () => {
    const { getByTestId } = renderConfirm();
    const row = getByTestId('confirm-time-row');
    // The state this guards is reachable at all — AC-CHIP's wrap is what creates it.
    expect(flat(row).flexWrap).toBe('wrap');

    const rowGap = flat(row).rowGap ?? flat(row).gap ?? 0;
    const timeMain = getByTestId('confirm-time-main');
    for (const id of ['chip-saw', 'chip-found']) {
      expect(facing(getByTestId(id), 'top') + facing(timeMain, 'bottom'))
        .toBeLessThanOrEqual(rowGap);
    }
  });

  it('each chip still selects its own mode', () => {
    const { getByText, getByTestId, queryByTestId } = renderConfirm();
    fireEvent.press(getByText('Found it'));
    fireEvent.press(getByTestId('confirm-time-main'));
    expect(getByText('Sometime before')).toBeTruthy();

    fireEvent.press(getByText('Saw it'));
    expect(queryByTestId('confirm-chip-pair')).not.toBeNull();
    expect(getByText(/^Vomit · today at /)).toBeTruthy();
  });
});

describe("CUL-756 — AC-CHIP's third state: the pair overruns its own line", () => {
  // AC-CHIP shipped two states — a chip never squeezes/truncates/wraps mid-label,
  // and the pair drops to its own line as a whole — and had no clause for the third:
  // the pair too wide for the line it just dropped onto. `chipPair` was a plain row
  // with nothing under it able to shrink, so the overflow left the sheet instead of
  // resolving, and `Found it` clipped at the right edge. Measured from the shipped
  // Geist_500Medium advances: the pair needs 389pt at AX5 against a 256pt line on a
  // 320pt-class width (the width AC-CHIP names) and 326pt at 390pt — so it clips from
  // AX2 on the narrow width and AX4 on a standard phone, not only at the extreme.
  //
  // Clipping is worse than all three things the AC forbids, and this is the control
  // that decides occurred_at_confidence (B-010/B-448) — the witnessed-vs-discovered
  // classifier the vet report and the correlation engine read. So the owner most
  // dependent on the largest text size was choosing between one visible option and a
  // half-word, on the field that says how much certainty the record claims.
  //
  // jest has no layout engine, so these pin the STYLE CONTRACT that produces the
  // behaviour; the rendered proof is React Native's own Yoga, compiled from
  // ReactCommon/yoga and run against this exact tree (pair 389pt -> 256pt, stacked,
  // nothing past the row's content box), plus QA spine #3 on-device.
  it('the pair wraps, so a chip drops below its sibling rather than off the sheet', () => {
    const { getByTestId } = renderConfirm();
    expect(flat(getByTestId('confirm-chip-pair')).flexWrap).toBe('wrap');
  });

  // The floor that makes the wrap terminate rather than merely relocate the overflow:
  // a SINGLE chip always fits. Worst case is 'Found it' at AX5 — 214pt against the
  // 256pt line — so there is always a width at which each chip stands whole. Pinned
  // as the two properties that keep the label one unsqueezed line, because if a chip
  // could itself overrun, wrapping the pair would solve nothing and the fix would be
  // the wrong shape.
  it('each chip stays whole and single-line — what makes the wrap terminate', () => {
    const { getByTestId } = renderConfirm();
    for (const id of ['chip-saw', 'chip-found']) {
      expect(flat(getByTestId(id)).flexShrink).toBe(0);
      expect(getByTestId(id).findByProps({ numberOfLines: 1 })).toBeTruthy();
    }
  });

  // The knock-on, and the reason this fix is not one property. Stacking the chips
  // creates a THIRD adjacency for CUL-688's derivation: the two now face each other
  // VERTICALLY, each with its full CHIP_REACH, across chipPair's rowGap. The obvious
  // implementation — reuse timeRow's 8pt — puts 8pt of each chip's reach into the
  // other's, which is CUL-688's exact defect rotated 90°, on the same classifier,
  // arriving as a side effect of fixing the layout. Same rule as the horizontal
  // facing edges (CUL-612): the separation must hold both reaches, so it is derived
  // from the reach (twice it) rather than chosen to look right.
  it('the stacked chips never share a hit band — the vertical gap holds both reaches', () => {
    const { getByTestId } = renderConfirm();
    const pair = getByTestId('confirm-chip-pair');
    const stackGap = flat(pair).rowGap ?? flat(pair).gap ?? 0;
    const saw = getByTestId('chip-saw');
    const found = getByTestId('chip-found');

    expect(facing(saw, 'bottom') + facing(found, 'top')).toBeLessThanOrEqual(stackGap);
  });

  // Asserting the two gaps are DIFFERENT quantities, because the natural tidy-up is a
  // single `gap` covering both — which silently drags the stacked separation down to
  // the 4pt facing gap and reopens the band above. They are guarded separately
  // because they answer to different neighbours (the AdherenceChipRow shape).
  it('the facing gap and the stacked gap are not the same number', () => {
    const { getByTestId } = renderConfirm();
    const pair = flat(getByTestId('confirm-chip-pair'));
    const columnGap = pair.columnGap ?? pair.gap ?? 0;
    const rowGap = pair.rowGap ?? pair.gap ?? 0;

    expect(rowGap).toBeGreaterThan(columnGap);
  });

  // The pair sits at the row's right edge when it fits. Once it wraps it spans the
  // whole line, so without this the chips fall left — detached from where the control
  // lives in every other state. Not carried by the `marginLeft: 'auto'` it replaced:
  // timeMain is flexGrow:1 and absorbs the row's free space, so that margin resolved
  // to zero in every state (which is also why the left chip yields no reach, CUL-688)
  // and only looked like it was doing the alignment.
  it('right-alignment survives the wrap', () => {
    const { getByTestId } = renderConfirm();
    expect(flat(getByTestId('confirm-chip-pair')).justifyContent).toBe('flex-end');
  });
});


// CUL-3160 — the choice travels. The motion itself is pinned in `choiceMotion.test.ts`;
// here: the tick fires on a real change only, the chips hand their paint to the fill and
// back, and the time line keeps one true copy for assistive tech while it crosses.
describe('SimpleEventConfirm — the Saw it / Found it choice travels (CUL-3160)', () => {
  const layout = (x: number, width: number) => ({ nativeEvent: { layout: { x, y: 0, width, height: 32 } } });
  afterEach(() => {
    useReducedMotionStore.setState({ reduceMotion: null });
    jest.restoreAllMocks();
  });

  it('ticks on a change of classifier, never on a re-tap of the selected chip', () => {
    const { getByTestId } = renderConfirm('vomit');
    fireEvent.press(getByTestId('chip-saw'));
    expect(selectChip).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('chip-found'));
    expect(selectChip).toHaveBeenCalledTimes(1);
    fireEvent.press(getByTestId('chip-found'));
    expect(selectChip).toHaveBeenCalledTimes(1);
    fireEvent.press(getByTestId('chip-saw'));
    expect(selectChip).toHaveBeenCalledTimes(2);
  });

  it('with motion on, the fill carries the selection between the chips and the old words cross out', () => {
    useReducedMotionStore.setState({ reduceMotion: false });
    // Jest finishes a native-driver animation at once; hold it so the flight is visible.
    const held = { start: () => {}, stop: () => {}, reset: () => {} } as never;
    jest.spyOn(Animated, 'spring').mockReturnValue(held);
    jest.spyOn(Animated, 'timing').mockReturnValue(held);
    const { getByTestId, queryByTestId } = renderConfirm('vomit');
    act(() => {
      getByTestId('chip-saw').props.onLayout(layout(0, 70));
      getByTestId('chip-found').props.onLayout(layout(74, 86));
    });
    expect(queryByTestId('chip-fill')).toBeNull();
    expect(flat(getByTestId('chip-saw')).borderColor).not.toBe(theme.colorBorder);

    fireEvent.press(getByTestId('chip-found'));
    // In flight: neither chip paints, one fill does, and the record's state is already
    // the new one for assistive tech.
    expect(getByTestId('chip-fill')).toBeTruthy();
    expect(flat(getByTestId('chip-saw')).borderColor).toBe(theme.colorBorder);
    expect(flat(getByTestId('chip-found')).borderColor).toBe(theme.colorBorder);
    expect(getByTestId('chip-found').props.accessibilityState).toMatchObject({ selected: true });
    expect(getByTestId('chip-found').props.accessibilityRole).toBe('radio');
    const outgoing = getByTestId('confirm-time-line-outgoing', { includeHiddenElements: true });
    expect(outgoing.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(outgoing.props.accessibilityElementsHidden).toBe(true);
  });

  it('under Reduce Motion the swap is instant: no fill, no held words', () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    const { getByTestId, queryByTestId } = renderConfirm('vomit');
    act(() => {
      getByTestId('chip-saw').props.onLayout(layout(0, 70));
      getByTestId('chip-found').props.onLayout(layout(74, 86));
    });
    fireEvent.press(getByTestId('chip-found'));
    expect(queryByTestId('chip-fill')).toBeNull();
    expect(queryByTestId('confirm-time-line-outgoing', { includeHiddenElements: true })).toBeNull();
    expect(flat(getByTestId('chip-found')).borderColor).not.toBe(theme.colorBorder);
  });
});

// ── CUL-3162 (Delight PR-03): Log it becomes its own check ──────────────────────
// Two rules, both clinical: the check is drawn only for a log that SAVED (the commit
// gate), and a symptom is never celebrated (the tone split, CUL-1632).
// The return jumps three hours but stops before local midnight: past 9 PM a full jump
// crosses into tomorrow, and "Today" honestly becomes "Yesterday" though the time held.
function laterTheSameDay(): number {
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 0, 0);
  return Math.max(Date.now(), Math.min(Date.now() + 3 * 60 * 60 * 1000, endOfDay.getTime()));
}

describe('Log it becomes its own check (CUL-3162)', () => {
  const hidden = { includeHiddenElements: true } as const;
  afterEach(() => {
    useReducedMotionStore.setState({ reduceMotion: null });
  });

  it('draws no check before the write commits, and the check once it has', async () => {
    useReducedMotionStore.setState({ reduceMotion: false });
    let resolveWrite: (v: unknown) => void = () => {};
    mockInsert.mockImplementationOnce(() => new Promise((r) => { resolveWrite = r; }));
    const { getByText, queryByTestId, onLogged } = renderConfirm('vomit');
    fireEvent.press(getByText('Log it'));
    // Tapped and pressed, the write in flight: no check, no commit handed up.
    await act(async () => {});
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(queryByTestId('log-it-check', hidden)).toBeNull();
    expect(onLogged).not.toHaveBeenCalled();
    await act(async () => {
      resolveWrite({ eventId: 'e1', occurredAtIso: '2026-08-13T17:33:00.000Z', now: '2026-08-13T17:33:00.000Z' });
    });
    expect(onLogged).toHaveBeenCalledTimes(1);
    expect(queryByTestId('log-it-check', hidden)).not.toBeNull();
  });

  it('a failed write never draws a check: the pill returns to Log it with the alert', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockInsert.mockRejectedValueOnce(new Error('offline'));
    const { getByText, queryByTestId, onLogged } = renderConfirm('vomit');
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(alertSpy).toHaveBeenCalledWith("Couldn't save that", 'Something went wrong. Please try again.');
    expect(onLogged).not.toHaveBeenCalled();
    expect(queryByTestId('log-it-check', hidden)).toBeNull();
    // Live again for the retry: the label is back, the pill is still the button.
    expect(getByText('Log it')).toBeTruthy();
    alertSpy.mockRestore();
  });

  it('once committed, the inputs leave the accessibility tree and the beat renders under the bar', async () => {
    const onLogged = jest.fn();
    const { getByText, getByTestId, rerender } = render(
      <SimpleEventConfirm type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={onLogged} />,
    );
    await act(async () => { fireEvent.press(getByText('Log it')); });
    rerender(
      <SimpleEventConfirm
        type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={onLogged}
        beat={<Text testID="the-beat">beat</Text>}
      />,
    );
    expect(getByTestId('the-beat')).toBeTruthy();
    expect(getByTestId('confirm-rows', hidden).props.importantForAccessibility).toBe('no-hide-descendants');
    expect(getByTestId('confirm-rows', hidden).props.pointerEvents).toBe('none');
    expect(getByTestId('confirm-log-it', hidden).props.accessibilityElementsHidden).toBe(true);
  });

  // The tone split. `commitToneOf` is the one rule; this pins that the pill asks it.
  it.each(['vomit', 'diarrhea', 'cough', 'lethargy', 'other'])(
    'a %s commit is the plain check: no gold',
    async (type) => {
      useReducedMotionStore.setState({ reduceMotion: false });
      const { getByText, queryByTestId } = renderConfirm(type);
      await act(async () => { fireEvent.press(getByText('Log it')); });
      expect(queryByTestId('log-it-check', hidden)).not.toBeNull();
      expect(queryByTestId('log-it-glow', hidden)).toBeNull();
    },
  );

  it('a normal stool commit carries the gold', async () => {
    useReducedMotionStore.setState({ reduceMotion: false });
    const { getByText, queryByTestId } = renderConfirm('stool_normal');
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(queryByTestId('log-it-glow', hidden)).not.toBeNull();
  });

  it('Reduce Motion: a normal stool is the check at rest, no gold and no close', async () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    const { getByText, queryByTestId } = renderConfirm('stool_normal');
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(queryByTestId('log-it-check', hidden)).not.toBeNull();
    expect(queryByTestId('log-it-glow', hidden)).toBeNull();
  });

  it('the inputs go inert at the tap, while the write is in flight, and come back if it fails', async () => {
    let rejectWrite: (e: Error) => void = () => {};
    mockInsert.mockImplementationOnce(() => new Promise((_, rej) => { rejectWrite = rej; }));
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { getByText, getByTestId, UNSAFE_getByType } = renderConfirm('vomit');
    fireEvent.press(getByText('Log it'));
    await act(async () => {});
    expect(getByTestId('confirm-rows').props.pointerEvents).toBe('none');
    expect(UNSAFE_getByType(require('react-native').TextInput).props.editable).toBe(false);
    await act(async () => { rejectWrite(new Error('offline')); });
    expect(getByTestId('confirm-rows').props.pointerEvents).toBe('auto');
    expect(UNSAFE_getByType(require('react-native').TextInput).props.editable).toBe(true);
    alertSpy.mockRestore();
  });

  // The two tests below move the clock three hours on. Within three hours of local midnight
  // that jump lands on the next day, and "Today" correctly becomes "Yesterday" while the time
  // itself stays put, so the day word is left out of what must not move (C-29, the time axis).
  const clockOf = (line: string) => line.replace(/^(Today|Yesterday)/, '<day>');

  it('coming back to the app while the write is in flight never moves the time it took', async () => {
    let resolveWrite: (v: unknown) => void = () => {};
    mockInsert.mockImplementationOnce(() => new Promise((r) => { resolveWrite = r; }));
    const { getByText, getByTestId, rerender } = renderConfirm('vomit');
    const timeText = () => clockOf(within(getByTestId('confirm-time-line', hidden)).getAllByText(/./, hidden).map((n) => String(n.props.children)).join('|'));
    const before = timeText();
    fireEvent.press(getByText('Log it'));
    await act(async () => {});
    jest.useFakeTimers({ now: laterTheSameDay(), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      mockedAppActive.mockReturnValue(false);
      rerender(<SimpleEventConfirm type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={jest.fn()} />);
      mockedAppActive.mockReturnValue(true);
      rerender(<SimpleEventConfirm type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={jest.fn()} />);
      expect(timeText()).toBe(before);
    } finally {
      jest.useRealTimers();
    }
    await act(async () => {
      resolveWrite({ eventId: 'e1', occurredAtIso: '2026-08-13T17:33:00.000Z', now: '2026-08-13T17:33:00.000Z' });
    });
  });

  it('coming back to the app after the commit never moves the receipt\'s time', async () => {
    const { getByText, getByTestId, rerender } = renderConfirm('vomit');
    await act(async () => { fireEvent.press(getByText('Log it')); });
    const timeText = () => clockOf(within(getByTestId('confirm-time-line', hidden)).getAllByText(/./, hidden).map((n) => String(n.props.children)).join('|'));
    const before = timeText();
    jest.useFakeTimers({ now: laterTheSameDay(), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      mockedAppActive.mockReturnValue(false);
      rerender(<SimpleEventConfirm type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={jest.fn()} />);
      mockedAppActive.mockReturnValue(true);
      rerender(<SimpleEventConfirm type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={jest.fn()} />);
      expect(timeText()).toBe(before);
    } finally {
      jest.useRealTimers();
    }
  });

  it('the sentence beside the check is the one the write carried, frozen at the commit', async () => {
    // The real insert returns the instant it was handed (`lib/simpleEvent`), so the
    // fixture echoes it: a fixed ISO here would be a row production cannot write.
    mockInsert.mockImplementationOnce(async (p: { occurredAt: Date }) => ({
      eventId: 'e1', occurredAtIso: p.occurredAt.toISOString(), now: p.occurredAt.toISOString(),
    }));
    const { getByText, getAllByText } = renderConfirm('vomit');
    const before = getAllByText(/^Vomit · /, hidden)[0].props.children;
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(getAllByText(/^Vomit · /, hidden)[0].props.children).toBe(before);
  });
});

// ── A saved log never reads as a failed save (CUL-3177) ──────────────────────
//
// The try is split at the write. A throw AFTER insertSimpleEvent resolved happens to
// a row already on disk: it must not say "Couldn't save that", must not hand the pill
// back, and a second tap must not write a second row for the same episode.
describe('A saved log never reads as a failed save (CUL-3177)', () => {
  const hidden = { includeHiddenElements: true } as const;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useEventStore } = require('../../store/eventStore');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const completionCard = require('../../lib/completionCard');
  const realPrepend = useEventStore.getState().prependEvent;
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    useEventStore.setState({ prependEvent: realPrepend });
    jest.restoreAllMocks();
  });

  async function tapTwice(getByText: (t: string) => unknown, getByTestId: (id: string, o?: object) => any) {
    await act(async () => { fireEvent.press(getByText('Log it') as never); });
    await act(async () => { fireEvent.press(getByTestId('confirm-log-it', hidden)); });
  }

  const afterTheWrite: Array<[string, (onLogged: jest.Mock) => void]> = [
    ['the timeline row', () => {
      useEventStore.setState({ prependEvent: () => { throw new Error('store'); } });
    }],
    ['the receipt', () => {
      jest.spyOn(completionCard, 'summarizeLoggedRecord').mockImplementation(() => { throw new Error('bad iso'); });
    }],
    ['the host beat', (onLogged) => {
      onLogged.mockImplementation(() => { throw new Error('host'); });
    }],
  ];

  it.each(afterTheWrite)(
    'a throw in %s: no failure alert, the check is drawn, a second tap writes nothing',
    async (_label, breakIt) => {
      const onLogged = jest.fn();
      breakIt(onLogged);
      const { getByText, getByTestId, queryByTestId } = render(
        <SimpleEventConfirm type="vomit" petId="p1" petName="Nyx" onBack={jest.fn()} onLogged={onLogged} />,
      );
      await tapTwice(getByText, getByTestId);
      expect(mockInsert).toHaveBeenCalledTimes(1);
      expect(alertSpy).not.toHaveBeenCalled();
      expect(queryByTestId('log-it-check', hidden)).not.toBeNull();
    },
  );

  it('the receipt failing leaves the pill on its live sentence, never blank', async () => {
    jest.spyOn(completionCard, 'summarizeLoggedRecord').mockImplementation(() => { throw new Error('bad iso'); });
    const { getByText, getByTestId } = renderConfirm('vomit');
    const sentence = () => within(getByTestId('confirm-log-it', hidden)).getAllByText(/Vomit/, hidden)[0].props.children;
    const before = sentence();
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(before).toMatch(/Vomit · /);
    expect(sentence()).toBe(before);
  });

  it('a throw from the write itself still alerts, and the retry writes once more', async () => {
    mockInsert.mockRejectedValueOnce(new Error('offline'));
    const { getByText, onLogged } = renderConfirm('vomit');
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(alertSpy).toHaveBeenCalledWith("Couldn't save that", 'Something went wrong. Please try again.');
    expect(onLogged).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(getByText('Log it')); });
    expect(mockInsert).toHaveBeenCalledTimes(2);
    expect(onLogged).toHaveBeenCalledTimes(1);
  });
});

describe('the note box says where the note goes (CUL-3334)', () => {
  it.each([
    ['cough', 'Printed on the vet report.'],
    ['stool_normal', 'May be printed on the vet report, with a photo.'],
    ['other', 'Not printed on the vet report.'],
  ])('%s', (type, cue) => {
    const { getAllByText } = renderConfirm(type);
    expect(getAllByText(/printed on the vet report/i).map((n) => n.props.children)).toEqual([cue]);
  });
});
