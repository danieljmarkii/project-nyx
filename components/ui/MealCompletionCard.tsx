import { useEffect, useRef, useState } from 'react';
import { type ViewInstance, View, StyleSheet, TouchableOpacity, Animated, Alert, LayoutAnimation } from 'react-native';
import { router, usePathname } from 'expo-router';
import { theme, shadows } from '../../constants/theme';
import { ThemedText } from './ThemedText';
import { COMPLETION_GROUND, CompletionMark } from './CompletionMark';
import { useLiveRegionAnnouncement } from '../../hooks/useLiveRegionAnnouncement';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAppActive } from '../../hooks/useAppActive';
import { sourceAfterPointEdit } from '../../lib/eventTimeEdit';
import { TimeEditSheet } from './TimeEditSheet';
import { FloorRaiseLine } from './FloorRaiseLine';
import { openRaisedRead } from './openRaisedRead';
import { useMomentStore, isIntakeDecline, completionTone } from '../../store/momentStore';
import {
  removedNoticeCopy, HITSLOP_ACTION_LEFT, HITSLOP_ACTION_RIGHT, ACTION_PAIR_GAP,
} from '../../lib/completionCard';
import { useEventStore } from '../../store/eventStore';
import { useSyncStore } from '../../store/syncStore';
import { triggerSignalRegenDebounced } from '../../lib/signal';
import { usePetStore, resolveRecordPetName } from '../../store/petStore';
import { updateEvent, getEventSource } from '../../lib/db';
import { noteGapEntry } from '../../lib/gapWarningMemory';
import { writeOwingFloorCheck } from '../../lib/incidentFloorQueue';
import { rateMealIntake } from '../../lib/meals';
import { syncPendingEvents } from '../../lib/sync';
import { formatTime } from '../../lib/utils';
import { IntakeChipRow, IntakeRating } from '../log/IntakeChipRow';
import { END_TRIAL_LINE, mealFlagCopy, membershipFlagCopy } from '../../lib/trialContaminant';
import { trialScreenHref } from '../../lib/trialRoute';
import { bowlWithShares, cardBowlLabel, normalisedShares, type CardBowl } from '../../lib/mixCard';
import { MIX_STOPS, stepEndLine, stepStop, stopLabel, type StepToward } from '../../lib/mixRatio';
import { shareGlyph } from '../../lib/mealBowlLabel';
import { setMealComponents } from '../../lib/mealComponents';
import { holdMixReturn } from '../../lib/mixReturn';
import { foodFormatTag } from '../../lib/food';
import { unfinishedIntakePhrase } from '../../lib/dayEvents';
import { AddTrialFoodSheet } from '../profile/AddTrialFoodSheet';
import { buildAddTrialFoodSheet, ADD_TRIAL_FOOD_ERROR } from '../../lib/trialFoodsScreen';
import { addTrialFood, foodLabel, type TrialFoodSelection } from '../../lib/dietTrialSetup';
import type { TrialAllowedSetTrial } from '../../lib/trialAllowedSet';
import {
  abortFlight, flightActiveFor, flightRestMs, getFlightState, landFlight, useFlightState,
} from '../motion/flightMotion';
import { COMPLETION_MOTION, useCompletionArrival } from '../motion/completionMotion';
import { FOLD_LAYOUT } from '../motion/foldMotion';
import { measureNodeInWindow } from '../../lib/measureNode';
import { useTransientSeat } from './transientSeat';
import { headerUndoLine } from '../../constants/actionWhereCopy';

// The bar's real height, imported rather than re-derived: this file used to carry
// its own `Platform.OS === 'ios' ? 80 : 60` sourced by comment from
// app/(tabs)/_layout.tsx, which stopped defining it (CUL-599) — and the bar has
// since grown. The card must clear the bar so it is not occluded when the owner
// lands back on a tabs screen after a log. At regular there is no bottom bar, and the
// card takes its seat from `useTransientSeat` instead (CUL-2267).
import { TAB_HEIGHT } from '../nav/NyxTabBar';
import { SheetPresence } from '../motion/RisingSheet';

// Hold the card open this long after a chip tap so the selected chip is visibly
// confirmed before dismiss. Per the B-014 persona round: snatching it away
// immediately reads as the system overriding the input.
const INTAKE_CONFIRM_HOLD_MS = 1500;
// Mixed meals row 5 (§7.5): a stepper tap holds the card as long as a chip tap does, so
// the owner sees the split land before the card goes. The same 1500 ms, named for its use.
const STEPPER_HOLD_MS = INTAKE_CONFIRM_HOLD_MS;

// CUL-1643 / CUL-1691 §2.2 — the FAB's meal mark lands in this card's check. While it
// flies the card crossfades in place (never the rise) with its own mark hidden; the
// vessel (`components/ui/MealMark.tsx`) fills, reveals the check and releases the flight,
// and the card's mark shows, written, in that same commit. The words do NOT wait for the
// landing (R4-1, PM-ruled: the name lands about 0.2s after launch).

/** The guarded end of THIS card's flight: `abortFlight` takes no identity and the Signal
 *  screen shares it, so it is never called bare. */
function endFlightFor(eventId: string) {
  if (flightActiveFor(getFlightState(), eventId)) abortFlight();
}

// B-693 — everything the shipped AddTrialFoodSheet needs, captured from the
// membership flag + the meal payload at the moment the owner taps "+ Add to the
// trial list". Captured into local state (rather than read live off the payload)
// so a second meal logged mid-add cannot swap the food or pet the sheet is about:
// the trial's day-math + the meal's pet ride on the flag itself, evaluated for THIS
// meal's pet (`payload.petId`), so the write lands on the right trial even in the
// queue-then-switch edge where the active pet has since changed.
interface AddTarget {
  /** For `buildAddTrialFoodSheet` — the trial's day-math renders the sheet's
   *  "Joins the list · day N" line. `endedAt` is null because the flag only fires
   *  while the trial is running (isTrialRunning), and the sheet ignores it anyway. */
  trial: TrialAllowedSetTrial;
  /** The MEAL's pet — the write target, never a re-read active pet. */
  petId: string;
  petName: string;
  /** The food to add (id + denormalized brand/product + type for the role). */
  food: TrialFoodSelection;
}

// Root-mounted MEAL completion card — the warmed bottom-card presentation of the
// completion moment (B-064). Replaces the old standalone post-log toast: a meal
// log is now ONE warm surface (gold beat + "Logged {brand}") that ALSO carries
// the meal follow-ups, instead of a full-screen beat chased by a separate toast.
//
// Store-driven (momentStore) so every meal-entry path — the /log picker
// (handlePickFood) and the FAB quick-meal (handleQuickMeal) — fires the same
// surface via showMeal(). The full-screen terminal beat for non-meal logs is a
// sibling presentation rendered by <CompletionMoment/>.
//
// The ground is daylight (CUL-1691 PR 1, D1): a white card lifted by shadows.lg, no
// outline (an outline would match the content cards beneath), over the screen it
// confirms. It is OPAQUE on purpose: iOS traces a layer shadow off the composite
// alpha, so a translucent card would grain its own shadow (#1125). The test pins it.
//
// Two affordances live here, both visible in the same moment:
//   1. "Change time" — backfill path for meals fed before the owner reached
//      their phone (Linear/Gmail "Undo send" pattern). Preserves Principle 1:
//      tap-to-log stays one tap.
//   2. WSAVA intake chips — owner-reported intake (refused / picked / some /
//      most / all). Rendered for food_type 'meal' and 'treat' (B-014; treats
//      added 2026-05-23 — treat refusal is itself a clinical signal). Default
//      stays null; NEVER pre-stamped. 'other' opts out.
//
// Both are skippable: the card auto-dismisses with the user's last input
// preserved (the "intake is not preference" invariant — capture stays optional,
// default-null, at peak recall).
//
// A THIRD affordance was deliberately spent here under B-156 PR B2b: the opt-in
// "+ Add a med given with this" combo line (meal/treat only). The surface's standing
// warning — "if a third affordance is proposed, stop and reconsider, it's
// intentionally narrow" — was honored, not waived: it's a quiet, visually-quietest
// line the ~99% no-med majority reads past (Principle 1), it never adds a tap to
// the no-med path, and it only renders for foods you'd actually hide a pill in. It
// hands off to the medication picker pre-bound to THIS meal (event id = the link,
// the meal's pet = the same-pet write target, food type = the inferred vehicle).
// The intake→adherence SAFETY coupling is deliberately NOT here — that's the gated,
// adversarial-reviewed PR B3. Before proposing a FOURTH affordance: stop.
//
// B-351 slice 4 added a fourth BLOCK but not a fourth AFFORDANCE, and the
// distinction is the whole reason the standing warning above was not tripped: the
// trial CONTENTS heads-up ("this has chicken in it") is passive prose with no
// target, no state and no write. It adds zero taps to every path, including its
// own — D2 ratified the log-time register as NON-BLOCKING precisely because
// Principle 1 forbids a decision at the moment of event, so this line reports a
// fact about a meal that is already saved and asks nothing.
//
// CUL-612 adds UNDO. It is not the fourth affordance the warning above guards
// against, and the distinction is the same one B-351 relied on: the warning is
// about DOORS — controls that hand the owner off to another surface or another
// decision. Undo opens nothing and asks nothing. It reverses the single act this
// card exists to announce, on the card that announced it, and it is the answer to
// the finding that produced this whole track: a wrong-food tap in the dark was
// five taps to fix (History → detail → Remove). The reversal itself lives in
// momentStore.undo() so all three cards share one definition of "undone"; what is
// local here is that the removal line REPLACES the card's body — the intake chips,
// both trial flags and the combo line all go with it, because every one of them is
// an offer to add something to a meal that is no longer in the record.
//
// B-693 adds the trial MEMBERSHIP heads-up ("this isn't on the trial list") as an
// amber "attention" inset panel — design-locked to the mock's round-2 amber frame
// (PM-ruled amber over a rose "danger" rendering: the claim the record can back is
// list-absence, not harm). Unlike the contents flag it DOES carry one affordance,
// the quiet "+ Add to the trial list" line, and it is deliberately not a fifth
// door in the sense the standing warning guards against: it opens the SHIPPED
// AddTrialFoodSheet (B-616 PR 2) — a soft, dated confirm that never rewrites the
// feeding that just fired it (the sheet says so). It is still non-blocking; the
// meal is saved before the panel resolves, and adding is optional. Both kinds
// render only when evaluateMealLogTimeFlag returned a flag; the absence of either
// is never an all-clear, and there is deliberately no "no conflict" state.
/**
 * The two-way stepper on a mixed bowl's card (Mixed meals row 5; spec §7.1, §7.5):
 * "‹ More Chicken · ⅓·⅔ · More Rabbit ›". Each side is named for its food, never "up" or
 * "down", and neither is emphasised: the app has no direction of its own (R4). An end stop
 * dims to 0.4 and says why (C-7). No auto-repeat; one tap is one stop.
 */
function MixStepper({ bowl, fade, onStep }: {
  bowl: CardBowl;
  fade: Animated.Value;
  onStep: (toward: StepToward) => void;
}) {
  const [a, b] = bowl.foods;
  const firstShare = normalisedShares(bowl)[0];
  const atFirstEnd = stepStop(firstShare, 'first') === null;
  const atSecondEnd = stepStop(firstShare, 'second') === null;
  const onStop = MIX_STOPS.some((st) => Math.abs(st - firstShare) <= 0.002);
  const value = onStop ? stopLabel(firstShare) : `${shareGlyph(firstShare)}·${shareGlyph(1 - firstShare)}`;
  const endLine = stepEndLine(firstShare, a.rowName, b.rowName);
  const side = (food: typeof a, toward: StepToward, atEnd: boolean, glyph: string) => {
    const label = atEnd && endLine
      ? `More ${food.rowName} in this bowl. ${endLine}`
      : `More ${food.rowName} in this bowl`;
    return (
      <TouchableOpacity
        style={[styles.stepSide, toward === 'second' && styles.stepSideRight, atEnd && styles.stepEnd]}
        onPress={() => onStep(toward)}
        disabled={atEnd}
        hitSlop={toward === 'first' ? HITSLOP_ACTION_LEFT : HITSLOP_ACTION_RIGHT}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: atEnd }}
        testID={`mix-step-${toward}`}
      >
        <ThemedText style={styles.stepText} numberOfLines={1}>
          {toward === 'first' ? `${glyph} More ${food.rowName}` : `More ${food.rowName} ${glyph}`}
        </ThemedText>
      </TouchableOpacity>
    );
  };
  return (
    <View>
      <View style={styles.stepRow}>
        {side(a, 'first', atFirstEnd, '‹')}
        <Animated.View style={[styles.stepValueWrap, { opacity: fade }]}>
          <ThemedText style={styles.stepValue} accessibilityLabel={`${shareGlyph(firstShare)} ${a.rowName}, ${shareGlyph(1 - firstShare)} ${b.rowName}`}>
            {value}
          </ThemedText>
        </Animated.View>
        {side(b, 'second', atSecondEnd, '›')}
      </View>
      {/* The dimmed side already speaks this line, so it is hidden from assistive tech
          here rather than read twice. It fades with the split it explains. */}
      {endLine ? (
        <Animated.View style={{ opacity: fade }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <ThemedText style={styles.stepWhy} testID="mix-step-why">{endLine}</ThemedText>
        </Animated.View>
      ) : null}
    </View>
  );
}

export function MealCompletionCard() {
  const {
    visible, payload, removed, undoing, hide, undo, patchOccurredAt, patchIntakeRating, rescheduleHide,
    pauseDwell, resumeDwell, armRemovedDwell, patchMealBowl,
  } = useMomentStore();
  const { patchInToday } = useEventStore();
  const { pets } = usePetStore();
  // The route, read at tap time through a ref (C-22's shape), for the floor line's door.
  const pathname = usePathname();
  const seat = useTransientSeat(true);
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const pathnameNow = () => pathnameRef.current;
  // CUL-1633 — read in the render, as the FAB and the named card do: the store has the
  // OS answer before the first frame (CUL-1123), and unknown reads as still (C-43).
  const reduced = useReducedMotion();
  // Mixed meals row 5 (§7.5) — the stepper's value and the title crossfade in place when
  // the bowl's split moves: the new words fade up over the label fade the card already
  // uses. No roll, no number motion; instant under Reduce Motion.
  const stepFade = useRef(new Animated.Value(1)).current;
  const bowlKey = payload?.kind === 'meal' && payload.bowl ? cardBowlLabel(payload.bowl) : null;
  const lastBowlKey = useRef(bowlKey);
  useEffect(() => {
    const prev = lastBowlKey.current;
    lastBowlKey.current = bowlKey;
    if (prev === null || bowlKey === null || prev === bowlKey || reduced) return;
    stepFade.setValue(0);
    Animated.timing(stepFade, {
      toValue: 1,
      duration: COMPLETION_MOTION.labelFadeMs,
      useNativeDriver: true,
    }).start();
  }, [bowlKey, reduced, stepFade]);
  const appActive = useAppActive();

  // The eventId the picker was OPENED for; null while closed (CUL-709). Captured at
  // open rather than read live at save: `present()` swaps the payload IN PLACE, so
  // a second log landing while the sheet is up would otherwise have Save write this
  // record's draft time — and a 'manual' stamp — onto the row that replaced it,
  // re-dating a record the owner never looked at. It is the same race the store's
  // undo / patchTrialFlag / patchDoubleDose refuse, one layer out. Unreachable
  // today (the sheet is a full-screen Modal, so nothing can complete a log behind
  // it); the guard is for the first non-interactive presenter.
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  // No local draft: TimeEditSheet owns it, so opening and abandoning the picker
  // cannot touch the card's authoritative occurredAt.
  const [saving, setSaving] = useState(false);

  // B-693 — the "+ Add to the trial list" confirm-sheet state. `addTarget` is the
  // captured food/trial/pet (null when the sheet is closed); `addSaving` blocks the
  // sheet's buttons during the local write; `addError` renders in-place on a failed
  // insert (the sheet stays open, never a silent close — a food the owner believes
  // is on the list but isn't would make the vet report's next off-diet exposure
  // look like the app's mistake, per the sheet's own contract).
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null);
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Only the meal presentation renders here; the beat is the sibling overlay.
  const isMeal = payload?.kind === 'meal';
  const shown = visible && isMeal;

  // CUL-1643 — a flight is up for THIS meal: the FAB staged its pill's meal mark before it
  // showed the card. Read from the flight store, so the card needs no new field on the
  // payload and every other meal path (which stages nothing) is untouched.
  const flightState = useFlightState();
  const arriving = isMeal && payload ? flightActiveFor(flightState, payload.eventId) : false;
  const arrivingRef = useRef(arriving);
  arrivingRef.current = arriving;
  const shownIdRef = useRef<string | null>(null);
  shownIdRef.current = isMeal && payload ? payload.eventId : null;
  const badgeSlot = useRef<ViewInstance>(null);

  // CUL-1691 §2 — the motion: one hook, one tone predicate. The tone is read from the
  // store when a beat is due (`celebrateNow`), never from this render's closure.
  const mealNow = isMeal ? payload : null;
  const arrival = useCompletionArrival({
    identity: mealNow ? mealNow.eventId : null,
    shown,
    removed,
    flying: arriving,
    reducedMotion: reduced,
    appActive,
    celebrate: mealNow ? completionTone(mealNow) === 'celebrate' : false,
    celebrateNow: () => {
      const p = useMomentStore.getState().payload;
      return p?.kind === 'meal' && completionTone(p) === 'celebrate';
    },
    currentIdentity: () => useMomentStore.getState().payload?.eventId,
    onRemovedLanded: (id) => armRemovedDwell(id),
    endFlight: endFlightFor,
  });

  // INERT FROM THE UNDO TAP (§2.3). Read from the store at the tap, so a write or a door
  // pressed in the same frame as Undo is refused before the reversal's await resolves.
  function inertNow(eventId: string): boolean {
    const s = useMomentStore.getState();
    return s.undoing === eventId || (s.removed && s.payload?.eventId === eventId);
  }
  const inert = isMeal && payload ? undoing === payload.eventId || removed : false;

  // The card's flight valve (§2.2): armed on every landing that changes the target, at
  // the spring's rest for that distance plus the fill and its slack. It ends THIS card's
  // flight only, through the guarded call.
  const flightValve = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearFlightValve = () => {
    if (flightValve.current) clearTimeout(flightValve.current);
    flightValve.current = null;
  };

  // THE CLONE LEAVES WITH THE CARD (§2.3 Exit). The first commit in which the card that
  // showed for a flight is hidden, superseded or undone: the vessel starts its own fade,
  // the valve is cleared, and the flight ends one `exitMs` later — so a flight staged
  // inside that window survives, and a landing never unmounts a clone part-faded.
  const upId = shown && !removed && isMeal && payload ? payload.eventId : null;
  const prevUpId = useRef<string | null>(null);
  // Pending ends, cleared only on unmount: a new card shown inside the window must not
  // cancel the old card's end (the guarded call already spares a newer flight).
  const pendingEnds = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    const was = prevUpId.current;
    prevUpId.current = upId;
    if (was === null || was === upId) return;
    clearFlightValve();
    if (!flightActiveFor(getFlightState(), was)) return;
    const t = setTimeout(() => {
      pendingEnds.current = pendingEnds.current.filter((x) => x !== t);
      endFlightFor(was);
    }, COMPLETION_MOTION.exitMs);
    pendingEnds.current.push(t);
  }, [upId]);
  useEffect(() => () => {
    clearFlightValve();
    for (const t of pendingEnds.current) clearTimeout(t);
    pendingEnds.current = [];
  }, []);

  // The target: the badge's slot, measured unscaled. Asked on the slot's layout and on
  // the card's, because the card is bottom anchored and grows upward, so a taller card
  // moves the slot in the window without moving it inside its row. A changed rect
  // retargets the spring in flight. The vessel releases; the card only lands (§2.2).
  function landMark() {
    const eventId = shownIdRef.current;
    if (!arrivingRef.current || eventId === null) return;
    measureNodeInWindow(badgeSlot.current, (rect) => {
      if (!rect) return;
      const before = getFlightState().flight?.target ?? null;
      landFlight(eventId, rect);
      const f = getFlightState().flight;
      if (!f || f.identity !== eventId || !f.target || f.target === before) return;
      clearFlightValve();
      const distance = Math.hypot(f.target.x - f.source.x, f.target.y - f.source.y);
      flightValve.current = setTimeout(
        () => endFlightFor(eventId),
        flightRestMs(distance) + COMPLETION_MOTION.discFillMs + COMPLETION_MOTION.valveSlackMs,
      );
    });
  }
  // Asked once the reveal has committed, as well as on layout: a card re-shown with the
  // same layout as its last showing fires no `onLayout` at all.
  useEffect(() => {
    if (!shown || !arriving) return;
    const frame = requestAnimationFrame(landMark);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, upId]);

  // A NOTE PATCHED IN AFTER THE REVEAL (§2.3): the vet-call line or the trial heads-up.
  // One committed within `labelBeatMs` of the reveal lays out with the card. One later
  // finishes the arrival the way a touch does, THEN fires `FOLD_LAYOUT` (app-global: it
  // animates the next commit anywhere), then lays the note out, then the tone decides.
  const revealedAt = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  if (upId !== null && revealedAt.current.id !== upId) revealedAt.current = { id: upId, at: Date.now() };
  const [laid, setLaid] = useState<{ id: string | null; floorLine: unknown; trialFlag: unknown }>({
    id: null, floorLine: null, trialFlag: null,
  });
  const pendingSettle = useRef(false);
  const liveFloor = mealNow?.floorLine ?? null;
  const liveTrial = mealNow?.trialFlag ?? null;
  useEffect(() => {
    if (!mealNow) return;
    const id = mealNow.eventId;
    if (laid.id === id && laid.floorLine === liveFloor && laid.trialFlag === liveTrial) return;
    const next = { id, floorLine: liveFloor, trialFlag: liveTrial };
    const atReveal = laid.id !== id || Date.now() - revealedAt.current.at <= COMPLETION_MOTION.labelBeatMs;
    // A card that is hidden, leaving or undone lays the note out plainly: `configureNext`
    // is app-global, and there is no arrival left to finish.
    if (atReveal || upId === null) {
      setLaid(next);
      return;
    }
    arrival.finishForPatch();
    LayoutAnimation.configureNext(FOLD_LAYOUT);
    pendingSettle.current = true;
    setLaid(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mealNow?.eventId, liveFloor, liveTrial]);
  // The tone decides only after the FOLD_LAYOUT commit has laid the note out: this runs
  // on the commit that changed `laid`, never on every render.
  const settleHaloRef = useRef(arrival.settleHalo);
  settleHaloRef.current = arrival.settleHalo;
  useEffect(() => {
    if (!pendingSettle.current) return;
    pendingSettle.current = false;
    settleHaloRef.current();
  }, [laid]);
  // What the card lays out: the laid snapshot for this record, else the payload's own
  // (a fresh card lays its notes out with itself, no frame without them).
  const notesLaid = mealNow !== null && laid.id === mealNow.eventId;
  const layFloor = (notesLaid ? laid.floorLine : liveFloor) as typeof liveFloor;
  const layTrial = (notesLaid ? laid.trialFlag : liveTrial) as typeof liveTrial;

  // THE RATING THIS CARD WAS PRESENTED WITH, per event (CUL-870).
  //
  // Null on every path that existed before the intake door: the picker, the FAB and
  // photo capture all reveal with nothing lit, so a chip tap here is the owner's FIRST
  // statement about that bowl and un-tapping it is her taking it back — which is exactly
  // what a toggle should do.
  //
  // The intake door inverts that. It writes the rating she chose in its own sheet and
  // reveals this card with the chip ALREADY LIT, so a tap on it is the natural "yes,
  // that's right" gesture on a question showing a highlighted answer — and `IntakeChipRow`
  // reads a tap on an active chip as CLEAR. The adversarial pass executed it:
  // `updateMealIntake(eventId, null)`, no confirm, no way back, and the card gone
  // `INTAKE_CONFIRM_HOLD_MS` later. One tap turned her refusal into the unrated meal row
  // the intake door exists to prevent, silently.
  //
  // So a CLEAR is only honoured when this card set the value. Changing to a different arm
  // is untouched — that is the real correction need — and every pre-door path keeps its
  // toggle exactly, because on those the presented rating is null. C-21: a destructive
  // action carries a confirm before or a way back after, and this had neither.
  const presentedIntake = useRef<{ eventId: string | null; rating: IntakeRating | null }>({
    eventId: null,
    rating: null,
  });
  if (isMeal && payload && presentedIntake.current.eventId !== payload.eventId) {
    // Derived from props during render (the payload swaps IN PLACE for a second log, so
    // an effect would run a frame late — after a tap could already have landed).
    presentedIntake.current = { eventId: payload.eventId, rating: payload.intakeRating };
  }

  function openPicker() {
    if (!isMeal) return;
    if (inertNow(payload.eventId)) return;
    setPickerFor(payload.eventId);
  }

  async function savePicker(next: Date) {
    if (!isMeal) return;
    // The card moved on to another record while the sheet was open: the draft
    // describes a row that is no longer on screen, so write nothing and close.
    // Close SILENTLY rather than hold or explain: nothing was written, so there
    // is no loss to speak (unlike undo's 'ignored' after a confirm, CUL-645),
    // and a sheet left open would show a draft against a record the owner never
    // opened it for. The card stands, now about the new record; Change time
    // remains one tap away.
    if (pickerFor !== payload.eventId) { setPickerFor(null); return; }
    // Hoisted so the finally below sees it (CUL-1947, adversarial pass 2).
    let changed = false;
    // Set the moment the write resolves, so the finally can tell a landed write (CUL-1948).
    let landed = false;
    setSaving(true);
    try {
      const iso = next.toISOString();
      // Provenance MOVES ONLY WHEN THE TIME MOVES (CUL-701). Save is live the
      // moment the sheet opens, so a peek that scrubs nothing is a real gesture —
      // and this used to answer it by writing 'manual' unconditionally, asserting
      // the owner chose a time the app had stamped itself. occurred_at_source is
      // the record of whether a time was a witnessed-now log or an owner
      // backfill; no server lane reads it yet (CUL-1638 ruled the timing lanes
      // keep 'now' meals eligible), so it is stored truth, not a live input, and
      // mislabelling it is a record-fidelity defect even though nothing on
      // screen changes.
      //
      // On this card it also DESTROYED data, which the medication card's copy of
      // the bug did not: insertMeal takes the source as a parameter, and both
      // photo paths pass 'exif' off the food photo's own EXIF stamp (app/log.tsx
      // handlePickFood, app/food-capture.tsx). A peek dropped that attribution.
      //
      // sourceAfterPointEdit is the shared predicate every other time-editing
      // surface already routes through (app/log.tsx, app/edit-event.tsx,
      // components/log/SimpleEventConfirm.tsx, and the named card) — B-448's
      // "re-selecting the current value is not a new claim", applied to the point.
      // The key is passed because updateEvent REQUIRES it (CUL-708). It was
      // optional-and-defaulted-to-'manual' when this fix was written, so silence
      // was not neutral; it is now a type error instead, which is the same
      // protection with the compiler holding it rather than this comment.
      //
      // Compared by INSTANT, not by ISO text: the sheet hands back the very Date
      // it was seeded with on a peek, and comparing instants cannot be fooled by a
      // payload whose string is a non-canonical spelling of the same moment. This
      // is the idiom the four surfaces above already use.
      changed = next.getTime() !== new Date(payload.occurredAt).getTime();
      const source = sourceAfterPointEdit(await getEventSource(payload.eventId), changed);
      // Re-assert 'witnessed' — meals are always witnessed (you see yourself put
      // the bowl down; the B-010 found path never applies), and this card only
      // ever edits a meal insertMeal just wrote as witnessed. Restating it is a
      // no-op that keeps the row's claim explicit; omitting the key would now
      // leave it untouched rather than wipe it (B-448), so either is safe here.
      // `notes` and `severity` are deliberately ABSENT (CUL-703). updateEvent
      // preserves an omitted field and CLEARS an explicit null, and this path knows
      // neither value — the explicit nulls it used to pass were harmless only while
      // no meal path writes a note, and would have made the first one that does
      // erasable by a time edit, with nothing failing.
      await writeOwingFloorCheck(payload.eventId, async () => {
        await updateEvent(payload.eventId, {
          occurred_at: iso,
          occurred_at_source: source,
          confidence: { value: 'witnessed', earliest: null, latest: null },
        });
        landed = true;
      });
      // CUL-3653: this log is a cut on the kept gap warning's logged clock.
      noteGapEntry(payload.eventId, iso);
      patchInToday(payload.eventId, { occurred_at: iso });
      patchOccurredAt(iso);
      setPickerFor(null);
      // Dismiss on save — the affirmative action is its own confirmation;
      // lingering with an updated time would just be noise.
      hide();
      syncPendingEvents().catch(console.error);
    } catch (e) {
      console.error('[meal-card] failed to update event time:', e);
      Alert.alert('Could not update time', 'Try again or edit from History.');
    } finally {
      // CUL-1947 — a moved time moves the gap warning's inputs (a vomit onset, or a cut on
      // its logged clock), and this path schedules no regen, so Home (still focused under
      // the card) re-reads on the local write. In the finally: a write that lands and then
      // throws (the floor marker, adversarial pass 2) must still re-read; an extra re-read
      // after a write that never landed only errs loud. A peek-and-save moved nothing.
      if (changed) useSyncStore.getState().bumpRecordTick();
      // CUL-1948 — the server half: a moved time moves what generate-signal counted, so the
      // Signal rebuilds, as app/edit-event.tsx does on the same edit (its `engineInputMoved`).
      // Gated on `changed` so a peek-and-save spends no daily cap unit (CUL-1087), and on
      // `landed` so a write that never reached the record asks for nothing; a write that
      // lands and then throws still asks. The record's own pet, captured at log time.
      if (changed && landed) triggerSignalRegenDebounced(payload.petId);
      setSaving(false);
    }
  }

  async function handleIntakeChange(next: IntakeRating | null) {
    if (!isMeal) return;
    const eventId = payload.eventId;
    if (inertNow(eventId)) return;
    const prevRating = payload.intakeRating;
    // See `presentedIntake`. A tap that would erase an answer the owner gave on another
    // surface holds the card open instead — she gets the beat, the record keeps her
    // statement, and changing to a different arm still works.
    //
    // Gated on the value STILL BEING the presented one, which the first cut got wrong by
    // one condition: it blocked every clear for the life of the card, so an owner who
    // arrived at `refused`, changed to `some` HERE, then wanted to clear entirely met a
    // chip that did nothing and said nothing. The rule the comment states is "a clear is
    // honoured when this card set the value" — and by then it had.
    if (next === null && prevRating !== null && prevRating === presentedIntake.current.rating) {
      rescheduleHide(INTAKE_CONFIRM_HOLD_MS);
      return;
    }
    // Optimistic update first so the chip lights immediately. Persistence and
    // sync follow; if either fails we surface and revert.
    patchIntakeRating(next);
    patchInToday(eventId, { intake_rating: next });
    // Swap the auto-dismiss for a brief confirmation window so the user sees the
    // selection light up before the card goes.
    rescheduleHide(INTAKE_CONFIRM_HOLD_MS);
    try {
      // The shared write path, which also refreshes the Signal (CUL-1087).
      await rateMealIntake(eventId, next);
    } catch (e) {
      console.error('[meal-card] failed to update intake rating:', e);
      // Revert local state. The next focus on History/detail will refetch from
      // SQLite and confirm ground truth.
      patchIntakeRating(prevRating);
      patchInToday(eventId, { intake_rating: prevRating });
      Alert.alert('Could not save intake', 'Try again from the food\'s detail screen.');
    }
  }

  // B-156 PR B2b — the opt-in combo entry. Dismiss THIS card and open the medication
  // picker pre-bound to this meal: the meal's event id (the paired_event_id link), the
  // meal's pet (the same-pet dose-write target — read from the payload, captured at
  // log time, never a re-read active pet), and the food type (→ inferred vehicle) flow
  // as route params; the picked dose lands linked via insertMedicationDose. Hiding the
  // card first avoids it lingering behind the picker modal or racing its auto-dismiss;
  // the dose confirmation will present its own "Logged together" card on return.
  function handleAddMed() {
    if (!isMeal) return;
    if (inertNow(payload.eventId)) return;
    const foodName = payload.bowl
      ? cardBowlLabel(payload.bowl)
      : [payload.foodBrand, payload.foodProductName].filter(Boolean).join(' ').trim();
    hide();
    router.push({
      pathname: '/log',
      params: {
        type: 'medication',
        pairedEventId: payload.eventId,
        pairedPetId: payload.petId,
        pairedFoodType: payload.foodType ?? '',
        pairedFoodName: foodName,
      },
    });
  }

  // Mixed meals row 5 (spec §7.1, P-1 (a)) — the first mix. The card hides and the mix
  // route opens bound to THIS meal (its event and its pet, never a re-read active pet,
  // C-9); the split's chip tap writes the bowl and brings this card back as the mix. The
  // card is held as it hides so it returns with what it showed: the intake answer and the
  // trial heads-up whose budget is already spent (lib/mixReturn.ts).
  function handleMix() {
    if (!isMeal) return;
    if (inertNow(payload.eventId)) return;
    holdMixReturn({ ...payload });
    hide();
    router.push({ pathname: '/mix', params: { event: payload.eventId, pet: payload.petId, from: 'card' } });
  }

  // The stepper (§7.1, §7.5): one tap moves the bowl one stop toward the named food, in
  // either direction, and the app never picks which (R4). Optimistic like the intake chips:
  // the card moves at once and goes back if the write fails, which is said.
  async function handleStep(toward: StepToward) {
    if (!isMeal || !payload.bowl || payload.bowl.foods.length !== 2) return;
    const eventId = payload.eventId;
    if (inertNow(eventId)) return;
    const before: CardBowl = payload.bowl;
    const firstShare = normalisedShares(before)[0];
    const stop = stepStop(firstShare, toward);
    if (stop === null) return;
    const share = MIX_STOPS[stop];
    const next: CardBowl = {
      foods: [
        { ...before.foods[0], share },
        { ...before.foods[1], share: 1 - share },
      ],
    };
    // The store plays the step's tick (`selectChip`, the same both ways, §7.5): this card
    // is a safety surface and imports no haptics (D7, guards/haptics.test.ts).
    if (!patchMealBowl(eventId, next, { tick: true })) return;
    rescheduleHide(STEPPER_HOLD_MS);
    try {
      await setMealComponents(eventId, bowlWithShares(next, share));
    } catch (e) {
      console.error('[meal-card] ratio step failed:', e);
      patchMealBowl(eventId, before, { tick: false });
      Alert.alert('Couldn’t save that', 'Something went wrong. Please try again.');
    }
  }

  // CUL-612 — see the module header. 'ignored' is silent (a second tap, or a card
  // already gone); only a real failure gets a word, and it names the other way in.
  async function handleUndo() {
    if (!payload) return;
    if ((await undo(payload.eventId)) === 'failed') {
      Alert.alert('Could not remove that log', 'Try again, or remove it from History.');
    }
  }

  // The header's words, derived ABOVE the early return below because the announcement
  // is a hook and must run on every render (the rules of hooks). `meal` is null for
  // another card's payload, so nothing here is computed for a payload this card never
  // paints.
  const meal = payload?.kind === 'meal' ? payload : null;
  // A string, never a Date: for another card's payload there is no time to state, and a
  // `new Date(0)` fallback would be a real (wrong) instant one refactor away from the screen.
  const occurredTime = meal ? formatTime(new Date(meal.occurredAt)) : '';
  // One-glance reminder of what was just logged. Brand + product, trimmed so a
  // missing brand/product doesn't leave a stray space.
  // B-568 — the variant rides INSIDE the name here (unlike the timeline rows). This
  // line has no truncating-name-plus-badge layout to protect, and the card is a
  // sentence ("Logged · …"), so a parenthetical reads better than a caps tag.
  const formatTag = foodFormatTag(meal?.foodFormat);
  const plainName = [
    [meal?.foodBrand, meal?.foodProductName].filter(Boolean).join(' ').trim(),
    formatTag ? `(${formatTag.charAt(0)}${formatTag.slice(1).toLowerCase()})` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  // A MIXED BOWL is named as History names it ("⅓ Chicken Pâté + ⅔ Rabbit Pâté"), from the
  // bowl the card just wrote (Mixed meals row 5).
  const foodName = meal?.bowl ? cardBowlLabel(meal.bowl) : plainName;
  // CUL-614 — the nameless-food fallback says "Food logged", never a bare "Logged":
  // §5's sentence rule is that a beat names the record, and a card that has lost the
  // food's name still knows it wrote food. Deliberately NOT "Meal logged" / "Treat
  // logged" — that rule already has two implementations (EventRow (retired, HV-14), lib/dayEvents) and
  // this is not the place to mint a third; "Food" is true for all four foodType values,
  // including the 'other' and null ones neither of those covers.
  //
  // CUL-894 — on a refused or picked-at bowl the title names the RECORD, not the act:
  // "Refused · Royal Canin HP", never "Logged · …" over an animal that did not eat
  // (C-17 applied to the half of the record the title used to drop). It follows the
  // record live, so a correction on the chips re-titles the card to match; the beat's
  // haptic is the reveal's alone (`playCommitHaptic`). The phrase is READ from the
  // drill-in's map (`unfinishedIntakePhrase`), never retyped, so the card never says a
  // warmer word than the row it wrote. "Food picked at" is the same passive as
  // "Food logged", on purpose: the nameless fallback keeps one shape.
  const decline = isIntakeDecline(meal?.intakeRating);
  const phrase = decline ? unfinishedIntakePhrase(meal?.intakeRating) ?? 'logged' : 'logged';
  const headline = foodName
    ? `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)} · ${foodName}`
    : `Food ${phrase}`;
  // Name the MEAL's pet, not the active one. The flag is already targeted
  // correctly either way (evaluateMealLogTimeFlag runs against payload.petId, the
  // pet captured at log time), but a queue-then-switch would otherwise print
  // another pet's name in a sentence about this pet's trial — and a clinical
  // heads-up naming the wrong animal is worse than no name at all.
  //
  // Re-based onto `resolveRecordPetName` (CUL-574), which drops the `?? activePet`
  // rung this line used to carry: on the archived-pet miss that fallback named the
  // wrong animal, which is the failure the rest of this comment describes. There is
  // one name on this card now — the sites below used to read the ACTIVE pet's while
  // the flag copy two lines up read the meal's, so one card could name two cats.
  const mealPetName = meal ? resolveRecordPetName(pets, meal.petId) : '';
  // The removal line names the MEAL's pet for the same reason the flag copy does.
  const notice = meal && removed ? removedNoticeCopy(mealPetName) : null;
  // The header always speaks the LOGGED sentence, derived from the payload, never from
  // `removed` (§2.3): through the collapse the old body is hidden from assistive tech,
  // and the Removed label belongs to the removal node and the announcement alone.
  // CUL-2134 (mock M3): a bowl's subtitle says "one bowl", the cue that its two foods are
  // one record and not two meals.
  const subLine = meal?.bowl ? `${occurredTime} · one bowl` : occurredTime;
  // A card still holding its Undo ends its spoken label by saying where Undo is (CUL-3277):
  // under assistive tech the card dwells 30 s (CUL-3274), and that time only helps an owner
  // told there is something to reach. Here Undo sits in the header row, so the line says the
  // top of the card, and where the card is, true from any focus (PM, 2026-12-21);
  // the tests pin Undo to the header row. Spoken only; the drawn words are unchanged. Like
  // the rest of this label it never reads `removed`: a Removed card says nothing about Undo
  // because its body is hidden from assistive tech and the announcement is the notice's.
  // The meal card names its drawn button word, so a bowl says "Undo bowl" (CUL-2090).
  const headerLabel = `${headline}. ${subLine}. ${headerUndoLine(meal?.bowl ? 'Undo bowl' : 'Undo')}`;
  // What VoiceOver is told: iOS speaks "Removed" through this hook on the `removed`
  // fact; Android through the removal node's live region when it mounts. Once each.
  const summaryLabel = notice ? notice.a11yLabel : headerLabel;

  // CUL-1275 — the removal line's `accessibilityLiveRegion` is Android-only, and the
  // header had no live region at all, so this card confirmed a meal on NEITHER platform
  // and an Undo on Android only. The header now carries the live region too, and this
  // is its iOS half: spoken while the card is SHOWN, keyed on the meal so a second
  // identical log still speaks. It says the header and only the header — the trial
  // heads-up and the follow-ups below it are their own nodes.
  // A card laid out with its floor line queues its own line behind the floor line's, which
  // its child effect spoke first in this commit: the safety line is never cut off (CUL-3288).
  useLiveRegionAnnouncement(shown && meal ? summaryLabel : null, meal?.eventId, { queue: layFloor != null });

  // Keep rendering through the dismiss fade (payload is preserved by hide()),
  // but never mount for a beat payload.
  if (!payload || payload.kind !== 'meal') return null;

  // Intake capture renders for meals and treats. Treats opt in (PM call
  // 2026-05-23) because treat refusal is itself a clinical signal. Default stays
  // null; never pre-stamped. 'other' and unclassified foods stay opted out.
  const showIntake = payload.foodType === 'meal' || payload.foodType === 'treat';
  // The notes as LAID OUT (see `laid`): a patched one waits for its FOLD_LAYOUT commit.
  const trialFlag = layTrial ?? null;
  const floorLine = layFloor ?? null;
  const raisedId = floorLine?.eventId ?? '';
  // Two registers, one per kind (B-693). CONTENTS (rung 2) → the calm passive
  // prose it has always been; MEMBERSHIP (rung 3) → the amber panel copy + the
  // "+ Add to the trial list" hatch. mealFlagCopy names a protein, so it may only
  // be handed a contents flag — the kind check is what keeps that honest.
  const contentsCopy =
    trialFlag?.kind === 'off_diet_protein' ? mealFlagCopy(trialFlag, mealPetName) : null;
  const membershipCopy =
    trialFlag?.kind === 'off_trial_list' ? membershipFlagCopy(mealPetName, trialFlag.bowl) : null;

  // Open the shipped AddTrialFoodSheet for the membership flag's food. Capture
  // everything the sheet + the write need NOW (see AddTarget), then dismiss the
  // card — the sheet is fully self-describing, and this mirrors handleAddMed, which
  // also dismisses the card before handing off. The meal is already saved; a "Not
  // now" just closes, losing nothing.
  function handleAddToTrialList() {
    // `if (!isMeal)` narrows `payload` to the meal payload (the aliased-discriminant
    // pattern the sibling handlers use); the kind check narrows the flag to the
    // membership one, so its trial-schedule fields are in scope below.
    if (!isMeal) return;
    if (inertNow(payload.eventId)) return;
    if (trialFlag?.kind !== 'off_trial_list') return;
    const brand = payload.foodBrand ?? '';
    const product_name = payload.foodProductName ?? '';
    setAddError(null);
    setAddTarget({
      trial: {
        id: trialFlag.trialId,
        startedAt: trialFlag.trialStartedAt,
        targetDurationDays: trialFlag.trialTargetDurationDays,
        endedAt: null,
      },
      petId: payload.petId,
      petName: mealPetName,
      food: { id: trialFlag.foodId, brand, product_name, food_type: payload.foodType },
    });
    hide();
  }

  // CUL-2084 — the past-target bowl heads-up names ending the trial, so it carries the
  // door: the trial screen's own completion sheet, on its outcome step, never a second
  // end path. Dismisses the card first, as every hand-off from it does. The pet
  // is the meal's (C-9), never the active one.
  const pastTarget = trialFlag?.bowl?.pastTarget === true;
  function handleEndTrial() {
    if (!isMeal) return;
    if (inertNow(payload.eventId)) return;
    hide();
    router.push(trialScreenHref(payload.petId, { open: 'end' }));
  }

  async function handleAddConfirm() {
    if (!addTarget) return;
    setAddSaving(true);
    setAddError(null);
    try {
      // addTrialFood writes allowed_from = TODAY, which permits the food from today
      // FORWARD (that function's own design). So EARLIER-DAY feedings keep their
      // off-list reading — the sheet's "Earlier feedings" row, and the guard against
      // adding contraband on day 13 to launder twelve prior exposures.
      //
      // ⚠️ THE SAME-DAY BOUNDARY IS UNRESOLVED (B-456), and B-693 makes it the
      // PRIMARY path: membership is day-granular (`membershipOn`, dayIndex >= from),
      // so the feeding that fired THIS heads-up — logged today, the same local day as
      // the add — re-classifies as permitted at the next recompute and drops out of
      // the off-diet count. Whether a vet-okayed add should un-count today's own
      // triggering feeding, or `allowed_from` should be tomorrow so it stays off-list,
      // is a clinical/product call (Dr. Chen) on the SHARED write, not a surface fix —
      // routed, not silently decided. The role is inferred from the food's type; a
      // mid-trial add is only ever a permitted extra, never a diet-defining row.
      await addTrialFood({
        trialId: addTarget.trial.id,
        petId: addTarget.petId,
        food: addTarget.food,
      });
      setAddTarget(null);
    } catch (e) {
      // Never silent: the sheet stays open, says so, and keeps its button live — a
      // sheet that closed on a failed insert would leave the owner believing a food
      // is permitted when the record says otherwise.
      console.error('[meal-card] add to trial list failed:', e);
      setAddError(ADD_TRIAL_FOOD_ERROR);
    } finally {
      setAddSaving(false);
    }
  }

  function handleAddCancel() {
    if (addSaving) return;
    setAddError(null);
    setAddTarget(null);
  }

  // The collapse (§2.3): the body stays, frozen and hidden from assistive tech, until
  // "Removed" lands; under Reduce Motion both are mounted for a true crossfade.
  const bodyUp = !(removed && arrival.collapse === 'landed');
  const noticeUp = notice !== null && (arrival.collapse === 'landed' || (arrival.collapse === 'leaving' && reduced));
  const leavingBody = removed
    ? ({ pointerEvents: 'none', accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const)
    : null;
  const hasFollowUps = showIntake || contentsCopy !== null || membershipCopy !== null || floorLine !== null;

  function touchStart() {
    pauseDwell();
    // A touch finishes the motion (and on the + path ends this card's flight).
    arrival.finishForTouch();
  }
  function touchEnd() {
    resumeDwell();
    arrival.settleForTouch();
  }

  return (
    <>
      <Animated.View
        pointerEvents={shown && !inert ? 'box-none' : 'none'}
        style={[styles.wrapper, seat, { opacity: arrival.cardOpacity, transform: [{ translateY: arrival.cardTranslateY }] }]}
      >
        {/* CUL-614 / §5 "Dwell" — the auto-dismiss stops while a finger is on the card
            and any interaction resets it. Wired at the ROOT because touch events bubble
            from every child, so the pause covers the whole gesture including the reading
            pause between two chip taps; a per-control version would only ever cover the
            taps themselves, which were never the part being lost. onTouchCancel matters
            as much as onTouchEnd: a gesture the responder system takes away (a scroll
            claiming it, a Modal mounting over it) ends there and nowhere else.

            NOT wired from the Undo tap on (CUL-612, CUL-1691 §2.3): that state has
            nothing to read, tap or answer, and resuming arms a full interactive window,
            which would let a stray touch stretch a 2.4s "Removed" past the dwell chosen
            so a reversal does not outstay the log it reversed. */}
        <View
          style={styles.card}
          testID="meal-card-surface"
          onLayout={landMark}
          pointerEvents={inert ? 'none' : 'auto'}
          onTouchStart={inert ? undefined : touchStart}
          onTouchEnd={inert ? undefined : touchEnd}
          onTouchCancel={inert ? undefined : touchEnd}
        >
          {bodyUp && (
          <View style={styles.body} testID="meal-card-body" {...leavingBody}>
          <View style={styles.headerRow}>
            {/* Gold beat: teal disc, the check written into it, and the warm-gold halo
                on an eaten or unrated meal only (`completionTone`). Over a refusal the
                halo never mounts (CUL-894): acknowledged and never congratulated. The
                check stays — it says the record landed, which is still true. */}
            <View ref={badgeSlot} onLayout={landMark} testID="meal-card-check-slot">
              <View
                testID="meal-card-check"
                // Hidden while the mark flies, so no frame can draw the check under its
                // own clone; the vessel's release shows it, written, in one commit.
                style={arriving ? styles.markHidden : styles.markShown}
              >
                <CompletionMark halo={arrival.haloMode !== 'off'} motion={arrival.mark} />
              </View>
            </View>
            {/* One summary node, as on the named card: the food and the time are one
                announcement, not two orphan lines. The headline's fallback rule lives
                with `headline` above. The words land on their own beat and never wait
                for a flight (R4-1). */}
            <Animated.View
              style={[styles.labelCol, { opacity: arrival.wordsOpacity }]}
              accessible
              accessibilityRole="summary"
              accessibilityLiveRegion={removed ? undefined : 'polite'}
              accessibilityLabel={headerLabel}
            >
              {/* A bowl's title gets a second line rather than losing its second food (C-8:
                  the ratio is the half the card states once). It crossfades in place when
                  the stepper moves it (§7.5), and never rolls. */}
              <Animated.View style={{ opacity: stepFade }}>
                <ThemedText style={styles.title} numberOfLines={meal?.bowl ? 2 : 1}>
                  {headline}
                </ThemedText>
              </Animated.View>
              <ThemedText style={styles.subLabel}>{subLine}</ThemedText>
            </Animated.View>
            {/* Undo sits LEFT of Change time (round-2 mock's R1 pairing). It is in
                the header row rather than a footer of its own because everything
                below this line is a follow-up ABOUT the meal — putting a reversal
                at the end of that stack would read as one more thing to add.
                Grouped so the header's wide gap applies once, to the pair. */}
            <Animated.View style={[styles.actionPair, { opacity: arrival.bodyOpacity }]}>
            <TouchableOpacity
              onPress={handleUndo}
              hitSlop={HITSLOP_ACTION_LEFT}
              style={styles.actionBtn}
              accessibilityRole="button"
              accessibilityLabel={payload.bowl ? 'Undo bowl — remove every food in it' : 'Undo — remove this log'}
            >
              {/* CUL-2090: on a mixed bowl a bare "Undo" two seconds after mixing reads as
                  "undo the mix". The reversal is the same (the whole bowl goes, §7.1); the
                  label says so. A plain meal keeps "Undo". */}
              <ThemedText style={styles.action}>{payload.bowl ? 'Undo bowl' : 'Undo'}</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={openPicker}
              hitSlop={HITSLOP_ACTION_RIGHT}
              style={styles.actionBtn}
              accessibilityRole="button"
              accessibilityLabel="Change time of this log"
            >
              <ThemedText style={styles.action}>Change time</ThemedText>
            </TouchableOpacity>
            </Animated.View>
          </View>
          {hasFollowUps && (
          <Animated.View style={[styles.body, { opacity: arrival.bodyOpacity }]}>
          {showIntake && (
            <View style={styles.intakeWrap}>
              {/* CUL-894 — on the intake door's card the owner has ALREADY answered (the
                  sheet asked the same question a second ago), so the row is her answer
                  held up for correction, not a second ask. Keyed on what the card was
                  presented with, the same fact the clear-guard above reads — and on a
                  rating still standing, so a row she has since cleared asks again. */}
              <ThemedText style={styles.intakeLabel}>
                {presentedIntake.current.rating !== null && payload.intakeRating !== null
                  ? 'You said · tap another to change'
                  : `How much did ${mealPetName} eat?`}
              </ThemedText>
              <IntakeChipRow
                value={payload.intakeRating ?? null}
                onChange={handleIntakeChange}
                label={null}
                size="compact"
              />
            </View>
          )}
          {/* B-351 slice 4 — the rung-2 CONTENTS heads-up ("this has chicken in
              it"). Sits below the intake row (the mock's order): the owner's muscle
              memory for the chips is untouched, and the note is read on the way out
              rather than in place of the thing they came to do. Non-interactive —
              accessible as one summary node so a screen reader speaks the fact and
              its context together instead of two orphan lines. Divider-only, no
              tint: a contents claim is calm by design (D2's non-blocking register). */}
          {contentsCopy && (
            <View
              style={styles.flagWrap}
              accessibilityRole="summary"
              accessibilityLabel={[contentsCopy.eyebrow, contentsCopy.headline, contentsCopy.detail].filter(Boolean).join('. ')}
            >
              {contentsCopy.eyebrow && (
                <ThemedText style={styles.flagEyebrow}>{contentsCopy.eyebrow}</ThemedText>
              )}
              <ThemedText style={styles.flagHeadline}>{contentsCopy.headline}</ThemedText>
              <ThemedText style={styles.flagDetail}>{contentsCopy.detail}</ThemedText>
            </View>
          )}
          {contentsCopy && pastTarget && (
            <TouchableOpacity
              style={styles.membershipAddRow}
              onPress={handleEndTrial}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={END_TRIAL_LINE}
            >
              <ThemedText style={styles.membershipAddText}>+ {END_TRIAL_LINE}</ThemedText>
            </TouchableOpacity>
          )}
          {/* B-693 — the rung-3 MEMBERSHIP heads-up ("this isn't on the trial
              list"), as the amber "attention" inset panel (design-locked mock round
              2). Tint + left bar break the card's calm stack and can't be read past,
              but the claim is list-absence, not harm — so the moment gold, never the
              app's rose symptom red. The text block is one summary node; the "+ Add
              to the trial list" hatch is a separate button into the shipped confirm
              sheet. */}
          {membershipCopy && (
            <View style={styles.membershipSect}>
              <View style={styles.membershipPanel}>
                <View
                  style={styles.membershipTextBlock}
                  accessibilityRole="summary"
                  accessibilityLabel={`${membershipCopy.eyebrow}. ${membershipCopy.headline} ${membershipCopy.detail}`}
                >
                  <ThemedText style={styles.membershipEyebrow}>{membershipCopy.eyebrow}</ThemedText>
                  <ThemedText style={styles.flagHeadline}>{membershipCopy.headline}</ThemedText>
                  <ThemedText style={styles.flagDetail}>{membershipCopy.detail}</ThemedText>
                </View>
                {pastTarget && (
                  <TouchableOpacity
                    style={styles.membershipAddRow}
                    onPress={handleEndTrial}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={END_TRIAL_LINE}
                  >
                    <ThemedText style={styles.membershipAddText}>+ {END_TRIAL_LINE}</ThemedText>
                  </TouchableOpacity>
                )}
                {/* Hidden past the trial's target (CUL-2084, PM 2026-10-21): the door that
                    matters there is ending the trial. */}
                {membershipCopy.addLine && (
                <TouchableOpacity
                  style={styles.membershipAddRow}
                  onPress={handleAddToTrialList}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={membershipCopy.addLine}
                >
                  {/* The "+" is chrome rendered at the call site, not baked into the
                      copy string (membershipFlagCopy carries words only) — the same
                      way the combo row hardcodes its own "+ Add …" literal below. */}
                  <ThemedText style={styles.membershipAddText}>+ {membershipCopy.addLine}</ThemedText>
                </TouchableOpacity>
                )}
              </View>
            </View>
          )}
          {/* Mixed meals row 5 (P-1 (a), spec §7.1) — ONE mixing slot, meals only. A plain
              meal offers "+ Mixed with another food"; once the meal is a two-food bowl the
              same slot is the stepper. A door stays still (§7.5): no pulse, no gold. */}
          {payload.foodType === 'meal' && !payload.bowl && (
            <TouchableOpacity
              style={styles.comboRow}
              onPress={handleMix}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Mixed with another food. Add the other food in ${mealPetName}’s bowl`}
            >
              <ThemedText style={styles.comboText}>+ Mixed with another food</ThemedText>
            </TouchableOpacity>
          )}
          {payload.bowl && payload.bowl.foods.length === 2 && (
            <MixStepper bowl={payload.bowl} fade={stepFade} onStep={(t) => { void handleStep(t); }} />
          )}
          {/* B-156 PR B2b — the opt-in combo line (meal/treat only). The quietest line
              on the card; the no-med majority reads past it, the few who hid a pill in
              the food tap it to add the linked dose. */}
          {showIntake && (
            <TouchableOpacity
              style={styles.comboRow}
              onPress={handleAddMed}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Add a medication given with ${mealPetName}'s ${foodName || 'food'}`}
            >
              {/* Copy: "+ Add … given with this" — the "+ Add" frames it as logging an
                  existing fact and "given with this" pins the PAST tense to the meal, so
                  it can't read as "go give a med now" (the tense ambiguity the bare
                  "Gave a med with this?" carried — flagged in investigation §9 + the
                  B2b pm-feature-review). The banner on the next screen echoes it
                  ("…you gave with it"). */}
              <ThemedText style={styles.comboText}>+ Add a med given with this</ThemedText>
            </TouchableOpacity>
          )}
          {/* Engines v3 PR-28b (CUL-1436, §6 item 3) — a vomit read this meal's re-check
              raised to a call, patched in when the server answers. Last, behind a divider:
              the combo row above reaches 8pt down, and the card's gap plus this wrap's
              top padding (16pt) clears it (C-5). */}
          {floorLine ? (
            <View style={styles.flagWrap}>
              <FloorRaiseLine
                line={floorLine}
                petName={mealPetName}
                onOpen={() => {
                  if (inertNow(payload.eventId)) return;
                  openRaisedRead(raisedId, pathnameNow(), hide);
                }}
              />
            </View>
          ) : null}
          </Animated.View>
          )}
          </View>
          )}
          {noticeUp && notice ? (
            /* The removal line — no mark, no controls, no follow-ups. A gold check
               over the word "Removed" would be two contradictory signals, and an
               intake chip row would be asking how much of a meal was eaten that is
               no longer in the record. From the frame it mounts it is the card's only
               live region (Android speaks it here; iOS through the hook above). */
            <Animated.View
              style={[styles.labelCol, !bodyUp ? null : styles.noticeOverlay, { opacity: arrival.noticeOpacity }]}
              // `accessible` is load-bearing: without it the label never applies and
              // the two lines stay two separate stops (SheetLogBeat, CUL-682).
              accessible
              accessibilityRole="summary"
              accessibilityLiveRegion="polite"
              accessibilityLabel={notice.a11yLabel}
            >
              <ThemedText style={styles.title}>{notice.title}</ThemedText>
              <ThemedText style={styles.subLabel}>{notice.detail}</ThemedText>
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>

      {/* The shared time-edit sheet (CUL-621) — this card carried its own inline
          copy until the named card's extraction gave all three completion
          surfaces one. Mounted conditionally, which is what pins the sheet's
          maximumDate to the moment the owner opened it.

          A meal is witnessed by construction, so the question is about
          OCCURRENCE. That is not a default the sheet supplies: `title` is
          required precisely so a caller editing a discovery bound cannot inherit
          this question (CUL-606's adversarial finding). */}
      {pickerFor !== null && (
        <TimeEditSheet
          value={new Date(payload.occurredAt)}
          title="When did this happen?"
          saving={saving}
          onCancel={() => setPickerFor(null)}
          onSave={savePicker}
        />
      )}

      {/* B-693 — the "+ Add to the trial list" hatch's destination: the SHIPPED
          AddTrialFoodSheet (B-616 PR 2), reused verbatim (mock §3). Its own Modal,
          so it survives the card's dismiss; rendered off the captured addTarget, so
          a second meal logged mid-add can never swap the food it is about. */}
      {/* Held through its way out (CUL-3176). */}
      <SheetPresence>
        {addTarget ? (
        <AddTrialFoodSheet
          model={buildAddTrialFoodSheet(addTarget.petName, foodLabel(addTarget.food), addTarget.trial)}
          saving={addSaving}
          error={addError}
          onConfirm={handleAddConfirm}
          onCancel={handleAddCancel}
        />
        ) : null}
      </SheetPresence>
    </>
  );
}

const styles = StyleSheet.create({
  // On a phone, above the bar and the FAB so the chip row can span full width without
  // colliding with the disc. At regular `useTransientSeat` replaces the berth.
  wrapper: {
    position: 'absolute',
    bottom: TAB_HEIGHT + 64,
    left: theme.space2,
    right: theme.space2,
    zIndex: 50,
    elevation: 12,
  },
  // Opaque under its shadow (see the header): the shadow lives here, never on the
  // transparent wrapper, and the ground is the one the mark's check is knocked out in.
  card: {
    backgroundColor: COMPLETION_GROUND,
    paddingHorizontal: theme.space2,
    paddingVertical: 12,
    borderRadius: theme.radiusLarge,
    gap: theme.space1,
    ...shadows.lg,
  },
  // The body and its follow-ups keep the card's own rhythm: one gap between blocks.
  body: {
    gap: theme.space1,
  },
  // Reduce Motion's true crossfade: "Removed" over the leaving body, in the card's
  // padding box, until the body goes and the height snaps.
  noticeOverlay: {
    position: 'absolute',
    top: 12,
    left: theme.space2,
    right: theme.space2,
  },
  markHidden: { opacity: 0 },
  markShown: { opacity: 1 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space2,
  },
  labelCol: {
    flexGrow: 1,
    flexShrink: 1,
    gap: 1,
  },
  title: {
    fontSize: theme.textMD,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightMedium,
  },
  subLabel: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightRegular,
  },
  // The two reversal/correction controls, grouped (CUL-612). Tight internal gap:
  // they are one cluster, and the header's space2 belongs between the cluster and
  // the name it acts on.
  actionPair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: ACTION_PAIR_GAP, // the hitSlop pair's facing edges derive from it
  },
  // 44pt min touch target (the 3am-test rule) — the underlined label alone is
  // 15pt; hitSlop helps but the container guarantees the floor.
  actionBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
  // textSM since CUL-612 put a second control here: at textMD the pair left a
  // long food name ~110pt to render in, which truncated the one thing the card
  // exists to name. It also matches the named card's action scale, so the two R1
  // presentations now agree — the sentence leads, the controls sit under it.
  action: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightMedium,
    textDecorationLine: 'underline',
  },
  intakeWrap: {
    // Subtle separator so the chip row reads as a related-but-distinct
    // affordance, not a second action on the same line.
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorderStrong,
    paddingTop: theme.space1,
    gap: 6,
  },
  intakeLabel: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightRegular,
  },
  // B-351 slice 4 — the passive trial-contaminant heads-up. Same divider treatment
  // as the rows around it so the card stays one calm stack, and no accent fill: the
  // tinted safety card the detail screens use would read as an alarm, and D2's whole point is that log-time is the NON-blocking register. The
  // headline carries slightly more weight than the detail so the fact lands first.
  flagWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorderStrong,
    paddingTop: theme.space1,
    gap: 2,
  },
  // CUL-2084 — the past-target frame ("Rabbit trial · past its 42 days"), the same
  // micro-caps as the membership eyebrow in the card's calm secondary ink: a contents
  // line stays divider-only, never tinted.
  flagEyebrow: {
    fontSize: theme.textXS,
    fontWeight: theme.weightSemibold,
    color: theme.colorTextSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  flagHeadline: {
    fontSize: theme.textSM,
    fontWeight: theme.weightMedium,
    color: theme.colorTextPrimary,
  },
  flagDetail: {
    fontSize: theme.textSM,
    lineHeight: theme.textSM * 1.4,
    color: theme.colorTextSecondary,
  },
  // B-693 — the amber "attention" panel for the rung-3 membership heads-up. The
  // wrapper carries the same top-divider treatment as the sibling blocks so the
  // card stays one calm stack; the tinted, left-barred panel inside is what makes
  // THIS one unmissable (mock round 2, PM-ruled amber over a rose "danger"
  // rendering) — its claim-strength stays list-absence, not harm, which is why it
  // is the attention amber and not the app's rose symptom red.
  membershipSect: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorderStrong,
    paddingTop: theme.space1,
  },
  membershipPanel: {
    backgroundColor: theme.colorAttentionLight,
    borderLeftWidth: 3,
    borderLeftColor: theme.colorAttentionRail,
    borderRadius: theme.radiusMedium,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
  },
  membershipTextBlock: {
    gap: 2,
  },
  // The micro-caps eyebrow in the attention ink — "Off the trial list". Names the
  // register (a fact about the LIST) before the sentence lands.
  membershipEyebrow: {
    fontSize: theme.textXS,
    fontWeight: theme.weightSemibold,
    color: theme.colorAttentionInk,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  // The add hatch — the quietest line in the panel, still a full 44pt tap target
  // (the 3am-test floor). The secondary ink, like the combo row it sits above.
  membershipAddRow: {
    minHeight: 44,
    justifyContent: 'center',
  },
  membershipAddText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightMedium,
  },
  // The opt-in combo entry (B-156 PR B2b). ≥44pt tappable (the 3am-test floor) via
  // minHeight; a faint divider so it reads as a separate, optional add-on beneath the
  // intake row, never a peer of the logged act. Deliberately the quietest line.
  comboRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorderStrong,
    paddingTop: theme.space1,
    minHeight: 44,
    justifyContent: 'center',
  },
  comboText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightMedium,
  },
  // The stepper (Mixed meals row 5). The mixing slot's row, split three ways: the two
  // named sides share the width and may truncate a long name, the split between them never
  // shrinks (C-8). Sides are 44pt tall; the value sits between them with the gap the
  // asymmetric slops need (C-5).
  stepRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colorBorderStrong,
    paddingTop: theme.space1,
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: theme.space2,
  },
  stepSide: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  stepSideRight: {
    alignItems: 'flex-end',
  },
  stepEnd: {
    opacity: 0.4,
  },
  stepText: {
    fontSize: theme.textSM,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightMedium,
  },
  stepValueWrap: {
    flexShrink: 0,
  },
  stepValue: {
    fontSize: theme.textSM,
    color: theme.colorTextPrimary,
    fontWeight: theme.weightSemibold,
  },
  // The end stop's reason (CUL-2134): the card's quietest line, under the row it explains.
  stepWhy: {
    fontSize: theme.textXS,
    color: theme.colorTextSecondary,
    fontWeight: theme.weightRegular,
  },

});
