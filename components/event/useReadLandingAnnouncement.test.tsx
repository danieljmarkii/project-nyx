// CUL-1275 — the landing announcer, driven directly. The two section suites prove the real
// wiring on the shapes today's hosts produce; this pins the rules those hosts cannot
// exercise, because both of today's first frames are a pending box or nothing at all:
//   · a host whose FIRST frame already shows a read says nothing (it was there, not landed);
//   · a host that re-keys the hook in place never speaks one incident's read over another;
// and the adversarial pass's rule, stated at the hook's own boundary: a wait that ends with
// the row's change marker unmoved (a give-up, a re-run the server skipped) says nothing.
// The stage below reports the way `IncidentReadSection` does: from a layout effect, which
// runs before the host's, so the edge reads the line of the commit it fires in.
import { useLayoutEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { render } from '@testing-library/react-native';
import {
  readLandedCopy,
  useReadLandingAnnouncement,
  type ReadLandingAnnouncer,
} from './useReadLandingAnnouncement';
import { expectFloorHeld, withFloorSpies } from '../../testUtils/floorSpeechSpies';
import { announceAfterFloor, markFloorSpoken, resetFloorSpeechForTests, speechClockMs } from '../../lib/floorSpeech';
import { landedLineIsCall } from './useReadLandingAnnouncement';

function Stage({ announcer, line }: { announcer: ReadLandingAnnouncer; line: string | null }) {
  useLayoutEffect(() => {
    announcer.note(line);
  }, [announcer, line]);
  useLayoutEffect(() => () => announcer.note(null), [announcer]);
  return null;
}

// `v` is the row's change marker. It defaults to a fresh value per render so the cases that
// are not about it read as "the row moved"; the cases that ARE about it pass it explicitly.
let tick = 0;
function Host({
  awaiting, id, line, v, onAnnouncer, suppressed, petName = 'Biscuit',
}: {
  awaiting: boolean; id: string; line: string | null; v?: string | null;
  onAnnouncer?: (a: ReadLandingAnnouncer) => void;
  suppressed?: boolean;
  petName?: string | null;
}) {
  const version = v === undefined ? `t${(tick += 1)}` : v;
  const announcer = useReadLandingAnnouncement({ awaitingRead: awaiting, identity: id, version, suppressed, petName });
  onAnnouncer?.(announcer);
  return line === null ? null : <Stage announcer={announcer} line={line} />;
}

let announce: jest.SpyInstance;
beforeEach(() => {
  // RN's jest preset already makes this a `jest.fn`; `spyOn` returns that mock, calls and all.
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  announce.mockClear();
});
afterEach(() => announce.mockRestore());

describe('useReadLandingAnnouncement', () => {
  // CUL-1514, mock §04's spoken contract. Literal strings, never `readLandedCopy`, so a
  // change to the sentence reds here rather than moving both sides of the assertion.
  describe('the spoken form names the pet and the call', () => {
    it.each([
      ['Call your vet now', "Biscuit's read: call your vet now."],
      ['Call your vet today', "Biscuit's read: call your vet today."],
      ['Keep an eye out', "Biscuit's read: keep an eye out."],
      ['Not enough to say yet', "Biscuit's read: not enough to say yet."],
      ['Worth a call', "Biscuit's read: worth a call."],
    ])('%s', (label, spoken) => {
      const view = render(<Host awaiting id="e1" line={null} />);
      view.rerender(<Host awaiting={false} id="e1" line={label} />);
      expect(announce.mock.calls).toEqual([[spoken]]);
    });

    it("a held call's disclosure rides the same utterance, after the call", () => {
      const view = render(<Host awaiting id="e1" line={null} />);
      view.rerender(
        <Host awaiting={false} id="e1" line="Call your vet today. The latest read hit a problem. This call stands." />,
      );
      expect(announce.mock.calls).toEqual([
        ["Biscuit's read: call your vet today. The latest read hit a problem. This call stands."],
      ]);
    });

    it('a line that is not a verdict keeps its own words after the name', () => {
      const view = render(<Host awaiting id="e1" line={null} />);
      view.rerender(<Host awaiting={false} id="e1" line="Couldn't finish reading this one." />);
      expect(announce.mock.calls).toEqual([["Biscuit's read: Couldn't finish reading this one."]]);
    });

    it('a record with no pet name says "your pet", never a blank', () => {
      const view = render(<Host awaiting id="e1" line={null} petName={null} />);
      view.rerender(<Host awaiting={false} id="e1" line="Call your vet now" petName="  " />);
      expect(announce.mock.calls).toEqual([["Your pet's read: call your vet now."]]);
    });

    it('the name is read on the landing commit', () => {
      const view = render(<Host awaiting id="e1" line={null} petName={null} />);
      view.rerender(<Host awaiting={false} id="e1" line="Call your vet now" petName="Mochi" />);
      expect(announce.mock.calls).toEqual([["Mochi's read: call your vet now."]]);
    });
  });

  // Engines v3 PR-28b (CUL-1436, spec §8.7): a stored tier arrives only above what the
  // phone already showed, so a landing the host marks as saying nothing new is silent.
  it('a landing marked suppressed (nothing above what the phone showed) says nothing', () => {
    const view = render(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Call your vet now" suppressed />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('the suppression is read on the landing commit, so an unsuppressed landing still speaks', () => {
    const view = render(<Host awaiting id="e1" line={null} suppressed />);
    view.rerender(<Host awaiting={false} id="e1" line="Call your vet now" suppressed={false} />);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Biscuit', 'Call your vet now'));
  });

  it('speaks what the stage shows when a read the host waited for lands', () => {
    const view = render(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" />);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Biscuit', 'Worth a call'));
  });

  it('says nothing for a read already showing on the first frame — it was there, it did not land', () => {
    const view = render(<Host awaiting={false} id="e1" line="Worth a call" />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('says nothing when the host re-keys to another incident in the same commit a read lands', () => {
    const view = render(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e2" line="Keep an eye out" />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('says nothing when the wait ends on a stage that shows nothing', () => {
    const view = render(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line={null} />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('never speaks a stale line from a stage that has since unmounted', () => {
    // Content, then a new wait (the stage goes), then a landing that renders nothing.
    const view = render(<Host awaiting={false} id="e1" line="Keep an eye out" />);
    view.rerender(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line={null} />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('speaks each landing on the same incident — a re-run is a second wait', () => {
    const view = render(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Keep an eye out" />);
    view.rerender(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" />);
    expect(announce.mock.calls).toEqual([
      [readLandedCopy('Biscuit', 'Keep an eye out')],
      [readLandedCopy('Biscuit', 'Worth a call')],
    ]);
  });

  it('says nothing when the wait ends with the row UNMOVED — the give-up, with no row at all', () => {
    // The watch exhausted its schedule offline; the section falls to the not-enough card.
    // Spoken, that would be a not_enough_to_say verdict over a record that may hold a
    // Worth a call the client never heard about.
    const view = render(<Host awaiting id="e1" line={null} v={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Not enough to say about this one yet." v={null} />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('says nothing for a re-run the server SKIPPED — the old verdict is not a new read', () => {
    const view = render(<Host awaiting={false} id="e1" line="Keep an eye out" v="t-old" />);
    view.rerender(<Host awaiting id="e1" line="Keep an eye out" v="t-old" />);
    view.rerender(<Host awaiting={false} id="e1" line="Keep an eye out" v="t-old" />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('speaks the same re-run once the server has actually written', () => {
    const view = render(<Host awaiting={false} id="e1" line="Keep an eye out" v="t-old" />);
    view.rerender(<Host awaiting id="e1" line="Keep an eye out" v="t-old" />);
    view.rerender(<Host awaiting={false} id="e1" line="Keep an eye out" v="t-new" />);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Biscuit', 'Keep an eye out'));
  });

  it('compares against what the row held when the WAIT began, not the render before the fall', () => {
    // The marker can move mid-wait (the stale pending row is re-read) and then not move on
    // the fall; that is still a row that moved since the owner started waiting.
    const view = render(<Host awaiting={false} id="e1" line={null} v={null} />);
    view.rerender(<Host awaiting id="e1" line={null} v="t-pending" />);
    view.rerender(<Host awaiting id="e1" line={null} v="t-done" />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t-done" />);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Biscuit', 'Worth a call'));
  });

  // ── The second adversarial pass (CUL-1275) ─────────────────────────────────
  it('a QUIET end stays armed: a late write before the next wait is the landing (Q3)', () => {
    // The give-up ended the wait with nothing written; one in-flight re-read then commits
    // a Worth a call. A one-shot edge would have shown it and said nothing.
    const view = render(<Host awaiting id="e1" line={null} v={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Not enough to say about this one yet." v={null} />);
    expect(announce).not.toHaveBeenCalled();
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t-late" />);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(readLandedCopy('Biscuit', 'Worth a call'));
    // …and only once: the arm is spent.
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t-later" />);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('a new wait disarms a quiet end — its own rising edge is never a landing', () => {
    const view = render(<Host awaiting id="e1" line={null} v="t0" />);
    view.rerender(<Host awaiting={false} id="e1" line="Keep an eye out" v="t0" />); // skipped: armed
    view.rerender(<Host awaiting id="e1" line={null} v="t1" />); // the re-run re-bases on the server's row
    view.rerender(<Host awaiting={false} id="e1" line="Keep an eye out" v="t1" />); // skipped again
    expect(announce).not.toHaveBeenCalled();
  });

  it('with no read ever reached, the armed edge says nothing (outside a wait, only a server read moves the marker)', () => {
    const view = render(<Host awaiting id="e1" line={null} v={null} />);
    view.rerender(<Host awaiting={false} id="e1" line={null} v={null} />);
    view.rerender(<Host awaiting={false} id="e1" line={null} v={null} />);
    expect(announce).not.toHaveBeenCalled();
  });

  // ── The fourth adversarial pass (CUL-1275, F1) ─────────────────────────────
  // A failed re-run writes the pending mark and then restores the server's copy. When
  // React batches the two into ONE commit (a trigger that fails without crossing a native
  // task), the wait never rises or falls. These drive exactly that commit.
  it('a batched restore with NO rise or fall is silent — the gap `expectLanding` exists for', () => {
    const view = render(<Host awaiting={false} id="e1" line="Keep an eye out" v="t0" />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t1" />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('`expectLanding` makes that same batched restore a landing, spoken once', () => {
    let a: ReadLandingAnnouncer | null = null;
    const view = render(<Host awaiting={false} id="e1" line="Keep an eye out" v="t0" onAnnouncer={(x) => { a = x; }} />);
    a!.expectLanding();
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t1" />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t2" />);
    expect(announce.mock.calls).toEqual([[readLandedCopy('Biscuit', 'Worth a call')]]);
  });

  it('`expectLanding` inside a wait changes nothing — the fall owns it, no double speech', () => {
    let a: ReadLandingAnnouncer | null = null;
    const view = render(<Host awaiting={false} id="e1" line="Keep an eye out" v="t0" onAnnouncer={(x) => { a = x; }} />);
    view.rerender(<Host awaiting id="e1" line={null} v="t0" />);
    a!.expectLanding();
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" v="t1" />);
    expect(announce.mock.calls).toEqual([[readLandedCopy('Biscuit', 'Worth a call')]]);
  });
});

// CUL-3300 — a read can land on an open record seconds after a log whose card is saying a
// "worth a call" line. On iOS, inside that line's window, the landing queues behind it;
// past the window, and on Android always, it is today's plain call, word for word.
describe('the landing and a floor line (CUL-3300)', () => {
  const spoken = "Biscuit's read: worth a call.";
  function land() {
    const view = render(<Host awaiting id="e1" line={null} />);
    view.rerender(<Host awaiting={false} id="e1" line="Worth a call" />);
  }

  it('on iOS, inside a floor line’s window, the landing queues behind it', async () => {
    await withFloorSpies('ios', 'inside', ({ plain, queued }) => {
      land();
      expect(queued.mock.calls).toEqual([[spoken, { queue: true }]]);
      expect(plain).not.toHaveBeenCalled();
    });
  });

  it('on iOS, past the window, it is the plain call', async () => {
    await withFloorSpies('ios', 'past', ({ plain, queued }) => {
      land();
      expect(plain.mock.calls).toEqual([[spoken]]);
      expect(queued).not.toHaveBeenCalled();
    });
  });

  it('on Android, even inside the window, it is the plain call', async () => {
    await withFloorSpies('android', 'inside', ({ plain, queued }) => {
      land();
      expect(plain.mock.calls).toEqual([[spoken]]);
      expect(queued).not.toHaveBeenCalled();
    });
  });
});

// CUL-3301: a CALL landing is a floor line itself. It opens the same word-scaled window
// `FloorRaiseLine` opens, so a plain-call site queues behind it and an app-made focus move is held back.
describe('a call landing holds the floor (CUL-3301)', () => {
  let prevOS: typeof Platform.OS;
  beforeEach(() => {
    prevOS = Platform.OS;
    Platform.OS = 'ios';
    resetFloorSpeechForTests();
  });
  afterEach(() => {
    resetFloorSpeechForTests();
    Platform.OS = prevOS;
  });

  function landOn(id: string, line: string) {
    const view = render(<Host awaiting id={id} line={null} />);
    view.rerender(<Host awaiting={false} id={id} line={line} />);
  }

  it.each([
    ['Call your vet now', "Biscuit's read: call your vet now."],
    ['Call your vet today', "Biscuit's read: call your vet today."],
    ['Worth a call', "Biscuit's read: worth a call."],
    ['Worth a call today', "Biscuit's read: worth a call today."],
  ])('%s speaks its line, unchanged, then holds the floor for its window', (line, spoken) => {
    landOn('e1', line);
    expect(announce.mock.calls).toEqual([[spoken]]);
    expectFloorHeld(spoken);
  });

  it('a dated call ("On Oct 3, the read said: …") is a call too', () => {
    expect(landedLineIsCall('On Oct 3, the read said: Call your vet now')).toBe(true);
    expect(landedLineIsCall("Call your vet today. The latest read hit a problem. This call stands.")).toBe(true);
  });

  it.each(['Keep an eye out', 'Not enough to say yet', "Couldn't finish reading this one.", 'AI note hidden'])(
    '%s opens no window: a plain-call site after it is today’s plain call',
    (line) => {
      expect(landedLineIsCall(line)).toBe(false);
      landOn('e1', line);
      announce.mockClear();
      announceAfterFloor('Something new');
      expect(announce.mock.calls).toEqual([['Something new']]);
    },
  );

  it('the server’s call landing over the phone’s own line for the SAME read replaces it (plain), as a raise does', () => {
    markFloorSpoken(speechClockMs(), "Biscuit's read for the vomit is now: call your vet today.", 'e1');
    landOn('e1', 'Call your vet now');
    expect(announce.mock.calls).toEqual([["Biscuit's read: call your vet now."]]);
  });
});
