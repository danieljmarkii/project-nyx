// The in-sheet completion beat — the R2 register (`docs/nyx-app-polish-requirements.md`
// §5). CUL-614 gave it a sentence worth testing; CUL-964 gave it the way back the R1
// named card has carried since CUL-612, and moved its clock and its haptic into
// `momentStore` to get there.
//
// WHAT THIS SUITE IS NOW ABOUT. Until CUL-964 this beat was the ONE completion surface
// that did not go through the register, so the two rules the store enforces centrally —
// the §5.6 tone split and §5's sentence rule — were re-implemented here and this file
// existed to keep the second copy honest. That copy is gone: the store owns the tone
// split again, and the assertion below is the inverse of the one it replaces (the beat
// must NOT fire its own, or every symptom log buzzes twice). What is left here is what
// this component genuinely owns: that Undo is on screen for every tone, that it reaches
// the ONE shared reversal, that the dwell it no longer owns still stops under a finger,
// and that a record carrying something unrepeatable is named before it is destroyed.
//
// The store is REAL here, deliberately — the point of the change is that the beat and
// the register agree, and a mocked store cannot fail that way. Only the store's own
// boundaries are mocked, exactly as `store/momentStore.test.ts` mocks them: the verbs
// (this suite is about WHICH moment fires; `lib/haptics.test.ts` owns verb→pattern) and
// the reversal (`lib/undoLog` pulls in `lib/sync` → `lib/supabase`, which throws at
// import time without env; `lib/undoLog.test.ts` owns what the reversal writes).
jest.mock('../../lib/haptics', () => ({
  commitRoutine: jest.fn(),
  commitSymptom: jest.fn(),
  selectChip: jest.fn(),
  destructiveConfirm: jest.fn(),
}));
jest.mock('../../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn(async () => {}) }));
// `lib/completionCard` (the removal line + the gate's copy) reaches `lib/weight`, which
// imports the client and throws at import time without env — the same stub the named
// card's suite uses, for the same reason: nothing here talks to the network.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
// CUL-3256: the Undo asks the record for its live videos and links at the tap. Zero by
// default, so every case below reads as a log that carries none; the cases that land one
// set it. The reader itself is `lib/removeLinkCounts.test.ts`'s.
const mockUndoLinkCounts = jest.fn();
jest.mock('../../lib/removeLinkCounts', () => ({
  readUndoLinkCounts: (...a: unknown[]) => mockUndoLinkCounts(...a),
}));
beforeEach(() => { mockUndoLinkCounts.mockReset().mockResolvedValue({ videos: 0, links: 0 }); });
jest.mock('../../lib/trialContaminant', () => ({
  forgetFlaggedFoodInTrial: jest.fn(async () => {}),
}));
jest.mock('../../store/eventStore', () => ({
  useEventStore: { getState: () => ({ removeFromToday: jest.fn() }) },
}));
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: jest.fn(() => false) }));

import { render, fireEvent, act } from '@testing-library/react-native';
import { Alert, Animated, StyleSheet } from 'react-native';
import { logItUndoDelayMs } from '../motion/completionMotion';
import { commitRoutine, commitSymptom, destructiveConfirm } from '../../lib/haptics';
import { reverseLoggedEvent } from '../../lib/undoLog';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useMomentStore, SHEET_BEAT_DWELL_MS, REMOVED_DURATION_MS, sheetBeatDwellMs } from '../../store/momentStore';
import type { MomentTone, SheetBeatPayload } from '../../store/momentStore';
import { SheetLogBeat } from './SheetLogBeat';

const mockedReducedMotion = useReducedMotion as jest.Mock;
const UNDO_LABEL = 'Undo — remove this log';
const SENTENCE = 'Vomit · found by 5:33 PM';

/** Put a beat on the register the way the sheet does, then render the component that
 *  paints it. One helper so no test can accidentally render a beat the store never
 *  took — which is the one state this component treats as "the register is done". */
function showAndRender(
  over: Partial<Omit<SheetBeatPayload, 'kind'>> = {},
  props: { tone?: MomentTone; title?: string; petName?: string; onDone?: (removed: boolean) => void } = {},
) {
  const payload = {
    tone: (props.tone ?? 'calm') as MomentTone,
    eventId: 'e1',
    occurredAt: '2026-09-14T17:33:00.000Z',
    ...over,
  };
  act(() => { useMomentStore.getState().showSheetBeat(payload); });
  return render(
    <SheetLogBeat onOpenRaisedRead={jest.fn()}
      tone={props.tone ?? 'calm'}
      title={props.title ?? SENTENCE}
      petName={props.petName ?? 'Nyx'}
      eventId={payload.eventId}
      onDone={props.onDone ?? jest.fn()}
    />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedReducedMotion.mockReturnValue(false);
  // CUL-3162: the line under the bar fades in after the pill's check, on a delayed native
  // timing jest never finishes. Settle it at once here, so every test below reads the
  // register as shipped; the line's own block holds the fade mid-flight on purpose.
  jest.spyOn(Animated, 'timing').mockImplementation(((value: Animated.Value, config: { toValue: number }) => ({
    start: (cb?: (r: { finished: boolean }) => void) => { value.setValue(config.toValue); cb?.({ finished: true }); },
    stop: () => {},
    reset: () => {},
  })) as never);
  act(() => { useMomentStore.getState().hide(); });
  useMomentStore.setState({ visible: false, payload: null, removed: false });
});

afterEach(() => {
  // Clears the register's live timers — the removal dwell is armed for real here.
  act(() => { useMomentStore.getState().hide(); });
  (Animated.timing as unknown as jest.SpyInstance).mockRestore?.();
});

describe('the tone split now belongs to the register (§5.6)', () => {
  it('a SYMPTOM commit takes the single soft tap, and the beat does not fire a second one', () => {
    // The load-bearing half twice over. A 2am vomit log is acknowledged, never
    // congratulated — the same reasoning that withholds the gold glow from the 'calm'
    // beat. And `toHaveBeenCalledTimes(1)` is the de-duplication proof: this component
    // used to play the split itself in a mount effect, so a restored copy would buzz
    // twice for one commit and reads here as 2, not as a silent duplication.
    showAndRender({}, { tone: 'calm' });
    expect(commitSymptom).toHaveBeenCalledTimes(1);
    expect(commitRoutine).not.toHaveBeenCalled();
  });

  it('a routine commit takes the success pattern, once', () => {
    showAndRender({ tone: 'celebrate' }, { tone: 'celebrate' });
    expect(commitRoutine).toHaveBeenCalledTimes(1);
    expect(commitSymptom).not.toHaveBeenCalled();
  });

  it('still fires under Reduce Motion — touch is not motion', () => {
    // An owner who turned off animation did not ask to stop being told their log
    // landed, and under Reduce Motion the beat has no spring to announce itself with,
    // so the haptic carries MORE of the confirmation there, not less. It survives the
    // move because the register fires at reveal and has never known about motion.
    mockedReducedMotion.mockReturnValue(true);
    showAndRender({}, { tone: 'calm' });
    expect(commitSymptom).toHaveBeenCalledTimes(1);
  });
});

describe('what the beat says (§5 sentence rule + nyx-voice)', () => {
  it('speaks the record it was given, and names the pet it landed on', () => {
    // CUL-3162: the sentence is DRAWN on the confirm's pill above this line (the
    // receipt), so the beat does not draw it twice; it still SPEAKS it, with the pet.
    const { getByText, getByLabelText, queryByText } = showAndRender();
    expect(getByLabelText(`${SENTENCE}. Saved to Nyx’s record`)).toBeTruthy();
    expect(getByText('Saved to Nyx’s record')).toBeTruthy();
    expect(queryByText(SENTENCE)).toBeNull();
  });

  it('draws no check and no gold of its own: the one check is on the pill (CUL-3162)', () => {
    const celebrate = showAndRender({ tone: 'celebrate' }, { tone: 'celebrate' });
    expect(celebrate.UNSAFE_queryAllByType(require('react-native-svg').Svg)).toHaveLength(0);
  });

  it('announces both lines to a screen reader as one polite live region', () => {
    const { getByLabelText } = showAndRender(
      { tone: 'celebrate' },
      { tone: 'celebrate', title: 'Weight · 12.4 lbs' },
    );
    expect(getByLabelText('Weight · 12.4 lbs. Saved to Nyx’s record')).toBeTruthy();
  });
});

describe('Undo (CUL-964 — the R1 rule, inherited)', () => {
  it.each<MomentTone>(['calm', 'celebrate'])(
    'renders on the %s tone — unconditionally, as on the named card',
    (tone) => {
      // The house rule verbatim: an affordance that disappears on the records that
      // need it most is not a safety net. There is no gate on this control, and this
      // is the test that would fail if one were added for the "quiet" tone.
      const { getByLabelText } = showAndRender({ tone }, { tone });
      expect(getByLabelText(UNDO_LABEL)).toBeTruthy();
    },
  );

  it('reaches the ONE shared reversal, exactly once, for the row on screen', async () => {
    const { getByLabelText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    // C-20: `reverseLoggedEvent`, never `softDeleteEvent`. Asserting the ARGUMENT as
    // well as the count, because the id is what the register checks its own payload
    // against — a beat that removed some other row would satisfy a bare count.
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    // The rigid tap fires on the confirm, and the confirm here IS the tap (§5.6).
    expect(destructiveConfirm).toHaveBeenCalledTimes(1);
  });

  it('a second tap racing the first does not issue a second delete', async () => {
    const { getByLabelText } = showAndRender();
    await act(async () => {
      fireEvent.press(getByLabelText(UNDO_LABEL));
      fireEvent.press(getByLabelText(UNDO_LABEL));
    });
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
  });

  it('swaps to the quiet removal line, and the control goes ABSENT', async () => {
    const { getByLabelText, queryByLabelText, getByText, queryByText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(getByText('Removed')).toBeTruthy();
    expect(getByText('Taken out of Nyx’s record')).toBeTruthy();
    expect(queryByText(SENTENCE)).toBeNull();
    // Absent, not disabled: a live "Undo" beside the word "Removed" offers to reverse
    // a row that is no longer in the record (C-7).
    expect(queryByLabelText(UNDO_LABEL)).toBeNull();
  });

  it('a beat the register has already replaced removes nothing', async () => {
    // The staleness guard as the STORE enforces it: `undo()` is handed the id this
    // beat rendered, and refuses once that is no longer the payload on screen.
    const { getByLabelText } = showAndRender();
    act(() => {
      useMomentStore.getState().showSheetBeat({
        tone: 'calm', eventId: 'e2', occurredAt: '2026-09-14T18:00:00.000Z',
      });
    });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
  });

  it('never says "Removed" about a row that is still in the record', async () => {
    // The staleness guard from THIS component's side, and the half the store cannot
    // cover. `removed` is a flag on the register, not on a payload, so a beat that
    // read it without checking WHOSE removal it describes would paint the removal
    // line over a log that is still saved — "the one unrecoverable lie this surface
    // can tell", in the named card's words, and it would then report that reversal to
    // its host and swallow a landing the owner was owed.
    //
    // Unreachable through the sheet today (it is modal, one commit at a time), which
    // is exactly why it is asserted against the register's contract rather than
    // through the host: `present()` swaps the payload IN PLACE, and this component is
    // written to that contract.
    const onDone = jest.fn();
    const { getByText, queryByText } = showAndRender({}, { onDone });
    act(() => {
      useMomentStore.getState().showSheetBeat({
        tone: 'calm', eventId: 'e2', occurredAt: '2026-09-14T18:00:00.000Z',
      });
    });
    await act(async () => { await useMomentStore.getState().undo('e2'); });
    expect(queryByText('Removed')).toBeNull();
    expect(getByText('Saved to Nyx’s record')).toBeTruthy();
    expect(onDone).toHaveBeenLastCalledWith(false);
  });
});

describe('the confirm gate — what this removal takes with it (CUL-645 / CUL-869)', () => {
  let alertSpy: jest.SpyInstance;
  beforeEach(() => { alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
  afterEach(() => { alertSpy.mockRestore(); });

  /** Run the dialog's destructive button, the way the owner would. */
  async function confirmRemove() {
    const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    const remove = buttons.find((b) => b.text === 'Remove');
    await act(async () => { remove?.onPress?.(); });
  }

  it('a bare record is removed on the one tap — the tap IS the confirm', async () => {
    const { getByLabelText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
  });

  it('a PHOTOGRAPHED record asks first, and names the photo', async () => {
    const { getByLabelText } = showAndRender({ hasAttachment: true });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    // Nothing is destroyed before the answer — the whole point of the gate.
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    expect(alertSpy.mock.calls[0][0]).toBe('Remove this log?');
    expect(alertSpy.mock.calls[0][1]).toBe('The photo you attached goes with it.');
    await confirmRemove();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
  });

  it('a record carrying BOTH a photo and a note names both', async () => {
    // Composed, never branched: the sheet confirm is the one path that can produce
    // both, and a body that silently dropped one is the defect the gate exists for.
    const { getByLabelText } = showAndRender({ hasAttachment: true, hasNote: true });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy.mock.calls[0][1]).toBe(
      'The photo you attached and the note you wrote go with it.',
    );
  });

  it('a NOTE alone asks too — the sentence she typed is not recreatable either', async () => {
    const { getByLabelText } = showAndRender({ hasNote: true });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy.mock.calls[0][1]).toBe('The note you wrote goes with it.');
  });

  it('holds the beat open across the dialog, even though the finger has lifted', async () => {
    // THE SEAM. The root pause is wired to touch, so the owner's finger lifts the
    // instant the dialog appears. A bare touch-end release would hand back a full 5s
    // window and the beat would dismiss out from under a dialog the owner is still
    // reading — `undo()` then refuses on `!visible` and the log survives a removal
    // they authorised, which is the failure the gate's pause exists to prevent.
    //
    // Driven as the real gesture: touch-start, press, touch-end, then WAIT. Pressing
    // without the surrounding touch events would test a beat nobody touched.
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const { getByLabelText } = showAndRender({ hasAttachment: true }, { onDone });
      const undoControl = getByLabelText(UNDO_LABEL);
      fireEvent(undoControl, 'touchStart');
      await act(async () => { fireEvent.press(undoControl); });
      fireEvent(undoControl, 'touchEnd');
      act(() => { jest.advanceTimersByTime(20000 - 1000); });
      expect(onDone).not.toHaveBeenCalled();
      // And the confirm still lands — not an 'ignored' against a beat that left.
      const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
      act(() => { buttons.find((b) => b.text === 'Remove')?.onPress?.(); });
      expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('“Keep it” destroys nothing and hands the beat’s clock back', async () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const { getByLabelText } = showAndRender({ hasAttachment: true }, { onDone });
      const undoControl = getByLabelText(UNDO_LABEL);
      fireEvent(undoControl, 'touchStart');
      await act(async () => { fireEvent.press(undoControl); });
      fireEvent(undoControl, 'touchEnd');
      const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
      act(() => { buttons.find((b) => b.text === 'Keep it')?.onPress?.(); });
      expect(reverseLoggedEvent).not.toHaveBeenCalled();
      // The gate paused the dwell; cancelling must re-arm it, or the beat sits on the
      // owner's screen until the pause ceiling gives up ~20s later.
      act(() => { jest.advanceTimersByTime(6000); });
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a touch AFTER cancelling still releases — the gate flag does not stick', async () => {
    // The other half of the conditional release, and the one a "Keep it" test alone
    // cannot see: cancelling re-arms the clock directly, so a stale flag is invisible
    // until the NEXT gesture, where it swallows the release and strands the beat on
    // the owner's screen until the pause ceiling gives up 20s later.
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const { getByLabelText } = showAndRender({ hasAttachment: true }, { onDone });
      const undoControl = getByLabelText(UNDO_LABEL);
      await act(async () => { fireEvent.press(undoControl); });
      const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
      act(() => { buttons.find((b) => b.text === 'Keep it')?.onPress?.(); });
      // A second, ordinary gesture on the beat — read it, lift, let it go.
      fireEvent(undoControl, 'touchStart');
      act(() => { jest.advanceTimersByTime(1000); });
      fireEvent(undoControl, 'touchEnd');
      act(() => { jest.advanceTimersByTime(6000); });
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});


// CUL-3256: a link can land on the log while this beat and its Undo are up. Log it now
// writes the held link after the log's own confirm (`lib/logItNow.ts`); Share to Culprit
// lands a shared link on the confirmed log. So the beat asks the record at the Undo tap,
// as both Removes do, and names what it finds with Remove's own words (CUL-3244).
describe('a video or link on the log, read at the Undo tap (CUL-3256)', () => {
  let alertSpy: jest.SpyInstance;
  beforeEach(() => { alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
  afterEach(() => { alertSpy.mockRestore(); });

  // CUL-3264 (PM ruling (b), 2026-12-21): a link is recreatable, so a link alone keeps the
  // one-tap Undo and the Removed line names it instead of a confirm asking first.
  it('Log it now: a lone link that lands after the beat is up goes on the one tap, and the Removed line names it', async () => {
    const { getByLabelText, getByText } = showAndRender();
    // The beat is up over a bare log; nothing has been asked yet.
    expect(mockUndoLinkCounts).not.toHaveBeenCalled();
    // Then Log it now's write lands on this log, under the beat.
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 1 });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(mockUndoLinkCounts).toHaveBeenCalledWith('e1');
    expect(alertSpy).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    getByText('Removed');
    getByText('Taken out of Nyx’s record. Its link went with it.');
  });

  it('several links go on the one tap too, counted on the Removed line', async () => {
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 3 });
    const { getByLabelText, getByText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    getByText('Taken out of Nyx’s record. Its 3 links went with it.');
  });

  it('a phone clip alone still asks first, in today’s words', async () => {
    mockUndoLinkCounts.mockResolvedValue({ videos: 1, links: 0 });
    const { getByLabelText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy.mock.calls[0][0]).toBe('Remove this log?');
    expect(alertSpy.mock.calls[0][1]).toBe('Its video goes with it.');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
  });

  it('a phone clip beside a link still asks first, naming both, and the Removed line is today’s', async () => {
    mockUndoLinkCounts.mockResolvedValue({ videos: 1, links: 1 });
    const { getByLabelText, getByText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy.mock.calls[0][1]).toBe('Its 2 videos and links go with it.');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
    const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    await act(async () => { buttons.find((b) => b.text === 'Remove')?.onPress?.(); });
    expect(reverseLoggedEvent).toHaveBeenCalledWith('e1', { purgePhotos: true });
    getByText('Taken out of Nyx’s record');
  });

  it('Share to Culprit: a link on the confirmed log is named beside its photo, in one sentence', async () => {
    mockUndoLinkCounts.mockResolvedValue({ videos: 0, links: 1 });
    const { getByLabelText } = showAndRender({ hasAttachment: true });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy.mock.calls[0][1]).toBe('The photo you attached and its link go with it.');
  });

  it('a log with none still removes on the one tap, after asking', async () => {
    const { getByLabelText, getByText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(mockUndoLinkCounts).toHaveBeenCalledWith('e1');
    expect(alertSpy).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    getByText('Taken out of Nyx’s record');
  });

  it('a count that could not be read asks, hedged, rather than removing in one tap', async () => {
    mockUndoLinkCounts.mockResolvedValue(null);
    const { getByLabelText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(alertSpy.mock.calls[0][1]).toBe('Any videos or links on it go with it.');
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
  });

  it('a second tap while the count is out raises one dialog, and removes nothing', async () => {
    let answer: (v: { videos: number; links: number }) => void = () => {};
    mockUndoLinkCounts.mockImplementation(() => new Promise((r) => { answer = r; }));
    const { getByLabelText } = showAndRender();
    await act(async () => {
      fireEvent.press(getByLabelText(UNDO_LABEL));
      fireEvent.press(getByLabelText(UNDO_LABEL));
    });
    expect(mockUndoLinkCounts).toHaveBeenCalledTimes(1);
    await act(async () => { answer({ videos: 1, links: 0 }); });
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
  });

  it('a beat replaced during the read asks nothing and removes nothing', async () => {
    let answer: (v: { videos: number; links: number }) => void = () => {};
    mockUndoLinkCounts.mockImplementation(() => new Promise((r) => { answer = r; }));
    const { getByLabelText } = showAndRender();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    act(() => {
      useMomentStore.getState().showSheetBeat({ tone: 'calm', eventId: 'e2', occurredAt: '2026-09-14T18:00:00.000Z' });
    });
    await act(async () => { answer({ videos: 0, links: 1 }); });
    expect(alertSpy).not.toHaveBeenCalled();
    expect(reverseLoggedEvent).not.toHaveBeenCalled();
  });

  it('holds the beat open while the count is read, even past its dwell', async () => {
    jest.useFakeTimers();
    try {
      let answer: (v: { videos: number; links: number }) => void = () => {};
      mockUndoLinkCounts.mockImplementation(() => new Promise((r) => { answer = r; }));
      const onDone = jest.fn();
      const { getByLabelText } = showAndRender({}, { onDone });
      const undoControl = getByLabelText(UNDO_LABEL);
      fireEvent(undoControl, 'touchStart');
      await act(async () => { fireEvent.press(undoControl); });
      // The finger lifts while the read is out: the release must not hand the clock back.
      fireEvent(undoControl, 'touchEnd');
      act(() => { jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS * 3); });
      expect(onDone).not.toHaveBeenCalled();
      await act(async () => { answer({ videos: 1, links: 0 }); });
      const buttons = alertSpy.mock.calls[0][2] as { text: string; onPress?: () => void }[];
      await act(async () => { buttons.find((b) => b.text === 'Remove')?.onPress?.(); });
      expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});
describe('the dwell — the register owns the clock, the beat only reports the end', () => {
  it('does not end the beat before the register has TAKEN it', () => {
    // The `armed` latch, and the only case that exercises it. The dismissal watcher
    // reads "the register is not showing my payload" — which is true both when the
    // beat is over and when it never started, and the two failure modes are opposite:
    // unlatched, a beat whose payload has not landed fires `onDone` on its first frame
    // and closes the sheet before a word of the record is read.
    //
    // Every other test here goes through `showAndRender`, which shows first and
    // renders second — the host's ordering, and the reason this branch is otherwise
    // unreachable from the suite. Driven the wrong way round on purpose.
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      render(
        <SheetLogBeat onOpenRaisedRead={jest.fn()} tone="calm" title={SENTENCE} petName="Nyx" eventId="e1" onDone={onDone} />,
      );
      act(() => { jest.advanceTimersByTime(5000); });
      expect(onDone).not.toHaveBeenCalled();
      // The register takes it late; from here the beat behaves exactly as it always does.
      act(() => {
        useMomentStore.getState().showSheetBeat({
          tone: 'calm', eventId: 'e1', occurredAt: '2026-09-14T17:33:00.000Z',
        });
      });
      act(() => { jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS + 50); });
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onDone).toHaveBeenCalledWith(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('calls onDone once, after the sentence has been readable, with removed=false', () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      showAndRender({}, { onDone });
      // 1400ms was the pre-CUL-614 dwell, sized for the single word "Logged". A
      // sentence needs longer, so the beat must NOT have closed by then.
      act(() => { jest.advanceTimersByTime(1400); });
      expect(onDone).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS - 1400 + 50); });
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onDone).toHaveBeenCalledWith(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('PAUSES while the owner is touching it, and resets on release (§5 Dwell)', () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const { getByLabelText } = showAndRender({}, { onDone });
      // Fired on the CONTROL, not on the root: the wiring under test is that a touch
      // anywhere inside the beat reaches the root's handler, which is what covers the
      // reading pause with a finger resting on it rather than only a deliberate press.
      fireEvent(getByLabelText(UNDO_LABEL), 'touchStart');
      act(() => { jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS + 500); });
      expect(onDone).not.toHaveBeenCalled();
      fireEvent(getByLabelText(UNDO_LABEL), 'touchEnd');
      // The release hands back a full interactive window, not the scraps of the one
      // the gesture interrupted — the store's reset floor, inherited.
      act(() => { jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS + 100); });
      expect(onDone).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(5000); });
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports removed=true after an Undo, so the host does not push to a removed record', async () => {
    // G5 (CUL-802): a screen never shows a row that is no longer in the record. The
    // host lands a photographed vomit on its own record after the beat, and this flag
    // is the only thing standing between a reversal and that push.
    const onDone = jest.fn();
    const { getByLabelText } = showAndRender({ hasAttachment: false }, { onDone });
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    expect(onDone).not.toHaveBeenCalled();
    act(() => { useMomentStore.getState().hide(); });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(true);
  });

  it('holds the removal line for its own shorter dwell before ending the beat', async () => {
    jest.useFakeTimers();
    try {
      const onDone = jest.fn();
      const { getByLabelText, getByText } = showAndRender({}, { onDone });
      // `await act` rather than advancing the clock: the reversal is a promise, not a
      // timer, and the removal line only lands once it resolves.
      await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
      expect(getByText('Removed')).toBeTruthy();
      act(() => { jest.advanceTimersByTime(REMOVED_DURATION_MS - 100); });
      expect(onDone).not.toHaveBeenCalled();
      act(() => { jest.advanceTimersByTime(200); });
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

// ── CUL-1275 — the beat SPEAKS on iOS ─────────────────────────────────────────
//
// The label node's `accessibilityLiveRegion` is Android-only: inside the sheet on an
// iPhone the beat confirmed every save, and every Undo, in silence. These cases pin the
// iOS half — handed the node's own label, off on Android, and quiet once the register
// has moved on to another log.
describe('the VoiceOver announcement (CUL-1275)', () => {
  const { AccessibilityInfo, Platform } = jest.requireActual<typeof import('react-native')>('react-native');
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

  it('speaks the sentence and the pet the moment the beat lands — the node’s own label', () => {
    const { getByLabelText } = showAndRender();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(`${SENTENCE}. Saved to Nyx’s record`);
    expect(getByLabelText(`${SENTENCE}. Saved to Nyx’s record`).props.accessibilityLiveRegion).toBe('polite');
  });

  it('speaks the reversal when Undo lands', async () => {
    const view = showAndRender();
    announce.mockClear();
    await act(async () => { fireEvent.press(view.getByLabelText(UNDO_LABEL)); });
    expect(announce).toHaveBeenCalledWith('Removed. Taken out of Nyx’s record');
  });

  it('says nothing for a beat the register is not speaking for', () => {
    // The payload belongs to another log: this beat must not describe the row that
    // replaced it, on screen or out loud.
    act(() => {
      useMomentStore.getState().showSheetBeat({ tone: 'calm', eventId: 'other', occurredAt: '2026-09-14T17:33:00.000Z' });
    });
    render(
      <SheetLogBeat onOpenRaisedRead={jest.fn()} tone="calm" title={SENTENCE} petName="Nyx" eventId="e1" onDone={jest.fn()} />,
    );
    expect(announce).not.toHaveBeenCalled();
  });

  it('is silent on Android — the live region already speaks there', () => {
    Platform.OS = 'android';
    showAndRender();
    expect(announce).not.toHaveBeenCalled();
  });
});

// CUL-1835, frame D0 — the sheet is the default symptom path, so its beat offers the read too.
describe('SheetLogBeat — the read offer (frame D0)', () => {
  it('offers the read and hands the record to the host as the landing', () => {
    const onOpen = jest.fn();
    act(() => {
      useMomentStore.getState().showSheetBeat({
        tone: 'calm', eventId: 'e1', occurredAt: '2026-09-14T17:33:00.000Z', hasAttachment: true, offerRead: true,
      });
    });
    const view = render(
      <SheetLogBeat onOpenRaisedRead={onOpen} tone="calm" title={SENTENCE} petName="Nyx" eventId="e1" onDone={jest.fn()} />,
    );
    expect(view.getByText('Photo saved. Want an AI to describe it?')).toBeTruthy();
    fireEvent.press(view.getByTestId('named-card-read-offer'));
    expect(onOpen).toHaveBeenCalledWith('e1');
  });

  it('absent without the flag', () => {
    const view = showAndRender({ hasAttachment: true });
    expect(view.queryByTestId('named-card-read-offer')).toBeNull();
  });
});

// ── CUL-3162: the line under the bar waits for the pill's check; a call never waits ──
describe('the line under the bar (CUL-3162)', () => {
  const CALL = {
    eventId: 'e1', vomitAt: '2026-09-14T17:33:00.000Z', tier: 'call_now' as const,
    self: true, device: true, petId: 'p1', raised: [{ eventId: 'e1', tier: 'call_now' as const }],
  };
  type Held = { value: unknown; config: { delay?: number }; done?: (r: { finished: boolean }) => void };
  let held: Held[];
  beforeEach(() => {
    held = [];
    jest.spyOn(Animated, 'timing').mockImplementation(((value: unknown, config: { delay?: number }) => {
      const h: Held = { value, config };
      held.push(h);
      return { start: (cb?: (r: { finished: boolean }) => void) => { h.done = cb; }, stop: () => {}, reset: () => {} };
    }) as never);
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it('Undo cannot be tapped while it is still invisible, and goes live when the fade lands', () => {
    const { getByTestId } = showAndRender();
    expect(getByTestId('sheet-beat-undo', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
    // Nor by a screen reader: it waits for the fade too.
    expect(getByTestId('sheet-beat-undo', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
    const delayed = held.find((h) => h.config.delay === logItUndoDelayMs(false));
    expect(delayed).toBeDefined();
    act(() => { delayed?.done?.({ finished: true }); });
    expect(getByTestId('sheet-beat-undo', { includeHiddenElements: true }).props.pointerEvents).toBe('auto');
    expect(getByTestId('sheet-beat-undo', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(false);
  });

  it('the dwell is counted from when Undo can be seen', () => {
    showAndRender();
    const spy = jest.spyOn(useMomentStore.getState(), 'rescheduleHide');
    const delayed = held.find((h) => h.config.delay === logItUndoDelayMs(false));
    act(() => { delayed?.done?.({ finished: true }); });
    expect(spy).toHaveBeenCalledWith(SHEET_BEAT_DWELL_MS);
  });

  it('a call line fades in from the first frame, never behind the check', () => {
    const { getByTestId } = showAndRender({ floorLine: CALL });
    const undelayed = held.filter((h) => !h.config.delay);
    expect(undelayed).toHaveLength(1);
    // Land only the undelayed fade: the call is up, the line and Undo still wait.
    act(() => { (undelayed[0].value as Animated.Value).setValue(1); });
    expect(flatOpacity(getByTestId('sheet-beat-call'))).toBe(1);
    expect(flatOpacity(getByTestId('sheet-beat-undo', { includeHiddenElements: true }))).toBe(0);
  });

  it('Reduce Motion: everything at rest and live at once', () => {
    mockedReducedMotion.mockReturnValue(true);
    const { getByTestId } = showAndRender({ floorLine: CALL });
    expect(getByTestId('sheet-beat-undo', { includeHiddenElements: true }).props.pointerEvents).toBe('auto');
    expect(held).toHaveLength(0);
  });
});

function flatOpacity(node: { props: { style: unknown } }): unknown {
  const style = node.props.style as { opacity?: unknown } | { opacity?: unknown }[];
  return Array.isArray(style) ? style.find((s) => s && 'opacity' in s)?.opacity : style.opacity;
}

// CUL-3352 — the saved weight's door, beside Undo.
describe('a door beside Undo', () => {
  const open = jest.fn();
  function withDoor(hasDoor = true) {
    act(() => {
      useMomentStore.getState().showSheetBeat({ tone: 'calm', eventId: 'w1', occurredAt: '2026-11-14T10:30:00.000Z', hasDoor });
    });
    return render(
      <SheetLogBeat
        onOpenRaisedRead={jest.fn()}
        tone="calm"
        title="Weight · 8.1 lb"
        petName="Nyx"
        eventId="w1"
        onDone={jest.fn()}
        door={{ label: 'See it in History', onOpen: open }}
      />,
    );
  }

  it('is a 44pt target that shares no reach with Undo, which removes the log', () => {
    const { getByTestId, getByLabelText } = withDoor();
    const undo = getByLabelText(UNDO_LABEL);
    for (const control of [undo, getByTestId('sheet-beat-door')]) {
      expect(StyleSheet.flatten(control.props.style).minHeight).toBeGreaterThanOrEqual(44);
      expect(control.props.hitSlop).toBeUndefined();
    }
    fireEvent.press(getByTestId('sheet-beat-door'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('holds long enough to choose it, and the plain beat keeps its own window', () => {
    jest.useFakeTimers();
    try {
      withDoor();
      act(() => { jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS + 200); });
      expect(useMomentStore.getState().visible).toBe(true);
      act(() => { jest.advanceTimersByTime(sheetBeatDwellMs({ hasDoor: true })); });
      expect(useMomentStore.getState().visible).toBe(false);
      expect(sheetBeatDwellMs({})).toBe(SHEET_BEAT_DWELL_MS);
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives way to an Undo already tapped, which would otherwise be lost', async () => {
    let answer: (v: unknown) => void = () => {};
    mockUndoLinkCounts.mockReturnValue(new Promise((r) => { answer = r; }));
    const { getByLabelText, getByTestId } = withDoor();
    fireEvent.press(getByLabelText(UNDO_LABEL));
    fireEvent.press(getByTestId('sheet-beat-door'));
    expect(open).not.toHaveBeenCalled();
    await act(async () => { answer({ videos: 0, links: 0 }); });
    expect(reverseLoggedEvent).toHaveBeenCalledTimes(1);
  });

  it('goes with the log when Undo takes it back', async () => {
    const { getByLabelText, queryByTestId, findByText } = withDoor();
    await act(async () => { fireEvent.press(getByLabelText(UNDO_LABEL)); });
    await findByText('Removed');
    expect(queryByTestId('sheet-beat-door')).toBeNull();
  });
});
