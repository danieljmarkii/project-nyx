import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Animated, View, TouchableOpacity, Alert, type GestureResponderEvent } from 'react-native';
import { colorRoles, theme } from '../../constants/theme';
import { LOG_IT_MOTION, logItUndoDelayMs } from '../motion/completionMotion';
import { ThemedText, fontFamilyForWeight } from '../ui/ThemedText';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import { useMomentStore, sheetBeatDwellMs } from '../../store/momentStore';
import { removedNoticeCopy, undoGateCopy, undoLinksGone, HITSLOP_ACTION_SOLO } from '../../lib/completionCard';
import { readUndoLinkCounts } from '../../lib/removeLinkCounts';
import type { MomentTone } from '../../store/momentStore';
import { FloorRaiseLine } from '../ui/FloorRaiseLine';
import { ReadOfferLine } from '../ui/ReadOfferLine';

// The completion beat that lands IN the sheet (B-745 PR 3). The root <CompletionMoment/>
// can't be reused here: it's absoluteFill at the app root, so it renders UNDER the
// sheet's Modal (which is why the full-screen /log flow dismisses first, then plays it).
// The one-surface confirm keeps Home in place, so the beat has to render inside the
// sheet — this is the compact, self-contained sibling, deliberately NOT a refactor of
// the shipped root component so the flag-off path is untouched.
//
// ── CUL-3162 (Delight PR-03): THE LINE UNDER THE BAR ─────────────────────────
// The beat no longer replaces the sheet's content. The confirm stays on screen as the
// receipt, its Log it pill closes into the check (`SimpleEventConfirm`'s `LogItCheck`,
// the cards' `CompletionMark`), and this component is the line that fades in under the
// bar once the check is written: where it landed, any floor line or read offer, and
// Undo. So it draws NO check and NO gold of its own any more: one check, on the control
// the owner pressed. The tone split lives there (gold on celebrate only, never on a
// symptom or an Other, CUL-1632) and in the store's haptic. The register, below, is
// unchanged: `showSheetBeat`, Undo unconditional, the dwell, the touch pause, the one
// reversal. Reduce Motion: the line is there with the check, no fade.
//
// ── WHAT CHANGED IN CUL-964, AND WHY THE STORE OWNS IT NOW ──────────────────
// This component used to own its own clock and its own haptic and carried no way
// back: `BEAT_MS` fired `onDone`, the sheet closed, and a mis-tap — Normal instead of
// Loose, the wrong pet, the wrong hour — was recoverable only through History →
// detail → Remove, because `app/edit-event.tsx` cannot change a row's `event_type`.
// The R1 named card states the house rule in its own header: "Undo renders
// UNCONDITIONALLY … an affordance that disappears on the records that need it most is
// not a safety net." At GA this sheet is the DEFAULT symptom path, so R2 not carrying
// one meant the rule stopped holding on the path most owners use.
//
// It is NOT fixed by giving this component a soft-delete. `momentStore.undo()` is the
// single route to `reverseLoggedEvent` (C-20, `guards/reversePath.test.ts`), and it
// refuses on `!payload` — so reaching it means BEING a presentation of that store
// rather than a component that reimplements it. The beat therefore paints off
// `payload` + `removed` exactly as the retired `LookCard` did (C-33: what varies is who paints
// the beat, never who owns the reversal), and inherits four rules it was previously
// re-deriving or missing: the dwell clock, the touch pause, the staleness guard on
// the undo target, and the §5.6 commit haptic.
//
// THE DWELL IS THE STORE'S (`sheetBeatDwellMs`), and this component's only job
// around it is to tell the host when the register has dismissed — see `onDone`.

interface Props {
  tone: MomentTone;
  /**
   * The sentence this beat speaks — REQUIRED, and deliberately so (CUL-614 · §5's
   * sentence rule). It previously defaulted to 'Logged', which meant the R2 register
   * confirmed a "Found it" vomit with a word that named neither the event nor the
   * window the app had just written. Removing the default is the enforcement: a caller
   * has to compose the sentence through `lib/completionCard`, the same path History and
   * the vet report use, so this beat cannot claim more than the row holds — and cannot
   * quietly fall back to saying nothing.
   */
  title: string;
  /**
   * The pet whose record this landed on — rendered as R1's exact subline, "Saved to
   * {pet}'s record" (CUL-614's copy pass, nyx-voice Pattern 1).
   *
   * WHY THE BEAT HAS TO SAY IT. This beat REPLACES the confirm stage inside the sheet,
   * and the confirm's header ("Vomit — Nyx") is the only thing that named the pet. So
   * at the one moment the owner is told the write happened, the screen had stopped
   * saying whose record it happened to — on a surface whose pet was fixed several taps
   * earlier at grid→confirm and cannot be seen behind the sheet. In Sam's multi-pet
   * household that is the wrong-pet class, confirmed rather than caught.
   *
   * It is the same string the named card renders, deliberately: R1 and R2 are one
   * register in two shapes, so they should not describe the same act differently. It
   * comes as a VALUE rather than being resolved from a payload `petId` (C-9's usual
   * shape) because the sheet captured this pet at grid→confirm and nothing downstream
   * can re-read it — that capture IS the write-time identity here, and the removal
   * line below is deliberately built from the same one string.
   */
  petName: string;
  /**
   * The row this beat is speaking for. Passed rather than read off the store's payload
   * so the component and the register have to AGREE about which log is on screen: it
   * is what `undo()` is handed, and `undo()` refuses an id that is no longer the one
   * the card rendered (the staleness guard). A beat that read the id out of the store
   * and handed it straight back would be checking the payload against itself.
   */
  eventId: string;
  /**
   * Fired once, when the REGISTER dismisses this beat — never on a clock of this
   * component's own (there is no longer one to disagree with).
   *
   * `removed` is the outcome, and the host needs it: the sheet pushes a photographed
   * vomit/stool onto its record after the beat (CUL-802), and a record the owner has
   * just removed is exactly the screen G5 forbids showing. So the flag travels with
   * the dismissal rather than being re-read from a store that has already moved on.
   */
  onDone: (removed: boolean) => void;
  /**
   * Engines v3 PR-28b (CUL-1436) — the door from the beat's floor line to the read it
   * names. The HOST owns it, because only the host can close the sheet before the push
   * (CUL-662: a pushed screen renders behind the sheet's Modal).
   */
  onOpenRaisedRead: (eventId: string) => void;
  /**
   * CUL-3352 — a door to where the record keeps what was just saved, beside Undo. The host
   * owns the leaving, for `onOpenRaisedRead`'s reason, and tells the register it is there
   * (`hasDoor`), which gives an owner time to choose it.
   */
  door?: { label: string; onOpen: () => void };
}

// `tone` stays on the props: the host hands the register its tone, and the beat's
// caller reads the same `commitToneOf`. The line itself paints no tone.
export function SheetLogBeat({ title, petName, eventId, onDone, onOpenRaisedRead, door }: Props) {
  const reduced = useReducedMotion();

  const visible = useMomentStore((s) => s.visible);
  const payload = useMomentStore((s) => s.payload);
  const storeRemoved = useMomentStore((s) => s.removed);
  const undo = useMomentStore((s) => s.undo);
  const pauseDwell = useMomentStore((s) => s.pauseDwell);
  const resumeDwell = useMomentStore((s) => s.resumeDwell);

  // Is the register still speaking for THIS log? Both halves matter: the kind, so a
  // card of another kind can never be painted by this component, and the id, so a
  // second commit arriving mid-dwell (`present()` swaps the payload in place) cannot
  // leave this beat describing the row that replaced it.
  const minePayload =
    payload?.kind === 'sheetBeat' && payload.eventId === eventId ? payload : null;
  const mine = minePayload !== null;
  const removed = mine && storeRemoved;
  const floorLine = !removed ? minePayload?.floorLine ?? null : null;
  // CUL-1835, frame D0: the read offered, never beside a floor line (a call keeps the slot).
  const offerRead = !removed && !floorLine && minePayload?.offerRead === true;

  // Two clocks. The receipt line and Undo wait for the pill's check (close → check →
  // Undo). A call line does NOT wait: the register records it as said at the reveal, so
  // it fades in from the first frame exactly as it did when the beat filled the sheet.
  const surfaceOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const callOpacity = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  // The line is live only once it can be seen: an Undo tapped while still at opacity 0
  // would remove a log the owner never saw the control for.
  const [shown, setShown] = useState(reduced);

  // Fire onDone once — a ref so a re-render can't schedule two.
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  // ARMED ONLY ONCE THE REGISTER HAS ACTUALLY TAKEN THIS BEAT. Without the latch the
  // dismissal watcher below is indistinguishable from "the payload never arrived", and
  // the failure modes are opposite: a beat that fires `onDone` on its first frame
  // closes the sheet before anything is read. The host calls `showSheetBeat` in the
  // same handler that moves it to the 'done' stage, so in practice the first render is
  // already `mine` — this is what keeps a future host's ordering mistake visible as a
  // beat that lingers rather than one that flashes past.
  const armed = useRef(false);
  if (visible && mine) armed.current = true;

  useEffect(() => {
    let anim: Animated.CompositeAnimation | null = null;
    let call: Animated.CompositeAnimation | null = null;
    if (reduced) {
      // At rest, whatever a cut-off fade left behind: Reduce Motion switched on mid-delay
      // must never leave the line, the call or Undo at opacity 0.
      surfaceOpacity.setValue(1);
      callOpacity.setValue(1);
      setShown(true);
    } else {
      call = Animated.timing(callOpacity, { toValue: 1, duration: theme.durationFast, useNativeDriver: true });
      call.start();
      // Close → check → Undo: the line waits for the pill's check to be written.
      anim = Animated.timing(surfaceOpacity, {
        toValue: 1,
        delay: logItUndoDelayMs(false),
        duration: LOG_IT_MOTION.undoFadeMs,
        useNativeDriver: true,
      });
      anim.start(({ finished }) => {
        if (!finished) return;
        setShown(true);
        // THE DWELL IS COUNTED FROM WHEN UNDO CAN BE SEEN. The register armed its hide at
        // the commit, and the line waits for the check, so without this the owner would
        // see Undo for the dwell minus the close and the pen. Re-armed only while the
        // register still speaks for THIS log; `rescheduleHide` keeps the floor line's
        // longer floor and banks under a resting finger.
        const st = useMomentStore.getState();
        if (st.visible && st.payload?.kind === 'sheetBeat' && st.payload.eventId === eventId) {
          st.rescheduleHide(sheetBeatDwellMs(st.payload));
        }
      });
    }
    return () => { anim?.stop(); call?.stop(); };
    // `eventId` is fixed for this beat's life: the host keys it to one commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, surfaceOpacity, callOpacity]);

  // The dismissal. The register's clock decides when — after the dwell, after the
  // removal line's shorter one, or the instant a pause's ceiling gives up — so this
  // watcher is the whole of the beat's relationship with time.
  //
  // `removedAtDismissRef` rather than reading `removed` in the effect body: the store
  // keeps `removed` set through the fade, but the payload may already have been
  // superseded, and the host's decision (push to the record, or not) must describe the
  // log this beat spoke for.
  const removedAtDismissRef = useRef(false);
  if (removed) removedAtDismissRef.current = true;
  useEffect(() => {
    if (!armed.current) return;
    if (visible && mine) return;
    doneRef.current(removedAtDismissRef.current);
  }, [visible, mine]);

  async function runUndo(confirmed: boolean) {
    const result = await undo(eventId);
    if (result === 'failed') {
      Alert.alert('Could not remove that log', 'Try again, or remove it from History.');
    } else if (result === 'ignored' && confirmed) {
      // 'ignored' is SILENT on the bare tap — a second tap or an already-gone beat did
      // nothing wrong, and an error there teaches the owner Undo is unreliable
      // (momentStore's own reasoning). After an explicit confirm it is the opposite:
      // the owner asked for a removal and none happened, and saying nothing is the one
      // thing UndoResult's contract calls out as reading like "removed".
      Alert.alert(
        'That log is still saved',
        'Too much time passed to remove it here. You can still remove it from History.',
      );
    }
    // Only the 'removed' path arms its own hide (the removal dwell). Everything else
    // leaves a beat on screen with a pause to release.
    if (result !== 'removed') resumeDwell();
  }

  // Is the confirm dialog up? A ref, not state: nothing renders off it, and the value
  // has to be readable from a touch handler in the same gesture that opened the dialog
  // (see handleTouchEnd).
  const gateOpen = useRef(false);

  // A tap whose count read is still out: a second tap in that gap must not raise a second
  // dialog or run a bare Undo past the first one's read.
  const undoReading = useRef(false);

  // CUL-3264: the links a one-tap Undo took without asking, for the Removed line to name.
  // Keyed by the event so a newer beat never inherits an older log's count.
  const [linksGone, setLinksGone] = useState<{ eventId: string; count: number } | null>(null);

  async function handleUndo() {
    if (!minePayload) { void runUndo(false); return; }
    if (undoReading.current) return;
    undoReading.current = true;
    // Hold the beat open across the read and the dialog. Without this the gate is worse
    // than no gate: the dwell runs from the reveal and is not reset by the Undo tap, so an
    // owner who taps late and reads the dialog for a second would be confirming against a
    // beat that has already dismissed — `undo()` then refuses on `!visible`, returns
    // 'ignored', and the log silently survives a removal they authorised. (`pauseDwell`
    // has a ~20s ceiling by design; runUndo says so if it happens anyway.) `gateOpen`
    // goes up with it so the finger lifting during the read does not resume the clock.
    pauseDwell();
    gateOpen.current = true;
    // CUL-3256: a link can land on this log while its beat is up (Log it now, Share to
    // Culprit), so the record is asked at the tap, as both Removes ask it (CUL-3244).
    const linkCounts = await readUndoLinkCounts(eventId);
    undoReading.current = false;
    // A newer beat took this one's place during the read: no dialog asks about a log the
    // register no longer speaks for, and the clock is the newer beat's (present() reset it).
    if (useMomentStore.getState().payload?.eventId !== eventId) { gateOpen.current = false; return; }
    const gate = undoGateCopy(minePayload, linkCounts);
    // A confirm names everything itself, so a count kept from an earlier one-tap goes.
    if (gate) setLinksGone(null);
    if (!gate) {
      gateOpen.current = false;
      setLinksGone({ eventId, count: undoLinksGone(minePayload, linkCounts) });
      void runUndo(false);
      return;
    }
    Alert.alert(
      gate.title,
      gate.body,
      [
        { text: 'Keep it', style: 'cancel', onPress: releaseGate },
        {
          // No destructiveConfirm() here: undo() fires the rigid tap internally, which
          // puts it on THIS press — the confirm — exactly where History and the detail
          // screen put theirs. A haptic beside a live Cancel would say something was
          // destroyed while the owner can still back out.
          text: 'Remove',
          style: 'destructive',
          onPress: () => { gateOpen.current = false; void runUndo(true); },
        },
      ],
      // Android's back-button / scrim dismissal never reaches the cancel button's
      // onPress, and a pause left hanging would strand the beat for the ceiling's full
      // 20s. `releaseGate` is idempotent, so double-firing with Cancel is safe.
      { cancelable: true, onDismiss: releaseGate },
    );
  }

  // The door gives way to an Undo already tapped: leaving hides the beat, and `undo()` then
  // refuses in silence, so the weight the owner took back would stay in the record.
  function openDoor() {
    if (undoReading.current || gateOpen.current || useMomentStore.getState().undoing === eventId) return;
    door?.onOpen();
  }

  function releaseGate() {
    gateOpen.current = false;
    resumeDwell();
  }

  // ── WHY THE RELEASE IS CONDITIONAL (the seam this component introduced) ──────
  // The root pause is wired to TOUCH, which covers the reading pause the three cards
  // needed. This beat is the first surface to combine that wiring with a confirm
  // dialog, and the two fight: the owner's finger lifts the instant the dialog appears,
  // so a bare `onTouchEnd={resumeDwell}` would hand back a full 5s window and the beat
  // would dismiss out from under the dialog — `undo()` then refuses on `!visible`,
  // returns 'ignored', and the log survives a removal the owner explicitly authorised.
  // That is the exact failure `pauseDwell` was added to the gate to prevent, walked
  // back in through the door the pause opened.
  //
  // So while the dialog is up the gesture is NOT over: the buttons own the release,
  // through the one path that also clears this flag. The named card never had to say
  // this because it never wired the touch pause at all.
  function handleTouchEnd(e?: GestureResponderEvent) {
    // The confirm around this line pauses the dwell for a finger anywhere on the receipt
    // (CUL-3162). A touch HERE stays here, so that wiring never resumes under the dialog.
    e?.stopPropagation();
    if (gateOpen.current) return;
    resumeDwell();
  }

  function handleTouchStart(e?: GestureResponderEvent) {
    e?.stopPropagation();
    pauseDwell();
  }

  const notice = removed
    ? removedNoticeCopy(petName, linksGone?.eventId === eventId ? linksGone.count : 0)
    : null;
  // One announcement for a screen reader, not two: the label carries the sentence and
  // the pet together, in the order they are read on screen.
  const a11yLabel = notice ? notice.a11yLabel : `${title}. Saved to ${petName}’s record`;
  // CUL-1275 — the label node's `accessibilityLiveRegion` is Android-only, so inside the
  // sheet on an iPhone the beat confirmed every save and every Undo in silence. This is
  // its iOS half, handed the same string: spoken while the register is speaking for THIS
  // log (`visible && mine`), so a beat outliving its payload says nothing.
  useLiveRegionAnnouncement(visible && mine ? a11yLabel : null, eventId);

  return (
    <View
      style={styles.wrap}
      // §5's dwell rule, wired at the ROOT rather than on the control: touch events
      // fire for the whole gesture and bubble from every child, so the clock stops
      // while the owner is reading with a finger resting on the beat — which is when
      // the window was actually being lost — and no per-control wiring can forget it.
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      testID="sheet-beat"
    >
      {/* The sentence is the pill's, above, so it is not drawn twice; it stays in this
          node's label so a screen reader hears the sentence and the pet as one. On
          removal the "Removed" line is drawn here in full: the pill's sentence no
          longer holds. No numberOfLines cap, ever: truncating would say less than the
          record holds. */}
      <Animated.View
        style={[styles.labelCol, { opacity: surfaceOpacity }]}
        // `accessible` is load-bearing, not decoration: without it the label never
        // applies and the sentence and the subline stay two separate stops (CUL-682's
        // finding on the sheet's own title row).
        accessible
        accessibilityRole="summary"
        accessibilityLiveRegion="polite"
        accessibilityLabel={a11yLabel}
      >
        {notice ? <ThemedText style={styles.title}>{notice.title}</ThemedText> : null}
        <ThemedText style={styles.subLabel}>
          {notice ? notice.detail : `Saved to ${petName}’s record`}
        </ThemedText>
      </Animated.View>
      {/* Engines v3 PR-28b — a read this log raised to a call (§6 item 3), between the
          sentence and Undo. The wrap's 16pt gap clears Undo's 12pt reach (C-5). */}
      {floorLine ? (
        <Animated.View style={{ opacity: callOpacity }} testID="sheet-beat-call">
          <FloorRaiseLine
            line={floorLine}
            petName={petName}
            onOpen={() => onOpenRaisedRead(floorLine.eventId)}
          />
        </Animated.View>
      ) : null}
      {/* CUL-1835, frame D0 — opens this log's record, where the question is asked. The
          same door and the same spacing as the floor line above. */}
      {offerRead ? (
        <Animated.View style={{ opacity: callOpacity }}>
          <ReadOfferLine onOpen={() => onOpenRaisedRead(eventId)} />
        </Animated.View>
      ) : null}
      {/* Undo renders UNCONDITIONALLY while the row is still there — the R1 rule,
          inherited rather than restated: the records with no other in-place way back
          are exactly the ones a conditional affordance would drop. Once removed it is
          ABSENT, not disabled: a live "Undo" beside the word "Removed" offers to
          reverse a row that is no longer in the record (C-7). */}
      {/* Live only once it can be seen: an Undo tapped at opacity 0 would remove a log
          the owner never saw the control for. */}
      {!removed && (
        <Animated.View
          style={[styles.actions, { opacity: surfaceOpacity }]}
          pointerEvents={shown ? 'auto' : 'none'}
          // A screen reader can activate what touch cannot, so it waits for the fade too.
          accessibilityElementsHidden={!shown}
          importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
          testID="sheet-beat-undo"
        >
          <TouchableOpacity
            onPress={handleUndo}
            // Beside a door neither button reaches past its own 44pt box (C-5): this one
            // removes the log.
            hitSlop={door ? undefined : HITSLOP_ACTION_SOLO}
            style={styles.undoBtn}
            accessibilityRole="button"
            accessibilityLabel="Undo — remove this log"
          >
            <ThemedText style={styles.undoText}>Undo</ThemedText>
          </TouchableOpacity>
          {door ? (
            <TouchableOpacity
              onPress={openDoor}
              style={styles.undoBtn}
              accessibilityRole="button"
              testID="sheet-beat-door"
            >
              <ThemedText style={[styles.undoText, styles.doorText]}>{door.label}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space2,
    // A line under the bar, not a second surface: the receipt above it is the moment.
    paddingTop: theme.space2,
    paddingBottom: theme.space1,
  },
  // One node, one announcement — the sentence and where it landed are read together,
  // in the order they appear, rather than as two orphan lines a screen reader
  // interrupts between.
  // One node, one announcement, and the same tight pairing the shipped beat had: the
  // wrap's `gap` is sized for the ring-to-title step, so the subline is pulled back up
  // against its own title and the two read as one block.
  labelCol: {
    alignItems: 'center',
  },
  title: {
    fontSize: theme.textXL,
    fontFamily: fontFamilyForWeight(theme.weightMedium),
    color: theme.colorNeutralDark,
    textAlign: 'center',
    // The sentence can reach two lines on a narrow device ("Loose stool · between
    // 2:00 PM and 5:33 PM"); keep it off the sheet's edges when it does.
    paddingHorizontal: theme.space3,
  },
  // Visually subordinate to the sentence, exactly as on the named card: the record is
  // the headline, where it landed is the reassurance underneath it.
  subLabel: {
    fontSize: theme.textSM,
    fontFamily: fontFamilyForWeight(theme.weightRegular),
    color: theme.colorTextSecondary,
    textAlign: 'center',
    paddingHorizontal: theme.space3,
    marginTop: theme.space1 * 0.25,
  },
  // Undo, and a door beside it when there is one. They stack at the largest text.
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: theme.space1,
  },
  doorText: {
    textAlign: 'center',
    color: colorRoles.action.onLight,
  },
  // A quiet pill on the sheet's light ground — subordinate to the mark and the
  // sentence, which is the right weight for a correction nobody usually needs. The
  // explicit 44pt floor is what carries the tap target: the visual height of a 13pt
  // label in a compact pill does not reach it on its own (CUL-579's class), and
  // pinning it here means the hitSlop above is reach, not rescue.
  undoBtn: {
    minHeight: 44,
    // At the largest text the door's words wrap inside the sheet, never past it.
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: theme.space2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colorBorderStrong,
  },
  undoText: {
    fontSize: theme.textSM,
    fontFamily: fontFamilyForWeight(theme.weightMedium),
    color: theme.colorNeutralDark,
  },
});
