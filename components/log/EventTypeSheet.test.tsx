// EventTypeSheet is the app's one log sheet: the FAB's "More events" destination and,
// since CUL-503 / CUL-504, every other in-app "start a log" door (the root-mounted
// LogSheetHost opens it; the quick taps open it at a confirm). B-745 PR 3 makes it a
// three-stage flow: the grouped grid → an in-sheet confirm for simple events
// (symptom / stool / Other) → the completion beat, and it still ROUTES OUT to the
// dedicated screens for Meal / Medication. A weight has its own stage (CUL-3352). This test pins that orchestration
// (which tap confirms in place vs. routes, and back/logged stage transitions); the
// confirm's own internals live in SimpleEventConfirm.test, so it's stubbed here.

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
// PetSwitcherPanel (the in-Modal switcher layer) reaches supabase + storage at its
// edges; stub both.
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
// The switcher layer animates in, so it reads the reduced-motion setting; mock the
// hook rather than let its async AccessibilityInfo read settle outside act().
jest.mock('../../hooks/useReducedMotion', () => ({ useReducedMotion: () => false }));
jest.mock('../../lib/storage', () => ({
  // CUL-1856: pet photos sign through lib/storage.ts. A signing that never
  // answers keeps every disc on its initial, which is all this suite needs.
  getPetPhotoUrl: () => new Promise(() => {}),
  peekPetPhotoUrl: () => null,
  evictPetPhotoUrl: () => {},
  petPhotoVersion: () => 0,
  subscribePetPhotoVersions: () => () => {},
}));

// Stub the confirm + beat so this test is about the SHEET's routing/stages, not the
// confirm form (tested in SimpleEventConfirm.test) or the beat animation.
jest.mock('./SimpleEventConfirm', () => {
  const { Text } = require('react-native');
  return {
    SimpleEventConfirm: ({ type, petName, onBack, onLogged, onDraftChange, beat }: any) => (
      <>
        <Text>{`confirm:${type}:${petName}`}</Text>
        <Text onPress={onBack}>stub-back</Text>
        {/* CUL-614 — the real confirm hands back the RECORD it wrote, and the sheet
            composes the beat's sentence from it. The stub supplies a witnessed vomit
            so the beat under test has something to say; the found-it shapes are
            covered where they are derived (lib/completionCard, SimpleEventConfirm). */}
        <Text
          onPress={() =>
            onLogged({
              eventId: 'e1',
              occurredAtIso: '2026-08-13T17:33:00.000Z',
              record: {
                kind: 'event',
                typeLabel: 'Vomit',
                confidence: 'witnessed',
                earliest: null,
                latest: null,
              },
              hasAttachment: false,
              hasNote: false,
            })
          }
        >
          stub-logged
        </Text>
        {/* CUL-802 — the same commit WITH a photo. Two doors rather than a prop on
            one, so every existing test keeps pressing the photoless one and the
            shipped landing stays byte-identical by construction. */}
        <Text
          onPress={() =>
            onLogged({
              eventId: 'e1',
              occurredAtIso: '2026-08-13T17:33:00.000Z',
              record: {
                kind: 'event',
                typeLabel: 'Vomit',
                confidence: 'witnessed',
                earliest: null,
                latest: null,
              },
              hasAttachment: true,
              hasNote: false,
            })
          }
        >
          stub-logged-with-photo
        </Text>
        {/* CUL-3177 — a commit the phone's own floor spoke about. */}
        <Text
          onPress={() =>
            onLogged({
              eventId: 'e1',
              occurredAtIso: '2026-08-13T17:33:00.000Z',
              record: { kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null },
              hasAttachment: false,
              hasNote: false,
              floor: { eventId: 'e0', self: false, tier: 'call_now' },
            })
          }
        >
          stub-logged-with-floor
        </Text>
        {/* CUL-612 — stand-ins for the three things the real confirm reports up.
            The DERIVATION of those booleans is SimpleEventConfirm.test's subject;
            what the sheet owes is the guard it puts in front of them. */}
        <Text onPress={() => onDraftChange?.({ hasPhoto: true, timeTouched: false, hasNote: false })}>
          stub-add-photo
        </Text>
        <Text onPress={() => onDraftChange?.({ hasPhoto: false, timeTouched: false, hasNote: true })}>
          stub-type-note
        </Text>
        <Text onPress={() => onDraftChange?.({ hasPhoto: false, timeTouched: false, hasNote: false })}>
          stub-clear
        </Text>
        {/* CUL-3162 — the real confirm renders the beat in a slot under its bar. */}
        {beat}
      </>
    ),
  };
});
// The weight stage's own inside is WeightConfirm.test's; here it is what the sheet does with it.
jest.mock('./WeightConfirm', () => {
  const { Text } = require('react-native');
  return {
    WeightConfirm: ({ petId, petName, onClose, onSaved, onDraftChange, beat }: any) => (
      <>
        <Text>{`weight:${petName}`}</Text>
        <Text onPress={onClose}>stub-weight-close</Text>
        <Text onPress={() => onDraftChange?.({ hasPhoto: false, timeTouched: false, hasNote: false, hasNumber: true })}>
          stub-type-number
        </Text>
        <Text onPress={() => onDraftChange?.({ hasPhoto: false, timeTouched: false, hasNote: false, hasNumber: true, saving: true })}>
          stub-saving
        </Text>
        <Text
          onPress={() => onSaved({
            eventId: 'w1', petId, weightKg: 3.67, occurredAtIso: '2026-11-14T10:30:00.000Z', previousSnapshotKg: 4.2,
          })}
        >
          stub-weight-saved
        </Text>
        {beat}
      </>
    ),
  };
});
// A PASS-THROUGH around the real grid that counts its renders (CUL-504). Every test in
// this file still gets the real tiles; the count exists for one claim — an
// `initialType` open never renders the grid, not even for the frame before the confirm.
// That claim is about WHEN the stage is decided (during render, not in an effect after
// paint), and nothing in the rendered tree after the fact can tell the two apart.
const mockGridRenders = { count: 0 };
jest.mock('./EventTypePicker', () => {
  const actual = jest.requireActual('./EventTypePicker');
  return {
    ...actual,
    GroupedEventGrid: (props: Record<string, unknown>) => {
      mockGridRenders.count += 1;
      const Grid = actual.GroupedEventGrid;
      return <Grid {...props} />;
    },
  };
});
jest.mock('./SheetLogBeat', () => {
  const { Text } = require('react-native');
  return {
    SheetLogBeat: ({ tone, title, petName, onDone, door }: any) => (
      <>
        <Text>{`beat:${tone}`}</Text>
        <Text>{`beat-title:${title}`}</Text>
        <Text>{`beat-pet:${petName}`}</Text>
        {/* CUL-964 — the beat now reports HOW it ended. Two doors rather than a
            parameterised one, so every existing test keeps pressing the plain
            dismissal and the shipped landing stays byte-identical. */}
        <Text onPress={() => onDone(false)}>stub-done</Text>
        <Text onPress={() => onDone(true)}>stub-done-undone</Text>
        {door ? <Text onPress={door.onOpen}>{`door:${door.label}`}</Text> : null}
      </>
    ),
  };
});

import { render, fireEvent, act } from '@testing-library/react-native';
import { Alert, KeyboardAvoidingView, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { EventTypeSheet } from './EventTypeSheet';
import { LogSheetHost } from './LogSheetHost';
import { useUiStore } from '../../store/uiStore';
import { usePetStore } from '../../store/petStore';
import { useMomentStore } from '../../store/momentStore';
import { PetAvatar } from '../pet/PetAvatar';
import { theme } from '../../constants/theme';

// CUL-964 — a commit now hands the beat to the completion register, which arms a REAL
// dwell timer. Cleared around EVERY case in this file, not just the first describe's:
// the expansion block commits too, and a beat left armed there is a live handle after
// the run and a dismissal that can land inside the next test.
function resetMomentRegister() {
  act(() => { useMomentStore.getState().hide(); });
  useMomentStore.setState({ visible: false, payload: null, removed: false });
}
beforeEach(resetMomentRegister);
afterEach(resetMomentRegister);

function seedPets(count: number) {
  const pets =
    count > 1
      ? [{ id: 'p1', name: 'Nyx' }, { id: 'p2', name: 'Mochi' }]
      : [{ id: 'p1', name: 'Nyx' }];
  usePetStore.setState({ pets: pets as never, activePet: { id: 'p1', name: 'Nyx' } as never });
}

describe('EventTypeSheet', () => {
  beforeEach(() => {
    (router.push as jest.Mock).mockClear();
    seedPets(1);
  });

  it('titles the sheet for the active pet', () => {
    const { getByLabelText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(getByLabelText(/^Logging for Nyx/)).toBeTruthy();
  });

  it('a symptom tile confirms IN PLACE — no navigation, sheet stays open', () => {
    const onClose = jest.fn();
    const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(getByText('Vomit'));
    expect(getByText('confirm:vomit:Nyx')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Other confirms in place', () => {
    const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(getByText('Other'));
    expect(getByText('confirm:other:Nyx')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the split Stool segments confirm in place as stool_normal / diarrhea', () => {
    const a = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(a.getByText('Normal'));
    expect(a.getByText('confirm:stool_normal:Nyx')).toBeTruthy();
    a.unmount();

    const b = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(b.getByText('Loose'));
    expect(b.getByText('confirm:diarrhea:Nyx')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('Meal / Medication still route to their own sub-flows and close', () => {
    const onClose = jest.fn();
    const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(getByText('Meal'));
    expect(router.push).toHaveBeenLastCalledWith('/log?type=meal');
    fireEvent.press(getByText('Medication'));
    expect(router.push).toHaveBeenLastCalledWith('/log?type=medication');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('back from the confirm returns to the grid', () => {
    const { getByText, getByLabelText, queryByLabelText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(getByText('Vomit'));
    expect(queryByLabelText(/^Logging for Nyx/)).toBeNull(); // grid title hidden in confirm
    fireEvent.press(getByText('stub-back'));
    expect(getByLabelText(/^Logging for Nyx/)).toBeTruthy();  // back at the grid
  });

  it('logging a symptom plays the calm beat, then closes on beat-done', () => {
    const onClose = jest.fn();
    const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(getByText('Vomit'));
    fireEvent.press(getByText('stub-logged'));
    expect(getByText('beat:calm')).toBeTruthy();     // symptom → calm, never celebrate
    fireEvent.press(getByText('stub-done'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // CUL-614 / §5's sentence rule — the R2 beat names the record. Before this, the
  // sheet confirmed every simple event with the word "Logged": the app held the type
  // and the window it had just written and said neither. The assertion is on the
  // composed string, not on "not 'Logged'", so a future refactor that reintroduced a
  // generic word would fail here rather than pass a negative check.
  it('the beat speaks the record, never a bare "Logged"', () => {
    const { getByText, queryByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(getByText('Vomit'));
    fireEvent.press(getByText('stub-logged'));
    expect(getByText(/^beat-title:Vomit · /)).toBeTruthy();
    expect(queryByText('beat-title:Logged')).toBeNull();
  });

  // nyx-voice Pattern 1 + the multi-pet wrong-pet class. The beat REPLACES the confirm
  // stage, and the confirm's header was the only thing naming the pet — so without
  // this, the one screen that says "it's written" stopped saying whose record it was
  // written to, on a surface whose pet was fixed several taps earlier. The name comes
  // from the pet captured at grid→confirm, never a re-read active pet.
  it('the beat names the pet whose record it landed on', () => {
    const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(getByText('Vomit'));
    fireEvent.press(getByText('stub-logged'));
    expect(getByText('beat-pet:Nyx')).toBeTruthy();
  });

  // CUL-1632 (PM, 2026-10-06): what an owner logs under Other is often the worrying
  // thing ("ate a sock"), so it is acknowledged like a symptom and never celebrated.
  // It used to take the celebrate beat by falling through the symptom check.
  it('logging Other plays the CALM beat: an unclassified log is never celebrated', () => {
    const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(getByText('Other'));
    fireEvent.press(getByText('stub-logged'));
    expect(getByText('beat:calm')).toBeTruthy();
  });

  // ── CUL-802: WHERE THE BEAT HANDS THE OWNER OFF ─────────────────────────
  //
  // A photographed vomit/stool lands on its own record — the only logs with a
  // per-incident AI read on the way, and until now the read was reachable only
  // through History → row → scroll, so the owner who took the photo never saw it.
  // Everything else keeps closing onto Home exactly as it shipped.
  //
  // Every assertion COUNTS the navigation calls rather than matching arguments
  // (CUL-170): toHaveBeenCalledWith cannot see an identical second fire, and a
  // double push here would put two copies of the record on the stack, so Back
  // would need two taps — the exact thing the route exists to avoid.
  describe('the landing (CUL-802)', () => {
    it('a PHOTOGRAPHED vomit lands on its record, once', () => {
      const onClose = jest.fn();
      const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
      fireEvent.press(getByText('Vomit'));
      fireEvent.press(getByText('stub-logged-with-photo'));
      // Not before the beat: the confirmation plays first, on the sheet.
      expect(router.push).not.toHaveBeenCalled();
      fireEvent.press(getByText('stub-done'));
      expect(router.push).toHaveBeenCalledTimes(1);
      expect((router.push as jest.Mock).mock.calls[0][0]).toBe('/event/e1');
      // The sheet closes FIRST — a pushed screen renders behind an RN Modal
      // (CUL-662), so a record under a still-open sheet is a record nobody sees.
      // Asserted as an ORDER, not as "both happened": the wrong order is the whole
      // defect, and two `toHaveBeenCalled`s cannot tell the two apart.
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onClose.mock.invocationCallOrder[0])
        .toBeLessThan((router.push as jest.Mock).mock.invocationCallOrder[0]);
    });

    it('a photographed LOOSE STOOL lands too — both stool types carry a read', () => {
      const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(getByText('Loose'));
      fireEvent.press(getByText('stub-logged-with-photo'));
      fireEvent.press(getByText('stub-done'));
      expect(router.push).toHaveBeenCalledTimes(1);
    });

    it('a PHOTOLESS vomit does not — nothing has arrived to show', () => {
      const onClose = jest.fn();
      const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
      fireEvent.press(getByText('Vomit'));
      fireEvent.press(getByText('stub-logged'));
      fireEvent.press(getByText('stub-done'));
      expect(router.push).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('hands the commit to the completion register — what makes Undo reachable at all', () => {
      // The beat paints; the register OWNS the reversal (C-20/C-33). `undo()` refuses
      // on `!payload`, so a sheet that showed the beat without this call would render
      // an Undo control that silently does nothing — which is worse than the missing
      // affordance this issue set out to fix.
      const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(getByText('Vomit'));
      fireEvent.press(getByText('stub-logged-with-photo'));
      const { visible, payload } = useMomentStore.getState();
      expect(visible).toBe(true);
      expect(payload).toMatchObject({
        kind: 'sheetBeat', eventId: 'e1', tone: 'calm', hasAttachment: true, hasNote: false,
      });
    });

    it('hands the register back if the sheet is dismissed mid-beat', () => {
      // A scrim tap during the beat closes the sheet at once (there is nothing left to
      // guard once the write has landed). Without this the payload would sit `visible`
      // with nothing painting it until its own timer ran out — a register that believes
      // a beat is on screen when none is.
      const { getByText, rerender } = render(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(getByText('Vomit'));
      fireEvent.press(getByText('stub-logged'));
      expect(useMomentStore.getState().visible).toBe(true);
      rerender(<EventTypeSheet visible={false} onClose={jest.fn()} />);
      expect(useMomentStore.getState().visible).toBe(false);
    });

    it('an UNDONE photographed vomit does not land — G5, the way it actually breaks', () => {
      // A screen never shows a row that is no longer in the record (CUL-802 G5). The
      // owner photographed the vomit, saw the beat, realised it was the wrong type and
      // reversed it — and the shipped push would then have handed her the record of a
      // row she just removed, with a per-incident read arriving over it. The sheet
      // still closes: the log is gone, and there is nothing to stay open for.
      const onClose = jest.fn();
      const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
      fireEvent.press(getByText('Vomit'));
      fireEvent.press(getByText('stub-logged-with-photo'));
      fireEvent.press(getByText('stub-done-undone'));
      expect(router.push).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('a photographed OTHER does not — the scope is the read, not the photo', () => {
      const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(getByText('Other'));
      fireEvent.press(getByText('stub-logged-with-photo'));
      fireEvent.press(getByText('stub-done'));
      expect(router.push).not.toHaveBeenCalled();
    });

    // The landing is decided at COMMIT time — handleLogged re-answers the question
    // on every write — so a second log cannot inherit the first one's destination.
    // (The reset in the visibility effect is symmetry with its four siblings, not
    // what makes this pass: mutating it away leaves this green, which is why the
    // source says so rather than this test claiming otherwise.)
    it('re-decides the landing on every commit, so the next log cannot inherit it', () => {
      const { getByText, rerender } = render(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(getByText('Vomit'));
      fireEvent.press(getByText('stub-logged-with-photo'));
      fireEvent.press(getByText('stub-done'));
      expect(router.push).toHaveBeenCalledTimes(1);

      rerender(<EventTypeSheet visible={false} onClose={jest.fn()} />);
      rerender(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(getByText('Other'));
      fireEvent.press(getByText('stub-logged'));
      fireEvent.press(getByText('stub-done'));
      expect(router.push).toHaveBeenCalledTimes(1); // still just the first one
    });
  });

  // ── CUL-662: THE PET SWITCHER IS A LAYER, NEVER A SIBLING MODAL ──────────
  //
  // The reported defect: on a multi-pet account, tapping "Log for {pet} ▾" wedged
  // the sheet — nothing tappable until the app was killed. The sheet presents its
  // own <Modal>, and the switcher used to be a SECOND <Modal> beside it; on iOS,
  // presenting one Modal from inside a presented one either fails or presents
  // detached, so `switcherVisible` stuck true with no switcher on screen and the
  // sheet's scrim (dropped for the switcher's benefit) never came back.
  //
  // What a component test CAN and CANNOT do here is the whole point. It CANNOT see
  // native presentation — jest renders two Modals perfectly happily, which is
  // exactly why the bug shipped past a covered component. What it CAN do is pin the
  // STRUCTURE that made presentation the deciding factor: one Modal, always. That
  // is the class, and this assertion is the thing that closes it. Verified red
  // against the pre-fix tree (2 visible Modals) before being trusted green — the
  // CUL-613 rule; a guard that has only ever been green has not been tested.
  //
  // The device sweep (CUL-663) remains the real proof that it presents.
  it('presents exactly ONE Modal — with the switcher open and closed', () => {
    const { Modal } = require('react-native');
    const presented = (view: ReturnType<typeof render>) =>
      view.UNSAFE_getAllByType(Modal).filter((m) => m.props.visible);

    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(presented(view)).toHaveLength(1);

    fireEvent.press(view.getByLabelText('Logging for Nyx — switch pet'));
    expect(view.getByText('Your pets')).toBeTruthy();  // the switcher really is up
    expect(presented(view)).toHaveLength(1);           // ...and still one Modal
  });

  // As a sibling Modal the switcher got assistive-tech containment from the platform
  // for free. As a layer it does not — so without this a screen reader walks straight
  // past the scrim into the event grid and can log for the pet being switched AWAY
  // from, which is the wrong-pet class arriving through the accessibility tree.
  it('hides the sheet from assistive tech while the switcher layer is up', () => {
    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    // Host nodes only — findAll walks composite elements too, so an unfiltered
    // count reports each match twice and a "is it there" assertion reads as a bug.
    type Node = { type: unknown; props?: Record<string, unknown> };
    const hosts = (prop: string, value: unknown) =>
      view.UNSAFE_root.findAll((n: Node) => typeof n.type === 'string' && n.props?.[prop] === value)
        .length;
    // Excludes the PetAvatar discs, which carry the same prop permanently as
    // decoration (CUL-617). This counts the SHEET standing down — a node that
    // toggles — so a global count over the prop would rise with every avatar on
    // screen and stop measuring what the test is named for.
    const hidden = () =>
      view.UNSAFE_root.findAll(
        (n: Node) =>
          typeof n.type === 'string' &&
          n.props?.importantForAccessibility === 'no-hide-descendants' &&
          n.props?.testID !== 'pet-avatar',
      ).length;
    const modalLayers = () => hosts('accessibilityViewIsModal', true);

    expect(hidden()).toBe(0);
    expect(modalLayers()).toBe(0);

    fireEvent.press(view.getByLabelText('Logging for Nyx — switch pet'));
    expect(hidden()).toBe(1);      // Android: the sheet stands down
    expect(modalLayers()).toBe(1); // iOS: the panel declares itself modal
  });

  it('switching pets happens in place — the sheet stays open and retitles', () => {
    const onClose = jest.fn();
    seedPets(2);
    const { getByText, getByLabelText, queryByText } = render(
      <EventTypeSheet visible onClose={onClose} />,
    );
    fireEvent.press(getByLabelText('Logging for Nyx — switch pet'));
    fireEvent.press(getByLabelText('Switch to Mochi'));

    expect(queryByText('Your pets')).toBeNull();     // switcher dismissed
    expect(getByLabelText(/^Logging for Mochi/)).toBeTruthy(); // sheet retitled, still open
    expect(onClose).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  // The switcher owns the top layer, so it owns the back gesture. Without this,
  // Android back would close the whole sheet out from under an open switcher —
  // the sheet's Modal is now the only onRequestClose there is.
  it('Android back peels the switcher first, and only then closes the sheet', () => {
    const { Modal } = require('react-native');
    const onClose = jest.fn();
    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    // act() because this fires the Modal's handler directly rather than through a
    // rendered control — there is no other way to reach Android back from here.
    const back = () => act(() => view.UNSAFE_getAllByType(Modal)[0].props.onRequestClose());

    fireEvent.press(view.getByLabelText('Logging for Nyx — switch pet'));
    back();
    expect(view.queryByText('Your pets')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    back();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // CUL-678 (PM ruling D1 = A) — this sheet exists to CAPTURE, so the switcher it
  // hosts carries no account management. Both rows leave the surface: the sheet
  // closes, and "Add a pet" additionally makes the new pet active device-wide, so a
  // mis-tap two taps from a vomit log costs the log and re-points the whole app. The
  // rows are not deleted from the app — they live on the Home header and the Pet
  // tab, where they read as the household's roster rather than as admin in the way.
  //
  // SUPERSEDES 'Add a pet dismisses the whole sheet before navigating' (CUL-662).
  // That test's subject was the dismiss-before-push ORDER, and it is not lost: it is
  // still pinned on the panel itself (PetSwitcherSheet.test), which remains the
  // contract for any future in-Modal host that does show the rows. This sheet is no
  // longer such a host, so the assertion moved rather than went away.
  it('hosts the switcher with no account management in it', async () => {
    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(view.getByLabelText('Logging for Nyx — switch pet'));

    expect(view.getByText('Your pets')).toBeTruthy();
    expect(view.getByLabelText('Switch to Mochi')).toBeTruthy(); // the pets, yes
    await act(async () => {});
    expect(view.queryByText('Add a pet')).toBeNull();            // the admin, no
    expect(view.queryByText('Archived pets')).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
  });

  // ── CUL-679 — the pet's face on the title row ────────────────────────────
  //
  // The eight tiles below the title are pet-independent, so a switch moves
  // NOTHING else on this surface. Before this, its entire confirmation was four
  // characters changing at the top of the sheet, ~300pt from where the finger
  // had just tapped — on the one capture surface where the wrong answer writes a
  // health row.
  //
  // Read off the PetAvatar's own `name` prop rather than the rendered initial:
  // the initial collides for two pets sharing a letter (Milo / Mochi — the
  // issue's own stress case), so an assertion on the glyph would pass over a
  // switch that never happened.
  const avatarPets = (view: ReturnType<typeof render>) =>
    view.UNSAFE_queryAllByType(PetAvatar).map((n) => n.props.name);

  it("the title row leads with the pet's avatar, and it follows a switch", () => {
    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    // Exactly one: the title row's. (The switcher's rows carry their own, so this
    // also holds that the switcher is closed.)
    expect(avatarPets(view)).toEqual(['Nyx']);

    fireEvent.press(view.getByLabelText('Logging for Nyx — switch pet'));
    fireEvent.press(view.getByLabelText('Switch to Mochi'));

    expect(avatarPets(view)).toEqual(['Mochi']);
    expect(view.getByLabelText(/^Logging for Mochi/)).toBeTruthy(); // the word moved too
  });

  // Not decoration parked next to the control: the disc is INSIDE the button the
  // owner taps, so it travels with the row. Node identity rather than a press —
  // RTL-RN's press can descend from an enclosing composite and reach a handler
  // the node itself does not own (the CUL-579 lesson).
  it("the avatar is part of the switch control, not a neighbour of it", () => {
    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const owning = (node: any) => {
      let n = node;
      while (n) {
        if (n.props?.accessible && typeof n.props?.onStartShouldSetResponder === 'function') return n;
        n = n.parent;
      }
      return null;
    };
    const row = owning(view.getByLabelText(/^Logging for Nyx/));
    expect(row).not.toBeNull();
    expect(owning(view.UNSAFE_getAllByType(PetAvatar)[0])).toBe(row);
  });

  // R5-1, PM-ruled 2026-08-29 (mock round 5, §06): the disc renders for a
  // single-pet household too. Multi-pet §3.1 suppresses the CHEVRON — the switch
  // affordance — not the pet's identity, and the Home header already draws the
  // disc for a one-pet account. Pinned in both directions because the rival
  // reading (mirror the FAB chip, which renders nothing at all for one pet) is a
  // one-line change away and would silently take the identity with the chrome.
  it('a single-pet household keeps the avatar and loses only the switch (R5-1)', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(avatarPets(view)).toEqual(['Nyx']);
    expect(view.queryByLabelText('Logging for Nyx — switch pet')).toBeNull();
  });

  it('shows the pet-switcher affordance only for multi-pet households', () => {
    const single = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(single.queryByLabelText('Logging for Nyx — switch pet')).toBeNull();
    single.unmount();

    seedPets(2);
    const multi = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(multi.getByLabelText('Logging for Nyx — switch pet')).toBeTruthy();
  });

  // ── CUL-682 item 1: the row must not ANNOUNCE a control it does not have ────
  //
  // The row was one TouchableOpacity with `disabled={!multiPet}`. That reads as a
  // visual suppression and is not one: RN copies `disabled` into
  // `accessibilityState.disabled` (TouchableOpacity.js), and iOS turns that into
  // UIAccessibilityTraitNotEnabled (RCTViewComponentView.mm) — VoiceOver's
  // "dimmed". A one-pet household was told the switch was unavailable on a row
  // that has no switch at all.
  //
  // Asserted on the STATE rather than through a press: `fireEvent.press` on a
  // disabled touchable is silent either way, so it cannot tell "inert" from
  // "inert and announced as unavailable" — and the announcement is the whole
  // defect. Both assertions were confirmed red against the pre-fix tree.
  const ancestors = (node: any) => {
    const out: any[] = [];
    let n = node;
    while (n) { out.push(n); n = n.parent; }
    return out;
  };

  it('the single-pet title row carries no disabled state to announce', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const chain = ancestors(view.getByLabelText(/^Logging for Nyx/));
    expect(chain.some((n) => n.props?.accessibilityState?.disabled)).toBe(false);
    // And it is not a phantom button either — no role was ever set here, but the
    // rival fix (keep the touchable, drop only `disabled`) would leave a row that
    // focuses and responds while doing nothing.
    expect(chain.some((n) => typeof n.props?.onStartShouldSetResponder === 'function')).toBe(false);
  });

  // The second reason, from CUL-679's handoff: the avatar's 38pt forced
  // `flexShrink: 1` onto the title, so a long name now ellipses HERE. Multi-pet
  // was always fine — its label spells the name out — but the single-pet row had
  // no label, so the cut name had nowhere to survive. On the one surface whose
  // whole job is naming which pet a health row lands on.
  it('a single-pet long name survives the truncation in the label', () => {
    usePetStore.setState({
      pets: [{ id: 'p1', name: 'Bartholomew Fitzgerald III' }] as never,
      activePet: { id: 'p1', name: 'Bartholomew Fitzgerald III' } as never,
    });
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(view.getByLabelText('Logging for Bartholomew Fitzgerald III')).toBeTruthy();
  });

  // The label only means anything if the row is ONE node. An accessibilityLabel on
  // a View that is not `accessible` is inert: the disc and the sentence stay two
  // separate stops and the second one reads the ellipsed text — the exact defect,
  // with a label sitting next to it looking like a fix.
  it('the single-pet row is one accessible node, not a labelled container', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const labelled = view.getByLabelText('Logging for Nyx');
    expect(labelled.props.accessible).toBe(true);
    // The disc is inside that node, so the announcement covers the whole row.
    expect(ancestors(view.UNSAFE_getAllByType(PetAvatar)[0])).toContain(labelled);
  });

  // Multi-pet keeps every announcement it had: a real button, the full name, and
  // no disabled trait. Pinned because the fix touches this branch too (it lost the
  // `disabled` prop and its conditional role/label), and a regression here is a
  // switch control that stops announcing itself as one.
  it('the multi-pet row still announces a real, enabled switch', () => {
    seedPets(2);
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const row = view.getByLabelText('Logging for Nyx — switch pet');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityState?.disabled).toBeFalsy();
  });

  // ── KEYBOARD AVOIDANCE (CUL-755) ────────────────────────────────────────────
  // A jest test can assert the HOST, never the geometry — whether 336pt of keyboard
  // actually clears the summary pill is a device check, and stays one (CUL-663 step
  // 6). What is pinned here is the structure that made the geometry impossible: the
  // sheet had no keyboard-avoiding ancestor at all, so nothing in the tree moved.
  //
  // Every one was proven by MUTATION against the tree it was written for, not by
  // reading it (CUL-613). Removing the wrapper reds the first five together — they all
  // reach for the avoider, and with no such node in the tree there is nothing to read;
  // the scrim guard stays green, correctly, since the scrim is a sibling either way.
  // Each of the narrower mutations then reds exactly one: expressing the sheet's cap
  // as a percentage (it evaporates against a content-sized parent), moving the cap up
  // onto the avoider (it starts including the keyboard padding), and deleting the
  // sheet's flexShrink (it stops yielding to the keyboard at all).
  describe('keyboard avoidance', () => {
    const kav = (view: ReturnType<typeof render>) =>
      view.UNSAFE_getAllByType(KeyboardAvoidingView);

    it('the sheet sits inside a keyboard-avoiding host', () => {
      const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
      expect(kav(view)).toHaveLength(1);
      // The grabber is the sheet's first child and exists in every stage, so it
      // stands in for "the sheet" without depending on which stage is up.
      const grabber = kav(view)[0].findAll(
        (n: any) => StyleSheet.flatten(n.props?.style)?.width === 36,
      );
      expect(grabber.length).toBeGreaterThan(0);
    });

    it('the confirm stage — where the note field lives — is inside it too', () => {
      const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
      fireEvent.press(view.getByText('Vomit'));
      // The stub stands in for the real confirm; what matters is that the subtree
      // holding it is the avoided one.
      expect(kav(view)[0].findByProps({ children: 'confirm:vomit:Nyx' })).toBeTruthy();
    });

    // The sheet is the only node in the avoider with a rounded top — find it by what
    // it renders as, not by a child index a comment block could shift.
    const sheetStyleIn = (host: any) => {
      const sheets = host.findAll(
        (n: any) => StyleSheet.flatten(n.props?.style)?.borderTopLeftRadius !== undefined,
      );
      expect(sheets.length).toBeGreaterThan(0);
      return StyleSheet.flatten(sheets[0].props.style);
    };

    // Three SEPARATE tests, not three expects in one, for the reason the review of the
    // first draft of this file caught: collapsed together, three different defects all
    // red the same test name and the output cannot tell them apart. Split, each
    // mutation names itself.
    it('the avoider bounds the assembly to the screen, and nothing more', () => {
      const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
      // Read off the RENDERED tree rather than restating the token (CUL-621). 100%,
      // not 80%: RN caps the border box, so an 80% here is 80% of the screen INCLUDING
      // the keyboard padding — it would push the save below the fold with space free.
      expect(StyleSheet.flatten(kav(view)[0].props.style).maxHeight).toBe('100%');
    });

    it("the sheet's cap is a PIXEL value, never a percentage", () => {
      const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
      const style = sheetStyleIn(kav(view)[0]);
      // THE TRAP, pinned as a type rather than a value: a percentage here resolves
      // against a content-sized parent and evaporates, so the cap must be a number.
      // Asserting the number itself would only restate windowHeight * 0.8; asserting
      // it is not a string is what a future "tidy it back to '80%'" edit fails on.
      expect(typeof style.maxHeight).toBe('number');
      expect(style.maxHeight).toBeGreaterThan(0);
    });

    // CUL-2246: the cap is read from the live window, so a fold re-sizes an open sheet,
    // and below the short line (the SE, the folded Duo) the sheet may stand to just under
    // the status bar instead of keeping a fifth of a short screen as scrim. Mutation-
    // proven: back to `windowHeight * 0.8` alone reds the short half; a cap read once at
    // mount reds the second render.
    it('sizes to the live window: 80% when tall, under the status bar when short', () => {
      const rn = require('react-native') as typeof import('react-native');
      const dims = jest.spyOn(rn, 'useWindowDimensions')
        .mockReturnValue({ width: 390, height: 844, fontScale: 1, scale: 3 });
      try {
        const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
        expect(sheetStyleIn(kav(view)[0]).maxHeight).toBe(844 * 0.8);
        // Fold the Duo with the sheet open.
        dims.mockReturnValue({ width: 466, height: 678, fontScale: 1, scale: 3 });
        view.rerender(<EventTypeSheet visible onClose={jest.fn()} />);
        const short = sheetStyleIn(kav(view)[0]).maxHeight as number;
        expect(short).toBeGreaterThan(678 * 0.8);
        expect(short).toBeLessThanOrEqual(678 - theme.space5);
        view.unmount();
      } finally {
        dims.mockRestore();
      }
    });

    it('the sheet can give height up to the keyboard', () => {
      const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
      // RN defaults flexShrink to 0, so without this the sheet keeps its natural
      // height and overflows the avoider instead of being squeezed above the keyboard.
      expect(sheetStyleIn(kav(view)[0]).flexShrink).toBe(1);
    });

    it('the scrim stays OUTSIDE the avoider, so the dim still covers the full screen', () => {
      const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
      const scrim = view.getByLabelText('Close');
      const inAvoider = (node: any) => {
        let n = node.parent;
        while (n) { if (n.type === KeyboardAvoidingView) return true; n = n.parent; }
        return false;
      };
      expect(inAvoider(scrim)).toBe(false);
    });
  });
});


// ── The discard guard (CUL-612 · §5) ─────────────────────────────────────────
//
// The predicate and its copy are lib/discardGuard.test.ts's. What only the sheet
// can answer: WHICH dismissals it guards, and — just as important — which it
// leaves alone. A guard that fired on a clean sheet would put a dialog between
// the FAB and closing it.
describe('EventTypeSheet — the discard guard', () => {
  let alert: jest.SpyInstance;

  beforeEach(() => {
    seedPets(1);
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => alert.mockRestore());

  /** Open the sheet on the confirm stage. */
  function openConfirm(onClose = jest.fn()) {
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(view.getByLabelText('Log vomit'));
    return { view, onClose };
  }

  it('asks before discarding a confirm with a photo attached', () => {
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByLabelText('Close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe('Discard this log?');
    expect(alert.mock.calls[0][1]).toBe('The photo won’t be saved.');
  });

  it('asks before discarding a typed note', () => {
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByText('stub-type-note'));
    fireEvent.press(view.getByLabelText('Close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(alert.mock.calls[0][1]).toBe('The note won’t be saved.');
  });

  it('offers Keep editing first, and only Discard actually closes', () => {
    // The accidental backdrop tap is the common case, so the cancel-weighted
    // answer is the one that loses nothing.
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByLabelText('Close'));
    const buttons = alert.mock.calls[0][2];
    expect(buttons[0]).toMatchObject({ text: 'Keep editing', style: 'cancel' });
    expect(buttons[1]).toMatchObject({ text: 'Discard', style: 'destructive' });
    buttons[1].onPress();
    expect(onClose).toHaveBeenCalled();
  });

  it('does NOT ask on an untouched confirm — re-confirming a default is not work', () => {
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('does NOT ask from the grid — nothing between the FAB and closing it', () => {
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('stops asking once the confirm is emptied again', () => {
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByText('stub-clear'));
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('does NOT ask once the write has LANDED — there is nothing left to lose', () => {
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByText('stub-logged'));
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves the BACK CHEVRON unguarded — a labelled in-flow choice, not a slip', () => {
    // "Wrong type, take me back to the grid" is the owner deliberately leaving;
    // the guard is for the gestures that are easy to hit by accident.
    const { view, onClose } = openConfirm();
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByText('stub-back'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // …and the draft it abandoned does not follow the owner to the next confirm.
    fireEvent.press(view.getByLabelText('Log vomit'));
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
  });
});


// ── The Breathing tiles (W1 — CUL-675) ──────────────────────────────────────
// The sheet is the host surface for the taxonomy tiles (D12). Out of beta with
// CUL-962, the grid renders them for every account; what this block pins is that
// a Cough tile behaves like any other simple event at the HOST — it confirms in
// place and plays the calm beat — since the picker's own tests pin the grid.
describe('EventTypeSheet — the Breathing tiles', () => {
  beforeEach(() => {
    (router.push as jest.Mock).mockClear();
    seedPets(1);
  });

  it('the Breathing tiles render and Cough confirms IN PLACE like any simple event', () => {
    const onClose = jest.fn();
    const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
    expect(getByText('Breathing')).toBeTruthy();
    expect(getByText('Sneeze')).toBeTruthy();
    fireEvent.press(getByText('Cough'));
    expect(getByText('confirm:cough:Nyx')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('logging a cough plays the CALM beat — a symptom commit is acknowledged, never celebrated', () => {
    const { getByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    fireEvent.press(getByText('Cough'));
    fireEvent.press(getByText('stub-logged'));
    expect(getByText('beat:calm')).toBeTruthy();
  });
});


// ── CUL-681: NO PET TO LOG FOR ───────────────────────────────────────────────
//
// The reported defect: with no active pet, tapping a tile called `onClose()` and
// returned — the sheet vanished, nothing was written and nothing was said. That is
// CUL-575's rule ("a failed write is always said") applied to a write that never
// starts, and it is the app looking broken at the moment someone is trying to
// record something.
//
// The state is reachable for a real window, not only in theory: the FAB mounts
// unconditionally in the tabs layout, while pets hydrate from a NETWORK read
// (hooks/usePet.ts) that only runs once the session restores — and on a failed
// double-read that hook deliberately leaves the store as-is. So every cold start
// has a no-pet window, and an offline one can hold.
//
// The ruled shape (PM, 2026-08-29) is the issue's second option plus its first: the
// grid does not accept taps at all, because it is not rendered — the sheet says why
// instead. That one gate also closes the Meal/Medication/Weight half, which never
// reached handleSelect's guard: it closed the sheet and pushed /log, whose pickers
// are themselves gated on activePet, so it landed on an empty screen.
//
// Verified red against the pre-fix tree (tiles present and tappable, no copy) before
// being trusted green — the CUL-613 rule.
describe('EventTypeSheet — no pet to log for (CUL-681)', () => {
  beforeEach(() => {
    (router.push as jest.Mock).mockClear();
    usePetStore.setState({ pets: [], activePet: null });
  });

  it('renders no tiles at all — there is nothing to tap into a vanish', () => {
    const { queryByText, queryByLabelText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    // One from each half of the old defect: an in-sheet confirm tile and a
    // routes-out tile. Neither may exist while there is no pet to write for.
    expect(queryByText('Vomit')).toBeNull();
    expect(queryByText('Meal')).toBeNull();
    expect(queryByLabelText('Log vomit')).toBeNull();
  });

  it('says why, in place — the sheet stays open and speaks', () => {
    const onClose = jest.fn();
    const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
    expect(getByText('No pet loaded yet')).toBeTruthy();
    // Forward-looking, per Principle 5 / nyx-voice Pattern 3, and true for each
    // way an owner reaches this state. The connection clause is pinned because it
    // carries the COMMON case: the dominant cause is a pets read that has not
    // landed, and an owner who already has a pet must not be told to add one as
    // the first instruction.
    expect(getByText(/check your connection/)).toBeTruthy();
    expect(getByText(/Pet tab/)).toBeTruthy();
    // The vanish is the defect. The sheet is still up, un-dismissed.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('drops the "Log for your pet" placeholder title — it would contradict the copy', () => {
    const { queryByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(queryByText(/^Logging for/)).toBeNull();
  });

  it('swaps back to the grid the moment pets hydrate — no reopen needed', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(view.queryByText('Vomit')).toBeNull();
    act(() => { seedPets(1); });
    expect(view.getByLabelText(/^Logging for Nyx/)).toBeTruthy();
    expect(view.getByText('Vomit')).toBeTruthy();
    expect(view.queryByText('No pet loaded yet')).toBeNull();
  });

  it('and back again if the store is wiped under an open sheet', () => {
    seedPets(1);
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    expect(view.getByText('Vomit')).toBeTruthy();
    act(() => { usePetStore.setState({ pets: [], activePet: null }); });
    // The surface speaks for itself — which is why handleSelect's residual
    // write-time guard is silent rather than alerting.
    expect(view.getByText('No pet loaded yet')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  // CUL-678 — management rows leave a capture surface, and a push from inside a
  // Modal renders BEHIND it (CUL-662), so a door offered here would appear to do
  // nothing. The copy points at the Pet tab; it does not offer the door.
  // (nyx-voice Pattern 4 is not re-asserted here — guards/ownerFacingCopy.test.ts
  // already fails the build on a rendered owner-facing string carrying a '!'.)
  it('offers no way OUT of the sheet — it names where to go, it does not navigate', () => {
    const { queryByText } = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(queryByText('Add a pet')).toBeNull();
    expect(queryByText('Archived pets')).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
  });
});

// ── CUL-504 — the quick taps open the sheet AT the confirm ────────────────────
//
// The FAB's Vomit / Loose stool rows name the event before the sheet opens, so the
// sheet starts at that event's confirm (`initialType`) instead of the grid. They used
// to push the full-screen /log confirm, one tap away in the same menu from this sheet's
// own confirm for the same event. The confirm itself is the same component either way,
// so the discard guard, the beat, the landing and Undo come with it; what is new, and
// pinned here, is only where an open STARTS.
describe('EventTypeSheet — opened at a confirm (CUL-504)', () => {
  beforeEach(() => {
    (router.push as jest.Mock).mockClear();
    mockGridRenders.count = 0;
    seedPets(1);
  });

  it('starts at the confirm for the type, naming the pet, and never renders the grid', () => {
    const view = render(<EventTypeSheet visible initialType="vomit" onClose={jest.fn()} />);
    expect(view.getByText('confirm:vomit:Nyx')).toBeTruthy();
    expect(view.queryByLabelText(/^Logging for Nyx/)).toBeNull();
    // Not "the grid is gone now" — it was never drawn. An effect-driven stage change
    // would render the grid first and then replace it, which is a picker flashing
    // under the finger of an owner who already said what happened.
    expect(mockGridRenders.count).toBe(0);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('Loose stool opens at the diarrhea confirm', () => {
    const view = render(<EventTypeSheet visible initialType="diarrhea" onClose={jest.fn()} />);
    expect(view.getByText('confirm:diarrhea:Nyx')).toBeTruthy();
    expect(mockGridRenders.count).toBe(0);
  });

  it('captures the ACTIVE pet at the open, as a grid tap does', () => {
    usePetStore.setState({
      pets: [{ id: 'p1', name: 'Nyx' }, { id: 'p2', name: 'Mochi' }] as never,
      activePet: { id: 'p2', name: 'Mochi' } as never,
    });
    const view = render(<EventTypeSheet visible initialType="vomit" onClose={jest.fn()} />);
    expect(view.getByText('confirm:vomit:Mochi')).toBeTruthy();
  });

  // Parity with the flow it replaces: /log?type=vomit's back went to the type step, so
  // "wrong type, take me back" still lands on the grid rather than closing the sheet.
  it('back from the confirm lands on the grid', () => {
    const view = render(<EventTypeSheet visible initialType="vomit" onClose={jest.fn()} />);
    fireEvent.press(view.getByText('stub-back'));
    expect(view.getByLabelText(/^Logging for Nyx/)).toBeTruthy();
    expect(view.getByText('Vomit')).toBeTruthy();
  });

  it('logs through the same confirm: the calm beat, naming the pet', () => {
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible initialType="vomit" onClose={onClose} />);
    fireEvent.press(view.getByText('stub-logged'));
    expect(view.getByText('beat:calm')).toBeTruthy();
    expect(view.getByText('beat-pet:Nyx')).toBeTruthy();
    fireEvent.press(view.getByText('stub-done'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a half-filled confirm is still guarded on a scrim tap (CUL-612)', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible initialType="vomit" onClose={onClose} />);
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  // No pet, no confirm: a confirm with no one to write for is the CUL-681 defect in a
  // new place. The open stays on the grid stage, which says why.
  it('with no active pet it stays on the grid stage and says so', () => {
    usePetStore.setState({ pets: [] as never, activePet: null as never });
    const view = render(<EventTypeSheet visible initialType="vomit" onClose={jest.fn()} />);
    expect(view.getByText('No pet loaded yet')).toBeTruthy();
    expect(view.queryByText('confirm:vomit:Nyx')).toBeNull();
  });

  // The whole path the FAB takes, through the real host and the real store: the request
  // it publishes is the one this sheet starts from, and the sheet's close clears it.
  //
  // This is the case that caught the first build. `initialType` was applied as a setState
  // during render on the open's rising edge, and every direct render above passed — but
  // through the host the sheet is MOUNTED CLOSED first, its reset effect queues no-op
  // sets at mount, and React replayed them after the render-phase update: the owner who
  // tapped Vomit landed on the grid. Only a sheet that is mounted closed and then opened
  // by the store reproduces that, which is exactly the shape the app runs.
  it('through the root host: the store request opens the confirm, and the close clears it', () => {
    act(() => { useUiStore.setState({ logSheet: null }); });
    const view = render(<LogSheetHost />);
    expect(view.queryByText('confirm:vomit:Nyx')).toBeNull();

    act(() => { useUiStore.getState().openLogSheet('vomit'); });
    expect(view.getByText('confirm:vomit:Nyx')).toBeTruthy();

    fireEvent.press(view.getByText('stub-logged'));
    fireEvent.press(view.getByText('stub-done'));
    expect(useUiStore.getState().logSheet).toBeNull();
  });
  it('every open through the host decides afresh: a plain open lands on the grid, a quick tap on its confirm', () => {
    act(() => { useUiStore.setState({ logSheet: null }); });
    const view = render(<LogSheetHost />);

    act(() => { useUiStore.getState().openLogSheet('vomit'); });
    expect(view.getByText('confirm:vomit:Nyx')).toBeTruthy();
    act(() => { useUiStore.getState().closeLogSheet(); });

    act(() => { useUiStore.getState().openLogSheet(); });
    expect(view.getByLabelText(/^Logging for Nyx/)).toBeTruthy();
    expect(view.queryByText('confirm:vomit:Nyx')).toBeNull();
    act(() => { useUiStore.getState().closeLogSheet(); });

    mockGridRenders.count = 0;
    act(() => { useUiStore.getState().openLogSheet('diarrhea'); });
    expect(view.getByText('confirm:diarrhea:Nyx')).toBeTruthy();
    // A reopen straight to a confirm is still never a grid frame, even with a sheet
    // that has shown the grid before: the open mounts a fresh one.
    expect(mockGridRenders.count).toBe(0);
  });
});

// ── CUL-1642: ONE VEIL, ONE PHYSICS, ONE NAME ──────────────────────────────────
//
// The Modal stops sliding its own scrim, and the sheet rises inside it on the shared
// sheet motion (`components/motion/sheetMotion.ts`, whose physics and crossfade are
// pinned in its own test). What only the SHEET owes: the Modal never animates itself;
// it is still exactly one Modal (C-14) whether the switcher is up or not and through
// the exit; the veil is the shared `colorScrim`; Reduce Motion never moves the sheet;
// and the title reads the chip's "Logging for" over a name that is never truncated.
describe('EventTypeSheet — the hand-off from the fan (CUL-1642)', () => {
  const { Modal } = require('react-native');
  const { useReducedMotionStore } = require('../../store/reducedMotionStore');
  const presented = (view: ReturnType<typeof render>) =>
    view.UNSAFE_getAllByType(Modal).filter((m: { props: { visible: boolean } }) => m.props.visible);

  beforeEach(() => { seedPets(2); });
  afterEach(() => { useReducedMotionStore.setState({ reduceMotion: null }); });

  it('the Modal presents with no animation of its own, so the veil never slides', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const [modal] = view.UNSAFE_getAllByType(Modal);
    expect(modal.props.animationType).toBe('none');
    expect(typeof modal.props.onShow).toBe('function');
  });

  it('exactly ONE Modal, open and closed, switcher up or down, and none inside it', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(presented(view)).toHaveLength(1);
    fireEvent.press(view.getByLabelText('Logging for Nyx — switch pet'));
    expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(presented(view)).toHaveLength(1);
    view.rerender(<EventTypeSheet visible={false} onClose={jest.fn()} />);
    expect(view.UNSAFE_getAllByType(Modal)).toHaveLength(1);
    expect(presented(view)).toHaveLength(0);
  });

  it('the veil is the shared colorScrim, the one the fan now wears', () => {
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const scrim = StyleSheet.flatten(view.getByTestId('log-sheet-scrim').props.style);
    expect(scrim.backgroundColor).toBe(theme.colorScrim);
  });

  it('a handed veil waits at 0 until the Modal is shown, then is at full as the fan is told', () => {
    const onVeilTaken = jest.fn();
    const view = render(<EventTypeSheet visible veil="handed" onClose={jest.fn()} onVeilTaken={onVeilTaken} />);
    const opacity = () => StyleSheet.flatten(view.getByTestId('log-sheet-scrim').props.style).opacity;
    expect(opacity()).toBe(0);
    act(() => { view.UNSAFE_getAllByType(Modal)[0].props.onShow(); });
    expect(onVeilTaken).toHaveBeenCalledTimes(1);
    expect(opacity()).toBe(1);
  });

  it('under Reduce Motion the sheet never travels: it crossfades in place', () => {
    useReducedMotionStore.setState({ reduceMotion: true });
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    act(() => { view.UNSAFE_getAllByType(Modal)[0].props.onShow(); });
    const style = StyleSheet.flatten(view.getByTestId('log-sheet').props.style);
    expect(style.transform).toEqual([{ translateY: 0 }]);
  });

  it('in motion the sheet starts below the screen and rises', () => {
    useReducedMotionStore.setState({ reduceMotion: false });
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    const y = () => StyleSheet.flatten(view.getByTestId('log-sheet').props.style).transform[0].translateY;
    expect(y()).toBeGreaterThan(0);
  });

  it('titles the sheet "Logging for" over the name, and the name never truncates', () => {
    usePetStore.setState({
      pets: [{ id: 'p1', name: 'Bartholomew Fitzgerald III' }, { id: 'p2', name: 'Mochi' }] as never,
      activePet: { id: 'p1', name: 'Bartholomew Fitzgerald III' } as never,
    });
    const view = render(<EventTypeSheet visible onClose={jest.fn()} />);
    expect(view.getByText('Logging for')).toBeTruthy();
    const name = view.getByTestId('log-sheet-title-name');
    expect(name.props.children).toBe('Bartholomew Fitzgerald III');
    expect(name.props.numberOfLines).toBeUndefined();
    expect(view.getByLabelText('Logging for Bartholomew Fitzgerald III — switch pet')).toBeTruthy();
  });
});


// ── A saved row is never offered as a discard (CUL-3177) ─────────────────────
//
// handleLogged runs after the row is on disk. A throw in it used to leave the sheet on
// 'confirm', where the scrim asks "Discard this log? The photo won't be saved." over a
// row and photo that exist, and an owner who believes it logs the episode twice.
describe('EventTypeSheet — a saved row is never offered as a discard (CUL-3177)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const completionCard = require('../../lib/completionCard');
  let alert: jest.SpyInstance;
  const realShowSheetBeat = useMomentStore.getState().showSheetBeat;

  beforeEach(() => {
    seedPets(1);
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    (router.push as jest.Mock).mockClear();
  });
  afterEach(() => {
    useMomentStore.setState({ showSheetBeat: realShowSheetBeat });
    jest.restoreAllMocks();
  });

  it('the beat sentence throwing: the beat still lands, and closing never asks to discard', () => {
    jest.spyOn(completionCard, 'summarizeLoggedRecord').mockImplementation(() => { throw new Error('bad iso'); });
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(view.getByLabelText('Log vomit'));
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByText('stub-logged'));
    // The beat is on, naming the type alone: less than the row holds, never more.
    expect(view.getByText('beat-title:Vomit')).toBeTruthy();
    expect(useMomentStore.getState().payload).not.toBeNull();
    fireEvent.press(view.getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
  });

  // No beat is drawn here and no dismissal is pressed: the real SheetLogBeat never hands
  // off a beat the register did not take, so the fallback must not wait on one.
  it('the beat failing to register: the sheet closes at once and lands on the read the floor names', () => {
    useMomentStore.setState({ showSheetBeat: () => { throw new Error('register'); } });
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(view.getByLabelText('Log vomit'));
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByText('stub-logged-with-floor'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/event/e0');
    // Close came first (CUL-662: a pushed screen renders behind a presented Modal).
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan((router.push as jest.Mock).mock.invocationCallOrder[0]);
    expect(alert).not.toHaveBeenCalled();
  });

  it('the beat failing to register on a log with no floor: the sheet closes, nothing asks to discard', () => {
    useMomentStore.setState({ showSheetBeat: () => { throw new Error('register'); } });
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(view.getByLabelText('Log vomit'));
    fireEvent.press(view.getByText('stub-add-photo'));
    fireEvent.press(view.getByText('stub-logged'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('the beat failing to register on a photographed vomit: it still lands on its own record', () => {
    useMomentStore.setState({ showSheetBeat: () => { throw new Error('register'); } });
    const onClose = jest.fn();
    const view = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(view.getByLabelText('Log vomit'));
    fireEvent.press(view.getByText('stub-logged-with-photo'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/event/e1');
  });
});

// ── The weight stage (weight log spec §2, §7 criterion 5; CUL-3352) ──────────────
describe('EventTypeSheet — a weight', () => {
  beforeEach(() => {
    (router.push as jest.Mock).mockClear();
    seedPets(2);
  });
  afterEach(() => jest.restoreAllMocks());

  it('from More events: completes in place, over the page', () => {
    const onClose = jest.fn();
    const { getByText } = render(<EventTypeSheet visible onClose={onClose} />);
    fireEvent.press(getByText('Weight'));
    expect(getByText('weight:Nyx')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('from the plus and both cards: opens at the number, never the grid', () => {
    mockGridRenders.count = 0;
    act(() => { useUiStore.setState({ logSheet: null }); });
    const { getByText } = render(<LogSheetHost />);
    act(() => { useUiStore.getState().openLogSheet('weight_check'); });
    expect(getByText('weight:Nyx')).toBeTruthy();
    expect(mockGridRenders.count).toBe(0);
    fireEvent.press(getByText('stub-weight-close'));
    expect(useUiStore.getState().logSheet).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('closing with a number typed asks first, from the close and from a tap outside', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onClose = jest.fn();
    const { getByText, getByLabelText } = render(<EventTypeSheet visible initialType="weight_check" onClose={onClose} />);
    fireEvent.press(getByText('stub-type-number'));
    fireEvent.press(getByText('stub-weight-close'));
    fireEvent.press(getByLabelText('Close'));
    expect(alert).toHaveBeenCalledTimes(2);
    expect(alert.mock.calls[0].slice(0, 2)).toEqual(['Discard this log?', 'The number won’t be saved.']);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a close mid-write neither asks to discard a row that is landing nor leaves it unsaid', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const onClose = jest.fn();
    const { getByText, getByLabelText } = render(<EventTypeSheet visible initialType="weight_check" onClose={onClose} />);
    fireEvent.press(getByText('stub-saving'));
    fireEvent.press(getByText('stub-weight-close'));
    fireEvent.press(getByLabelText('Close'));
    expect(alert).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.press(getByText('stub-weight-saved'));
    fireEvent.press(getByText('stub-weight-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('saved: the calm beat names the weight and the pet, and Undo knows what it replaced', () => {
    const { getByText } = render(<EventTypeSheet visible initialType="weight_check" onClose={jest.fn()} />);
    fireEvent.press(getByText('stub-weight-saved'));
    expect(getByText('beat:calm')).toBeTruthy();
    expect(getByText('beat-title:Weight · 8.1 lb')).toBeTruthy();
    expect(getByText('beat-pet:Nyx')).toBeTruthy();
    expect(useMomentStore.getState().payload).toMatchObject({
      kind: 'sheetBeat', eventId: 'w1', previousSnapshotKg: 4.2, hasDoor: true, hasAttachment: false, hasNote: false,
    });
  });

  it('left alone it closes back to the page; the door closes the sheet first, then opens History on weights', () => {
    const order: string[] = [];
    const onClose = jest.fn(() => { order.push('close'); });
    (router.push as jest.Mock).mockImplementation(() => { order.push('push'); });
    const a = render(<EventTypeSheet visible initialType="weight_check" onClose={onClose} />);
    fireEvent.press(a.getByText('stub-weight-saved'));
    fireEvent.press(a.getByText('stub-done'));
    expect(order).toEqual(['close']);
    a.unmount();

    order.length = 0;
    const b = render(<EventTypeSheet visible initialType="weight_check" onClose={onClose} />);
    fireEvent.press(b.getByText('stub-weight-saved'));
    fireEvent.press(b.getByText('door:See it in History'));
    expect(useMomentStore.getState().visible).toBe(false);
    fireEvent.press(b.getByText('stub-done'));
    expect(order).toEqual(['close', 'push']);
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/history', params: { type: 'weight_check', pet: 'p1', ts: expect.any(String) },
    });
  });

  // The door names the place the tab names (CUL-3329): both read the `record` switch.
  it('with the `record` switch on for this account the door says Record, on the same route', () => {
    const { __resetAppConfigForTest } = require('../../hooks/useAppConfig');
    const { APP_CONFIG_DEFAULTS, ALLOWLIST_FLAGS_UNSET } = require('../../lib/appConfig');
    __resetAppConfigForTest({ values: APP_CONFIG_DEFAULTS, allowlist: { ...ALLOWLIST_FLAGS_UNSET, record: { enabled: true, allowlist: [] } } });
    try {
      const { getByText, queryByText } = render(<EventTypeSheet visible initialType="weight_check" onClose={jest.fn()} />);
      fireEvent.press(getByText('stub-weight-saved'));
      expect(queryByText('door:See it in History')).toBeNull();
      fireEvent.press(getByText('door:See it on Record'));
      fireEvent.press(getByText('stub-done'));
      expect(router.push).toHaveBeenLastCalledWith({
        pathname: '/(tabs)/history', params: { type: 'weight_check', pet: 'p1', ts: expect.any(String) },
      });
    } finally {
      __resetAppConfigForTest();
    }
  });

  it('an undone weight lands nowhere, and a symptom’s beat has no door', () => {
    const { getByText, unmount } = render(<EventTypeSheet visible initialType="weight_check" onClose={jest.fn()} />);
    fireEvent.press(getByText('stub-weight-saved'));
    fireEvent.press(getByText('door:See it in History'));
    fireEvent.press(getByText('stub-done-undone'));
    expect(router.push).not.toHaveBeenCalled();
    unmount();
    const vomit = render(<EventTypeSheet visible initialType="vomit" onClose={jest.fn()} />);
    fireEvent.press(vomit.getByText('stub-logged'));
    expect(vomit.queryByText(/^door:/)).toBeNull();
    expect(useMomentStore.getState().payload).not.toHaveProperty('previousSnapshotKg');
  });
});
