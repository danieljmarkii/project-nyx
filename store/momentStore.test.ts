// CUL-604 — the store now plays the §5.6 commit/selection haptics, so the module is
// mocked at the verb level. Asserting on the VERB (commitSymptom vs commitRoutine)
// rather than the expo-haptics pattern keeps this suite about the store's tone
// routing; lib/haptics.test.ts owns verb→pattern.
jest.mock('../lib/haptics', () => ({
  commitRoutine: jest.fn(),
  commitSymptom: jest.fn(),
  selectChip: jest.fn(),
  destructiveConfirm: jest.fn(),
}));

// CUL-612 — Undo's reversal is mocked at the MODULE boundary, not below it. Two
// reasons: lib/undoLog pulls in lib/sync → lib/supabase, which throws at import
// time without env; and this suite's subject is the store's own contract around
// the reversal (the latch, the staleness check, the removal dwell), while
// lib/undoLog.test.ts owns what the reversal actually writes.
jest.mock('../lib/undoLog', () => ({ reverseLoggedEvent: jest.fn(async () => {}) }));
jest.mock('../lib/trialContaminant', () => ({
  forgetFlaggedFoodInTrial: jest.fn(async () => {}),
}));

jest.mock('./eventStore', () => ({
  useEventStore: { getState: () => ({ removeFromToday: jest.fn() }) },
}));

import { commitRoutine, commitSymptom, destructiveConfirm, selectChip } from '../lib/haptics';
import { reverseLoggedEvent } from '../lib/undoLog';
import { forgetFlaggedFoodInTrial } from '../lib/trialContaminant';
import {
  useMomentStore, whenMealCardVisible, whenMedicationCardVisible, completionTone, isNamedDimUp,
  MEDICATION_FLAGGED_DURATION_MS, REMOVED_DURATION_MS, SHEET_BEAT_DWELL_MS,
} from './momentStore';
import type { MealPayload, MedicationPayload, NamedPayload, SheetBeatPayload } from './momentStore';
import { setSnackbarAssistive, SNACKBAR_ASSISTIVE_DWELL_MS } from './snackbarStore';

function namedPayload(over: Partial<Omit<NamedPayload, 'kind'>> = {}): Omit<NamedPayload, 'kind'> {
  return {
    tone: 'celebrate',
    eventId: 'n1',
    petId: 'p1',
    occurredAt: '2026-06-07T14:00:00.000Z',
    record: { kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null },
    ...over,
  };
}

function sheetBeatPayload(
  over: Partial<Omit<SheetBeatPayload, 'kind'>> = {},
): Omit<SheetBeatPayload, 'kind'> {
  return {
    tone: 'calm',
    eventId: 's1',
    occurredAt: '2026-09-14T17:33:00.000Z',
    ...over,
  };
}

function mealPayload(over: Partial<Omit<MealPayload, 'kind'>> = {}): Omit<MealPayload, 'kind'> {
  return {
    eventId: 'e1',
    petId: 'p1',
    occurredAt: '2026-06-07T14:00:00.000Z',
    foodType: 'meal',
    foodBrand: 'Royal Canin',
    foodProductName: 'Recovery',
    intakeRating: null,
    ...over,
  };
}

function medicationPayload(over: Partial<Omit<MedicationPayload, 'kind'>> = {}): Omit<MedicationPayload, 'kind'> {
  return {
    eventId: 'm1',
    petId: 'p1',
    medicationItemId: 'drug-1',
    occurredAt: '2026-06-07T14:00:00.000Z',
    drugName: 'Prednisolone',
    adherence: 'given',
    howGiven: null,
    ...over,
  };
}

describe('momentStore', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // hide() clears the timers + visible flag but preserves `payload` so the
    // dismiss fade can still render content; null it explicitly so a payload
    // from one test can't leak into the next.
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('initializes hidden with no payload', () => {
    const s = useMomentStore.getState();
    expect(s.visible).toBe(false);
    expect(s.payload).toBeNull();
  });

  // ── Named card (R1 — symptom + weight commits, CUL-606) ────────────────────

  it('showNamed() reveals the named card immediately with the structured record', () => {
    useMomentStore.getState().showNamed(namedPayload());
    const s = useMomentStore.getState();
    expect(s.visible).toBe(true);
    if (s.payload?.kind !== 'named') throw new Error('expected named payload');
    expect(s.payload.tone).toBe('celebrate');
    expect(s.payload.eventId).toBe('n1');
    expect(s.payload.record).toEqual({
      kind: 'event', typeLabel: 'Vomit', confidence: 'witnessed', earliest: null, latest: null,
    });
  });

  // The sentence rule's structural half: the payload has nowhere to put a display
  // string, so a call site cannot pass "Logged". This asserts the SHAPE, which is
  // what the retired beat payload got wrong (it took a free-text `title`).
  it('carries no pre-composed display string — only the record', () => {
    useMomentStore.getState().showNamed(namedPayload({ tone: 'calm' }));
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'named') throw new Error('expected named payload');
    expect(payload).not.toHaveProperty('title');
    expect(payload.tone).toBe('calm');
  });

  it('carries a weight record', () => {
    useMomentStore.getState().showNamed(namedPayload({ record: { kind: 'weight', weightKg: 5.62 } }));
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'named') throw new Error('expected named payload');
    expect(payload.record).toEqual({ kind: 'weight', weightKg: 5.62 });
  });

  // The dwell moved 1.4s -> 5s when the takeover became a non-blocking card: the
  // old number was sized for a surface that OWNED the screen, this one is sized
  // for a sentence to read and a Change time to reach.
  it('the named card auto-dismisses after the 5s interactive dwell', () => {
    useMomentStore.getState().showNamed(namedPayload());
    jest.advanceTimersByTime(4999);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('defers the reveal by delayMs (used to clear the dismissing /log modal)', () => {
    useMomentStore.getState().showNamed(namedPayload(), { delayMs: 300 });
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(299);
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('honors a custom durationMs', () => {
    useMomentStore.getState().showNamed(namedPayload(), { durationMs: 800 });
    jest.advanceTimersByTime(799);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('replaces an in-flight card with the new payload and resets its timer', () => {
    useMomentStore.getState().showNamed(namedPayload());
    jest.advanceTimersByTime(3000);
    useMomentStore.getState().showNamed(namedPayload({ tone: 'calm', eventId: 'n2' }));
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'named') throw new Error('expected named payload');
    expect(payload.tone).toBe('calm');
    // The first card's timer would have expired 2s after the second show; the
    // replacement must still be up then, on its own full window.
    jest.advanceTimersByTime(2001);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(2998);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('hide() cancels both the pending reveal and the dismiss timer', () => {
    useMomentStore.getState().showNamed(namedPayload(), { delayMs: 300 });
    useMomentStore.getState().hide();
    jest.advanceTimersByTime(10000);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  // patchOccurredAt now spans all three payloads (the named card has its own
  // Change time), and patchRecord re-states the confidence columns a "found by"
  // edit legitimately moved — so the card's sentence tracks the write.
  it('patchOccurredAt + patchRecord update the named card', () => {
    useMomentStore.getState().showNamed(namedPayload({
      record: { kind: 'event', typeLabel: 'Vomit', confidence: 'window', earliest: null, latest: '2026-06-07T14:00:00.000Z' },
    }));
    useMomentStore.getState().patchOccurredAt('2026-06-07T13:30:00.000Z');
    useMomentStore.getState().patchRecord({
      kind: 'event', typeLabel: 'Vomit', confidence: 'window', earliest: null, latest: '2026-06-07T13:30:00.000Z',
    });
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'named') throw new Error('expected named payload');
    expect(payload.occurredAt).toBe('2026-06-07T13:30:00.000Z');
    expect(payload.record).toMatchObject({ latest: '2026-06-07T13:30:00.000Z' });
  });

  it('patchRecord is a no-op on a meal card', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchRecord({ kind: 'weight', weightKg: 9 });
    const { payload } = useMomentStore.getState();
    expect(payload?.kind).toBe('meal');
    expect(payload).not.toHaveProperty('record');
  });

  // ── Meal presentation (warmed bottom card, B-064) ──────────────────────────

  it('showMeal() reveals a meal card immediately with the food payload', () => {
    useMomentStore.getState().showMeal(mealPayload());
    const { visible, payload } = useMomentStore.getState();
    expect(visible).toBe(true);
    expect(payload?.kind).toBe('meal');
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.eventId).toBe('e1');
    expect(payload.foodBrand).toBe('Royal Canin');
    expect(payload.intakeRating).toBeNull();
  });

  it('carries the meal pet id so the "+ gave a med with this" combo binds the dose to the same pet (B-156 PR B2b)', () => {
    // The combo (PR B2b) reads payload.petId — the pet the meal was logged for,
    // captured at log time — to write the linked dose, NOT a re-read active pet that
    // could have been switched. The store must carry it through verbatim.
    useMomentStore.getState().showMeal(mealPayload({ petId: 'pet-meal-owner' }));
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.petId).toBe('pet-meal-owner');
  });

  it('a meal card auto-dismisses after the default 5s window (longer, interactive)', () => {
    useMomentStore.getState().showMeal(mealPayload());
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(4999);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('holds a trial-flagged meal card open longer than an unflagged one (B-351 slice 4)', () => {
    // The heads-up is PASSIVE — there is no tap that brings it back, and its
    // durable home (the food's detail screen) is a navigation away. So a card
    // carrying two extra lines of prose the owner has never seen must not flash
    // past at the unflagged 5s. Applied in the store rather than at each call
    // site, so a future meal-entry path cannot ship a flagged card that does.
    useMomentStore.getState().showMeal(mealPayload({
      trialFlag: { kind: 'off_diet_protein', proteins: ['chicken'], trialProteins: ['duck'], trialId: 't1', foodId: 'f1' },
    }));
    jest.advanceTimersByTime(5000);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(2000);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('patchTrialFlag lands on the showing card and extends its dwell', () => {
    // B-351 slice 4 round 2: the card now shows IMMEDIATELY and the flag patches
    // in, so a cold trial-cache lookup never delays the owner's confirmation.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-flag' }));
    const landed = useMomentStore.getState().patchTrialFlag('e-flag', {
      kind: 'off_diet_protein', proteins: ['chicken'], trialProteins: ['duck'], trialId: 't1', foodId: 'f1',
    });
    expect(landed).toBe(true);
    const p = useMomentStore.getState().payload;
    if (p?.kind !== 'meal') throw new Error('expected meal payload');
    if (p.trialFlag?.kind !== 'off_diet_protein') throw new Error('expected a contents flag');
    expect(p.trialFlag.proteins).toEqual(['chicken']);
  });

  it('patchTrialFlag never replaces a heads-up the card already shows (CUL-2053)', () => {
    // A bowl edited on a showing card re-runs the heads-up; replacing the first flag would
    // leave its food spent with nothing for Undo to forget.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-two' }));
    expect(useMomentStore.getState().patchTrialFlag('e-two', {
      kind: 'off_diet_protein', proteins: ['chicken'], trialProteins: ['duck'], trialId: 't1', foodId: 'a',
    })).toBe(true);
    expect(useMomentStore.getState().patchTrialFlag('e-two', {
      kind: 'off_diet_protein', proteins: ['beef'], trialProteins: ['duck'], trialId: 't1', foodId: 'b',
    })).toBe(false);
    const p = useMomentStore.getState().payload;
    if (p?.kind !== 'meal') throw new Error('expected meal payload');
    expect(p.trialFlag?.foodId).toBe('a');
  });

  it('patchTrialFlag lands a MEMBERSHIP flag (B-693) with its trial day-math intact', () => {
    // The rung-3 flag rides the same store path as the contents one; it carries the
    // trial's start/target so the card can build the shipped add sheet. The store
    // must pass the union through verbatim — it holds no opinion about the kind.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-mem' }));
    const landed = useMomentStore.getState().patchTrialFlag('e-mem', {
      kind: 'off_trial_list', trialId: 't1', foodId: 'f1',
      trialStartedAt: '2026-06-01', trialTargetDurationDays: 84,
    });
    expect(landed).toBe(true);
    const p = useMomentStore.getState().payload;
    if (p?.kind !== 'meal') throw new Error('expected meal payload');
    if (p.trialFlag?.kind !== 'off_trial_list') throw new Error('expected a membership flag');
    expect(p.trialFlag.trialStartedAt).toBe('2026-06-01');
    expect(p.trialFlag.trialTargetDurationDays).toBe(84);
  });

  it('holds a MEMBERSHIP-flagged card open the longer window too (B-693)', () => {
    // The dwell extension keys off the presence of ANY flag, not its kind — a
    // membership card carries the same two-plus unseen lines the owner cannot get
    // back, so it must not flash past at the unflagged 5s.
    useMomentStore.getState().showMeal(mealPayload({
      trialFlag: {
        kind: 'off_trial_list', trialId: 't1', foodId: 'f1',
        trialStartedAt: '2026-06-01', trialTargetDurationDays: 84,
      },
    }));
    jest.advanceTimersByTime(5000);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(2000);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('patchTrialFlag REFUSES a late answer for a superseded meal', () => {
    // A second log during the wait replaces the payload. A late flag for the
    // PREVIOUS meal must not decorate the new one — and, because the caller only
    // spends rule 3's budget when the patch lands, refusing here also stops that
    // food's one heads-up being burned on a card nobody saw.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-first' }));
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-second' }));
    expect(useMomentStore.getState().patchTrialFlag('e-first', {
      kind: 'off_diet_protein', proteins: ['chicken'], trialProteins: ['duck'], trialId: 't1', foodId: 'f1',
    })).toBe(false);
  });

  it('patchTrialFlag REFUSES once the card has been dismissed', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-gone' }));
    jest.advanceTimersByTime(5000);
    expect(useMomentStore.getState().visible).toBe(false);
    expect(useMomentStore.getState().patchTrialFlag('e-gone', {
      kind: 'off_diet_protein', proteins: ['chicken'], trialProteins: ['duck'], trialId: 't1', foodId: 'f1',
    })).toBe(false);
  });

  it('carries a null trial flag through untouched — absence is never an all-clear', () => {
    useMomentStore.getState().showMeal(mealPayload());
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.trialFlag ?? null).toBeNull();
  });

  it('defers a meal card reveal by delayMs (clears the dismissing /log modal)', () => {
    useMomentStore.getState().showMeal(mealPayload(), { delayMs: 450 });
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(449);
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('patchOccurredAt updates the in-flight meal card', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchOccurredAt('2026-06-07T13:30:00.000Z');
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.occurredAt).toBe('2026-06-07T13:30:00.000Z');
  });

  it('patchIntakeRating updates and can clear the in-flight meal card', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchIntakeRating('most');
    let payload = useMomentStore.getState().payload;
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.intakeRating).toBe('most');
    useMomentStore.getState().patchIntakeRating(null);
    payload = useMomentStore.getState().payload;
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.intakeRating).toBeNull();
  });

  it('patch* are no-ops when no payload is present', () => {
    useMomentStore.getState().patchOccurredAt('2026-06-07T13:30:00.000Z');
    useMomentStore.getState().patchIntakeRating('all');
    expect(useMomentStore.getState().payload).toBeNull();
  });

  it('patchIntakeRating never mutates a named payload (meal-only affordance)', () => {
    useMomentStore.getState().showNamed(namedPayload());
    useMomentStore.getState().patchIntakeRating('all');
    const { payload } = useMomentStore.getState();
    expect(payload?.kind).toBe('named');
    expect(payload).not.toHaveProperty('intakeRating');
  });

  it('rescheduleHide holds the meal card open for the new window after a chip tap', () => {
    useMomentStore.getState().showMeal(mealPayload());
    jest.advanceTimersByTime(1000);
    // Owner taps a chip ~1s in; we want a 1.5s confirmation window after the
    // tap, not the original 4s remaining.
    useMomentStore.getState().rescheduleHide(1500);
    jest.advanceTimersByTime(1499);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('rescheduleHide replaces a previously-rescheduled hide cleanly', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().rescheduleHide(1500);
    jest.advanceTimersByTime(500);
    // Owner taps another chip mid-window — push the dismiss out again.
    useMomentStore.getState().rescheduleHide(1500);
    jest.advanceTimersByTime(1499);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('a meal card replaces an in-flight named card (and vice versa)', () => {
    useMomentStore.getState().showNamed(namedPayload());
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e2' }));
    const { payload } = useMomentStore.getState();
    expect(payload?.kind).toBe('meal');
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload.eventId).toBe('e2');
  });

  // ── Medication presentation (dose card, B-117 PR 3) ────────────────────────

  it('showMedication() reveals a medication card immediately, starting at given', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    const { visible, payload } = useMomentStore.getState();
    expect(visible).toBe(true);
    expect(payload?.kind).toBe('medication');
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.eventId).toBe('m1');
    expect(payload.drugName).toBe('Prednisolone');
    // The one-tap log starts 'given' (the affirmative tap), never null.
    expect(payload.adherence).toBe('given');
    // The vehicle (B-156) starts null — the one-tap path doesn't ask; it's optional.
    expect(payload.howGiven).toBeNull();
    // A standalone dose has no co-logged food — pairedFoodName is absent (renders the
    // normal "Logged · {drug}" header, not the combo "Logged together" framing).
    expect(payload.pairedFoodName ?? null).toBeNull();
  });

  it('carries pairedFoodName + the inferred vehicle for a COMBO dose (B-156 PR B2b)', () => {
    // A dose logged WITH a treat from the meal card: the store carries the food name
    // (→ the card's "Logged together · {drug} · with {food}" framing) and the vehicle
    // inferred from the food type, pre-selected on the card for the owner to confirm.
    useMomentStore.getState().showMedication(
      medicationPayload({ howGiven: 'in_treat', pairedFoodName: 'Delectable' }),
    );
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.pairedFoodName).toBe('Delectable');
    expect(payload.howGiven).toBe('in_treat');
    // Combo doesn't touch adherence — the dose still starts at the affirmative 'given'
    // (the intake→adherence coupling is the gated B3, deliberately not in B2b).
    expect(payload.adherence).toBe('given');
  });

  it('a medication card auto-dismisses after the default 5s window (interactive)', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(4999);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('defers a medication card reveal by delayMs (clears the dismissing /log modal)', () => {
    useMomentStore.getState().showMedication(medicationPayload(), { delayMs: 450 });
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(449);
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('patchAdherence downgrades the in-flight medication card', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    useMomentStore.getState().patchAdherence('refused');
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.adherence).toBe('refused');
  });

  it('patchAdherence is a no-op on a meal payload (medication-only affordance)', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchAdherence('missed');
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload).not.toHaveProperty('adherence');
  });

  it('patchHowGiven sets and clears the in-flight medication card vehicle (B-156)', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    useMomentStore.getState().patchHowGiven('in_treat');
    let payload = useMomentStore.getState().payload;
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.howGiven).toBe('in_treat');
    // Tapping the active chip clears it back to null (the optional-row behaviour).
    useMomentStore.getState().patchHowGiven(null);
    payload = useMomentStore.getState().payload;
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.howGiven).toBeNull();
    // The vehicle patch must not disturb adherence.
    expect(payload.adherence).toBe('given');
  });

  it('patchHowGiven is a no-op on a meal payload (medication-only affordance)', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchHowGiven('in_food');
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'meal') throw new Error('expected meal payload');
    expect(payload).not.toHaveProperty('howGiven');
  });

  it('patchIntakeRating never mutates a medication payload (meal-only affordance)', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    useMomentStore.getState().patchIntakeRating('all');
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    // The meal-only intake patch must leave the dose card's own state intact.
    expect(payload.adherence).toBe('given');
    expect(payload.occurredAt).toBe('2026-06-07T14:00:00.000Z');
    expect(payload).not.toHaveProperty('intakeRating');
  });

  it('patchOccurredAt updates the in-flight medication card ("Change time")', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    useMomentStore.getState().patchOccurredAt('2026-06-07T13:30:00.000Z');
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    // The dose card gained the meal card's "Change time" affordance — the time patch
    // now applies, leaving adherence untouched.
    expect(payload.occurredAt).toBe('2026-06-07T13:30:00.000Z');
    expect(payload.adherence).toBe('given');
  });

  it('a medication card replaces an in-flight meal', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e9' }));
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm9' }));
    const { payload } = useMomentStore.getState();
    expect(payload?.kind).toBe('medication');
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.eventId).toBe('m9');
  });
});

// ── whenMealCardVisible — the deferred-reveal race the picker path hit ──────────
//
// app/log.tsx reveals the meal card behind delayMs (to clear the dismissing /log
// modal on iOS), then fires the trial-flag evaluation fire-and-forget. Since B-417
// PR 2 removed that evaluation's network read it resolves in a few ms — BEFORE the
// reveal — so a bare patchTrialFlag hit a not-yet-visible card, returned false, and
// the log-time trial warning was silently dropped on the app's main food-logging
// path. The FAB path reveals synchronously and never saw this. applyTrialFlag now
// awaits whenMealCardVisible before patching; these lock the helper's contract.
describe('whenMealCardVisible — closing the picker-path warning drop (B-693)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('reproduces the race: a patch during the delayMs window is dropped', () => {
    // The store contract (patch a VISIBLE card) is correct — the bug was the caller
    // patching too early. Pinned so the whenMealCardVisible wait stays load-bearing:
    // delete the wait and this is exactly what the picker path does to the warning.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-race' }), { delayMs: 450 });
    expect(useMomentStore.getState().visible).toBe(false);
    expect(useMomentStore.getState().patchTrialFlag('e-race', {
      kind: 'off_diet_protein', proteins: ['chicken'], trialProteins: ['duck'], trialId: 't1', foodId: 'f1',
    })).toBe(false);
  });

  it('resolves true the instant a deferred card reveals, so the patch then lands', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-defer' }), { delayMs: 450 });
    const visible = whenMealCardVisible('e-defer');
    jest.advanceTimersByTime(450);
    await expect(visible).resolves.toBe(true);
    // The patch the picker path was dropping now lands on the revealed card.
    expect(useMomentStore.getState().patchTrialFlag('e-defer', {
      kind: 'off_trial_list', trialId: 't1', foodId: 'f1',
      trialStartedAt: '2026-06-01', trialTargetDurationDays: 84,
    })).toBe(true);
  });

  it('resolves true immediately when the card is already up (the FAB path)', async () => {
    // No delayMs → synchronous reveal, so the fire-and-forget eval always patches a
    // live card. The wait is a no-op here, kept only to keep the two paths identical.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-now' }));
    await expect(whenMealCardVisible('e-now')).resolves.toBe(true);
  });

  it('resolves false when a newer log supersedes the pending card — no hang, no budget spend', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-first' }), { delayMs: 450 });
    const visible = whenMealCardVisible('e-first');
    // A second log before the first reveals cancels the first card's reveal, so its
    // heads-up must NOT land — and, because the caller skips noteTrialFlagShown on a
    // false, that food's one-per-trial budget is not burned on a card nobody saw.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e-second' }));
    jest.advanceTimersByTime(3000);
    await expect(visible).resolves.toBe(false);
  });

  it('resolves false on timeout when the card never appears (bounded, no leaked promise)', async () => {
    const visible = whenMealCardVisible('e-ghost');
    jest.advanceTimersByTime(3000);
    await expect(visible).resolves.toBe(false);
  });
  // ── B-157 (CUL-284): the log-time double-dose note ────────────────────────────
  //
  // The detector itself is lib/medications.test.ts's job (detectDoubleDose + the
  // window math); the rendered note is MedicationCompletionCard.test.tsx's. What
  // ONLY the store can answer, and what these own: a late answer can never decorate
  // the wrong dose, a dismissed card is never patched, and a note the owner has not
  // had time to read cannot be dismissed out from under them.

  const CONFLICT = { conflict: true as const, otherEventId: 'm0', gapMinutes: 95 };
  const NO_CONFLICT = { conflict: false as const, otherEventId: null, gapMinutes: null };

  it('patchDoubleDose lands the flag on the medication card that is showing', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    expect(useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given')).toBe(true);
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.doubleDose).toEqual(CONFLICT);
  });

  it('a CONFLICT extends the dwell so a safety note cannot flash past', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    // Part-way through the normal 5s dwell, the check resolves.
    jest.advanceTimersByTime(4000);
    useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given');
    // The old 5s deadline passes without dismissing — the window was re-armed.
    jest.advanceTimersByTime(1001);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(MEDICATION_FLAGGED_DURATION_MS);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('a CLEAR (no conflict) leaves the dwell alone — it never buys time to read nothing', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    // The owner taps a chip: the card holds open 1.5s to confirm the selection, then
    // the recompute comes back clean. That must not stretch the card back out to 7s.
    useMomentStore.getState().rescheduleHide(1500);
    useMomentStore.getState().patchDoubleDose('m1', NO_CONFLICT, 'given');
    jest.advanceTimersByTime(1500);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('CLEARS a note already on the card when the recompute comes back clean', () => {
    // The B-135 staleness guarantee, at the store layer: downgrading off 'given'
    // re-runs the check, and the no-conflict result must RETIRE the note rather than
    // leave it standing over a dose the owner just said was missed.
    useMomentStore.getState().showMedication(medicationPayload({ doubleDose: CONFLICT }));
    expect(useMomentStore.getState().patchDoubleDose('m1', NO_CONFLICT, 'given')).toBe(true);
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.doubleDose?.conflict).toBe(false);
  });

  it('refuses a late answer meant for a SUPERSEDED dose (never decorates the wrong one)', () => {
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm1' }));
    // A second dose is logged before the first check resolves.
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm2' }));
    expect(useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given')).toBe(false);
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.eventId).toBe('m2');
    expect(payload.doubleDose ?? null).toBeNull();
  });

  it('refuses to patch a DISMISSED card (no safety prose on the way out)', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    jest.advanceTimersByTime(5000);
    expect(useMomentStore.getState().visible).toBe(false);
    expect(useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given')).toBe(false);
  });

  it('refuses to patch a MEAL card (the two presentations never cross)', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e1' }));
    expect(useMomentStore.getState().patchDoubleDose('e1', CONFLICT, 'given')).toBe(false);
  });

  it('whenMedicationCardVisible waits out the picker path\'s deferred reveal', async () => {
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm-defer' }), { delayMs: 450 });
    const visible = whenMedicationCardVisible('m-defer');
    // The local SQLite check resolves in single-digit ms — well before the reveal. A
    // bare patch here would return false and the note would be silently dropped on the
    // app's main dose-logging path.
    expect(useMomentStore.getState().patchDoubleDose('m-defer', CONFLICT, 'given')).toBe(false);
    jest.advanceTimersByTime(450);
    await expect(visible).resolves.toBe(true);
    expect(useMomentStore.getState().patchDoubleDose('m-defer', CONFLICT, 'given')).toBe(true);
  });

  it('whenMedicationCardVisible resolves false when a newer dose supersedes the pending card', async () => {
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm-first' }), { delayMs: 450 });
    const visible = whenMedicationCardVisible('m-first');
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm-second' }));
    jest.advanceTimersByTime(3000);
    await expect(visible).resolves.toBe(false);
  });
  it('refuses a result computed against an adherence the card has since moved off', () => {
    // The out-of-order recheck guard. Two quick chip taps put two independent async
    // reads in flight with no ordering guarantee; the Given→Missed pair is the unsafe
    // direction — the 'given' read resolving LAST would leave a conflict note standing
    // over a dose the owner just marked missed. The precondition drops it.
    useMomentStore.getState().showMedication(medicationPayload({ adherence: 'given' }));
    useMomentStore.getState().patchAdherence('missed');
    expect(useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given')).toBe(false);
    const { payload } = useMomentStore.getState();
    if (payload?.kind !== 'medication') throw new Error('expected medication payload');
    expect(payload.doubleDose ?? null).toBeNull();
    // And the tap's OWN recheck, computed against the adherence now on the card, lands.
    expect(useMomentStore.getState().patchDoubleDose('m1', NO_CONFLICT, 'missed')).toBe(true);
  });

  it('refuses a log-time result when the owner downgraded during the deferred reveal', () => {
    // The same guard on the log-time path: the picker defers the reveal ~450ms, and an
    // owner who taps Missed the instant the card appears must not then be shown a note
    // computed against the 'given' the dose was written with.
    useMomentStore.getState().showMedication(medicationPayload({ adherence: 'given' }));
    useMomentStore.getState().patchAdherence('refused');
    expect(useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given')).toBe(false);
  });
  it('an optional vehicle tap cannot truncate the dwell while the note is up (adversarial F2)', () => {
    // The adversarial pass broke the first cut here: patchDoubleDose armed 7s, then a
    // tap on the OPTIONAL "How was it given?" row called rescheduleHide(1500) with no
    // knowledge of the note and dismissed the card ~2s after it appeared — with no
    // History indicator to recover it. A confirm hold may only ever LENGTHEN the window.
    useMomentStore.getState().showMedication(medicationPayload());
    useMomentStore.getState().patchDoubleDose('m1', CONFLICT, 'given');
    useMomentStore.getState().rescheduleHide(1500); // the vehicle chip's own hold
    jest.advanceTimersByTime(1500);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(MEDICATION_FLAGGED_DURATION_MS - 1500);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('the floor applies only while a CONFLICT is on screen, never to an ordinary card', () => {
    // The meal card and a clean dose card keep their 1.5s confirm hold — the floor is
    // scoped to the thing it protects, not a blanket slowdown of every chip tap.
    useMomentStore.getState().showMedication(medicationPayload({ doubleDose: NO_CONFLICT }));
    useMomentStore.getState().rescheduleHide(1500);
    jest.advanceTimersByTime(1500);
    expect(useMomentStore.getState().visible).toBe(false);

    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().rescheduleHide(1500);
    jest.advanceTimersByTime(1500);
    expect(useMomentStore.getState().visible).toBe(false);
  });
});


// ─────────────────────────────────────────────────────────────────────────────
// CUL-604 §5.6 — the commit haptic rides the CARD, not the call.
// ─────────────────────────────────────────────────────────────────────────────
describe('the commit haptic (CUL-604 §5.6)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (commitRoutine as jest.Mock).mockClear();
    (commitSymptom as jest.Mock).mockClear();
    (selectChip as jest.Mock).mockClear();
    useMomentStore.getState().hide();
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  it('a CALM named card (symptom) takes the soft tap, never the success pattern', () => {
    useMomentStore.getState().showNamed(namedPayload({ tone: 'calm' }));
    expect(commitSymptom).toHaveBeenCalledTimes(1);
    expect(commitRoutine).not.toHaveBeenCalled();
  });

  it('a CELEBRATE named card takes the success pattern', () => {
    useMomentStore.getState().showNamed(namedPayload({ tone: 'celebrate' }));
    expect(commitRoutine).toHaveBeenCalledTimes(1);
    expect(commitSymptom).not.toHaveBeenCalled();
  });

  // A weight check is 'calm' (the shipped tone call — never a celebration of the
  // number), so it inherits the soft tap. Asserted explicitly because the tone is
  // the ONLY thing routing it, and a future "weight is routine, give it the
  // success pattern" tidy-up should have to delete a test that says why not.
  it('a weight check rides the calm tone into the soft tap', () => {
    useMomentStore.getState().showNamed(namedPayload({ tone: 'calm', record: { kind: 'weight', weightKg: 5.62 } }));
    expect(commitSymptom).toHaveBeenCalledTimes(1);
    expect(commitRoutine).not.toHaveBeenCalled();
  });

  // CUL-964 — the R2 in-sheet beat is a presentation of this store now, so the split
  // is enforced HERE for both registers. It used to play its own copy inside
  // `components/log/SheetLogBeat.tsx`, which is the shape two safety rules drift in:
  // one implementation had a test, the other did not.
  it('a CALM sheet beat (symptom) takes the soft tap, on the sheet path too', () => {
    useMomentStore.getState().showSheetBeat(sheetBeatPayload({ tone: 'calm' }));
    expect(commitSymptom).toHaveBeenCalledTimes(1);
    expect(commitRoutine).not.toHaveBeenCalled();
  });

  it('a CELEBRATE sheet beat takes the success pattern', () => {
    useMomentStore.getState().showSheetBeat(sheetBeatPayload({ tone: 'celebrate' }));
    expect(commitRoutine).toHaveBeenCalledTimes(1);
    expect(commitSymptom).not.toHaveBeenCalled();
  });

  it('meal and dose cards are routine commits', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().showMedication(medicationPayload());
    expect(commitRoutine).toHaveBeenCalledTimes(2);
    expect(commitSymptom).not.toHaveBeenCalled();
  });

  // CUL-894 — the intake door reveals the meal card with the owner's refusal lit.
  // Congratulating that with the success double-tap is the med-strip §N3 failure on
  // the food side; both decline arms take the soft tap.
  it.each(['refused', 'picked'] as const)('a meal REVEALED %s takes the soft tap', (rating) => {
    useMomentStore.getState().showMeal(mealPayload({ intakeRating: rating }));
    expect(commitSymptom).toHaveBeenCalledTimes(1);
    expect(commitRoutine).not.toHaveBeenCalled();
  });

  it.each(['some', 'most', 'all'] as const)('a meal revealed %s stays a routine commit', (rating) => {
    useMomentStore.getState().showMeal(mealPayload({ intakeRating: rating }));
    expect(commitRoutine).toHaveBeenCalledTimes(1);
    expect(commitSymptom).not.toHaveBeenCalled();
  });

  it('a refusal chosen AFTER the reveal plays no second haptic', () => {
    // The beat belongs to the commit. A chip tap is a correction, not a second log.
    useMomentStore.getState().showMeal(mealPayload({ intakeRating: null }));
    useMomentStore.getState().patchIntakeRating('refused');
    expect(commitRoutine).toHaveBeenCalledTimes(1);
    expect(commitSymptom).not.toHaveBeenCalled();
  });

  it('fires with the REVEAL, not the call, on a deferred card', () => {
    // The picker path defers the reveal ~450ms behind the dismissing /log modal. A
    // buzz half a second ahead of its own card reads as a stray one.
    useMomentStore.getState().showMeal(mealPayload(), { delayMs: 450 });
    expect(commitRoutine).not.toHaveBeenCalled();
    jest.advanceTimersByTime(450);
    expect(commitRoutine).toHaveBeenCalledTimes(1);
  });

  it('a card superseded before it ever appeared plays no haptic — one commit, one buzz', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'first' }), { delayMs: 450 });
    // A second log during the delay clears the pending reveal.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'second' }));
    jest.advanceTimersByTime(1000);
    expect(commitRoutine).toHaveBeenCalledTimes(1);
  });
});

// CUL-964 — the one dwell here that is not the interactive 5s, and the reason is the
// SURFACE: this beat renders inside the sheet's <Modal>, so unlike the three bottom
// cards it holds the owner's screen while it is up. PM-ruled 2026-09-14 against
// raising the base; an owner who wants longer touches the beat and the pause hands
// back a full window (see the dwell-pause block below).
describe('the in-sheet beat dwell (CUL-964)', () => {
  beforeEach(() => { jest.useFakeTimers(); useMomentStore.getState().hide(); });
  afterEach(() => { useMomentStore.getState().hide(); jest.useRealTimers(); });

  it('dismisses on its own shorter window, not the cards\' five seconds', () => {
    useMomentStore.getState().showSheetBeat(sheetBeatPayload());
    jest.advanceTimersByTime(SHEET_BEAT_DWELL_MS - 100);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(200);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('reverses through the ONE shared reversal, with no weight snapshot to restore', async () => {
    // `previousSnapshotKg` is a NAMED-payload field — a weigh-in never reaches this
    // register (the sheet routes weight to its own screen), so the second argument
    // must stay `undefined` rather than being invented for a new payload kind.
    jest.useRealTimers();
    useMomentStore.getState().showSheetBeat(sheetBeatPayload({ eventId: 'sb-1' }));
    const result = await useMomentStore.getState().undo('sb-1');
    expect(result).toBe('removed');
    expect(reverseLoggedEvent).toHaveBeenCalledWith('sb-1', { purgePhotos: true });
    expect(useMomentStore.getState().removed).toBe(true);
  });
});

describe('the chip-select tick (CUL-604 §5.6)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    (selectChip as jest.Mock).mockClear();
    useMomentStore.getState().hide();
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  it('ticks on an intake chip landing on a meal card', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchIntakeRating('all');
    expect(selectChip).toHaveBeenCalledTimes(1);
  });

  it('ticks on adherence and vehicle chips landing on a dose card', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    useMomentStore.getState().patchAdherence('partial');
    useMomentStore.getState().patchHowGiven('in_food');
    expect(selectChip).toHaveBeenCalledTimes(2);
  });

  it('stays silent when the patch is a NO-OP against the wrong payload kind', () => {
    // A tick with no state change would be the phone answering a tap that did nothing.
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().patchAdherence('given');
    useMomentStore.getState().patchHowGiven('in_food');
    expect(selectChip).not.toHaveBeenCalled();
  });
});


// ── Undo (CUL-612 · §5) ──────────────────────────────────────────────────────
//
// The store owns the reversal so every card inherits it. What is asserted here is
// the store's half of the contract; lib/undoLog.test.ts owns the write itself and
// the card suites own the rendering.
describe('momentStore — undo', () => {
  const reverse = reverseLoggedEvent as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    reverse.mockClear();
    reverse.mockImplementation(async () => {});
    (destructiveConfirm as jest.Mock).mockClear();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false });
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  it('soft-deletes the just-written event and swaps the card to its removal line', async () => {
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'ev-9' }));
    const result = await useMomentStore.getState().undo('ev-9');
    expect(result).toBe('removed');
    expect(reverse).toHaveBeenCalledWith('ev-9', { purgePhotos: true });
    const s = useMomentStore.getState();
    expect(s.removed).toBe(true);
    // Still on screen — the removal line is the point, not an instant dismiss.
    expect(s.visible).toBe(true);
  });

  // ── CUL-641: the weight snapshot the card is uniquely able to restore ──────
  //
  // Undo is the affordance §5 built to catch a mis-typed weight, and it was the one
  // that left the mis-typed number behind: the log write re-points pets.weight_kg and
  // no delete path put it back, so undoing "124 lbs" left 124 on the Profile chip and
  // in the next weigh-in's pre-fill. The card is the only surface that knows what the
  // write displaced, so passing that value on is its half of the fix.
  it('hands a reversed weigh-in the snapshot value its log displaced', async () => {
    useMomentStore.getState().showNamed(namedPayload({
      eventId: 'w-1',
      tone: 'calm',
      record: { kind: 'weight', weightKg: 56.25 },
      previousSnapshotKg: 4.2,
    }));
    await useMomentStore.getState().undo('w-1');
    expect(reverse).toHaveBeenCalledWith('w-1', { purgePhotos: true, restoreWeightSnapshotToKg: 4.2 });
  });

  // CUL-3352 — the same fact from the weight sheet's beat, which is how most weights are
  // logged now; and a beat that never knew it says nothing about it.
  it.each([[4.2, { restoreWeightSnapshotToKg: 4.2 }], [null, { restoreWeightSnapshotToKg: null }], [undefined, {}]] as const)(
    'the sheet’s beat hands over %p as it was given',
    async (previousSnapshotKg, restores) => {
      useMomentStore.getState().showSheetBeat({
        tone: 'calm', eventId: 'w-9', occurredAt: '2026-11-14T10:30:00.000Z',
        ...(previousSnapshotKg !== undefined ? { previousSnapshotKg } : {}),
      });
      await useMomentStore.getState().undo('w-9');
      expect(reverse).toHaveBeenCalledWith('w-9', { purgePhotos: true, ...restores });
    },
  );

  it('passes a displaced NULL through rather than treating it as "nothing to restore"', async () => {
    // A pet with no weight on file whose FIRST weigh-in is undone. `null` here is a
    // value to put back, and `?? null` at the read site would have made it
    // indistinguishable from a card that never carried one — which is exactly the
    // case that must NOT null a snapshot.
    useMomentStore.getState().showNamed(namedPayload({
      eventId: 'w-2',
      record: { kind: 'weight', weightKg: 56.25 },
      previousSnapshotKg: null,
    }));
    await useMomentStore.getState().undo('w-2');
    expect(reverse).toHaveBeenCalledWith('w-2', { purgePhotos: true, restoreWeightSnapshotToKg: null });
  });

  it('sends no restore value for a card that never carried one', async () => {
    // A symptom card must not instruct a snapshot write at all. Omission is what tells
    // the reconcile to leave an owner's profile weight alone.
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'sym-1' }));
    await useMomentStore.getState().undo('sym-1');
    expect(reverse).toHaveBeenCalledWith('sym-1', { purgePhotos: true });
  });

  it('works on a meal and on a dose — one reversal for all three registers', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'meal-1' }));
    await useMomentStore.getState().undo('meal-1');
    expect(reverse).toHaveBeenLastCalledWith('meal-1', { purgePhotos: true });
    expect(useMomentStore.getState().removed).toBe(true);

    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'dose-1' }));
    // A NEW card is not born removed — present() resets the flag, or the next log
    // would render its confirmation under the word "Removed".
    expect(useMomentStore.getState().removed).toBe(false);
    await useMomentStore.getState().undo('dose-1');
    expect(reverse).toHaveBeenLastCalledWith('dose-1', { purgePhotos: true });
  });

  it('plays the rigid destructive haptic on the tap — the tap IS the confirm here', async () => {
    useMomentStore.getState().showNamed(namedPayload());
    await useMomentStore.getState().undo('n1');
    expect(destructiveConfirm).toHaveBeenCalledTimes(1);
  });

  it('dismisses after the removal dwell', async () => {
    useMomentStore.getState().showNamed(namedPayload());
    await useMomentStore.getState().undo('n1');
    jest.advanceTimersByTime(REMOVED_DURATION_MS - 1);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('holds the card open across the write — the dwell cannot expire mid-reversal', async () => {
    // Undo tapped at the very end of the dwell: the confirmation timer must be
    // cancelled, or the reversal lands on a card that already faded and the owner
    // never sees it take.
    useMomentStore.getState().showNamed(namedPayload());
    let release: () => void = () => {};
    reverse.mockImplementation(() => new Promise<void>((r) => { release = () => r(); }));
    const pending = useMomentStore.getState().undo('n1');
    jest.advanceTimersByTime(60_000);
    expect(useMomentStore.getState().visible).toBe(true);
    release();
    await pending;
    expect(useMomentStore.getState().removed).toBe(true);
  });

  it('IGNORES a second tap racing the first — one tap, one delete', async () => {
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'ev-1' }));
    let release: () => void = () => {};
    reverse.mockImplementation(() => new Promise<void>((r) => { release = () => r(); }));
    const first = useMomentStore.getState().undo('ev-1');
    // The second tap lands inside the await window, where `removed` is still false.
    const second = await useMomentStore.getState().undo('ev-1');
    expect(second).toBe('ignored');
    release();
    await first;
    expect(reverse).toHaveBeenCalledTimes(1);
  });

  it('IGNORES a tap on an already-removed card', async () => {
    useMomentStore.getState().showNamed(namedPayload());
    await useMomentStore.getState().undo('n1');
    expect(await useMomentStore.getState().undo('n1')).toBe('ignored');
    expect(reverse).toHaveBeenCalledTimes(1);
  });

  it('IGNORES a tap with no card up — never reports a failure for a no-op', async () => {
    expect(await useMomentStore.getState().undo('anything')).toBe('ignored');
    expect(reverse).not.toHaveBeenCalled();
  });

  it('reports failure and leaves the card INTACT when the write throws', async () => {
    // The one unrecoverable lie this surface could tell: showing "Removed" over a
    // row that is still in the record.
    useMomentStore.getState().showNamed(namedPayload());
    reverse.mockRejectedValueOnce(new Error('disk full'));
    expect(await useMomentStore.getState().undo('n1')).toBe('failed');
    const s = useMomentStore.getState();
    expect(s.removed).toBe(false);
    expect(s.visible).toBe(true);
  });

  it('re-arms after a failure, so a retry is possible', async () => {
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'ev-2' }));
    reverse.mockRejectedValueOnce(new Error('nope'));
    expect(await useMomentStore.getState().undo('ev-2')).toBe('failed');
    // The latch must have been released — otherwise the owner's second tap on the
    // alert's "try again" would be silently swallowed forever.
    reverse.mockImplementation(async () => {});
    expect(await useMomentStore.getState().undo('ev-2')).toBe('removed');
    expect(reverse).toHaveBeenLastCalledWith('ev-2', { purgePhotos: true });
  });

  it('does NOT stamp the removal line on a card that superseded it mid-write', async () => {
    // The delete is unconditional (the event should go), but the CARD it decorates
    // must still be the one that asked — the staleness rule patchDoubleDose applies
    // to its own late answer.
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'old' }));
    let release: () => void = () => {};
    reverse.mockImplementation(() => new Promise<void>((r) => { release = () => r(); }));
    const pending = useMomentStore.getState().undo('old');
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'new' }));
    release();
    expect(await pending).toBe('removed');
    expect(reverse).toHaveBeenCalledWith('old', { purgePhotos: true });
    const s = useMomentStore.getState();
    expect(s.removed).toBe(false);
    expect(s.payload?.eventId).toBe('new');
  });

  // ── No patch lands on a removed card ──────────────────────────────────────
  it('REFUSES a late trial heads-up on an undone meal', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'm9' }));
    await useMomentStore.getState().undo('m9');
    const landed = useMomentStore.getState().patchTrialFlag('m9', {
      kind: 'off_trial_list',
    } as never);
    // False also tells the CALLER not to spend the food's one-per-trial budget.
    expect(landed).toBe(false);
    expect((useMomentStore.getState().payload as MealPayload).trialFlag).toBeUndefined();
  });

  it('REFUSES a late double-dose note on an undone dose', async () => {
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'd9' }));
    await useMomentStore.getState().undo('d9');
    const landed = useMomentStore.getState().patchDoubleDose(
      'd9',
      { conflict: true, gapMinutes: 20 } as never,
      'given',
    );
    expect(landed).toBe(false);
  });

  it('REFUSES chip and time patches on a removed card', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'm1' }));
    await useMomentStore.getState().undo('m1');
    useMomentStore.getState().patchIntakeRating('all');
    useMomentStore.getState().patchOccurredAt('2030-01-01T00:00:00.000Z');
    const p = useMomentStore.getState().payload as MealPayload;
    expect(p.intakeRating).toBeNull();
    expect(p.occurredAt).toBe('2026-06-07T14:00:00.000Z');
  });
});


// ── What the review passes broke, pinned (CUL-612) ──────────────────────────
//
// Every case below is a counterexample an isolated reviewer constructed against
// the first cut. They are here rather than in the prose because a comment does
// not fail a build.
describe('momentStore — undo, the adversarial cases', () => {
  const reverse = reverseLoggedEvent as jest.Mock;
  const forget = forgetFlaggedFoodInTrial as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    reverse.mockClear().mockImplementation(async () => {});
    forget.mockClear().mockImplementation(async () => {});
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false });
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  /** Hold the reversal open so the await window can be poked at. */
  function stallReverse(): () => void {
    let release: () => void = () => {};
    reverse.mockImplementation(() => new Promise<void>((r) => { release = () => r(); }));
    return () => release();
  }

  // ── The orphaned hide timer ───────────────────────────────────────────────
  // A chip tap landing DURING the undo await armed its own 1.5s confirm hold, so
  // two timers ran at once. The earlier one fired, nulled the module's handle, and
  // thereby orphaned the LATER one — which `present()` could then no longer cancel,
  // so a stray hide from the dead card killed a brand-new one ~1s after the owner
  // logged it.
  it('a reschedule during the undo await cannot orphan a timer onto the NEXT card', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e1' }));
    const release = stallReverse();
    const pending = useMomentStore.getState().undo('e1');
    // The owner's other thumb lands on an intake chip while the write is in flight.
    useMomentStore.getState().rescheduleHide(1500);
    release();
    await pending;

    jest.advanceTimersByTime(1500);          // the chip's hold fires
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e2' }));
    expect(useMomentStore.getState().visible).toBe(true);

    // Long enough for BOTH the orphan and the fresh card's own dwell to have been
    // due, had the orphan survived.
    jest.advanceTimersByTime(REMOVED_DURATION_MS);
    const s = useMomentStore.getState();
    expect(s.payload?.eventId).toBe('e2');
    expect(s.visible).toBe(true);            // <- was false before armHide
  });

  it('a new card cancels the previous card’s pending hide, not the other way round', async () => {
    // The property armHide's identity guard exists to preserve: exactly one hide
    // timer is ever live, and it belongs to the card currently on screen. The
    // orphan case above is what happens when that stops being true, so this is
    // the invariant rather than the symptom.
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'n1' }), { durationMs: 1000 });
    jest.advanceTimersByTime(999);
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'n2' }), { durationMs: 5000 });
    jest.advanceTimersByTime(1);             // the FIRST card's timer would have been due
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(4998);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('a reschedule during the await still cannot shorten a safety dwell', async () => {
    // The orphan bypassed rescheduleHide's MEDICATION_FLAGGED_DURATION_MS floor,
    // so the card it killed could be one carrying an unread double-dose note.
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm1' }));
    useMomentStore.getState().patchDoubleDose(
      'm1', { conflict: true, gapMinutes: 30 } as never, 'given',
    );
    useMomentStore.getState().rescheduleHide(1500);
    jest.advanceTimersByTime(MEDICATION_FLAGGED_DURATION_MS - 1);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  // ── The undo target ───────────────────────────────────────────────────────
  it('REFUSES to delete a payload that replaced the card the owner tapped', async () => {
    // `present()` swaps the payload in place, so a second log completing between
    // the paint and the touch-up would otherwise delete the row that replaced it —
    // an irreversible action against a record the owner never saw.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'old' }));
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'new' }));
    expect(await useMomentStore.getState().undo('old')).toBe('ignored');
    expect(reverse).not.toHaveBeenCalled();
  });

  // ── The trial heads-up ledger ─────────────────────────────────────────────
  it('gives a food its one-per-trial heads-up back when the feeding is undone', async () => {
    // The amber panel is what PROMPTS the Undo, so a spent budget here is the
    // expected interaction, not an edge — and it would silence the real feeding
    // weeks later.
    useMomentStore.getState().showMeal(mealPayload({
      eventId: 'e1',
      trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f9' } as never,
    }));
    await useMomentStore.getState().undo('e1');
    expect(forget).toHaveBeenCalledWith('t1', 'f9');
  });

  it('does not touch the ledger for an unflagged meal, or for other card kinds', async () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e2' }));
    await useMomentStore.getState().undo('e2');
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'n5' }));
    await useMomentStore.getState().undo('n5');
    expect(forget).not.toHaveBeenCalled();
  });

  it('still removes the event when the ledger un-spend fails', async () => {
    // Best-effort in the same direction as the write it reverses: the food stays
    // spoken-for, which is quiet rather than alarming — but a bookkeeping failure
    // must never surface as a failed reversal.
    forget.mockRejectedValueOnce(new Error('storage full'));
    useMomentStore.getState().showMeal(mealPayload({
      eventId: 'e3',
      trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f9' } as never,
    }));
    expect(await useMomentStore.getState().undo('e3')).toBe('removed');
  });

  it('clears the in-flight latch when a new card presents', async () => {
    // A leaked latch would make Undo dead for the rest of the session.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'a' }));
    const release = stallReverse();
    const first = useMomentStore.getState().undo('a');
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'b' }));
    release();
    await first;
    reverse.mockImplementation(async () => {});
    expect(await useMomentStore.getState().undo('b')).toBe('removed');
  });
});

// ── CUL-614 · §5 "Dwell" ─────────────────────────────────────────────────────
// The auto-dismiss stops while the owner is touching the card, and any interaction
// resets it. The bug this closes is concrete: a dose card carries nine chips inside a
// 5s window, and each chip tap re-armed only CHIP_CONFIRM_HOLD_MS (1500ms) — so an
// owner who tapped an adherence chip and then paused to read the four vehicle labels
// watched the card leave under their finger. What that COSTS is the point: an
// unanswered adherence row lands `unconfirmed` by B-156 G1's fail-safe, which is
// correct behaviour over a card the owner never saw and simply wrong over one they
// were actively answering.
describe('the dwell pause (CUL-614 §5)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null });
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  it('holds the card open past its dwell while a finger is down', () => {
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload());
    jest.advanceTimersByTime(1000);
    s.pauseDwell();
    // Well past the 5s dwell (and short of the 20s pause ceiling, which has its own
    // test below) — with the timer paused, none of it counts.
    jest.advanceTimersByTime(15_000);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('gives a FULL window back on release, not the scraps of the interrupted one', () => {
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload());
    jest.advanceTimersByTime(4900); // 100ms left of the 5s dwell
    s.pauseDwell();
    s.resumeDwell();
    jest.advanceTimersByTime(4999);
    expect(useMomentStore.getState().visible).toBe(true); // the reset, not the 100ms
    jest.advanceTimersByTime(2);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it("a chip's confirm hold cannot restart the clock mid-gesture", () => {
    // THE ORDERING BUG THE BANKING EXISTS FOR. Touch events and press events interleave
    // as touchStart → onPress → touchEnd, so a chip handler's rescheduleHide(1500) fires
    // WHILE the finger is still down. Arming there would re-create the exact 1.5s window
    // the pause is meant to suspend — the card leaving under the owner's hand.
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload());
    s.pauseDwell();
    s.rescheduleHide(1500);
    jest.advanceTimersByTime(15_000);          // paused: the hold never armed
    expect(useMomentStore.getState().visible).toBe(true);
    s.resumeDwell();
    jest.advanceTimersByTime(4999);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('never shortens a double-dose conflict window (the safety floor still wins)', () => {
    // patchDoubleDose arms MEDICATION_FLAGGED_DURATION_MS so ~18 words of safety prose
    // can be read. A pause/resume must not quietly trade that down to the 5s reset —
    // resumeDwell takes the MAX, and rescheduleHide re-applies the floor on top.
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload({ adherence: 'given' }));
    s.patchDoubleDose('m1', { conflict: true, otherEventId: 'm0', gapMinutes: 30 }, 'given');
    s.pauseDwell();
    s.resumeDwell();
    jest.advanceTimersByTime(MEDICATION_FLAGGED_DURATION_MS - 1);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(2);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('force-resumes if the touch-end never arrives, so a card cannot be stranded', () => {
    // A DateTimePicker Modal mounting over the card mid-gesture can swallow the end of
    // the touch. The pause is a convenience; the dismissal is the contract, so a lost
    // release degrades to a card that lingers, never one that never leaves.
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload());
    s.pauseDwell();
    jest.advanceTimersByTime(20_000);   // the ceiling fires and resumes
    jest.advanceTimersByTime(5001);     // the restored window then elapses
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('does not revive a card that is already dismissing', () => {
    // `visible` goes false while the payload lingers for the fade-out. A stray touch
    // landing in that gap must not pull the card back onto the screen.
    const s = useMomentStore.getState();
    s.showMeal(mealPayload());
    jest.advanceTimersByTime(5001);
    expect(useMomentStore.getState().visible).toBe(false);
    s.pauseDwell();
    s.resumeDwell();
    jest.advanceTimersByTime(10_000);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('a new card is never stranded by a pause left over from the last one', () => {
    // The leak this guards: hide()/present() clear the paused flag. Without that, a
    // finger still down on a dismissed card would leave `dwellPaused` true, and the
    // NEXT card would arm no hide timer at all and sit on Home forever.
    const s = useMomentStore.getState();
    s.showMeal(mealPayload({ eventId: 'first' }));
    s.pauseDwell();
    s.showMedication(medicationPayload({ eventId: 'second' }));
    jest.advanceTimersByTime(5001);
    expect(useMomentStore.getState().visible).toBe(false);
  });
});

// The seam neither CUL-612 nor CUL-614 could test on its own: Undo is a TAP, so the
// dwell pause fires on its touch-start, and the removal line then unmounts the handler
// that would have resumed it. Undo arms the removal dwell directly rather than through
// rescheduleHide, so the pause would otherwise outlive the card that set it.
describe('undo × the dwell pause (the CUL-612 / CUL-614 seam)', () => {
  const reverse = reverseLoggedEvent as jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    reverse.mockClear();
    reverse.mockImplementation(async () => {});
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false });
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  it('the removal line still dismisses on its own dwell, even undone mid-touch', async () => {
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload());
    s.pauseDwell();                       // the finger that is about to tap Undo
    await s.undo('m1');
    jest.advanceTimersByTime(REMOVED_DURATION_MS + 1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('leaves no pause behind to strand or resurrect a later card', () => {
    // The failure this pins is quiet: a `dwellPaused` that outlives its card leaves a
    // ~20s watchdog armed against nothing, and the NEXT card inherits a store that
    // believes a finger is down. Arming a hide clears it, so a fresh card behaves.
    const s = useMomentStore.getState();
    s.showMedication(medicationPayload({ eventId: 'first' }));
    s.pauseDwell();
    s.rescheduleHide(1500);               // banked, not armed — the pause holds
    s.showMeal(mealPayload({ eventId: 'second' }));
    jest.advanceTimersByTime(5001);
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(60_000);     // no stale watchdog re-arms anything
    expect(useMomentStore.getState().visible).toBe(false);
  });
});

// ── The FAB's corner (CUL-1635) ─────────────────────────────────────────────────────
//
// Opening the FAB clears a corner card first, so the fan never opens under its Undo.
// What only the store can answer: which cards may go, that a card that may not is HELD
// (and the FAB then stays shut), and that clearing one never cancels the next card's
// pending reveal.
describe('dismissCornerCard (CUL-1635)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false });
    (reverseLoggedEvent as jest.Mock).mockImplementation(async () => {});
  });
  afterEach(() => {
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  it('dismisses a plain meal, dose or named card, and reports clear when there is none', () => {
    expect(useMomentStore.getState().dismissCornerCard()).toBe('clear');
    for (const show of [
      () => useMomentStore.getState().showMeal(mealPayload()),
      () => useMomentStore.getState().showMedication(medicationPayload()),
      () => useMomentStore.getState().showNamed(namedPayload()),
    ]) {
      show();
      expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
      expect(useMomentStore.getState().visible).toBe(false);
    }
  });

  it('holds a dose card carrying a double-dose conflict, and a meal card carrying a trial heads-up', () => {
    useMomentStore.getState().showMedication(medicationPayload({
      doubleDose: { conflict: true, otherEventId: 'm0', gapMinutes: 95 },
    }));
    expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
    expect(useMomentStore.getState().visible).toBe(true);

    useMomentStore.getState().showMeal(mealPayload({
      trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f9' } as never,
    }));
    expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('a dose card whose double-dose answer was no conflict is dismissed like any other', () => {
    useMomentStore.getState().showMedication(medicationPayload({
      doubleDose: { conflict: false, otherEventId: null, gapMinutes: null },
    }));
    expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
  });

  it('never cancels the next card\'s pending reveal', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'a' }));
    // A second log on the picker path: its card reveals ~450ms later.
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'b' }), { delayMs: 450 });
    expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
    expect(useMomentStore.getState().visible).toBe(false);

    jest.advanceTimersByTime(450);
    const s = useMomentStore.getState();
    expect(s.visible).toBe(true);
    expect(s.payload?.eventId).toBe('b');
  });

  it('holds a card while its Undo is mid-write, so a failure still has a card to speak on', async () => {
    let finish: () => void = () => {};
    (reverseLoggedEvent as jest.Mock).mockImplementationOnce(
      () => new Promise<void>((r) => { finish = r; }),
    );
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'u1' }));
    const pending = useMomentStore.getState().undo('u1');
    expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
    finish();
    await pending;
    // Once the removal line is up the card has said its piece, and it may go.
    expect(useMomentStore.getState().removed).toBe(true);
    expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
  });

  it('leaves the look\'s beat alone: it draws no card in the corner', () => {
    useMomentStore.getState().showLook({
      eventId: 'l1', petId: 'p1', occurredAt: '2026-06-07T14:00:00.000Z',
      outcome: 'nothing_unusual', words: [],
    } as never);
    expect(useMomentStore.getState().dismissCornerCard()).toBe('clear');
    expect(useMomentStore.getState().visible).toBe(true);
  });
});

// ── CUL-1691 PR 2 (spec §2.1, §2.3, §2.5) ─────────────────────────────────────────
describe('completionTone — the one tone predicate', () => {
  const { completionTone } = jest.requireActual<typeof import('./momentStore')>('./momentStore');
  const FLOOR = {
    eventId: 'v1', vomitAt: '2026-10-08T08:00:00.000Z', tier: 'call_today', self: false, device: true, petId: 'p1',
    raised: [{ eventId: 'v1', tier: 'call_today' }],
  } as unknown as NonNullable<MealPayload['floorLine']>;

  it('a meal celebrates unless its intake was declined; unrated celebrates', () => {
    expect(completionTone({ kind: 'meal', ...mealPayload({ intakeRating: null }) })).toBe('celebrate');
    expect(completionTone({ kind: 'meal', ...mealPayload({ intakeRating: 'all' }) })).toBe('celebrate');
    expect(completionTone({ kind: 'meal', ...mealPayload({ intakeRating: 'refused' }) })).toBe('calm');
    expect(completionTone({ kind: 'meal', ...mealPayload({ intakeRating: 'picked' }) })).toBe('calm');
  });

  // D5 — a trial heads-up never changes the tone (mutation: make the predicate read
  // `trialFlag` and this reds).
  it('a trial heads-up never changes a meal’s tone (D5)', () => {
    const flag = { kind: 'off_trial_list', trialId: 't', foodId: 'f', trialStartedAt: '2026-06-01', trialTargetDurationDays: 56 };
    expect(completionTone({ kind: 'meal', ...mealPayload({ trialFlag: flag as never }) })).toBe('celebrate');
    expect(completionTone({ kind: 'meal', ...mealPayload({ intakeRating: 'refused', trialFlag: flag as never }) })).toBe('calm');
  });

  it('any card carrying a vet-call line is calm', () => {
    expect(completionTone({ kind: 'meal', ...mealPayload({ floorLine: FLOOR }) })).toBe('calm');
    expect(completionTone({ kind: 'named', ...namedPayload({ tone: 'celebrate', floorLine: FLOOR }) })).toBe('calm');
    expect(completionTone({ kind: 'named', ...namedPayload({ tone: 'celebrate' }) })).toBe('celebrate');
  });
});

describe('undoing — inert from the Undo tap (§2.3)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false, undoing: null });
  });
  afterEach(() => jest.useRealTimers());

  it('is set in the same synchronous block as the latch, before the reversal resolves', async () => {
    let resolve: () => void = () => {};
    (reverseLoggedEvent as jest.Mock).mockImplementationOnce(() => new Promise<void>((r) => { resolve = r; }));
    useMomentStore.getState().showMeal(mealPayload());
    const p = useMomentStore.getState().undo('e1');
    expect(useMomentStore.getState().undoing).toBe('e1');
    expect(useMomentStore.getState().removed).toBe(false);
    resolve();
    await p;
    expect(useMomentStore.getState().removed).toBe(true);
  });

  it('a failed reversal clears it, leaving the card live', async () => {
    (reverseLoggedEvent as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    useMomentStore.getState().showMeal(mealPayload());
    expect(await useMomentStore.getState().undo('e1')).toBe('failed');
    expect(useMomentStore.getState().undoing).toBeNull();
    err.mockRestore();
  });

  it('the next card clears it', async () => {
    useMomentStore.getState().showMeal(mealPayload());
    await useMomentStore.getState().undo('e1');
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e2' }));
    expect(useMomentStore.getState().undoing).toBeNull();
  });
});

describe('armRemovedDwell — "Removed" holds 2.4s from the frame it lands (§2.5)', () => {
  const FLOOR = {
    eventId: 'v1', vomitAt: '2026-10-08T08:00:00.000Z', tier: 'call_today', self: false, device: true, petId: 'p1',
    raised: [{ eventId: 'v1', tier: 'call_today' }],
  } as unknown as NonNullable<MealPayload['floorLine']>;

  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false, undoing: null });
  });
  afterEach(() => jest.useRealTimers());

  it('is refused on a card that was not undone', () => {
    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().armRemovedDwell('e1');
    // The meal's own 5s dwell stands: a 2.4s re-arm would have ended it early.
    jest.advanceTimersByTime(REMOVED_DURATION_MS + 100);
    expect(useMomentStore.getState().visible).toBe(true);
  });

  it('is refused after a second log replaced the undone card', async () => {
    useMomentStore.getState().showMeal(mealPayload());
    await useMomentStore.getState().undo('e1');
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'e2' }));
    useMomentStore.getState().armRemovedDwell('e1');
    jest.advanceTimersByTime(REMOVED_DURATION_MS + 100);
    expect(useMomentStore.getState().visible).toBe(true);
    expect(useMomentStore.getState().payload?.eventId).toBe('e2');
  });

  // Mutation-proven: delete the `removed` check in armRemovedDwell and the first test
  // above reds; route it through `rescheduleHide` and the two below hold 8s / 7s.
  it('an undone card carrying a vet-call line holds "Removed" 2.4s from the landing, not 8s', async () => {
    useMomentStore.getState().showMeal(mealPayload({ floorLine: FLOOR }));
    await useMomentStore.getState().undo('e1');
    jest.advanceTimersByTime(400); // the collapse, then "Removed" lands
    useMomentStore.getState().armRemovedDwell('e1');
    jest.advanceTimersByTime(REMOVED_DURATION_MS - 1);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('an undone dose carrying a double-dose conflict holds "Removed" 2.4s from the landing, not 7s', async () => {
    useMomentStore.getState().showMedication(
      medicationPayload({ doubleDose: { conflict: true, otherEventId: 'm0', gapMinutes: 95 } as never }),
    );
    const id = useMomentStore.getState().payload!.eventId;
    await useMomentStore.getState().undo(id);
    jest.advanceTimersByTime(400);
    useMomentStore.getState().armRemovedDwell(id);
    jest.advanceTimersByTime(REMOVED_DURATION_MS - 1);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  // The haptics guard's stated blind spot (`guards/haptics.test.ts`): this store imports
  // `lib/haptics` by design, so a vet-call line arriving through `patchFloorLine` is
  // beyond the scan. Pinned here instead: the arrival of the line is silent.
  it('a vet-call line patched onto a card plays no haptic verb', () => {
    useMomentStore.getState().showMeal(mealPayload());
    jest.clearAllMocks();
    expect(useMomentStore.getState().patchFloorLine('e1', FLOOR)).toBe(true);
    expect(commitRoutine).not.toHaveBeenCalled();
    expect(commitSymptom).not.toHaveBeenCalled();
    expect(selectChip).not.toHaveBeenCalled();
    expect(destructiveConfirm).not.toHaveBeenCalled();
  });
});

describe('PR 3 (CUL-1691): the dose tone, the settled flag, the dim', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  function med(): MedicationPayload {
    const p = useMomentStore.getState().payload;
    if (p?.kind !== 'medication') throw new Error('expected medication payload');
    return p;
  }

  it('completionTone reads doseCelebrates for a dose', () => {
    useMomentStore.getState().showMedication(medicationPayload());
    expect(completionTone(med())).toBe('celebrate');
    useMomentStore.getState().showMedication(medicationPayload({ adherence: 'refused' }));
    expect(completionTone(med())).toBe('calm');
    useMomentStore.getState().showMedication(medicationPayload({ pairedFoodName: 'Kibble', vehicleIntake: null }));
    expect(completionTone(med())).toBe('calm');
    useMomentStore.getState().showMedication(
      medicationPayload({ doubleDose: { conflict: true, otherEventId: 'm0', gapMinutes: 30 } }),
    );
    expect(completionTone(med())).toBe('calm');
  });

  it('markDoubleDoseSettled lands on the showing dose only', () => {
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm1' }));
    useMomentStore.getState().markDoubleDoseSettled('m-other');
    expect(med().doubleDoseSettled).toBeUndefined();
    useMomentStore.getState().markDoubleDoseSettled('m1');
    expect(med().doubleDoseSettled).toBe(true);
  });

  it('markDoubleDoseSettled is refused on a hidden or undone card', async () => {
    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm1' }));
    useMomentStore.getState().hide();
    useMomentStore.getState().markDoubleDoseSettled('m1');
    expect(med().doubleDoseSettled).toBeUndefined();

    useMomentStore.getState().showMedication(medicationPayload({ eventId: 'm2' }));
    await useMomentStore.getState().undo('m2');
    expect(useMomentStore.getState().removed).toBe(true);
    useMomentStore.getState().markDoubleDoseSettled('m2');
    expect(med().doubleDoseSettled).toBeUndefined();
  });

  it('isNamedDimUp holds for a visible named card, through Removed, and drops on hide', async () => {
    expect(isNamedDimUp(useMomentStore.getState())).toBe(false);
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'n1' }));
    expect(isNamedDimUp(useMomentStore.getState())).toBe(true);
    await useMomentStore.getState().undo('n1');
    expect(isNamedDimUp(useMomentStore.getState())).toBe(true);
    useMomentStore.getState().hide();
    expect(isNamedDimUp(useMomentStore.getState())).toBe(false);
    useMomentStore.getState().showMeal(mealPayload());
    expect(isNamedDimUp(useMomentStore.getState())).toBe(false);
  });
});

// CUL-3161 — Home's Today card holds a logged event out of the day from the moment its card
// is ASKED for, so the picker path's late reveal never shows the row first and then hides it.
describe('incoming: a card asked for and not yet revealed', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false });
  });
  afterEach(() => jest.useRealTimers());

  it('names the payload from the call until its reveal, then clears', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'late' }), { delayMs: 450 });
    expect(useMomentStore.getState().incoming?.eventId).toBe('late');
    expect(useMomentStore.getState().visible).toBe(false);
    jest.advanceTimersByTime(450);
    expect(useMomentStore.getState().incoming).toBeNull();
    expect(useMomentStore.getState().payload?.eventId).toBe('late');
  });

  it('an immediate card is never incoming', () => {
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'now' }));
    expect(useMomentStore.getState().incoming).toBeNull();
  });

  it('hide() cancels the pending reveal and clears it', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'late' }), { delayMs: 450 });
    useMomentStore.getState().hide();
    expect(useMomentStore.getState().incoming).toBeNull();
    jest.advanceTimersByTime(450);
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('a superseding call replaces it; an immediate one clears it', () => {
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'a' }), { delayMs: 450 });
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'b' }), { delayMs: 450 });
    expect(useMomentStore.getState().incoming?.eventId).toBe('b');
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'c' }));
    expect(useMomentStore.getState().incoming).toBeNull();
  });
});

// CUL-3274 — the completion cards' Undo gets the toast's assistive dwell. With VoiceOver,
// TalkBack or Switch Access on (the flag the root Snackbar sets, CUL-3215) the meal, medication
// and named cards stay up at least SNACKBAR_ASSISTIVE_DWELL_MS; with none on, every dwell is
// exactly today's. Both arms per card, at reveal and under a chip's confirm hold.
describe('the assistive floor on the completion cards (CUL-3274)', () => {
  const cards = [
    ['meal', () => useMomentStore.getState().showMeal(mealPayload()), 5000],
    ['flagged meal', () => useMomentStore.getState().showMeal(mealPayload({
      trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f1' } as MealPayload['trialFlag'],
    })), 7000],
    ['medication', () => useMomentStore.getState().showMedication(medicationPayload()), 5000],
    ['named', () => useMomentStore.getState().showNamed(namedPayload()), 5000],
  ] as const;

  beforeEach(() => {
    jest.useFakeTimers();
    setSnackbarAssistive(false);
    useMomentStore.getState().hide();
    useMomentStore.setState({ payload: null, removed: false });
  });
  afterEach(() => {
    setSnackbarAssistive(false);
    useMomentStore.getState().hide();
    jest.useRealTimers();
  });

  function expectHidesAt(ms: number) {
    jest.advanceTimersByTime(ms - 1);
    expect(useMomentStore.getState().visible).toBe(true);
    jest.advanceTimersByTime(1);
    expect(useMomentStore.getState().visible).toBe(false);
  }

  it('the floor is the toast\'s 30 s', () => {
    expect(SNACKBAR_ASSISTIVE_DWELL_MS).toBe(30_000);
  });

  describe.each(cards)('%s card', (_name, show, todayMs) => {
    it('assistive off: the dwell is exactly today\'s', () => {
      show();
      expectHidesAt(todayMs);
    });

    it('assistive on: it stays up the full assistive dwell', () => {
      setSnackbarAssistive(true);
      show();
      expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);
    });

    it('assistive off: a chip\'s 1.5 s confirm hold re-arms exactly as today', () => {
      show();
      jest.advanceTimersByTime(1000);
      useMomentStore.getState().rescheduleHide(1500);
      expectHidesAt(1500);
    });

    it('assistive on: a chip\'s confirm hold never cuts the window below the floor', () => {
      setSnackbarAssistive(true);
      show();
      jest.advanceTimersByTime(1000);
      useMomentStore.getState().rescheduleHide(1500);
      expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);
    });

    it('assistive on: a touch on the card hands back the floor on release', () => {
      setSnackbarAssistive(true);
      show();
      jest.advanceTimersByTime(29_000);
      useMomentStore.getState().pauseDwell();
      useMomentStore.getState().resumeDwell();
      expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);
    });
  });

  it('a deferred reveal reads the flag when the card appears', () => {
    useMomentStore.getState().showMeal(mealPayload(), { delayMs: 450 });
    setSnackbarAssistive(true);
    jest.advanceTimersByTime(450);
    expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);
  });

  it('assistive on: the look and the sheet beat keep their own dwells', () => {
    setSnackbarAssistive(true);
    useMomentStore.getState().showSheetBeat(sheetBeatPayload());
    expectHidesAt(SHEET_BEAT_DWELL_MS);
    useMomentStore.getState().showLook({ eventId: 'l1', petId: 'p1', occurredAt: '2026-06-07T14:00:00.000Z' } as never);
    expectHidesAt(5000);
  });

  it('assistive on: replace re-arms from the new card, hide and the corner dismissal still dismiss', () => {
    setSnackbarAssistive(true);
    useMomentStore.getState().showMeal(mealPayload({ eventId: 'a' }));
    jest.advanceTimersByTime(20_000);
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'b' }));
    expect(useMomentStore.getState().payload?.eventId).toBe('b');
    expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);

    useMomentStore.getState().showMeal(mealPayload());
    useMomentStore.getState().hide();
    expect(useMomentStore.getState().visible).toBe(false);

    useMomentStore.getState().showMeal(mealPayload());
    expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
    expect(useMomentStore.getState().visible).toBe(false);
  });

  it('assistive on: "Removed" keeps its 2.4 s, and a touch on it gets today\'s reset, not the floor', async () => {
    setSnackbarAssistive(true);
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'ev-r' }));
    await useMomentStore.getState().undo('ev-r');
    expect(useMomentStore.getState().removed).toBe(true);
    expectHidesAt(REMOVED_DURATION_MS);

    useMomentStore.getState().showNamed(namedPayload({ eventId: 'ev-s' }));
    await useMomentStore.getState().undo('ev-s');
    useMomentStore.getState().pauseDwell();
    useMomentStore.getState().resumeDwell();
    expectHidesAt(5000);
  });

  // The pm-feature-review pass on this row: a card holding the FAB's corner for its safety
  // note must not hold it for the whole assistive window, or the next symptom log waits 30 s
  // on a + that silently refuses. The hold stays today's length; only the card stays longer.
  describe('the FAB hold keeps today\'s length under the floor', () => {
    const FLOOR_LINE = {
      eventId: 'n1', vomitAt: '2026-10-08T08:00:00.000Z', tier: 'call_today', self: false, device: true, petId: 'p1',
      raised: [{ eventId: 'n1', tier: 'call_today' }],
    } as unknown as NonNullable<NamedPayload['floorLine']>;
    const held = [
      ['trial-flagged meal', () => useMomentStore.getState().showMeal(mealPayload({
        trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f1' } as MealPayload['trialFlag'],
      })), 7000],
      ['named card with a call line', () => useMomentStore.getState().showNamed(namedPayload({ floorLine: FLOOR_LINE })), 8000],
      ['dose card with a double-dose conflict', () => {
        useMomentStore.getState().showMedication(medicationPayload());
        useMomentStore.getState().patchDoubleDose('m1', { conflict: true, otherEventId: 'm0', gapMinutes: 95 }, 'given');
      }, MEDICATION_FLAGGED_DURATION_MS],
    ] as const;

    it.each(held)('assistive off: a %s holds until it leaves, as today', (_n, show, holdMs) => {
      show();
      jest.advanceTimersByTime(holdMs - 1);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      jest.advanceTimersByTime(1);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('clear');
    });

    it.each(held)('assistive on: a %s holds for today\'s length, then the + dismisses it', (_n, show, holdMs) => {
      setSnackbarAssistive(true);
      show();
      jest.advanceTimersByTime(holdMs - 1);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      jest.advanceTimersByTime(1);
      expect(useMomentStore.getState().visible).toBe(true);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
      expect(useMomentStore.getState().visible).toBe(false);
    });

    it('assistive on: a conflict landing after today\'s 5 s holds 7 s from the patch, and the card keeps its floor', () => {
      setSnackbarAssistive(true);
      useMomentStore.getState().showMedication(medicationPayload());
      jest.advanceTimersByTime(6000);
      expect(useMomentStore.getState().patchDoubleDose(
        'm1', { conflict: true, otherEventId: 'm0', gapMinutes: 95 }, 'given',
      )).toBe(true);
      jest.advanceTimersByTime(MEDICATION_FLAGGED_DURATION_MS - 1);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      jest.advanceTimersByTime(1);
      expect(useMomentStore.getState().visible).toBe(true);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
    });

    it('assistive on: the patch re-arms the card\'s full floor from the patch', () => {
      setSnackbarAssistive(true);
      useMomentStore.getState().showMedication(medicationPayload());
      jest.advanceTimersByTime(6000);
      useMomentStore.getState().patchDoubleDose('m1', { conflict: true, otherEventId: 'm0', gapMinutes: 95 }, 'given');
      expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);
    });

    it('assistive off: a hide that fires late (a stalled JS thread) still holds the note, as today', () => {
      useMomentStore.getState().showMeal(mealPayload({
        trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f1' } as MealPayload['trialFlag'],
      }));
      // The clock moves past the deadline without the timer running.
      const at = Date.now();
      const spy = jest.spyOn(Date, 'now').mockReturnValue(at + 60_000);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      spy.mockRestore();
    });

    it('assistive on: a touch hands the hold back today\'s reset, not the floor', () => {
      setSnackbarAssistive(true);
      useMomentStore.getState().showMeal(mealPayload({
        trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f1' } as MealPayload['trialFlag'],
      }));
      jest.advanceTimersByTime(3000);
      useMomentStore.getState().pauseDwell();
      jest.advanceTimersByTime(10_000);
      // Paused (a finger or an alert on the card): it holds, as today.
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      useMomentStore.getState().resumeDwell();
      // Today: the 4 s left at the touch, raised to the 5 s reset from the release.
      jest.advanceTimersByTime(4999);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      jest.advanceTimersByTime(1);
      expect(useMomentStore.getState().visible).toBe(true);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
    });

    it('assistive on: a chip hold under the touch does not stretch the hold past today\'s', () => {
      setSnackbarAssistive(true);
      useMomentStore.getState().showMeal(mealPayload({
        trialFlag: { kind: 'off_trial_list', trialId: 't1', foodId: 'f1' } as MealPayload['trialFlag'],
      }));
      jest.advanceTimersByTime(1000);
      useMomentStore.getState().pauseDwell();
      useMomentStore.getState().rescheduleHide(1500);
      useMomentStore.getState().resumeDwell();
      // Today: max(6 s left, 1.5 s hold, 5 s reset) = 6 s from the release.
      jest.advanceTimersByTime(5999);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('held');
      jest.advanceTimersByTime(1);
      expect(useMomentStore.getState().dismissCornerCard()).toBe('dismissed');
    });
  });

  it('assistive on: a failed Undo hands back the full assistive window', async () => {
    (reverseLoggedEvent as jest.Mock).mockImplementationOnce(async () => { throw new Error('offline'); });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    setSnackbarAssistive(true);
    useMomentStore.getState().showNamed(namedPayload({ eventId: 'ev-f' }));
    jest.advanceTimersByTime(25_000);
    expect(await useMomentStore.getState().undo('ev-f')).toBe('failed');
    expectHidesAt(SNACKBAR_ASSISTIVE_DWELL_MS);
    (console.error as jest.Mock).mockRestore();
  });
});
