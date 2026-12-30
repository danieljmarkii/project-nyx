// B-417 PR 5 — the acceptance suite for the ONE off-diet predicate.
//
// §12's QA finding on v0.9's criteria was that "not one of the seven named a
// harness or an oracle", so every criterion below is a literal assertion against
// `lib/dietTrial.ts`'s returned model — the oracle the spec asks for. Each `it`
// title names the §12 PR-5 criterion or the §5 rule it enforces.
//
// The fixture world is deliberately concrete: Rex, a dog, on a 56-day duck
// elimination trial started 1 July 2026, with a wet and a dry of the same diet
// (the multi-food case that broke B-351 slice 4) and one vet-permitted treat.
import {
  CHALLENGE_WINDOW_DAYS,
  arrangementsCoverRange,
  COVERAGE_FLOOR,
  MIN_INTERPRETABLE_DAYS,
  buildTrialContext,
  classifyDose,
  doseRouteOf,
  classifyFeeding,
  computeTrialFacts,
  contaminationNote,
  feedingWasFinished,
  explainVerdict,
  interpretabilityStatement,
  offDietBreakOnRecord,
  refusalDocumentedOn,
  isWithinChallengeWindow,
  mayClaimAllMatched,
  mayStateRecordClean,
  oralRouteCopy,
  contaminationFindings,
  sanctionedProteinsOn,
  trialContamination,
  uncharacterizedTrialDietFoods,
  trialViabilityHeadline,
  trialViabilityNote,
  type AllowedFood,
  type TrialFeeding,
  type TrialSpec,
} from './dietTrial';
import { localDayIndexOf } from './utils';
import { REFUSAL_MIN_RATED, REFUSAL_MIN_SPAN_MS, REFUSAL_WINDOW_DAYS, UNHYDRATED_SET_FLOOR } from './dietTrial';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const TRIAL: TrialSpec = {
  id: 'trial-1',
  startedAt: '2026-07-01',
  targetDurationDays: 56,
  species: 'dog',
};

/** Local noon on a given local day — never midnight, so a test never depends on
 *  the runner's zone straddling a boundary. */
function at(day: string, hour = 12): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, hour, 0, 0).toISOString();
}

function food(over: Partial<AllowedFood> & Pick<AllowedFood, 'foodItemId'>): AllowedFood {
  return {
    foodKey: null,
    label: 'Food',
    role: 'primary_diet',
    allowedFrom: '2026-07-01',
    allowedUntil: null,
    primaryProtein: null,
    proteins: [],
    ...over,
  };
}

const DRY_DUCK = food({
  foodItemId: 'dry-duck',
  foodKey: 'royal caninduck dry',
  label: 'Royal Canin Duck Dry',
  primaryProtein: 'duck',
  proteins: ['duck'],
});

const WET_DUCK = food({
  foodItemId: 'wet-duck',
  foodKey: 'royal caninduck wet',
  label: 'Royal Canin Duck Wet',
  primaryProtein: 'duck',
  proteins: ['duck'],
});

/** The vet-approved extra. Its own primary is rabbit; it also lists chicken fat
 *  — D-A's worked example. */
const RABBIT_JERKY = food({
  foodItemId: 'rabbit-jerky',
  foodKey: 'barkworthiesrabbit jerky',
  label: 'Barkworthies Rabbit Jerky',
  role: 'permitted_treat',
  primaryProtein: 'rabbit',
  proteins: ['rabbit', 'chicken'],
});

const ALLOWED = [DRY_DUCK, WET_DUCK, RABBIT_JERKY];

function feeding(over: Partial<TrialFeeding> & Pick<TrialFeeding, 'eventId'>): TrialFeeding {
  return {
    occurredAt: at('2026-07-10'),
    foodItemId: null,
    foodKey: null,
    label: null,
    foodType: 'meal',
    proteins: [],
    ...over,
  };
}

const ctx = () => buildTrialContext(TRIAL, ALLOWED);

// ── Rung 1 — the allowed set is the only permit path ─────────────────────────

describe('§5.3 rung 1 — the explicit allowed set', () => {
  // §12: "a permitted treat classifies `permitted` on EVERY feeding (the
  // alarm-fatigue test)". C2's reasoning applies to any food fed daily, not only
  // the trial diet: a per-feeding verdict on a food the owner was TOLD to give
  // fires 100+ times and trains them to ignore the flag that matters on day 22.
  it('a permitted treat classifies permitted on every one of 168 feedings', () => {
    const verdicts = new Set<string>();
    for (let day = 1; day <= 56; day += 1) {
      for (let n = 0; n < 3; n += 1) {
        const c = classifyFeeding(
          ctx(),
          feeding({
            eventId: `t-${day}-${n}`,
            occurredAt: at(`2026-07-${String(day).padStart(2, '0')}`.replace('07-57', '08-26'), 8 + n),
            foodItemId: RABBIT_JERKY.foodItemId,
            foodKey: RABBIT_JERKY.foodKey,
            foodType: 'treat',
            proteins: ['rabbit', 'chicken'],
          }),
        );
        verdicts.add(`${c.verdict}:${c.rung}`);
      }
    }
    expect([...verdicts]).toEqual(['permitted:allowed_set']);
  });

  // §5.4 — identity is the case-folded brand+product, NOT the UUID. Re-
  // photographing the bag mints a new row; matching on the id would flag every
  // remaining meal of the PRESCRIBED diet on a 100%-compliant owner.
  it('a re-captured duplicate of the trial food does not flag', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({
        eventId: 'm1',
        foodItemId: 'dry-duck-RECAPTURED',
        foodKey: DRY_DUCK.foodKey,
        proteins: ['duck'],
      }),
    );
    expect(c.verdict).toBe('permitted');
    expect(c.matchedBy).toBe('food_key');
  });

  // The un-hydrated-library case: the food row has not arrived, so the join
  // yields a null key while `meals.food_item_id` is still there. Without the id
  // arm this classifies the trial diet itself as an exposure.
  it('matches on the id when the food row has not hydrated (null key)', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({ eventId: 'm2', foodItemId: DRY_DUCK.foodItemId, foodKey: null, foodType: null }),
    );
    expect(c.verdict).toBe('permitted');
    expect(c.matchedBy).toBe('food_id');
  });

  // A blank brand+product key is the bare separator. Two blank-named rows must
  // not collide into a permit — that is the dangerous direction.
  it('an empty brand+product key never matches the allowed set', () => {
    const blankAllowed = [food({ foodItemId: 'blank', foodKey: '', proteins: ['duck'] })];
    const c = classifyFeeding(
      buildTrialContext(TRIAL, blankAllowed),
      feeding({ eventId: 'm3', foodItemId: 'other', foodKey: '' }),
    );
    expect(c.verdict).not.toBe('permitted');
  });

  // §3.2 — membership is DATED. Adding the contraband on day 13 must not
  // retroactively re-score twelve prior exposures as permitted.
  it('membership is dated — a food added on day 13 does not permit day 5', () => {
    const late = food({
      foodItemId: 'late',
      foodKey: 'brandlate',
      role: 'permitted_other',
      allowedFrom: '2026-07-13',
    });
    const c = buildTrialContext(TRIAL, [...ALLOWED, late]);
    const day5 = classifyFeeding(c, feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: 'late', foodKey: late.foodKey }));
    const day13 = classifyFeeding(c, feeding({ eventId: 'b', occurredAt: at('2026-07-13'), foodItemId: 'late', foodKey: late.foodKey }));
    expect(day5.verdict).toBe('off_diet_unrecognised');
    expect(day13.verdict).toBe('permitted');
  });

  it('a removed food stops being permitted after allowed_until', () => {
    const ended = { ...RABBIT_JERKY, allowedUntil: '2026-07-10' };
    const c = buildTrialContext(TRIAL, [DRY_DUCK, ended]);
    const inside = classifyFeeding(c, feeding({ eventId: 'a', occurredAt: at('2026-07-10'), foodItemId: ended.foodItemId, foodKey: ended.foodKey, proteins: ['rabbit', 'chicken'] }));
    const after = classifyFeeding(c, feeding({ eventId: 'b', occurredAt: at('2026-07-11'), foodItemId: ended.foodItemId, foodKey: ended.foodKey, proteins: ['rabbit', 'chicken'] }));
    expect(inside.verdict).toBe('permitted');
    expect(after.verdict).toBe('off_diet_protein');
  });
});

// ── Rung 2 — the derived protein arm ─────────────────────────────────────────

describe('§5.3 rung 2 — full-array protein comparison', () => {
  // §12: "a food whose array contains an unsanctioned protein flags at rung 2
  // EVEN WHEN `proteins[0]` IS SANCTIONED" — the duck formula that also lists
  // chicken by-product meal. This is the exact case migration 039 was written
  // for, and the reason the comparison is over arrays and not primaries.
  it('the duck-that-lists-chicken flags even though proteins[0] is duck', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({
        eventId: 'm',
        foodItemId: 'other-duck',
        foodKey: 'valuebrandduck formula',
        proteins: ['duck', 'chicken by-product meal'],
      }),
    );
    expect(c.verdict).toBe('off_diet_protein');
    expect(c.rung).toBe('derived_protein');
    expect(c.antigens).toEqual(['chicken']);
  });

  // §5.3: a hydrolyzed or novel-protein trial is precisely where a different
  // brand of the "same" protein is still an exposure — the food fails rung 1
  // regardless, and rung 2 supplies the ANTIGEN a dermatologist reads.
  it('a different-brand same-protein food flags on a novel-protein trial', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({
        eventId: 'm',
        foodItemId: 'other-brand',
        foodKey: 'aldiduck dinner',
        proteins: ['duck'],
      }),
    );
    // Rung 1 rejects it (not on the list); rung 2 has nothing to add, because
    // duck IS sanctioned — a dark rung 2 costs attribution, not detection.
    expect(c.verdict).toBe('off_diet_unrecognised');
    expect(c.offDiet).toBe(true);
  });

  // §12: "`sanctionedProteins` is NOT widened by a permitted extra." Otherwise
  // the allowed list becomes a self-granted loophole.
  it('a permitted extra does not widen the sanctioned set', () => {
    const sanctioned = sanctionedProteinsOn(ctx(), localDayIndexOf('2026-07-10') as number);
    expect([...sanctioned].sort()).toEqual(['duck']);
    // …and the proof it matters: a DIFFERENT chicken food still flags at rung 2
    // even though a permitted treat also lists chicken.
    const c = classifyFeeding(
      ctx(),
      feeding({ eventId: 'm', foodItemId: 'x', foodKey: 'bchicken chew', proteins: ['chicken'] }),
    );
    expect(c.antigens).toEqual(['chicken']);
  });

  it('an empty protein array is silence, never an all-clear — it falls to rung 3', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({ eventId: 'm', foodItemId: 'x', foodKey: 'bmystery', proteins: [] }),
    );
    expect(c.verdict).toBe('off_diet_unrecognised');
    expect(c.offDiet).toBe(true);
    expect(c.antigens).toEqual([]);
  });
});

// ── Rung 3 — the modal case ──────────────────────────────────────────────────

describe('§5.3 rung 3 — not recognised as trial food', () => {
  // §12: "a food with no protein data flags `off_diet_unrecognised` with HEDGED
  // copy." Rung 3 is the modal case on a real library, so it gets a designed
  // first-class treatment rather than a fallback.
  it('the reason names the rung and asserts nothing about the food', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({ eventId: 'm', foodItemId: 'x', foodKey: 'bbiscuit', proteins: [] }),
    );
    const reason = explainVerdict(c, 'Generic Biscuit');
    expect(reason?.title).toBe('Not recognised as trial food');
    // Hedged: it states what Culprit does NOT know, and makes no claim that the
    // food is a contaminant.
    expect(reason?.body).toMatch(/hasn’t read its ingredients/);
    expect(reason?.body).not.toMatch(/contaminant|broke|ruined|violat/i);
  });

  it('every off-diet verdict is tappable to a reason naming its rung', () => {
    const rungs = ['derived_protein', 'unrecognised', 'no_identity'] as const;
    for (const rung of rungs) {
      const c = { rung, antigens: ['chicken'], role: null } as never;
      expect(explainVerdict(c, 'A food')).not.toBeNull();
    }
  });
});

// ── D-B — the antigen rides a permitted feeding ──────────────────────────────

describe('§5.5 D-B — record the antigen, keep the verdict', () => {
  // §12: "a permitted food carrying an unsanctioned protein classifies
  // `permitted` AND emits an antigen exposure."
  it('the vet-approved rabbit jerky stays permitted and still records chicken', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({
        eventId: 'm',
        foodItemId: RABBIT_JERKY.foodItemId,
        foodKey: RABBIT_JERKY.foodKey,
        foodType: 'treat',
        proteins: ['rabbit', 'chicken'],
      }),
    );
    expect(c.verdict).toBe('permitted');
    expect(c.offDiet).toBe(false);
    expect(c.antigens).toEqual(['rabbit', 'chicken']);
  });

  // Without this the six-dental-chews-a-day case reads as a clean elimination to
  // both owner and vet — a STRONGER false negative than the mislabel it replaces.
  it('the tally separates antigen exposure from compliance', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: 6 }, (_, i) =>
        feeding({
          eventId: `c-${i}`,
          occurredAt: at('2026-07-10', 6 + i),
          foodItemId: RABBIT_JERKY.foodItemId,
          foodKey: RABBIT_JERKY.foodKey,
          foodType: 'treat',
          proteins: ['rabbit', 'chicken'],
        }),
      ),
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
    expect(facts.exposures.offDiet).toBe(0);
    const chicken = facts.exposures.antigenTally.find((a) => a.protein === 'chicken');
    expect(chicken).toEqual({ protein: 'chicken', feedings: 6, fromPermitted: 6 });
  });

  // C2 by construction: the trial diet's own proteins are IN the sanctioned set,
  // so a `primary_diet` feeding can never emit a per-feeding antigen verdict.
  it('the trial diet itself never emits a per-feeding antigen', () => {
    const c = classifyFeeding(
      ctx(),
      feeding({ eventId: 'm', foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, proteins: ['duck'] }),
    );
    expect(c.antigens).toEqual([]);
  });
});

// ── D-A — the standing contamination fact ────────────────────────────────────

describe('§5.5 D-A — the standing fact covers permitted extras', () => {
  // §12: "the contamination standing fact is computed over permitted extras as
  // well as `primary_diet` rows."
  it('flags the vet-approved jerky that also lists chicken', () => {
    const facts = trialContamination(ctx());
    expect(facts).toHaveLength(1);
    expect(facts[0].food.foodItemId).toBe('rabbit-jerky');
    // CUL-2513: measured against the trial, so the jerky's own rabbit is named too —
    // the trial diet holds neither (and rung 1 already records rabbit as an antigen).
    expect(facts[0].extraProteins).toEqual(['rabbit', 'chicken']);
  });

  it('CUL-2513 — names the novel protein, never the trial protein, on a permitted extra', () => {
    // A duck trial; a permitted "Salmon Biscuit" whose label lists salmon and duck.
    const biscuit: AllowedFood = { ...RABBIT_JERKY, foodItemId: 'salmon-biscuit', label: 'Salmon Biscuit', primaryProtein: 'salmon', proteins: ['salmon', 'duck'] };
    const facts = trialContamination(buildTrialContext(TRIAL, [DRY_DUCK, biscuit]));
    expect(facts).toHaveLength(1);
    expect(facts[0].extraProteins).toEqual(['salmon']);
    // A permitted extra built only on the trial protein is no finding.
    const duckTreat: AllowedFood = { ...biscuit, foodItemId: 'duck-treat', primaryProtein: 'duck', proteins: ['duck'] };
    expect(trialContamination(buildTrialContext(TRIAL, [DRY_DUCK, duckTreat]))).toEqual([]);
    // B-529 kin, carried: a hydrolysed-chicken treat on a hydrolysed-chicken trial lists its own
    // source; intact chicken on a beef chew still flags (kinship never crosses foods).
    const ha = food({ foodItemId: 'ha', label: 'Purina HA', primaryProtein: 'hydrolyzed chicken', proteins: ['hydrolyzed chicken', 'chicken'] });
    const haTreat: AllowedFood = { ...biscuit, foodItemId: 'ha-treat', primaryProtein: 'hydrolyzed chicken', proteins: ['hydrolyzed chicken', 'chicken'] };
    const chew: AllowedFood = { ...biscuit, foodItemId: 'chew', primaryProtein: 'beef', proteins: ['beef', 'chicken'] };
    const kin = trialContamination(buildTrialContext(TRIAL, [ha, haTreat, chew]));
    expect(contaminationFindings(kin).map((f) => [f.food.foodItemId, f.extraProteins])).toEqual([['chew', ['beef', 'chicken']]]);
    expect(kin.find((f) => f.food.foodItemId === 'ha-treat')?.derivedFromPrimary).toEqual(['chicken']);
    expect(facts[0].measuredAgainst).toBe('trial');
  });

  it('CUL-2513 pass 1 — with no trial set to compare against, a fact says it was measured against its own front', () => {
    // The trial diet has no designated primary, so the trial set is dark; the extra falls back.
    const dark = food({ foodItemId: 'dark', label: 'Duck Diet', primaryProtein: null, proteins: ['duck'] });
    const chew: AllowedFood = { ...RABBIT_JERKY, foodItemId: 'rd-chew', primaryProtein: 'rabbit', proteins: ['rabbit', 'duck'] };
    const facts = trialContamination(buildTrialContext(TRIAL, [dark, chew]));
    expect(facts.map((f) => [f.food.foodItemId, f.measuredAgainst])).toEqual([['rd-chew', 'own_primary']]);
  });

  it('flags a contaminated PRIMARY diet against its own designated protein', () => {
    const dirty = { ...DRY_DUCK, proteins: ['duck', 'chicken'] };
    const facts = trialContamination(buildTrialContext(TRIAL, [dirty]));
    expect(facts[0].extraProteins).toEqual(['chicken']);
  });

  // The trap the module header names: comparing against `sanctionedProteins`
  // would be vacuous, because a duck food listing chicken puts chicken INTO the
  // union and could never flag itself.
  it('is not vacuous — the sanctioned set would have swallowed the finding', () => {
    const dirty = { ...DRY_DUCK, proteins: ['duck', 'chicken'] };
    const c = buildTrialContext(TRIAL, [dirty]);
    expect([...sanctionedProteinsOn(c, localDayIndexOf('2026-07-10') as number)].sort())
      .toEqual(['chicken', 'duck']);
    expect(trialContamination(c)).toHaveLength(1);
  });

  it('a food with no designated primary is skipped, never "everything is extra"', () => {
    const unknown = food({ foodItemId: 'u', primaryProtein: null, proteins: ['duck', 'chicken'] });
    expect(trialContamination(buildTrialContext(TRIAL, [unknown]))).toEqual([]);
  });

  it('the note is disclosure, not accusation', () => {
    const note = contaminationNote(trialContamination(ctx()), 'Rex');
    expect(note?.body).toMatch(/Worth raising with your vet/);
    expect(note?.body).not.toMatch(/you (?:fed|gave|should)/i);
  });
});

// ── Rung 4 — the oral route (C3) ─────────────────────────────────────────────

describe('§5.3 rung 4 — the oral route', () => {
  // §12: "a chewable preventive given mid-trial appears in the exposure list, and
  // its copy NEVER implies the dose should have been skipped."
  it('a chewable preventive is an exposure', () => {
    const hit = classifyDose(ctx(), {
      eventId: 'd1',
      occurredAt: at('2026-07-15'),
      drugLabel: 'NexGard',
      form: 'chewable',
      pairedEventId: null,
      adherence: 'given',
    });
    expect(hit?.trigger).toBe('chewable');
  });

  it('a dose given inside a food vehicle is an exposure (B-156 pairing)', () => {
    const hit = classifyDose(ctx(), {
      eventId: 'd2',
      occurredAt: at('2026-07-15'),
      drugLabel: 'Apoquel',
      form: 'tablet',
      pairedEventId: 'meal-9',
      adherence: 'given',
      vehicleFoodItemId: 'peanut-butter',
      vehicleFoodKey: 'genericpeanut butter',
    });
    expect(hit?.trigger).toBe('food_vehicle');
  });

  it('a plain tablet with no vehicle is not an exposure (B-419 stays out)', () => {
    expect(
      classifyDose(ctx(), {
        eventId: 'd3',
        occurredAt: at('2026-07-15'),
        drugLabel: 'Metronidazole',
        form: 'tablet',
        pairedEventId: null,
        adherence: 'given',
      }),
    ).toBeNull();
  });

  // CUL-2525 (QUIET): the pairing is optional in the log sheet, so "given in food" with no
  // meal paired is an ordinary record. Its vehicle is unknown, and an unknown vehicle counts.
  it.each(['in_food', 'in_treat', 'in_pill_pocket'])('an unpaired dose logged %s is a food-vehicle exposure', (howGiven) => {
    const hit = classifyDose(ctx(), {
      eventId: 'd4',
      occurredAt: at('2026-07-15'),
      drugLabel: 'Zyrtec',
      form: 'capsule',
      pairedEventId: null,
      adherence: 'partial',
      howGiven,
    });
    expect(hit?.trigger).toBe('food_vehicle');
  });

  it('an unpaired dose given directly, or missed in food, is not', () => {
    const base = { eventId: 'd5', occurredAt: at('2026-07-15'), drugLabel: 'Zyrtec', form: 'capsule', pairedEventId: null };
    expect(doseRouteOf(ctx(), { ...base, adherence: 'given', howGiven: 'direct' })).toBeNull();
    expect(doseRouteOf(ctx(), { ...base, adherence: 'missed', howGiven: 'in_food' })).toBeNull();
    expect(doseRouteOf(ctx(), { ...base, adherence: 'given' })).toBeNull();
  });

  it('a pill in an allowed food is on the list, never an exposure, and names the food', () => {
    const route = doseRouteOf(ctx(), {
      eventId: 'd6',
      occurredAt: at('2026-07-15'),
      drugLabel: 'Prednisolone',
      form: 'tablet',
      pairedEventId: 'meal-10',
      adherence: 'given',
      howGiven: 'in_food',
      vehicleFoodItemId: 'wet-duck',
      vehicleFoodKey: null,
    });
    expect(route).toEqual({
      kind: 'on_list',
      onList: { eventId: 'd6', occurredAt: at('2026-07-15'), drugLabel: 'Prednisolone', vehicleLabel: 'Royal Canin Duck Wet' },
    });
  });

  // §6.8 — a missed critical dose is a worse outcome than a contaminated trial.
  it('the copy never implies the dose should have been skipped', () => {
    const copy = oralRouteCopy({
      eventId: 'd1',
      occurredAt: at('2026-07-15'),
      drugLabel: 'NexGard',
      trigger: 'chewable',
    });
    expect(copy.body).toMatch(/Keep giving it exactly as prescribed/);
    expect(copy.body).not.toMatch(/skip|stop giving|don’t give|do not give|hold the dose/i);
    // It points at the vet FOR A SUBSTITUTION, not at the next dose.
    expect(copy.body).toMatch(/unflavoured version/);
  });

  it('doses never enter the feeding ratio', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [],
      doses: [
        { eventId: 'd1', occurredAt: at('2026-07-15'), drugLabel: 'NexGard', form: 'chewable', pairedEventId: null, adherence: 'given' },
      ],
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
    expect(facts.oralRoute).toHaveLength(1);
    expect(facts.exposures.totalFeedings).toBe(0);
    expect(facts.exposures.offDiet).toBe(0);
  });
});

// ── §5.1 — the two metrics ───────────────────────────────────────────────────

describe('§5.1 — coverage and exposures are independent facts', () => {
  const nowMs = new Date(2026, 6, 30, 12).getTime(); // 30 July → day 30

  it('coverage excludes treats from the numerator; exposures include them', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        // Day 2: a treat only. Excluded from coverage, included in exposures.
        feeding({ eventId: 'a', occurredAt: at('2026-07-02'), foodType: 'treat', foodItemId: RABBIT_JERKY.foodItemId, foodKey: RABBIT_JERKY.foodKey, proteins: ['rabbit', 'chicken'] }),
        // Day 3: a meal.
        feeding({ eventId: 'b', occurredAt: at('2026-07-03'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, proteins: ['duck'] }),
      ],
      nowMs,
    });
    // §10 S3: the range opens at the first NON-TREAT log (3 July) — a treat may
    // not clear the denominator any more than it may clear the numerator — so the
    // two untracked days before it are named rather than scored.
    expect(facts.coverage).toMatchObject({ daysLogged: 1, daysElapsed: 28 });
    expect(facts.untrackedDaysBeforeFirstLog).toBe(2);
    // …and the clip moved the COVERAGE denominator only. The day-2 treat is still
    // a logged in-window feeding and still counted: §5.2 rules the exposure count
    // a floor, and a floor may not quietly shed real records.
    expect(facts.exposures.totalFeedings).toBe(2);
  });

  // §5.1: "one overlap range". v0.9's window-scoped numerator over a
  // trial-scoped denominator rendered "27 / 56" on a well-logged trial.
  it('both sides of the ratio use ONE overlap range', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: 5 }, (_, i) =>
        feeding({ eventId: `m${i}`, occurredAt: at(`2026-07-2${i}`), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey }),
      ),
      nowMs,
      scopeStart: '2026-07-20',
    });
    expect(facts.range).toMatchObject({ daysElapsed: 11, clipped: true });
    expect(facts.coverage?.daysLogged).toBe(5);
  });

  // A feeding naming no food is excluded from BOTH sides and disclosed. Counting
  // it as an exposure accuses the owner on a record-keeping gap (§6.9); counting
  // it as "matched" is the reassurance G2 deletes.
  it('an unidentifiable feeding is excluded from both sides and disclosed', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [feeding({ eventId: 'x', occurredAt: at('2026-07-05'), foodItemId: null, foodKey: null })],
      nowMs,
    });
    expect(facts.exposures.totalFeedings).toBe(0);
    expect(facts.exposures.offDiet).toBe(0);
    expect(facts.exposures.unclassifiable).toBe(1);
  });

  it('the transition window is excluded by construction', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, transitionStartedAt: '2026-06-24' },
      allowedFoods: ALLOWED,
      feedings: [
        feeding({ eventId: 'pre', occurredAt: at('2026-06-26'), foodItemId: 'old-kibble', foodKey: 'xold' }),
      ],
      nowMs,
    });
    expect(facts.exposures.totalFeedings).toBe(0);
  });

  it('a feeding after ended_at is out of window', () => {
    const c = buildTrialContext({ ...TRIAL, endedAt: '2026-07-15' }, ALLOWED);
    const after = classifyFeeding(c, feeding({ eventId: 'a', occurredAt: at('2026-07-16'), foodItemId: 'x', foodKey: 'bx' }));
    expect(after.verdict).toBe('out_of_window');
    expect(after.offDiet).toBe(false);
    expect(after.countsAsFeeding).toBe(false);
  });
});

// ── §5.2 / §7.2 — the floor and the interpretability statement ───────────────

describe('§5.2 — the floor gates the interpretability statement only', () => {
  function factsWithCoverage(daysLogged: number, daysElapsed: number) {
    const start = new Date(2026, 6, 1);
    const nowMs = new Date(2026, 6, daysElapsed, 12).getTime();
    return computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: daysLogged }, (_, i) =>
        feeding({
          eventId: `m${i}`,
          occurredAt: new Date(start.getFullYear(), start.getMonth(), 1 + i, 12).toISOString(),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
        }),
      ),
      nowMs,
    });
  }

  it('is two-sided below the minimum — no claim AND no alarm', () => {
    const facts = factsWithCoverage(1, MIN_INTERPRETABLE_DAYS - 1);
    expect(facts.interpretability).toBe('not_yet');
    expect(facts.belowCoverageFloor).toBe(false);
    expect(interpretabilityStatement(facts, 'none')).toBeNull();
  });

  it('reads does_not_support below the floor', () => {
    const facts = factsWithCoverage(3, 20);
    expect(facts.coverage!.fraction).toBeLessThan(COVERAGE_FLOOR);
    expect(facts.interpretability).toBe('does_not_support');
    expect(facts.belowCoverageFloor).toBe(true);
  });

  // ── CUL-2809 — a logged break is a fact at any coverage ────────────────────
  // 3 of 20 days logged. `extra` rides on a day already logged, so coverage is the same.
  function sparseFacts(extra: TrialFeeding[], allowed: AllowedFood[] = ALLOWED) {
    return computeTrialFacts({
      trial: TRIAL,
      allowedFoods: allowed,
      feedings: [
        ...[1, 2, 3].map((d) =>
          feeding({
            eventId: `m${d}`,
            occurredAt: new Date(2026, 6, d, 12).toISOString(),
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
          }),
        ),
        ...extra,
      ],
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
  }
  const RIVAL = feeding({
    eventId: 'rival',
    occurredAt: new Date(2026, 6, 2, 18).toISOString(),
    foodItemId: 'rival',
    foodKey: 'brandrival kibble',
  });

  it('CUL-2809 — below the floor with a break on record, the statement withholds the clean side only', () => {
    const facts = sparseFacts([RIVAL]);
    expect(facts.belowCoverageFloor).toBe(true);
    expect(facts.exposures.offDiet).toBe(1);
    expect(interpretabilityStatement(facts, 'break')).toBe(
      'This record covers 3 of 20 days of the trial window, which does not support ' +
        'reading the elimination as clean, or this record as a trial result — the gaps are larger than the record.',
    );
    expect(interpretabilityStatement(facts, 'break')).not.toMatch(/either way|either direction/);
  });

  it('CUL-2809 control — with no break the two-sided statement is unchanged', () => {
    const facts = sparseFacts([]);
    expect(interpretabilityStatement(facts, 'none')).toBe(
      'This record covers 3 of 20 days of the trial window, which does not support ' +
        'interpreting this trial either way — the gaps are larger than the record.',
    );
  });

  it('CUL-2809 pass 1 — beside a documented refusal the statement names no elimination', () => {
    const s = interpretabilityStatement(sparseFacts([RIVAL]), 'beside_refusal')!;
    expect(s).toBe(
      'This record covers 3 of 20 days of the trial window, which does not support ' +
        'reading this record as a trial result — the gaps are larger than the record.',
    );
    expect(s).not.toMatch(/elimination|either way|either direction/);
  });

  it('CUL-2809 pass 1 — the refusal rule: most rated bowls unfinished, off-diet not the majority', () => {
    const on = (refused: number, rated: number, offDiet: number, total: number) =>
      refusalDocumentedOn({ rangeRefusal: { refusedFeedings: refused, ratedFeedings: rated }, exposures: { offDiet, totalFeedings: total } });
    expect(on(15, 18, 2, 20)).toBe(true);
    expect(on(9, 18, 2, 20)).toBe(false);
    expect(on(15, 18, 10, 20)).toBe(false);
    expect(refusalDocumentedOn({ rangeRefusal: null, exposures: { offDiet: 2, totalFeedings: 20 } })).toBe(false);
  });

  it('CUL-2809 — only the does_not_support rung changes: the other rungs ignore the break', () => {
    for (const [logged, elapsed] of [[19, 20], [12, 20]]) {
      const facts = factsWithCoverage(logged, elapsed);
      expect(interpretabilityStatement(facts, 'break')).toBe(interpretabilityStatement(facts, 'none'));
      expect(interpretabilityStatement(facts, 'beside_refusal')).toBe(interpretabilityStatement(facts, 'none'));
    }
  });

  it('CUL-2809 — the predicate: any feeding off the list that was never permitted is a break', () => {
    const of = (offDiet: number, fedBeforePermitted: number, allowedSetUnavailable = false) =>
      offDietBreakOnRecord({ exposures: { offDiet, fedBeforePermitted }, allowedSetUnavailable });
    expect(of(0, 0)).toBe(false);
    expect(of(1, 0)).toBe(true);
    expect(of(3, 3)).toBe(false);
    // One never-permitted feeding among permitted-later ones is still a break.
    expect(of(3, 2)).toBe(true);
    // No allowed list: nothing was checked, so nothing is stated as a break.
    expect(of(3, 0, true)).toBe(false);
  });

  it('reads supports at high coverage', () => {
    const facts = factsWithCoverage(19, 20);
    expect(facts.interpretability).toBe('supports');
    expect(facts.belowCoverageFloor).toBe(false);
  });

  // §7.2 — strictly a statement about the RECORD. Never about the pet (§6.1),
  // never about the owner (§6.9).
  it('every statement variant is about the record, not the pet or the owner', () => {
    for (const [logged, elapsed] of [[19, 20], [12, 20], [3, 20]]) {
      const s = interpretabilityStatement(factsWithCoverage(logged, elapsed), 'none');
      expect(s).toMatch(/This record/);
      expect(s).not.toMatch(/\byou\b|\byour\b/i);
      expect(s).not.toMatch(/%|\b(?:grade|score|streak)\b/i);
      // Both denominators, never a bare number (§12: "an exposure figure never
      // renders without both denominators").
      expect(s).toMatch(/\d+ of \d+ days/);
    }
  });

  it('the exposure count is a floor — the model never claims it is a total', () => {
    const facts = factsWithCoverage(19, 20);
    // The only "total" on the model is the feeding DENOMINATOR, and the off-diet
    // count is separately named. Nothing here asserts completeness.
    expect(Object.keys(facts.exposures)).toContain('totalFeedings');
    expect(facts.exposures.offDiet).toBeLessThanOrEqual(facts.exposures.totalFeedings);
  });
});

// ── B-600 — a report scope that opens the range MID-TRIAL ────────────────────
//
// The second report of a trial, and the one the monitoring wedge exists to
// produce: an owner sends a summary at or after a recheck, so `since_visit` opens
// the window at the visit and truncates a long trial by construction. Everything
// in the trial block is then computed over the overlap while the day counter
// beside it counts the whole trial.
//
// The artifact that filed this: a 73-day trial logged twice daily to the recheck,
// three silent weeks, then eleven clean days, viewed through a 31-day window. It
// printed "This record covers 11 of 11 days of the trial window and supports
// interpreting it" three inches under "day 73 of 84".

describe('B-600 — a truncated view of a trial is not the trial', () => {
  // Trial runs 1 Jul – 11 Sep (73 days at `nowMs`); the report opens 2 Aug.
  const TRUNCATED = { ...TRIAL, startedAt: '2026-07-01', targetDurationDays: 84 };
  const truncNow = new Date(2026, 8, 11, 18).getTime();

  function mealsOn(dayKeys: string[]): TrialFeeding[] {
    return dayKeys.map((d, i) =>
      feeding({ eventId: `t${i}`, occurredAt: at(d), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey }),
    );
  }
  /** Every local day key from `from` to `to`, inclusive. */
  function span(from: string, to: string): string[] {
    const out: string[] = [];
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const end = new Date(ty, tm - 1, td).getTime();
    for (let t = new Date(fy, fm - 1, fd).getTime(); t <= end; t += 86_400_000) {
      const dt = new Date(t);
      out.push(
        `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`,
      );
    }
    return out;
  }

  // The report path is handed WINDOW-SCOPED meals (`buildTrialBlock`'s own
  // contract), so the module never sees the six weeks logged before the visit.
  // That is why the head clip is gated on the RANGE's head rather than on
  // "was anything logged earlier" — the latter is unanswerable here.
  const facts = computeTrialFacts({
    trial: TRUNCATED,
    allowedFoods: ALLOWED,
    feedings: mealsOn(span('2026-09-01', '2026-09-11')),
    nowMs: truncNow,
    scopeStart: '2026-08-12',
    scopeEnd: '2026-09-11',
  });

  it('does not forgive the window head as "days that predate any logging"', () => {
    // THE DEFECT, EXECUTED. §10 S3's allowance is for days before the app was on
    // the owner's phone at the START of a trial. Applied to a scope-truncated head
    // it swallowed twenty ordinary mid-trial days, and 11-of-31 became 11 of 11 —
    // a denominator moving toward the record looking complete on a claim the
    // record cannot support.
    expect(facts.untrackedDaysBeforeFirstLog).toBe(0);
    expect(facts.coverage).toMatchObject({ daysLogged: 11, daysElapsed: 31 });
    expect(facts.interpretability).toBe('does_not_support');
  });

  it('counts the elapsed trial days the scope leaves out', () => {
    // 1 Jul – 11 Aug, the six weeks before the window opened.
    expect(facts.trialDaysOutsideRange).toEqual({ before: 42, after: 0 });
    // AND STATES THE TRIAL'S OWN LENGTH, so no consumer has to derive it from a
    // clipped one. `TrialBlock.dayCounter` is bounded at the evidence end and is not
    // this — the render derived the slice from it and printed three wrong numbers.
    // The identity: shown + before + after === elapsed.
    expect(facts.trialDaysElapsed).toBe(73);
    const outside = facts.trialDaysOutsideRange.before + facts.trialDaysOutsideRange.after;
    expect(facts.trialDaysElapsed - outside).toBe(facts.coverage!.daysElapsed);
  });

  it('§7.2 names the window, and the affirmative can never reach past it', () => {
    const s = interpretabilityStatement(facts, 'none')!;
    expect(s).toMatch(/covers \d+ of the \d+ trial days in this window/);
    expect(s).not.toMatch(/of this report’s window/);
    expect(s).not.toMatch(/of the trial window/);
    // The verdict is about the window it was measured over — never about "this
    // trial", which is the noun the 84-day header owns.
    expect(s).not.toMatch(/interpreting this trial/);

    // And on the affirmative rung, which is the sentence a busy reader lifts.
    const wellLogged = computeTrialFacts({
      trial: TRUNCATED,
      allowedFoods: ALLOWED,
      feedings: mealsOn(span('2026-08-12', '2026-09-11')),
      nowMs: truncNow,
      scopeStart: '2026-08-12',
      scopeEnd: '2026-09-11',
    });
    expect(wellLogged.interpretability).toBe('supports');
    const affirm = interpretabilityStatement(wellLogged, 'none')!;
    expect(affirm).toMatch(/supports interpreting that window — not the trial as a whole/);
    expect(affirm).not.toMatch(/supports interpreting it/);
  });

  it('changes nothing when the range spans the whole elapsed trial', () => {
    // Every client surface and every first report. The head clip still fires, the
    // noun is still "the trial window", and the affirmative is still affirmative —
    // the fix is scoped to the case where the two spans genuinely differ.
    const untruncated = computeTrialFacts({
      trial: TRUNCATED,
      allowedFoods: ALLOWED,
      feedings: mealsOn(span('2026-07-15', '2026-09-11')),
      nowMs: truncNow,
    });
    expect(untruncated.trialDaysOutsideRange).toEqual({ before: 0, after: 0 });
    expect(untruncated.untrackedDaysBeforeFirstLog).toBe(14);
    expect(interpretabilityStatement(untruncated, 'none')).toMatch(
      /of the trial window and supports interpreting it/,
    );
  });

  it('a scope that ENDS early is truncation too', () => {
    // The custom (hand-picked) window is the only basis that can close before the
    // trial's elapsed end, and it is the cherry-pick case, so it must not be the
    // one that escapes the disclosure.
    const early = computeTrialFacts({
      trial: TRUNCATED,
      allowedFoods: ALLOWED,
      feedings: mealsOn(span('2026-07-01', '2026-08-01')),
      nowMs: truncNow,
      scopeStart: '2026-07-01',
      scopeEnd: '2026-08-01',
    });
    expect(early.trialDaysOutsideRange).toEqual({ before: 0, after: 41 });
    // The trial has still run 73 days; only the report is short. This is the value the
    // render's "a trial that has run N" reads — deriving it from a window-bounded
    // counter is what made that sentence say 30.
    expect(early.trialDaysElapsed).toBe(73);
    expect(interpretabilityStatement(early, 'none')).toMatch(/covers \d+ of the 32 trial days in this window/);
  });
});

// ── §5.2 proof #1 — the all-refused trial ────────────────────────────────────

describe('§5.2 — a 14-day all-refused trial renders no clean-trial statement', () => {
  // The §5.2 proof the requirements review was built on: a cat that refuses the
  // hydrolyzed diet every day, whose owner dutifully puts the bowl down and logs
  // it, scores 100% COVERAGE and 0 EXPOSURES — a maximally clean trial rendered
  // over a starving animal, seven times past the feline 48h hepatic-lipidosis
  // window. Coverage does not read `intakeRating` and MUST NOT: the composition
  // is structural on the card (an intake-decline flag REPLACES the adherence
  // line). What this module owes is that nothing IT returns is a clean-trial
  // claim in the first place.
  const facts = computeTrialFacts({
    trial: { ...TRIAL, species: 'cat', startedAt: '2026-07-01' },
    allowedFoods: ALLOWED,
    feedings: Array.from({ length: 14 }, (_, i) =>
      feeding({
        eventId: `r${i}`,
        occurredAt: at(`2026-07-${String(i + 1).padStart(2, '0')}`),
        foodItemId: DRY_DUCK.foodItemId,
        foodKey: DRY_DUCK.foodKey,
      }),
    ),
    nowMs: new Date(2026, 6, 14, 12).getTime(),
  });

  it('produces facts, and not one of them is a verdict on the trial', () => {
    expect(facts.coverage).toMatchObject({ daysLogged: 14, daysElapsed: 14 });
    expect(facts.exposures.offDiet).toBe(0);
    // There is no field on this model that says the trial went well, is clean,
    // is on track, or is passing. The only judgement it carries is about the
    // RECORD.
    expect(Object.keys(facts)).not.toContain('clean');
    expect(interpretabilityStatement(facts, 'none')).toMatch(/This record covers 14 of 14 days/);
  });

  it('no string this module can emit describes an absence in the world', () => {
    const strings = [
      interpretabilityStatement(facts, 'none') ?? '',
      contaminationNote(facts.contamination, 'Mochi')?.body ?? '',
      explainVerdict(classifyFeeding(buildTrialContext(TRIAL, ALLOWED), feeding({ eventId: 'a', foodItemId: 'z', foodKey: 'bz' })), 'A food')?.body ?? '',
    ];
    for (const s of strings) {
      expect(s).not.toMatch(/no off-diet|nothing off-diet|\b0 off-diet/i);
      expect(s).not.toMatch(/no (?:contaminants|exposures|slips)/i);
      expect(s).not.toMatch(/clean (?:trial|elimination)|all clear|nothing else/i);
    }
  });
});

// ── §5.6 — free-fed and multi-pet ────────────────────────────────────────────

describe('§5.6 — free-fed arrangements', () => {
  const nowMs = new Date(2026, 6, 20, 12).getTime();

  it('an off-list free-choice bowl is a standing exposure', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [],
      arrangements: [
        { foodItemId: 'grocery-dry', foodKey: 'aldichicken dry', label: 'Aldi Chicken Dry', startedAt: '2026-06-01' },
      ],
      nowMs,
    });
    expect(facts.arrangementExposures).toHaveLength(1);
    expect(facts.intakeNotDirectlyObserved).toBe(true);
  });

  it('a free-choice bowl OF THE TRIAL DIET is not an exposure', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [],
      arrangements: [
        { foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, label: DRY_DUCK.label, startedAt: '2026-06-01' },
      ],
      nowMs,
    });
    expect(facts.arrangementExposures).toEqual([]);
    // The RATIO is still replaced — a free-fed bowl emits no meal events, so the
    // denominator has no meaning either way (§5.6, `lib/analytics` invariant #6).
    expect(facts.intakeNotDirectlyObserved).toBe(true);
  });
});

// ── §5.5's named counterexample ──────────────────────────────────────────────

describe('§5.5 — exposure↔symptom juxtaposition is forward-only', () => {
  // "…must use a 1–14 day FORWARD window, species-dependent, NEVER same-day and
  // NEVER a nearest-preceding-meal join — this repo shipped that exact
  // attribution bug once under three ceremonial sign-offs."
  it('never pairs a symptom with a same-day exposure', () => {
    expect(isWithinChallengeWindow(100, 100, 'dog')).toBe(false);
  });

  it('never pairs backwards (the nearest-preceding-meal shape)', () => {
    expect(isWithinChallengeWindow(100, 99, 'dog')).toBe(false);
    expect(isWithinChallengeWindow(100, 86, 'dog')).toBe(false);
  });

  it('pairs forward within the species window and not beyond it', () => {
    expect(isWithinChallengeWindow(100, 101, 'dog')).toBe(true);
    expect(isWithinChallengeWindow(100, 114, 'dog')).toBe(true);
    expect(isWithinChallengeWindow(100, 115, 'dog')).toBe(false);
    // Cat TTF90 is 7 days, not 14 (Olivry & Mueller).
    expect(isWithinChallengeWindow(100, 107, 'cat')).toBe(true);
    expect(isWithinChallengeWindow(100, 108, 'cat')).toBe(false);
  });

  it('an unknown species takes the WIDER window — missing a flare is the worse error', () => {
    expect(CHALLENGE_WINDOW_DAYS.other).toBe(CHALLENGE_WINDOW_DAYS.dog);
  });
});

// ── The adversarial pass's breaks, each pinned by the input that produced it ──
//
// The `adversarial-reviewer` returned FAIL on the first cut with eight breaks,
// and its structural finding was that almost every one was at the WIRING
// boundary: this module computes five disclosure channels and only `offDiet`
// reached a surface, so everything it got right about "a floor, never a total"
// was discarded one call later. The module-side halves are pinned here; the
// wiring halves are in `dietTrialFacts.test.ts`.

describe('adversarial regressions — the module half', () => {
  const nowMs = new Date(2026, 6, 15, 12).getTime();

  // BREAK 1 — §5.2 proof #1 run end-to-end. `detectIntakeDecline` is a RELATIVE
  // decline detector: a diet refused from day 1 is uniformly low, not declining,
  // and has no prior mean for that food — so it returns `{status:'none'}` and the
  // card's structural replacement never fires. The clean two-fact sentence then
  // renders over a cat seven times past the 48h hepatic-lipidosis window.
  it('a refused trial diet is a computed fact, not a silence', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: 28 }, (_, i) =>
        feeding({
          eventId: `r${i}`,
          occurredAt: at(`2026-07-${String(Math.floor(i / 2) + 1).padStart(2, '0')}`, 8 + (i % 2) * 10),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: 'refused',
        }),
      ),
      nowMs: new Date(2026, 6, 14, 22).getTime(),
    });
    expect(facts.trialDietRefusal).toMatchObject({ refusedFeedings: 28, ratedFeedings: 28, days: 14, population: 'trial_diet' as const });
    // …and the affirmative sentence becomes unsayable, which is the whole job.
    expect(mayClaimAllMatched(facts)).toBe(false);
    // Coverage is UNCHANGED — the owner kept a perfect record and is not scored
    // for the pet's illness.
    expect(facts.coverage).toMatchObject({ daysLogged: 14, daysElapsed: 14 });
  });

  it('the viability line names the record, with its own denominator', () => {
    const line = trialViabilityHeadline({ refusedFeedings: 28, ratedFeedings: 40, days: 14, population: 'trial_diet' as const });
    expect(line).toMatch(/were left unfinished/);
    // Never asserts a refusal over a `some`/`picked` record.
    expect(line).not.toMatch(/logged as refused/);
    expect(line).not.toMatch(/pick|fussy|prefer|doesn’t like|taste/i);
    // R1a — the evidence base is ON the claim. "28 feedings were left unfinished"
    // reads identically whether the owner rated 40 feedings or 400.
    expect(line).toContain('28 feedings of the 40 trial-diet feedings you’ve rated');
    // `days` is DISTINCT DAYS, not a span, so the phrasing may not imply a window.
    expect(line).toContain('across 14 days');
    expect(line).not.toMatch(/over the last/);
  });

  it('the viability note escalates on the record, and never on intake it cannot see', () => {
    const cat = trialViabilityNote('Mochi', 'cat');
    const dog = trialViabilityNote('Rex', 'dog');
    expect(cat).toMatch(/your vet|a call/);
    // THE FELINE CLOCK IS NAMED, AND IT SAYS "TODAY". This lane is the only
    // watcher on the 48h hepatic-lipidosis window for a diet refused from day 1 —
    // `detectIntakeDecline` is structurally blind to that patient — so the sooner
    // word is the safe error direction, and it matches what the sibling clinical
    // lane says over the same animal. An earlier draft said "soon", which was the
    // quieter word on the more urgent case.
    expect(cat).toContain('today');
    expect(dog).not.toContain('today');
    expect(dog).not.toMatch(/\bsoon\b/);
    // No volitional frame anywhere: "won't eat" locates the cause in the animal's
    // choice, one step from the preference framing this lane's first rule forbids.
    for (const line of [cat, dog]) expect(line).not.toMatch(/won’t eat|refuses to/i);
    // THE OVER-CLAIM THE MOCK CARRIED. The record here is the TRIAL DIET going
    // unfinished — a cat that refuses the hydrolysate and clears a bowl of
    // chicken every night produces exactly this fact, so "a cat eating this
    // little" asserts something no logged row supports.
    for (const line of [cat, dog]) {
      expect(line).not.toMatch(/eating this little|barely eating|hardly eating/i);
      expect(line).not.toMatch(/pick|fussy|prefer|taste/i);
      // Says WHAT it withheld, not just that it went quiet. "the trial numbers"
      // was an absolute claim rendered one line above a trial number, once this
      // state stopped deleting the off-diet count.
      expect(line).toContain('isn’t reading these days as a clean run');
    }
  });

  it('does not fire on one bad dinner', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        feeding({ eventId: 'a', occurredAt: at('2026-07-05', 8), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
        feeding({ eventId: 'b', occurredAt: at('2026-07-05', 18), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'all' }),
        feeding({ eventId: 'c', occurredAt: at('2026-07-06', 8), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'all' }),
      ],
      nowMs,
    });
    expect(facts.trialDietRefusal).toBeNull();
    expect(mayClaimAllMatched(facts)).toBe(true);
  });

  // BREAK 2 — the free-choice bowl of an off-list food is a standing exposure
  // that emits no meal events. It was computed and then discarded, and the card
  // said "all 12 were the trial diet".
  it('an off-list free-choice bowl makes the affirmative claim unsayable', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey })],
      arrangements: [{ foodItemId: 'aldi', foodKey: 'aldichicken dry', label: 'Aldi Chicken Dry', startedAt: '2026-06-01' }],
      nowMs,
    });
    expect(facts.arrangementExposures).toHaveLength(1);
    expect(mayClaimAllMatched(facts)).toBe(false);
  });

  // BREAK 4 — a trial food carrying `['duck','chicken']` with a NULL designated
  // primary used to put CHICKEN into the sanctioned set (the contaminant
  // sanctioning itself) while `trialContamination` skipped the same food for
  // lack of a comparator. Both halves went silent at once, and nothing said so.
  it('an undesignated trial food defines nothing, and the check says so', () => {
    const undesignated = food({
      foodItemId: 'dirty',
      foodKey: 'brandduck formula',
      primaryProtein: null,
      proteins: ['duck', 'chicken'],
    });
    const c = buildTrialContext(TRIAL, [undesignated]);
    // It does NOT sanction its own contaminant…
    expect([...sanctionedProteinsOn(c, localDayIndexOf('2026-07-10') as number)]).toEqual([]);
    // …so the protein arm is dark, and a chicken chew is still RECORDED (rung 3,
    // closed-world) rather than silently cleared.
    const chew = classifyFeeding(c, feeding({ eventId: 'x', foodItemId: 'chew', foodKey: 'bchicken chew', proteins: ['chicken'] }));
    expect(chew.verdict).toBe('off_diet_unrecognised');
    expect(chew.offDiet).toBe(true);
  });

  // BREAK 5a — a dose that was never swallowed carried no flavouring with it.
  // `generate-signal/detection.ts` already rules this for the same events, so
  // counting one here would ship a second, contradictory definition.
  it.each(['missed', 'refused'])('a %s dose is not an oral-route exposure', (adherence) => {
    expect(
      classifyDose(ctx(), {
        eventId: 'd',
        occurredAt: at('2026-07-10'),
        drugLabel: 'NexGard',
        form: 'chewable',
        pairedEventId: null,
        adherence,
      }),
    ).toBeNull();
  });

  // …and the two the first cut wrongly dropped. `partial` is a half-chewed
  // flavoured chewable — unambiguously an exposure — and NULL is an unrated
  // logged administration, not an absence. Both are `on board` in
  // `generate-signal/detection.ts:458`, which is where the rule is defined.
  it.each(['given', 'partial', null])('a %s dose IS an oral-route exposure', (adherence) => {
    expect(
      classifyDose(ctx(), {
        eventId: 'd',
        occurredAt: at('2026-07-10'),
        drugLabel: 'NexGard',
        form: 'chewable',
        pairedEventId: null,
        adherence,
      })?.trigger,
    ).toBe('chewable');
  });

  // BREAK 5b — a daily pill hidden in the PRESCRIBED DIET produced 56 oral-route
  // exposures across a 56-day trial. That is C2's alarm-fatigue reasoning applied
  // to rungs 1–3 and forgotten at rung 4.
  it('a dose hidden in the trial diet itself is not an exposure', () => {
    expect(
      classifyDose(ctx(), {
        eventId: 'd',
        occurredAt: at('2026-07-10'),
        drugLabel: 'Apoquel',
        form: 'tablet',
        pairedEventId: 'the-duck-meal',
        adherence: 'given',
        vehicleFoodItemId: DRY_DUCK.foodItemId,
        vehicleFoodKey: DRY_DUCK.foodKey,
      }),
    ).toBeNull();
  });

  it('a dose hidden in an UNKNOWN vehicle still counts (closed-world)', () => {
    expect(
      classifyDose(ctx(), {
        eventId: 'd',
        occurredAt: at('2026-07-10'),
        drugLabel: 'Apoquel',
        form: 'tablet',
        pairedEventId: 'some-meal',
        adherence: 'given',
        vehicleFoodItemId: null,
        vehicleFoodKey: null,
      })?.trigger,
    ).toBe('food_vehicle');
  });

  // BREAK 6 — `unclassifiable` and `oralRoute` were both absorbed at the card
  // boundary. The blind-spot qualifier says flavoured products "aren't visible
  // here", so the one oral exposure that IS visible must not be the one dropped.
  it('an oral-route exposure or an unclassifiable feeding blocks the claim', () => {
    const withDose = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey })],
      doses: [{ eventId: 'd', occurredAt: at('2026-07-06'), drugLabel: 'NexGard', form: 'chewable', pairedEventId: null, adherence: 'given' }],
      nowMs,
    });
    expect(mayClaimAllMatched(withDose)).toBe(false);

    const withOrphan = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey }),
        feeding({ eventId: 'b', occurredAt: at('2026-07-06'), foodItemId: null, foodKey: null }),
      ],
      nowMs,
    });
    expect(withOrphan.exposures.unclassifiable).toBe(1);
    expect(mayClaimAllMatched(withOrphan)).toBe(false);
  });

  it('the gate is one-directional — it can only ever withhold', () => {
    // A clean trial with nothing else computed still permits the claim, so the
    // gate has not quietly deleted the sentence outright.
    const clean = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey })],
      nowMs,
    });
    expect(mayClaimAllMatched(clean)).toBe(true);
  });

  // BREAK 8 — §10 S3. The vet-directed setup is: handed the diet at the clinic,
  // back-date to the day the vet started it, log from home. Denominating from
  // `started_at` scored the owner for days before the app was on their phone.
  it('the range opens at the first log, and names the untracked head', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [feeding({ eventId: 'a', occurredAt: at('2026-07-15'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey })],
      nowMs,
    });
    expect(facts.untrackedDaysBeforeFirstLog).toBe(14);
    expect(facts.coverage).toMatchObject({ daysLogged: 1, daysElapsed: 1 });
    expect(facts.range?.clipped).toBe(true);
  });

  it('the clip cannot hide a gap in the middle or the tail', () => {
    // Logged on days 1 and 2, then nothing for twelve days. The head is not
    // clipped (there IS a log on day 1), so the gap is fully counted.
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [1, 2].map((d) =>
        feeding({ eventId: `a${d}`, occurredAt: at(`2026-07-0${d}`), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey }),
      ),
      nowMs,
    });
    expect(facts.untrackedDaysBeforeFirstLog).toBe(0);
    expect(facts.coverage).toMatchObject({ daysLogged: 2, daysElapsed: 15 });
    expect(facts.belowCoverageFloor).toBe(true);
  });
});


// ── The SECOND adversarial pass's breaks ─────────────────────────────────────
//
// The re-attack on the first round of fixes returned FAIL with ten breaks, two of
// them INTRODUCED by those fixes. Each is pinned below by the input that produced
// it — including the two self-inflicted ones, which is the case this file exists
// to make impossible to reintroduce.

describe('adversarial regressions — the second pass', () => {
  const nowMs = new Date(2026, 6, 15, 12).getTime();

  function refusalTrial(rating: string, days = 14, perDay = 2) {
    return computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: days * perDay }, (_, i) =>
        feeding({
          eventId: `r${i}`,
          occurredAt: at(`2026-07-${String(Math.floor(i / perDay) + 1).padStart(2, '0')}`, 8 + (i % perDay) * 10),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: rating,
        }),
      ),
      nowMs: new Date(2026, 6, days, 22).getTime(),
    });
  }

  // ① — the highest-consequence one. `refused` alone missed the cat that PICKS at
  // every bowl for two weeks: §5.2 proof #1 with one rating value changed. And
  // because every non-refused rating still counted toward the denominator, a
  // `picked` rating actively SUPPRESSED the fact — scoring a picking cat as more
  // viable than a refusing one, which is backwards.
  it.each(['refused', 'picked', 'some'])('a diet rated %s every bowl for 14 days fires', (rating) => {
    const facts = refusalTrial(rating);
    expect(facts.trialDietRefusal).not.toBeNull();
    expect(mayClaimAllMatched(facts)).toBe(false);
  });

  it.each(['most', 'all'])('a diet rated %s does NOT fire — that pet is eating', (rating) => {
    expect(refusalTrial(rating).trialDietRefusal).toBeNull();
  });

  it('a picked rating no longer dilutes the share', () => {
    // 6 refused then 22 picked: under the old `=== refused` test this read
    // 6/28 = 0.21 and went silent. Both are "not finished", so both count.
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: 28 }, (_, i) =>
        feeding({
          eventId: `m${i}`,
          occurredAt: at(`2026-07-${String(Math.floor(i / 2) + 1).padStart(2, '0')}`, 8 + (i % 2) * 10),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: i < 6 ? 'refused' : 'picked',
        }),
      ),
      nowMs: new Date(2026, 6, 14, 22).getTime(),
    });
    expect(facts.trialDietRefusal?.refusedFeedings).toBe(28);
  });

  it('the ordinal agrees with lib/analytics, which cannot be imported here', () => {
    // The duplicate constant is the lesser evil (analytics pulls expo-sqlite);
    // this is what keeps the copy honest.
    expect(feedingWasFinished('refused')).toBe(false);
    expect(feedingWasFinished('picked')).toBe(false);
    expect(feedingWasFinished('some')).toBe(false);
    expect(feedingWasFinished('most')).toBe(true);
    expect(feedingWasFinished('all')).toBe(true);
    expect(feedingWasFinished(null)).toBeNull();
    expect(feedingWasFinished('nonsense')).toBeNull();
  });

  // ③ — a two-day wobble during the transition week latched the card into a
  // clinical-urgency state for the remaining 47 days, over a cat that then ate
  // every meal. The counters had no recency bound at all.
  it('a day-1 wobble does not latch the card for the rest of the trial', () => {
    const feedings = [
      feeding({ eventId: 'a', occurredAt: at('2026-07-01', 8), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
      feeding({ eventId: 'b', occurredAt: at('2026-07-01', 18), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
      feeding({ eventId: 'c', occurredAt: at('2026-07-02', 8), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
      ...Array.from({ length: 44 }, (_, i) =>
        feeding({ eventId: `g${i}`, occurredAt: at(`2026-07-${String(i + 3).padStart(2, '0')}`.replace(/07-(3[2-9]|4\d|5\d)/, (_m, d) => `08-${String(Number(d) - 31).padStart(2, '0')}`), 9), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'all' }),
      ),
    ];
    const early = computeTrialFacts({ trial: { ...TRIAL, species: 'cat' }, allowedFoods: ALLOWED, feedings, nowMs: new Date(2026, 6, 3, 12).getTime() });
    const late = computeTrialFacts({ trial: { ...TRIAL, species: 'cat' }, allowedFoods: ALLOWED, feedings, nowMs: new Date(2026, 7, 15, 12).getTime() });
    expect(early.trialDietRefusal).not.toBeNull();  // it was real when it happened
    expect(late.trialDietRefusal).toBeNull();       // …and it is not news on day 46
  });

  // ④ — "two distinct local days" is a calendar test, not an episode test. One
  // bout straddling midnight satisfied it in four hours.
  it('one bout straddling midnight does not clear the two-day floor', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        feeding({ eventId: 'a', occurredAt: at('2026-07-05', 20), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
        feeding({ eventId: 'b', occurredAt: at('2026-07-05', 22), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
        feeding({ eventId: 'c', occurredAt: at('2026-07-06', 0), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
      ],
      nowMs,
    });
    expect(facts.trialDietRefusal).toBeNull();
  });

  // …and the guard must not cost a REAL overnight refusal. Dinner 18:00,
  // breakfast 08:00, lunch 12:00 is 18h with nothing eaten — a third of the way
  // into the feline 48h hepatic-lipidosis window, and the only lane watching.
  it('an 18h overnight refusal still fires', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: ALLOWED,
      feedings: [
        feeding({ eventId: 'a', occurredAt: at('2026-07-05', 18), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
        feeding({ eventId: 'b', occurredAt: at('2026-07-06', 8), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
        feeding({ eventId: 'c', occurredAt: at('2026-07-06', 12), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
      ],
      nowMs,
    });
    expect(facts.trialDietRefusal).not.toBeNull();
  });

  // ⑤ (self-inflicted by the first round of fixes) — the §10 S3 clip anchored on
  // ALL feedings, so one logged treat erased eight untracked days from the
  // DENOMINATOR. §5.1 forbids a treat clearing the numerator; clearing the
  // denominator is strictly worse.
  it('a treat cannot anchor the head-clip', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        feeding({ eventId: 't', occurredAt: at('2026-07-09'), foodType: 'treat', foodItemId: RABBIT_JERKY.foodItemId, foodKey: RABBIT_JERKY.foodKey }),
        ...[10, 11, 12].map((d) =>
          feeding({ eventId: `m${d}`, occurredAt: at(`2026-07-${d}`), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey }),
        ),
      ],
      nowMs: new Date(2026, 6, 12, 22).getTime(),
    });
    expect(facts.untrackedDaysBeforeFirstLog).toBe(9);
    expect(facts.coverage).toMatchObject({ daysLogged: 3, daysElapsed: 3 });
    // …and the treat is STILL counted as a feeding: the clip moves the coverage
    // denominator, never the exposure floor.
    expect(facts.exposures.totalFeedings).toBe(4);
  });

  // ⑥ (self-inflicted) — a free-fed bowl OF THE TRIAL DIET produces no
  // arrangement exposure, so the gate did not fire; both intake lanes are
  // structurally blind there, and the card affirmed "all 14 were the trial diet"
  // over an animal nothing in the app can observe eating.
  it('ANY free-choice bowl blocks the claim, not only an off-list one', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: ALLOWED,
      feedings: [feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey })],
      arrangements: [{ foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, label: DRY_DUCK.label, startedAt: '2026-07-01' }],
      nowMs,
    });
    expect(facts.arrangementExposures).toEqual([]);   // it IS the trial diet
    expect(facts.intakeNotDirectlyObserved).toBe(true);
    expect(mayClaimAllMatched(facts)).toBe(false);
  });
});

// ── The greppable guard (§12) ────────────────────────────────────────────────

describe('§12 — no surface renders a negative claim about the world', () => {
  /// <reference types="node" />
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { readFileSync } = require('fs') as typeof import('fs');
  const { join } = require('path') as typeof import('path');

  // Source-scanned rather than model-scanned, because the failure this catches is
  // a string ADDED LATER to a copy function no test happens to call. Whole-line
  // comments are stripped: this module NAMES the claims it deletes, in prose, and
  // matching raw source would make an accurate comment fail the test.
  const source = readFileSync(join(__dirname, 'dietTrial.ts'), 'utf8')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
    })
    .join('\n');

  const NEGATIVE_CLAIMS = [
    /'[^']*no off-diet/i,
    /'[^']*\b0 off-diet/i,
    /'[^']*no (?:contaminants|exposures|slips)/i,
    /'[^']*clean (?:trial|elimination)/i,
    /'[^']*all clear/i,
  ];

  it.each(NEGATIVE_CLAIMS)('lib/dietTrial.ts contains no string matching %s', (pattern) => {
    expect(source).not.toMatch(pattern);
  });

  it('contains no percentage, grade or streak string (§6.9)', () => {
    expect(source).not.toMatch(/'[^']*%[^']*'/);
    expect(source).not.toMatch(/'[^']*\b(?:streak|badge|grade|perfect week)\b/i);
  });
});

// ── The adversarial pass's executed counterexamples, pinned (B-533) ──────────
//
// Every case below rendered a WRONG ANSWER on this PR's first cut and was found
// by executing it, not by reasoning about it. They live here rather than in the
// card suite because the fix in each case was to teach the shared module the
// question, so this is where a regression would first show.
describe('B-533 adversarial regressions — the module half', () => {
  const mealAt = (day: string, hour: number, rating: string | null, tag = '') =>
    feeding({
      eventId: `${day}-${hour}-${tag}`,
      occurredAt: at(day, hour),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
      intakeRating: rating,
    });

  function dayKey(offset: number): string {
    const d = new Date(2026, 6, 1 + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // BREAK 1 — the terminal card said "all 112 matched" over a record showing the
  // diet went uneaten. The now-fact's 14-day recency window saw only the good
  // fortnight at the end; `generate-report` computed a whole-range fact for
  // exactly this and the client had no way to ask the same question.
  it('a diet unfinished for six weeks then eaten for two is NOT a clean record', () => {
    const feedings = [];
    for (let k = 0; k < 42; k += 1) {
      feedings.push(mealAt(dayKey(k), 8, 'refused', 'a'), mealAt(dayKey(k), 18, 'refused', 'b'));
    }
    for (let k = 42; k < 56; k += 1) {
      feedings.push(mealAt(dayKey(k), 8, 'all', 'a'), mealAt(dayKey(k), 18, 'all', 'b'));
    }
    const facts = computeTrialFacts({
      trial: { ...TRIAL, endedAt: dayKey(55) },
      allowedFoods: ALLOWED,
      feedings,
      nowMs: new Date(2026, 6, 1 + 55, 22).getTime(),
    });
    // The now-fact is correctly quiet — the last fortnight WAS eaten.
    expect(facts.trialDietRefusal).toBeNull();
    // The range fact is not, and it is what gates the claim.
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 84, ratedFeedings: 112, days: 42, population: 'trial_diet' as const });
    expect(mayClaimAllMatched(facts)).toBe(false);
    expect(mayStateRecordClean(facts)).toBe(false);
  });

  // BREAK 2 — rating fatigue reached the same hole on the LIVE card: 84 rated
  // refusals, then the owner stops rating. The now-fact goes quiet; the range
  // fact does not.
  it('survives rating fatigue — the range fact does not decay with the now-fact', () => {
    const feedings = [];
    for (let k = 0; k < 42; k += 1) {
      feedings.push(mealAt(dayKey(k), 8, 'refused', 'a'), mealAt(dayKey(k), 18, 'refused', 'b'));
    }
    for (let k = 42; k < 56; k += 1) {
      feedings.push(mealAt(dayKey(k), 8, null, 'a'), mealAt(dayKey(k), 18, null, 'b'));
    }
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings,
      nowMs: new Date(2026, 6, 1 + 55, 22).getTime(),
    });
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).not.toBeNull();
    expect(mayStateRecordClean(facts)).toBe(false);
  });

  // BREAK 3 — the affirmative claim rendered under `not_yet` (day 3 of 56) and
  // under `does_not_support` (the sub-floor card, which contradicted its own lead
  // sentence one line down). `mayClaimAllMatched` alone never asked.
  it('withholds the clean statement under not_yet and does_not_support', () => {
    const young = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        mealAt('2026-07-01', 8, 'all'),
        mealAt('2026-07-02', 8, 'all'),
        mealAt('2026-07-03', 8, 'all'),
      ],
      nowMs: new Date(2026, 6, 3, 22).getTime(),
    });
    expect(young.interpretability).toBe('not_yet');
    // Nothing is FALSE about the record, so the weak gate is happy…
    expect(mayClaimAllMatched(young)).toBe(true);
    // …and the composite gate is the one that knows it means nothing yet.
    expect(mayStateRecordClean(young)).toBe(false);

    const sparse = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => mealAt(dayKey(k), 8, 'all')),
      nowMs: new Date(2026, 6, 1 + 29, 22).getTime(),
    });
    expect(sparse.interpretability).toBe('does_not_support');
    expect(mayStateRecordClean(sparse)).toBe(false);
  });

  // BREAK 3b — a trial the owner ENDED because the pet would not eat it cannot
  // have its days read as clean ones, whatever the counts say.
  it('withholds the clean statement on a trial stopped for refusal', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: 20 }, (_, k) => mealAt(dayKey(k), 8, 'all')),
      nowMs: new Date(2026, 6, 1 + 19, 22).getTime(),
    });
    expect(mayStateRecordClean(facts)).toBe(true);
    expect(mayStateRecordClean(facts, { stoppedForRefusal: true })).toBe(false);
  });

  // BREAK 5 — the worst one. An un-hydrated `diet_trial_foods` (reachable in
  // normal operation: `lib/sync.ts` swallows a failed hydration step) made every
  // feeding of the PRESCRIBED diet fall to rung 3, so a fully compliant owner was
  // told "0 matched, 40 did not" — with a drill-in listing her own prescription.
  it('an allowed set with no primary_diet row is UNAVAILABLE, not all-off-diet', () => {
    const feedings = Array.from({ length: 40 }, (_, k) =>
      mealAt(dayKey(Math.floor(k / 2)), k % 2 === 0 ? 8 : 18, 'all', String(k)));
    const cold = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [],
      feedings,
      nowMs: new Date(2026, 6, 1 + 19, 22).getTime(),
    });
    expect(cold.allowedSetUnavailable).toBe(true);
    // The counts are still what they are — the module does not lie in either
    // direction — but no surface may read them as adherence.
    expect(cold.exposures.offDiet).toBe(40);
    expect(mayClaimAllMatched(cold)).toBe(false);
    expect(mayStateRecordClean(cold)).toBe(false);

    // A trial whose only rows are permitted extras is the same state: rung 2's
    // comparator is built from `primary_diet` alone.
    const extrasOnly = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [RABBIT_JERKY],
      feedings,
      nowMs: new Date(2026, 6, 1 + 19, 22).getTime(),
    });
    expect(extrasOnly.allowedSetUnavailable).toBe(true);

    // …and a properly hydrated set is NOT flagged.
    const warm = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings,
      nowMs: new Date(2026, 6, 1 + 19, 22).getTime(),
    });
    expect(warm.allowedSetUnavailable).toBe(false);
    expect(mayStateRecordClean(warm)).toBe(true);
  });

});

// ── Round 2 of the adversarial pass — the module half ───────────────────────
describe('B-533 adversarial regressions — round 2, the module half', () => {
  const mealAt = (day: string, hour: number, rating: string | null, tag = '') =>
    feeding({
      eventId: `${day}-${hour}-${tag}`,
      occurredAt: at(day, hour),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
      intakeRating: rating,
    });

  function dayKey(offset: number): string {
    const d = new Date(2026, 6, 1 + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // THE HALF-HYDRATED SET, which is commoner than the empty one and was not
  // covered: a `primary_diet` row IS present but matches nothing — a stale
  // `food_item_id` whose food never hydrated, a re-photographed bag, an
  // `allowed_from` dated after the window. 110 feedings of the prescribed diet
  // rendered "0 matched, 110 did not" on a fully compliant owner.
  it('a primary_diet row that matches NOTHING is also an unusable allowed set', () => {
    const stale = food({
      foodItemId: 'stale-id-nobody-logs-against',
      foodKey: null,
      label: 'Royal Canin Duck Dry',
      role: 'primary_diet',
    });
    const feedings = Array.from({ length: 20 }, (_, k) =>
      mealAt(dayKey(Math.floor(k / 2)), k % 2 === 0 ? 8 : 18, 'all', String(k)));
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [stale],
      feedings,
      nowMs: new Date(2026, 6, 1 + 9, 22).getTime(),
    });
    expect(facts.exposures.offDiet).toBe(20);
    expect(facts.allowedSetUnavailable).toBe(true);
    expect(mayStateRecordClean(facts)).toBe(false);
  });

  // Dated membership reaches the same place from a different cause.
  it('a primary_diet row allowed only AFTER the window is an unusable set', () => {
    const late = { ...DRY_DUCK, allowedFrom: '2026-09-01' };
    const feedings = Array.from({ length: 20 }, (_, k) =>
      mealAt(dayKey(Math.floor(k / 2)), k % 2 === 0 ? 8 : 18, 'all', String(k)));
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [late],
      feedings,
      nowMs: new Date(2026, 6, 1 + 9, 22).getTime(),
    });
    expect(facts.allowedSetUnavailable).toBe(true);
  });

  // THE FLOOR IS WHAT KEEPS IT HONEST. Below it "the diet matched nothing" is not
  // yet evidence of a cold cache — an owner three feedings into a trial may
  // simply not have fed the diet yet — so the fact stays false and the counts
  // stand on their own.
  it('does not cry cold-cache below the reconciliation floor', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      // A real, NAMED food that simply is not on the list — not an
      // identity-less feeding, which classifies `unclassifiable` rather than
      // off-diet and would not exercise the floor at all.
      feedings: [
        feeding({ eventId: 'a', occurredAt: at('2026-07-05', 8), foodItemId: 'rival', foodKey: 'brandrival kibble' }),
        feeding({ eventId: 'b', occurredAt: at('2026-07-05', 18), foodItemId: 'rival', foodKey: 'brandrival kibble' }),
        feeding({ eventId: 'c', occurredAt: at('2026-07-06', 8), foodItemId: 'rival', foodKey: 'brandrival kibble' }),
      ],
      nowMs: new Date(2026, 6, 6, 22).getTime(),
    });
    expect(facts.exposures.offDiet).toBe(3);
    expect(facts.allowedSetUnavailable).toBe(false);
  });

  // A well-hydrated trial must not be caught by any of this.
  it('leaves a hydrated allowed set alone', () => {
    const feedings = Array.from({ length: 20 }, (_, k) =>
      mealAt(dayKey(Math.floor(k / 2)), k % 2 === 0 ? 8 : 18, 'all', String(k)));
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings,
      nowMs: new Date(2026, 6, 1 + 9, 22).getTime(),
    });
    expect(facts.allowedSetUnavailable).toBe(false);
    expect(mayStateRecordClean(facts)).toBe(true);
  });

  // THE TWO ARRANGEMENT QUESTIONS. The claim is about the whole window; the copy
  // is present-tense. Splitting them is what stops a bowl removed on day 3
  // latching the free-fed state for the rest of the trial.
  it('separates "a bowl overlapped the window" from "a bowl is down now"', () => {
    const feedings = Array.from({ length: 20 }, (_, k) =>
      mealAt(dayKey(Math.floor(k / 2)), k % 2 === 0 ? 8 : 18, 'all', String(k)));
    const removed = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings,
      arrangements: [{
        foodItemId: 'bowl', foodKey: 'brandbowl', label: 'Kibble',
        startedAt: dayKey(0), endedAt: dayKey(2),
      }],
      nowMs: new Date(2026, 6, 1 + 9, 22).getTime(),
    });
    // The claim stays withheld — nothing could observe intake on days 0–2, ever.
    expect(removed.intakeNotDirectlyObserved).toBe(true);
    expect(mayClaimAllMatched(removed)).toBe(false);
    // …but the present-tense copy must not fire.
    expect(removed.intakeNotDirectlyObservedNow).toBe(false);

    const stillDown = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings,
      arrangements: [{
        foodItemId: 'bowl', foodKey: 'brandbowl', label: 'Kibble',
        startedAt: dayKey(0), endedAt: null,
      }],
      nowMs: new Date(2026, 6, 1 + 9, 22).getTime(),
    });
    expect(stillDown.intakeNotDirectlyObservedNow).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// B-533 PR B — THE THREE FACTS THE LIVE R1 REGISTER READS
//
// `trialDietRefusal` and `rangeRefusal` already have suites above. These are the
// three that were added so a LIVE, present-tense register could speak from them
// safely, and each one is a defect that was executed rather than a nicety:
//
//   `recentFinishedFeedings`     — silence must not cancel an alarm, and more
//                                  logged refusals must not cancel one either.
//   `rangeRefusalSpansEpisodes`  — the range fact drops the episode guard, which
//                                  is right for a history and wrong for "today".
//   `intakeRating`               — the refusal lane sees only RATED feedings, so
//                                  something has to teach the tap (R1b).
// ─────────────────────────────────────────────────────────────────────────────
describe('B-533 PR B — the facts behind the live refusal register', () => {
  /** N days × `perDay` primary-diet feedings, each carrying `ratingFor(i)`. */
  function trialWithRatings(
    days: number,
    perDay: number,
    ratingFor: (index: number) => string | null,
    over: { foodType?: 'meal' | 'treat'; foodItemId?: string; foodKey?: string | null } = {},
  ) {
    return computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: ALLOWED,
      feedings: Array.from({ length: days * perDay }, (_, i) =>
        feeding({
          eventId: `p${i}`,
          occurredAt: at(
            `2026-07-${String(Math.floor(i / perDay) + 1).padStart(2, '0')}`,
            8 + (i % perDay) * 10,
          ),
          foodItemId: over.foodItemId ?? DRY_DUCK.foodItemId,
          foodKey: over.foodKey === undefined ? DRY_DUCK.foodKey : over.foodKey,
          foodType: over.foodType ?? 'meal',
          intakeRating: ratingFor(i) ?? undefined,
        }),
      ),
      nowMs: new Date(2026, 6, days, 22).getTime(),
    });
  }

  describe('recentFinishedFeedings — FINISHED, never merely rated', () => {
    // THE DEFECT THIS PINS: counting ratings meant two more logged refusals
    // inside the recency window stood the register down. More evidence of
    // refusal bought less disclosure — the register present at 0 recent
    // ratings, absent at 1–2, present again at 3+, with a dead zone occupied by
    // exactly the refusing cat.
    it('a fortnight of refusals leaves it at zero, however many are rated', () => {
      const facts = trialWithRatings(14, 2, () => 'refused');
      expect(facts.trialDietRefusal).not.toBeNull();
      expect(facts.recentFinishedFeedings).toBe(0);
    });

    it.each(['picked', 'some'])('a %s bowl is not a finished one', (rating) => {
      expect(trialWithRatings(14, 2, () => rating).recentFinishedFeedings).toBe(0);
    });

    it.each(['all', 'most'])('a %s bowl is', (rating) => {
      expect(trialWithRatings(14, 2, () => rating).recentFinishedFeedings).toBe(28);
    });

    // Unrated is NOT finished. R1a's rule is that absence of ratings never
    // alarms; the mirror rule is that absence of ratings is not evidence of
    // recovery either, so it may not stand a fired register down.
    it('an unrated bowl is neither — absence is not evidence of eating', () => {
      expect(trialWithRatings(14, 2, () => null).recentFinishedFeedings).toBe(0);
    });

    // The recency window is what makes this a NOW-fact. A diet eaten in week one
    // and refused since is not evidence the pet is eating today.
    // THE DENOMINATOR SHIPS WITH THE NUMERATOR (B-571). `recentFinishedFeedings`
    // alone cannot express a share, and a share is what the stand-down needs to
    // be symmetric with the fire — a bare `=== 0` test on the numerator is what
    // let one eaten bowl cancel sixty documented refusals.
    it('carries its own denominator, over the same window and rows', () => {
      const facts = trialWithRatings(14, 2, (i) => (i % 4 === 0 ? 'all' : 'refused'));
      expect(facts.recentRatedFeedings).toBe(28);
      expect(facts.recentFinishedFeedings).toBe(7);
      // Unrated feedings enter NEITHER side — they are not evidence in either
      // direction, which is R1a and its mirror in one line.
      const half = trialWithRatings(14, 2, (i) => (i % 2 === 0 ? 'refused' : null));
      expect(half.recentRatedFeedings).toBe(14);
      expect(half.recentFinishedFeedings).toBe(0);
    });

    it('is bounded to the recency window, not the range', () => {
      const facts = computeTrialFacts({
        trial: { ...TRIAL, species: 'cat' },
        allowedFoods: ALLOWED,
        // 40 days: the first 20 finished, the last 20 refused.
        feedings: Array.from({ length: 40 }, (_, i) =>
          feeding({
            eventId: `w${i}`,
            occurredAt: at(
              i < 20
                ? `2026-07-${String(i + 1).padStart(2, '0')}`
                : `2026-08-${String(i - 19).padStart(2, '0')}`,
            ),
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
            intakeRating: i < 20 ? 'all' : 'refused',
          }),
        ),
        nowMs: new Date(2026, 7, 20, 22).getTime(),
      });
      expect(facts.recentFinishedFeedings).toBe(0);
      expect(facts.rangeRefusal).not.toBeNull();
    });
  });

  describe('rangeRefusalSpansEpisodes — one bout is not a history', () => {
    // THE DEFECT THIS PINS: `rangeRefusal` deliberately drops
    // `REFUSAL_MIN_SPAN_MS` because a multi-week refusal, not a midnight
    // straddle, is a history's failure mode. The moment a LIVE present-tense
    // register read that fact, one four-hour bout fired "needs a call today" for
    // the next 36 days over a cat that ate throughout.
    it('three refusals in one evening straddling midnight do not span episodes', () => {
      const facts = computeTrialFacts({
        trial: { ...TRIAL, species: 'cat' },
        allowedFoods: ALLOWED,
        feedings: [
          feeding({ eventId: 'b1', occurredAt: at('2026-07-10', 20), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
          feeding({ eventId: 'b2', occurredAt: at('2026-07-10', 22), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
          feeding({ eventId: 'b3', occurredAt: at('2026-07-11', 0), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' }),
        ],
        nowMs: new Date(2026, 6, 11, 12).getTime(),
      });
      // The range fact still fires — that is correct for a history, and is
      // exactly why the live register needs a second question to ask.
      expect(facts.rangeRefusal).not.toBeNull();
      expect(facts.rangeRefusalSpansEpisodes).toBe(false);
    });

    it('a fortnight of refused bowls does', () => {
      expect(trialWithRatings(14, 2, () => 'refused').rangeRefusalSpansEpisodes).toBe(true);
    });

    // Measured on the RANGE's own stamps, not the recency window's. A refusal
    // that has aged out of the now-fact still has to be able to answer "was this
    // one bout or many?", because the stand-down path reads the range fact.
    it('measures the range’s refusals, not the recent ones', () => {
      const facts = computeTrialFacts({
        trial: { ...TRIAL, species: 'cat' },
        allowedFoods: ALLOWED,
        feedings: Array.from({ length: 8 }, (_, i) =>
          feeding({
            eventId: `o${i}`,
            occurredAt: at(`2026-07-${String(i + 1).padStart(2, '0')}`),
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
            intakeRating: 'refused',
          }),
        ),
        // Read five weeks later: every refusal is outside the recency window.
        nowMs: new Date(2026, 7, 10, 12).getTime(),
      });
      expect(facts.trialDietRefusal).toBeNull();
      expect(facts.rangeRefusalSpansEpisodes).toBe(true);
    });
  });

  describe('intakeRating (R1b) — the rated share of the meal record', () => {
    it('is null when there is nothing in range to have rated', () => {
      const facts = computeTrialFacts({
        trial: { ...TRIAL, species: 'cat' },
        allowedFoods: ALLOWED,
        feedings: [],
        nowMs: new Date(2026, 6, 10, 12).getTime(),
      });
      // NULL, NOT A ZEROED OBJECT. "Nothing in range to have rated" and "nothing
      // rated" are different facts, and a surface handed `{rated: 0, feedings: 0}`
      // divides by zero and teaches the tap on day 1 of an empty trial.
      expect(facts.intakeRating).toBeNull();
    });

    it('counts the rated share over both populations', () => {
      // 20 primary-diet feedings, every fourth one rated.
      const facts = trialWithRatings(10, 2, (i) => (i % 4 === 0 ? 'all' : null));
      expect(facts.intakeRating).toEqual({
        rated: 5, feedings: 20, primaryRated: 5, primaryFeedings: 20,
      });
    });

    // The WIDE denominator is the coverage numerator's population, so it excludes
    // treats for the same reason: a treat nobody rated is not the gap in the
    // record this teaches about, and on live data 82% of feedings are treats — a
    // treat-inclusive denominator would fire the teach line on nearly every card.
    it('excludes treats from the wide population', () => {
      const facts = trialWithRatings(10, 2, () => null, {
        foodType: 'treat', foodItemId: RABBIT_JERKY.foodItemId, foodKey: RABBIT_JERKY.foodKey,
      });
      expect(facts.intakeRating).toBeNull();
    });

    // THE COUNTEREXAMPLE THAT PROVES BOTH POPULATIONS ARE NEEDED: an owner who
    // logs unrated bowls of the prescribed diet beside rated permitted toppers
    // has a healthy-looking wide share and a zero narrow one — and the narrow one
    // is the population the refusal lane actually reads.
    it('separates the narrow population, which the refusal lane reads', () => {
      const facts = computeTrialFacts({
        trial: { ...TRIAL, species: 'cat' },
        allowedFoods: ALLOWED,
        feedings: [
          // Two unrated bowls of the trial diet a day…
          ...Array.from({ length: 20 }, (_, i) => feeding({
            eventId: `d${i}`,
            occurredAt: at(`2026-07-${String(Math.floor(i / 2) + 1).padStart(2, '0')}`, 8 + (i % 2) * 10),
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
          })),
          // …beside three RATED permitted toppers, logged as meals.
          ...Array.from({ length: 30 }, (_, i) => feeding({
            eventId: `j${i}`,
            occurredAt: at(`2026-07-${String(Math.floor(i / 3) + 1).padStart(2, '0')}`, 13 + (i % 3)),
            foodItemId: RABBIT_JERKY.foodItemId,
            foodKey: RABBIT_JERKY.foodKey,
            intakeRating: 'all',
          })),
        ],
        nowMs: new Date(2026, 6, 10, 22).getTime(),
      });
      expect(facts.intakeRating?.primaryRated).toBe(0);
      expect(facts.intakeRating?.primaryFeedings).toBe(20);
      // 30 of 50 rated overall — comfortably above the teach floor, on a record
      // whose viability is completely unknowable.
      expect(facts.intakeRating?.rated).toBe(30);
      expect(facts.intakeRating?.feedings).toBe(50);
    });

    // §10 S3's clipped head. Days the owner could not have logged are not a gap
    // in their record, so they may not drag the rated share down and fire a
    // teach line about a record that did not exist yet.
    it('is denominated from the first log, not from the trial start', () => {
      const facts = computeTrialFacts({
        trial: { ...TRIAL, species: 'cat' },
        allowedFoods: ALLOWED,
        feedings: Array.from({ length: 4 }, (_, i) => feeding({
          eventId: `h${i}`,
          occurredAt: at(`2026-07-${String(i + 12).padStart(2, '0')}`),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: 'all',
        })),
        nowMs: new Date(2026, 6, 16, 22).getTime(),
      });
      expect(facts.untrackedDaysBeforeFirstLog).toBeGreaterThan(0);
      expect(facts.intakeRating).toEqual({
        rated: 4, feedings: 4, primaryRated: 4, primaryFeedings: 4,
      });
    });
  });
});

// ── B-529 / ruling R7 — the hydrolyzed↔intact derived-from relation ──────────
//
// Every case below was REPRODUCED on `main` before the fix, and the three of
// them come from one root: a hydrolysed diet's label yields both
// `hydrolyzed chicken` (front of pack → primary_protein) and `chicken` (panel).
// Note two of them are FALSE ALARM and one is FALSE SILENCE — a relation that
// closed only one direction would have traded one wrong answer for another.
describe('B-529 R7 — a hydrolysed trial diet does not contaminate its own trial', () => {
  const HP = food({
    foodItemId: 'f-hp',
    foodKey: 'purinaha hydrolyzed',
    label: 'Purina HA Hydrolyzed',
    role: 'primary_diet',
    primaryProtein: 'hydrolyzed chicken',
    proteins: ['hydrolyzed chicken', 'chicken'],
  });
  const hpCtx = () => buildTrialContext(TRIAL, [HP]);

  // Was: [['chicken']] — the report told the vet the prescription diet's own
  // label carried a protein the trial excludes. The B-417 cold read acted on it
  // and reached the wrong clinical conclusion (re-run vs proceed to rechallenge).
  it('the standing contamination fact no longer fires on the trial diet itself', () => {
    const facts = trialContamination(hpCtx());
    expect(facts.map((f) => f.extraProteins)).toEqual([[]]);
    expect(contaminationNote(facts, 'Rex')).toBeNull();
  });

  // Suppressed, not deleted: a surface that got quieter owes the reader a reason.
  it('discloses the absorbed term rather than dropping it', () => {
    expect(trialContamination(hpCtx())[0].derivedFromPrimary).toEqual(['chicken']);
    expect(contaminationFindings(trialContamination(hpCtx()))).toEqual([]);
  });

  // Was: {hydrolyzed chicken, chicken} — intact chicken entered the set that
  // sanctions every OTHER food, so the chew below lost its attribution.
  it('the intact term does not enter the sanctioned set', () => {
    expect([...sanctionedProteinsOn(hpCtx(), localDayIndexOf('2026-07-10') as number)])
      .toEqual(['hydrolyzed chicken']);
  });

  // THE SAFE DIRECTION, and the reason kinship is never applied across foods:
  // intact protein is exactly what a hydrolysed elimination trial excludes.
  // Was: off_diet_unrecognised with antigens [] — detected but unattributed.
  it('a plain chicken chew is still off-diet AND still names chicken', () => {
    const chew = classifyFeeding(
      hpCtx(),
      feeding({ eventId: 'chew', foodItemId: 'f-chew', foodKey: 'bchicken chew', foodType: 'treat', proteins: ['chicken'] }),
    );
    expect(chew.verdict).toBe('off_diet_protein');
    expect(chew.antigens).toEqual(['chicken']);
  });

  // C2 holding by construction: the diet's own feedings stay clean, so the
  // absorption above does not rebound as a per-feeding self-accusation.
  it('the trial diet’s own feedings carry no antigen', () => {
    const meal = classifyFeeding(
      hpCtx(),
      feeding({ eventId: 'm', foodItemId: HP.foodItemId, foodKey: HP.foodKey, proteins: [...HP.proteins] }),
    );
    expect(meal.verdict).toBe('permitted');
    expect(meal.antigens).toEqual([]);
  });
});

describe('B-529 R7(c) — the silence rule', () => {
  // Was: the prescribed wet food's OWN `duck liver` tallied as "an antigen the
  // trial diet does not contain", once per feeding, with trialContamination
  // returning nothing to explain it. The wet row is dropped from the sanctioned
  // set for lack of a designation, so its own proteins fall outside that set.
  const KIBBLE = food({
    foodItemId: 'f-kib', foodKey: 'rcduck kibble', label: 'RC Duck kibble',
    role: 'primary_diet', primaryProtein: 'duck', proteins: ['duck'],
  });
  const WET = food({
    foodItemId: 'f-wet', foodKey: 'rcduck wet', label: 'RC Duck wet',
    role: 'primary_diet', primaryProtein: null, proteins: ['duck', 'duck liver'],
  });
  const partial = () => buildTrialContext(TRIAL, [KIBBLE, WET]);

  it('names the food that cannot be characterized', () => {
    const unnamed = uncharacterizedTrialDietFoods(partial(), localDayIndexOf('2026-07-10') as number);
    expect(unnamed.map((f) => f.foodItemId)).toEqual(['f-wet']);
  });

  it('goes quiet rather than tallying the prescribed diet’s own protein', () => {
    const c = classifyFeeding(
      partial(),
      feeding({ eventId: 'm', foodItemId: WET.foodItemId, foodKey: WET.foodKey, proteins: [...WET.proteins] }),
    );
    expect(c.verdict).toBe('permitted');
    expect(c.antigens).toEqual([]);
  });

  // Quiet costs ATTRIBUTION, never DETECTION — rung 3 still records everything.
  it('still records an off-diet feeding while the arm is dark', () => {
    const chew = classifyFeeding(
      partial(),
      feeding({ eventId: 'x', foodItemId: 'f-chew', foodKey: 'bchicken chew', foodType: 'treat', proteins: ['chicken'] }),
    );
    expect(chew.verdict).toBe('off_diet_unrecognised');
    expect(chew.offDiet).toBe(true);
  });

  // ── B-596 — the SUPPRESSED FINDING, not only the silenced feeding ──────────
  //
  // `trialContamination` skips an uncharacterized `primary_diet` row (right: with no
  // source base there is no comparator). When that row is also never FED, nothing is
  // silenced, so the old `darkDays`-only flag stayed false — and a genuine "the trial
  // food also lists Beef" finding vanished with NO paused row and NO §7.2 caveat in
  // its place, while "all N matched" and "supports interpreting it" both stood. The
  // quiet direction, on the diet class the whole feature is about: `hydrolyzed
  // protein` is the literal product name of the most-prescribed canine hydrolysate.
  it('darkens the arm for an uncharacterized trial-diet row that was never fed', () => {
    const KIB = food({
      foodItemId: 'f-kib2', foodKey: 'rcduck kibble', label: 'RC Duck kibble',
      role: 'primary_diet', primaryProtein: 'duck', proteins: ['duck'],
    });
    const NEVER_FED = food({
      foodItemId: 'f-hp', foodKey: 'hp loaf', label: 'Hydrolyzed Protein HP Loaf',
      role: 'primary_diet', primaryProtein: 'hydrolyzed protein', proteins: ['soy', 'beef'],
    });
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [KIB, NEVER_FED],
      feedings: Array.from({ length: 32 }, (_, i) =>
        feeding({
          eventId: `k-${i}`,
          occurredAt: at('2026-07-10', 6 + (i % 12)),
          foodItemId: KIB.foodItemId,
          foodKey: KIB.foodKey,
          proteins: ['duck'],
        }),
      ),
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
    // Nothing was silenced — every feeding classified against a live comparator.
    expect(facts.exposures.offDiet).toBe(0);
    // …and the arm is dark anyway, because the check on `NEVER_FED`'s own label
    // never ran. The disclosure can name the food, which is the whole point.
    expect(facts.antigenArmDark).toBe(true);
    expect(facts.antigenAttributionPaused.map((f) => f.foodItemId)).toEqual(['f-hp']);
    // And the affirmative claim is withheld, which is what the disclosure is for.
    expect(mayClaimAllMatched(facts)).toBe(false);
  });

  // The over-fire the adversarial pass EXECUTED against the first cut, pinned. A skipped
  // row costs a finding only when it carries a protein the trial does not already
  // sanction; a never-fed `duck` row on a duck trial suppresses nothing, and darkening
  // the arm for it withholds the clean-elimination claim on a record where all 40
  // feedings were correctly attributed.
  it('does NOT darken the arm for an uncharacterized row whose proteins are already sanctioned', () => {
    const DRY = food({
      foodItemId: 'f-dry', foodKey: 'rcduck dry', label: 'RC Duck Dry',
      role: 'primary_diet', primaryProtein: 'duck', proteins: ['duck'],
    });
    const NEVER_FED_DUCK = food({
      foodItemId: 'f-wet2', foodKey: 'rcduck wet', label: 'RC Duck Wet',
      role: 'primary_diet', primaryProtein: null, proteins: ['duck'],
    });
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [DRY, NEVER_FED_DUCK],
      feedings: Array.from({ length: 40 }, (_, i) =>
        feeding({
          eventId: `d-${i}`,
          occurredAt: at('2026-07-10', 6 + (i % 12)),
          foodItemId: DRY.foodItemId,
          foodKey: DRY.foodKey,
          proteins: ['duck'],
        }),
      ),
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
    expect(facts.exposures.offDiet).toBe(0);
    expect(facts.antigenArmDark).toBe(false);
    expect(facts.antigenAttributionPaused).toEqual([]);
    expect(mayClaimAllMatched(facts)).toBe(true);
  });

  // The counter-case, and it is what keeps this from firing on every trial: a row with
  // NO captured protein set suppressed no finding, because there was no term to find.
  it('does NOT darken the arm for an uncharacterized row with nothing on its label', () => {
    const KIB = food({
      foodItemId: 'f-kib3', foodKey: 'rcduck kibble', label: 'RC Duck kibble',
      role: 'primary_diet', primaryProtein: 'duck', proteins: ['duck'],
    });
    const BLANK = food({
      foodItemId: 'f-blank', foodKey: 'blank', label: 'Unread bag',
      role: 'primary_diet', primaryProtein: 'hydrolyzed protein', proteins: [],
    });
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [KIB, BLANK],
      feedings: Array.from({ length: 12 }, (_, i) =>
        feeding({
          eventId: `b-${i}`,
          occurredAt: at('2026-07-10', 6 + i),
          foodItemId: KIB.foodItemId,
          foodKey: KIB.foodKey,
          proteins: ['duck'],
        }),
      ),
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
    expect(facts.antigenArmDark).toBe(false);
    expect(facts.antigenAttributionPaused).toEqual([]);
  });

  // B-598 empty-label edge (adversarial-reviewer finding 1). A NAMELESS dark food
  // darkens the arm but cannot be NAMED, so it is filtered from the attribution list
  // at the source — otherwise the card renders its unnamed "no diet on the allowed
  // list" gap variant (`antigenPausedNote` filters empties) while the report renders
  // the NAMED variant with an empty bold ("<b></b> is recorded…", render.ts's raw
  // `.length > 0`): one record, two disclosures. Filtered here, both surfaces read
  // the same list and land on the unnamed variant; the boolean stays true.
  it('darkens the arm but names nothing for a nameless (empty-label) dark food', () => {
    const KIB = food({
      foodItemId: 'f-kib4', foodKey: 'rcduck kibble', label: 'RC Duck kibble',
      role: 'primary_diet', primaryProtein: 'duck', proteins: ['duck'],
    });
    const NAMELESS = food({
      foodItemId: 'f-nameless', foodKey: 'nameless', label: '   ',
      role: 'primary_diet', primaryProtein: 'hydrolyzed protein', proteins: ['soy', 'beef'],
    });
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [KIB, NAMELESS],
      feedings: Array.from({ length: 12 }, (_, i) =>
        feeding({
          eventId: `n-${i}`,
          occurredAt: at('2026-07-10', 6 + i),
          foodItemId: KIB.foodItemId,
          foodKey: KIB.foodKey,
          proteins: ['duck'],
        }),
      ),
      nowMs: new Date(2026, 6, 20, 12).getTime(),
    });
    // The soy/beef on the nameless row are unsanctioned → the arm is dark…
    expect(facts.antigenArmDark).toBe(true);
    // …but there is nothing to name, so both surfaces render the unnamed variant.
    expect(facts.antigenAttributionPaused).toEqual([]);
    // The claim is still withheld — off the boolean, never the list.
    expect(mayClaimAllMatched(facts)).toBe(false);
  });

  // The narrowing this rule is deliberately scoped to: a designated primary with
  // an unread panel is a different and far more common state, and darkening the
  // tally for it would silence nearly every real trial for no gain here.
  it('does NOT fire for a designated food whose panel was never read', () => {
    const unread = food({
      foodItemId: 'f-manual', foodKey: 'brand manual', role: 'primary_diet',
      primaryProtein: 'duck', proteins: [],
    });
    const c = buildTrialContext(TRIAL, [unread]);
    expect(uncharacterizedTrialDietFoods(c, localDayIndexOf('2026-07-10') as number)).toEqual([]);
    const chew = classifyFeeding(
      c,
      feeding({ eventId: 'x', foodItemId: 'f-chew', foodKey: 'bchicken chew', foodType: 'treat', proteins: ['chicken'] }),
    );
    expect(chew.verdict).toBe('off_diet_protein');
    expect(chew.antigens).toEqual(['chicken']);
  });
});

// ── B-529 — the adversarial pass's blocking counterexample (finding ①) ────────
//
// The first cut of R7(c) gated the RUNG-1 permitted antigen list on a GLOBAL
// "is any trial food undesignated" flag, justified by a comment claiming every
// feeding is still recorded by rung 3. That is false for a permitted feeding: a
// rung-1 hit stops at rung 1, so its antigen list is the only channel it has.
// The executed cost was the six-dental-chews-a-day false negative this module's
// own docstring names — reintroduced one empty column away.
describe('B-529 ① — a permitted food keeps its antigen record when ANOTHER row is undesignated', () => {
  const DUCK = food({
    foodItemId: 'f-duck', foodKey: 'rcduck kibble', label: 'RC Duck kibble',
    role: 'primary_diet', primaryProtein: 'duck', proteins: ['duck'],
  });
  const UNDESIGNATED_WET = food({
    foodItemId: 'f-wet', foodKey: 'rcduck wet', label: 'RC Duck wet',
    role: 'primary_diet', primaryProtein: null, proteins: ['duck', 'duck liver'],
  });
  const CHICKEN_CHEW = food({
    foodItemId: 'f-chew', foodKey: 'bdental chew', label: 'Dental Chew',
    role: 'permitted_treat', primaryProtein: 'chicken', proteins: ['chicken'],
  });
  const ctxWith = () => buildTrialContext(TRIAL, [DUCK, UNDESIGNATED_WET, CHICKEN_CHEW]);

  it('the vet-approved chicken chew still tallies chicken', () => {
    // Was [] — 80 real exposures deleted from the vet report because a DIFFERENT
    // food was missing a field.
    const c = classifyFeeding(
      ctxWith(),
      feeding({
        eventId: 'chew', foodItemId: CHICKEN_CHEW.foodItemId, foodKey: CHICKEN_CHEW.foodKey,
        foodType: 'treat', proteins: ['chicken'],
      }),
    );
    expect(c.verdict).toBe('permitted');
    expect(c.antigens).toEqual(['chicken']);
  });

  it('and the exposures still reach the tally, so no surface can read it as clean', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: [DUCK, UNDESIGNATED_WET, CHICKEN_CHEW],
      feedings: Array.from({ length: 8 }, (_, i) =>
        feeding({
          eventId: `c-${i}`, occurredAt: at('2026-07-10', 6 + i),
          foodItemId: CHICKEN_CHEW.foodItemId, foodKey: CHICKEN_CHEW.foodKey,
          foodType: 'treat', proteins: ['chicken'],
        }),
      ),
      nowMs: new Date(at('2026-07-11')).getTime(),
    });
    const chicken = facts.exposures.antigenTally.find((a) => a.protein === 'chicken');
    expect(chicken?.feedings).toBe(8);
    expect(chicken?.fromPermitted).toBe(8);
  });

  it('while the undesignated trial food still does NOT tally its own protein', () => {
    // The defect R7(c) actually exists for — silenced per-food, not globally.
    const c = classifyFeeding(
      ctxWith(),
      feeding({
        eventId: 'wet', foodItemId: UNDESIGNATED_WET.foodItemId,
        foodKey: UNDESIGNATED_WET.foodKey, proteins: ['duck', 'duck liver'],
      }),
    );
    expect(c.verdict).toBe('permitted');
    expect(c.antigens).toEqual([]);
  });
});

// ── B-530 — the refusal lane survives a food-identity miss ───────────────────
//
// The pre-ship adversarial chair executed the counterexample: a 21-day all-refused
// cat behind a RE-PHOTOGRAPHED BAG. Re-shooting the bag mints a new `food_items` row
// with a slightly different product name; the trial's allowed set still points at the
// old one, so rung 1 misses on every feeding. Both refusal gates keyed on
// `role === 'primary_diet'`, which only exists when rung 1 matched — so the population
// did not degrade, it EMPTIED, and the fact went null over an animal that had not
// eaten for three weeks. An app action the product actively encourages silenced the
// one lane built for the sickest patient in it.
describe('B-530 — the refusal population falls back when identity misses', () => {
  /** Every feeding names a food the allowed set does not carry (the new bag). */
  function refusedBehindABrokenBag(rating: string | null, count = 42) {
    return computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: Array.from({ length: count }, (_, i) =>
        feeding({
          eventId: `m${i}`,
          // Two a day across `count / 2` days, so the day and span floors clear.
          occurredAt: at(`2026-07-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 === 0 ? 8 : 20),
          foodItemId: 'dry-duck-rephotographed',
          foodKey: 'royal caninduck dry kibble',
          intakeRating: rating,
        }),
      ),
      nowMs: new Date(2026, 6, 22, 12).getTime(),
    });
  }

  it('fires over the MEAL RECORD when the allowed set cannot identify the diet', () => {
    const facts = refusedBehindABrokenBag('refused');
    expect(facts.allowedSetUnavailable).toBe(true);
    expect(facts.rangeRefusal).not.toBeNull();
    expect(facts.rangeRefusal).toMatchObject({
      refusedFeedings: 42,
      ratedFeedings: 42,
      population: 'meal_record',
    });
    // And the affirmative claim was already withheld — the fallback adds disclosure,
    // it never turns a claim on.
    expect(mayClaimAllMatched(facts)).toBe(false);
  });

  it('keeps the NARROW population — and the named finding — when identity resolves', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: Array.from({ length: 42 }, (_, i) =>
        feeding({
          eventId: `m${i}`,
          occurredAt: at(`2026-07-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 === 0 ? 8 : 20),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: 'refused',
        }),
      ),
      nowMs: new Date(2026, 6, 22, 12).getTime(),
    });
    expect(facts.allowedSetUnavailable).toBe(false);
    expect(facts.rangeRefusal?.population).toBe('trial_diet');
  });

  // R1a, in both populations. The fallback widens WHICH ROWS are counted; it never
  // lowers the bar to logged evidence, so an owner who does not rate intake still
  // cannot be told her cat is not eating.
  it('never fires on an unrated record, however broken the identity', () => {
    const facts = refusedBehindABrokenBag(null);
    expect(facts.rangeRefusal).toBeNull();
    expect(facts.trialDietRefusal).toBeNull();
    // The teach line still measures the same wide record, so the surface that would
    // ask for the tap is not silenced by the same miss.
    expect(facts.intakeRating).toMatchObject({ rated: 0, feedings: 42, primaryFeedings: 0 });
  });

  it('never fires on a record the pet ATE, however broken the identity', () => {
    expect(refusedBehindABrokenBag('all').rangeRefusal).toBeNull();
  });

  // The wide population is the MEAL record — the same set the coverage numerator and
  // R1b walk. A refused chicken chew says nothing about whether meals are being eaten,
  // and letting treats in would let a fussy-about-treats record fire the safety lane.
  it('excludes treats from the wide population', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: Array.from({ length: 42 }, (_, i) =>
        feeding({
          eventId: `t${i}`,
          occurredAt: at(`2026-07-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 === 0 ? 8 : 20),
          foodItemId: 'some-treat',
          foodKey: 'acmechicken chew',
          foodType: 'treat',
          intakeRating: 'refused',
        }),
      ),
      nowMs: new Date(2026, 6, 22, 12).getTime(),
    });
    expect(facts.rangeRefusal).toBeNull();
  });

  // The stand-down pair must be measured over the SAME rows as the fact it stands
  // down. A numerator and denominator drawn from different populations is a silent lie
  // in the reassuring direction — and the reassuring direction is the one that matters.
  it('measures the stand-down pair over the population that spoke', () => {
    const facts = refusedBehindABrokenBag('refused');
    expect(facts.recentRatedFeedings).toBeGreaterThan(0);
    expect(facts.recentFinishedFeedings).toBe(0);
  });
});

describe('B-530 — the copy never names a diet the app could not identify', () => {
  it('widens the headline noun to the meal record', () => {
    const line = trialViabilityHeadline({
      refusedFeedings: 42,
      ratedFeedings: 42,
      days: 21,
      population: 'meal_record',
    });
    expect(line).toMatch(/42 meals you’ve rated/);
    expect(line).not.toMatch(/trial-diet/);
    // Still never softens toward preference.
    expect(line).not.toMatch(/pick|fussy|prefer|doesn’t like|taste/i);
  });

  it('discloses the attribution gap in the note, and still escalates', () => {
    const note = trialViabilityNote('Miso', 'cat', 'meal_record');
    expect(note).toMatch(/can’t match these meals to the foods on this trial’s list/);
    expect(note).toMatch(/needs a call today/);
    expect(note).not.toMatch(/A diet Miso isn’t eating/);
    // The narrow form is unchanged, and is still the default.
    expect(trialViabilityNote('Miso', 'cat')).toMatch(/A diet Miso isn’t eating/);
    // CUL-3546: any species but a dog escalates here too, and only a cat is called one.
    expect(trialViabilityNote('Pip', 'other', 'meal_record')).toContain('a pet that isn’t eating what’s put down needs a call today');
    expect(trialViabilityNote('Rex', 'dog', 'meal_record')).toContain('it’s worth a call to your vet, whatever');
  });
});

// ── B-579 — the two residuals this fallback does NOT close ───────────────────
//
// Pinned as tests rather than left as prose, because the failure mode of a
// documented limit is that a later reader assumes coverage. Both are UNDER-fire and
// neither is a regression (the shipped behaviour in both is silence), and both have
// one root cause — food identity — which is B-529's PR. When that lands, these two
// assertions are expected to FLIP, and the flip is the signal that they were fixed.
describe('B-579 — known limits of the wide population (expected to flip with B-529)', () => {
  const CAT = { ...TRIAL, species: 'cat' as const };

  it('KNOWN LIMIT — a PARTIAL identity miss keeps the narrow population, which cannot see it', () => {
    // Wet + dry of the same diet (§4.1). Only the dry bag was re-photographed. The cat
    // eats the wet and refuses the dry — and the narrow population, which is all that
    // survives, sees only the wet and reads as eating.
    const facts = computeTrialFacts({
      trial: CAT,
      allowedFoods: [DRY_DUCK, WET_DUCK],
      feedings: [
        ...Array.from({ length: 21 }, (_, i) =>
          feeding({
            eventId: `dry${i}`,
            occurredAt: at(`2026-07-${String(1 + i).padStart(2, '0')}`, 8),
            foodItemId: 'dry-duck-rephotographed',
            foodKey: 'royal caninduck dry kibble',
            intakeRating: 'refused',
          }),
        ),
        ...Array.from({ length: 21 }, (_, i) =>
          feeding({
            eventId: `wet${i}`,
            occurredAt: at(`2026-07-${String(1 + i).padStart(2, '0')}`, 20),
            foodItemId: WET_DUCK.foodItemId,
            foodKey: WET_DUCK.foodKey,
            intakeRating: 'all',
          }),
        ),
      ],
      nowMs: new Date(2026, 6, 22, 12).getTime(),
    });
    expect(facts.allowedSetUnavailable).toBe(false);
    expect(facts.rangeRefusal).toBeNull();
  });

  it('KNOWN LIMIT — substitution DILUTES the wide share below the floor', () => {
    // The canonical diet-trial failure mode: the prescription is refused and the owner
    // tops the cat up with chicken. 21 refused + 42 eaten over the same 21 days is a
    // 33% not-finished share, under `REFUSAL_SHARE`. The identical record with intact
    // identity fires 21 of 21 (asserted below), which is what makes this a limit of the
    // wide population rather than of the floors.
    const substituted = Array.from({ length: 42 }, (_, i) =>
      feeding({
        eventId: `sub${i}`,
        occurredAt: at(`2026-07-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 ? 20 : 14),
        foodItemId: 'rotisserie',
        foodKey: 'homerotisserie chicken',
        proteins: ['chicken'],
        intakeRating: 'all',
      }),
    );
    const refusedDry = (foodItemId: string, foodKey: string) =>
      Array.from({ length: 21 }, (_, i) =>
        feeding({
          eventId: `${foodItemId}${i}`,
          occurredAt: at(`2026-07-${String(1 + i).padStart(2, '0')}`, 8),
          foodItemId,
          foodKey,
          intakeRating: 'refused',
        }),
      );
    const nowMs = new Date(2026, 6, 22, 12).getTime();

    const broken = computeTrialFacts({
      trial: CAT,
      allowedFoods: [DRY_DUCK],
      feedings: [...refusedDry('dry-duck-rephotographed', 'royal caninduck dry kibble'), ...substituted],
      nowMs,
    });
    expect(broken.allowedSetUnavailable).toBe(true);
    expect(broken.rangeRefusal).toBeNull();
    // The exposures are still counted and still loud — what is lost is the intake fact.
    expect(broken.exposures.offDiet).toBeGreaterThan(0);

    const intact = computeTrialFacts({
      trial: CAT,
      allowedFoods: [DRY_DUCK],
      feedings: [...refusedDry(DRY_DUCK.foodItemId, DRY_DUCK.foodKey as string), ...substituted],
      nowMs,
    });
    expect(intact.rangeRefusal).toMatchObject({ refusedFeedings: 21, ratedFeedings: 21, population: 'trial_diet' });
  });
});

// ── B-530 round 2 — why the fallback gate stayed narrow ─────────────────────
//
// `adversarial-reviewer` ran twice. Round 1 broke the `allowedSetUnavailable` gate for
// being too narrow; round 2 broke the obvious repair — choosing the population per
// window on `narrow.recentRated > 0` — three separate ways. These tests pin the two
// halves of the trade so the next attempt starts from the executed evidence rather than
// from the same idea.
describe('B-530 — the gate is deliberately narrow, and both directions are pinned', () => {
  const CAT = { ...TRIAL, species: 'cat' as const };

  /** Round 1's counterexample: the cat ate for a week, then the bag was
   *  re-photographed and she refused everything against the new row. */
  function ateThenRefusedBehindANewBag() {
    return computeTrialFacts({
      trial: CAT,
      allowedFoods: [DRY_DUCK],
      feedings: [
        ...Array.from({ length: 7 }, (_, i) =>
          feeding({
            eventId: `ok${i}`,
            occurredAt: at(`2026-07-${String(1 + i).padStart(2, '0')}`, 8),
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
            intakeRating: 'all',
          }),
        ),
        ...Array.from({ length: 42 }, (_, i) =>
          feeding({
            eventId: `no${i}`,
            occurredAt: at(`2026-07-${String(8 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 ? 20 : 8),
            foodItemId: 'dry-duck-rephotographed',
            foodKey: 'royal caninduck dry kibble',
            intakeRating: 'refused',
          }),
        ),
      ],
      nowMs: new Date(2026, 6, 29, 12).getTime(),
    });
  }

  it('KNOWN LIMIT — a partial miss keeps the gate shut (round 1, → B-579/B-529)', () => {
    // The under-fire half. Seven matched feedings keep `allowedSetUnavailable` false, so
    // a cat refusing 42 consecutive bowls raises nothing. Expected to FLIP with B-529.
    const facts = ateThenRefusedBehindANewBag();
    expect(facts.allowedSetUnavailable).toBe(false);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
  });

  it('the repair that would fix it must not fire on an unrated-but-eaten diet (round 2)', () => {
    // The over-fire half, and the reason the per-window repair was reverted. This owner
    // logs the prescription twice a day and does not rate it — the modal record — and
    // rates only the three notable events, a rival kibble refused. Selecting on "no rated
    // trial-diet feeding in the window" routed the feline lipidosis escalation onto the
    // rival food for a cat eating 64 bowls of its prescription.
    const facts = computeTrialFacts({
      trial: CAT,
      allowedFoods: [DRY_DUCK],
      feedings: [
        ...Array.from({ length: 64 }, (_, i) =>
          feeding({
            eventId: `unrated${i}`,
            occurredAt: at(`2026-07-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 ? 20 : 8),
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
          }),
        ),
        ...['24', '27', '30'].map((d, i) =>
          feeding({
            eventId: `rival${i}`,
            occurredAt: at(`2026-07-${d}`, 14),
            foodItemId: 'rival',
            foodKey: 'acmerival kibble',
            intakeRating: 'refused',
          }),
        ),
      ],
      nowMs: new Date(2026, 6, 31, 12).getTime(),
    });
    expect(facts.allowedSetUnavailable).toBe(false);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
  });

  it('never returns two refusal facts from different populations', () => {
    // Round 2's worst finding: the card reads the now-fact first and the report reads the
    // range fact first, so two facts measured over different rows put a smaller, staler
    // number on the vet's safety band than on the owner's card. One population for both
    // is what makes that unrepresentable.
    const facts = ateThenRefusedBehindANewBag();
    if (facts.trialDietRefusal && facts.rangeRefusal) {
      expect(facts.trialDietRefusal.population).toBe(facts.rangeRefusal.population);
    }
    const broken = computeTrialFacts({
      trial: CAT,
      allowedFoods: [DRY_DUCK],
      feedings: Array.from({ length: 42 }, (_, i) =>
        feeding({
          eventId: `m${i}`,
          occurredAt: at(`2026-07-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`, i % 2 ? 20 : 8),
          foodItemId: 'dry-duck-rephotographed',
          foodKey: 'royal caninduck dry kibble',
          intakeRating: 'refused',
        }),
      ),
      nowMs: new Date(2026, 6, 22, 12).getTime(),
    });
    expect(broken.trialDietRefusal?.population).toBe('meal_record');
    expect(broken.rangeRefusal?.population).toBe('meal_record');
  });
});

// ── coveredDayIndices — the widget trial strip paints exactly these (§2.5 / AC 5) ──
//
// Exposed for the widget's ground band: the local-day indices that count toward
// `coverage.daysLogged`, so the strip is painted from the SAME set the ratio
// counted rather than a second "which days had a meal" definition one import away.
describe('coveredDayIndices', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { localDayIndexOf } = require('./utils');

  it('lists the covered local days ascending, treat-excluded, and agrees with daysLogged', () => {
    const facts = computeTrialFacts({
      trial: TRIAL,
      allowedFoods: ALLOWED,
      feedings: [
        // Non-treat feedings on three distinct local days (out of order on input).
        feeding({ eventId: 'a', occurredAt: at('2026-07-05'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, proteins: ['duck'] }),
        feeding({ eventId: 'b', occurredAt: at('2026-07-01'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, proteins: ['duck'] }),
        feeding({ eventId: 'c', occurredAt: at('2026-07-03'), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, proteins: ['duck'] }),
        // A treat does NOT count toward coverage (§5.1) — it must not appear in the set.
        feeding({ eventId: 'd', occurredAt: at('2026-07-07'), foodItemId: RABBIT_JERKY.foodItemId, foodKey: RABBIT_JERKY.foodKey, foodType: 'treat', proteins: ['rabbit'] }),
      ],
      nowMs: new Date(2026, 6, 10, 12).getTime(),
    });
    const d1 = localDayIndexOf(at('2026-07-01'));
    const d3 = localDayIndexOf(at('2026-07-03'));
    const d5 = localDayIndexOf(at('2026-07-05'));
    expect(facts.coveredDayIndices).toEqual([d1, d3, d5]);
    expect(facts.coveredDayIndices.length).toBe(facts.coverage?.daysLogged);
  });

  it('is [] on the null-range path (unparseable start), where coverage is null too', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, startedAt: 'not-a-date' },
      allowedFoods: ALLOWED,
      feedings: [],
      nowMs: new Date(2026, 6, 10, 12).getTime(),
    });
    expect(facts.coveredDayIndices).toEqual([]);
    expect(facts.coverage).toBeNull();
  });
});

// ── CUL-1572 — a bowl that held every counted day ────────────────────────────

describe('arrangementsCoverRange (CUL-1572)', () => {
  const tz = 'America/New_York';
  const day = (key: string) => localDayIndexOf(key, tz)!;
  const range = { startDayIndex: day('2026-07-03'), endDayIndex: day('2026-08-27') };
  const bowl = (startedAt: string, endedAt: string | null) => ({
    foodItemId: 'f1', foodKey: null, label: 'Rabbit', startedAt, endedAt,
  });

  it('true for a bowl that outlived the window (the reported record)', () => {
    expect(arrangementsCoverRange([bowl('2026-07-03', '2026-08-29')], range, tz)).toBe(true);
  });

  it('true for an open bowl, and for one ending on the last counted day (inclusive)', () => {
    expect(arrangementsCoverRange([bowl('2026-07-01', null)], range, tz)).toBe(true);
    expect(arrangementsCoverRange([bowl('2026-07-03', '2026-08-27')], range, tz)).toBe(true);
  });

  it('false when one counted day falls outside every bowl', () => {
    expect(arrangementsCoverRange([bowl('2026-07-03', '2026-08-26')], range, tz)).toBe(false);
    expect(arrangementsCoverRange([bowl('2026-07-04', null)], range, tz)).toBe(false);
    // Two bowls with a one-day gap between them.
    expect(arrangementsCoverRange(
      [bowl('2026-07-03', '2026-07-20'), bowl('2026-07-22', null)], range, tz,
    )).toBe(false);
  });

  it('true when back-to-back bowls leave no gap', () => {
    expect(arrangementsCoverRange(
      [bowl('2026-07-03', '2026-07-20'), bowl('2026-07-21', null)], range, tz,
    )).toBe(true);
  });

  it('false with no bowl, an unplaceable start, or an empty range', () => {
    expect(arrangementsCoverRange([], range, tz)).toBe(false);
    expect(arrangementsCoverRange([bowl('not a date', null)], range, tz)).toBe(false);
    expect(arrangementsCoverRange(
      [bowl('2026-07-01', null)], { startDayIndex: range.endDayIndex, endDayIndex: range.startDayIndex }, tz,
    )).toBe(false);
  });

  it('an unreadable end reads as open, the withholding direction', () => {
    expect(arrangementsCoverRange([bowl('2026-07-03', 'not a date')], range, tz)).toBe(true);
  });

  it('computeTrialFacts asks it of the CLIPPED coverage range, not the evidence range', () => {
    const trial: TrialSpec = { id: 't1', startedAt: '2026-07-03', endedAt: null, targetDurationDays: 56 };
    const facts = computeTrialFacts({
      trial,
      allowedFoods: [],
      feedings: [],
      arrangements: [bowl('2026-07-03', '2026-08-29')],
      nowMs: new Date('2026-08-31T16:00:00Z').getTime(),
      timeZone: tz,
    });
    // Down through day 58, read on day 60: gone now, and every counted day was a bowl day.
    expect(facts.intakeNotDirectlyObservedNow).toBe(false);
    expect(facts.intakeNotDirectlyObserved).toBe(true);
    expect(facts.intakeNotDirectlyObservedThroughout).toBe(true);
    const partial = computeTrialFacts({
      trial,
      allowedFoods: [],
      feedings: [],
      arrangements: [bowl('2026-07-03', '2026-08-01')],
      nowMs: new Date('2026-08-31T16:00:00Z').getTime(),
      timeZone: tz,
    });
    expect(partial.intakeNotDirectlyObservedThroughout).toBe(false);
  });
});

// ── CUL-54 / CUL-57 / CUL-60(b): the ruled refusal rows R1, R2, R4 (2026-10-01) ──
//
// Every boundary is derived from the shipped constant and pinned on both sides, so
// a mutation of the constant or the comparison reds one of the pair (C-34).

describe('R1 · CUL-60(b) — the refusal lane falls back when nothing ever matched', () => {
  const day = (n: number) => `2026-07-${String(n).padStart(2, '0')}`;
  /** A once-a-day cat whose trial food never matched (a re-photographed bag). */
  function unmatchedCat(bowls: number, extra: TrialFeeding[] = []) {
    return computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: [
        ...Array.from({ length: bowls }, (_, i) =>
          feeding({
            eventId: `u${i}`,
            occurredAt: at(day(i + 1), 18),
            foodItemId: 'dry-duck-rephotographed',
            foodKey: 'royal caninduck dry kibble',
            intakeRating: 'refused',
          }),
        ),
        ...extra,
      ],
      nowMs: new Date(2026, 6, bowls, 20).getTime(),
    });
  }

  it('fires on day 3 from the meal record, below the ten-feeding floor', () => {
    const facts = unmatchedCat(3);
    expect(facts.allowedSetUnavailable).toBe(false);
    expect(facts.trialDietRefusal).toMatchObject({
      refusedFeedings: 3,
      ratedFeedings: 3,
      population: 'meal_record',
    });
  });

  it('keeps the count floor: two bowls fire nothing', () => {
    const facts = unmatchedCat(REFUSAL_MIN_RATED - 1);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
  });

  it('one matched feeding keeps the narrow population (round 1’s condition, unchanged)', () => {
    const matched = feeding({
      eventId: 'matched',
      occurredAt: at(day(1), 8),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
    });
    const facts = unmatchedCat(UNHYDRATED_SET_FLOOR - 1, [matched]);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
    // And with no match at all, the same nine bowls speak.
    expect(unmatchedCat(UNHYDRATED_SET_FLOOR - 1).rangeRefusal?.population).toBe('meal_record');
  });

  it('leaves allowedSetUnavailable on its own ten-feeding floor', () => {
    expect(unmatchedCat(UNHYDRATED_SET_FLOOR - 1).allowedSetUnavailable).toBe(false);
    expect(unmatchedCat(UNHYDRATED_SET_FLOOR).allowedSetUnavailable).toBe(true);
  });
});

// CUL-1993, ruling (a) (PM, 2026-10-18), widened past the recency window by CUL-2015
// (PM, 2026-10-19): once the meal-record fallback has fired, it holds until REFUSAL_MIN_RATED recent ratings at least
// half finished say otherwise. S2 is the executed counterexample from PR-25's pass.
describe('CUL-1993 — one recognised bowl never takes back a refusal warning', () => {
  const day = (n: number) => `2026-07-${String(n).padStart(2, '0')}`;
  const unmatched = (i: number, intakeRating: string | null = 'refused') =>
    feeding({
      eventId: `u${i}`,
      occurredAt: at(day(i), 18),
      foodItemId: 'dry-duck-rephotographed',
      foodKey: 'royal caninduck dry kibble',
      intakeRating,
    });
  const matched = (id: string, n: number, intakeRating: string | null, hour = 18) =>
    feeding({
      eventId: id,
      occurredAt: at(day(n), hour),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
      intakeRating,
    });
  const cat = (feedings: TrialFeeding[], nowDay: number) =>
    computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings,
      nowMs: new Date(2026, 6, nowDay, 20).getTime(),
    });
  /** Unmatched refusals on days 1..n — the fallback fires once n reaches the floor. */
  const refusing = (n: number) => Array.from({ length: n }, (_, i) => unmatched(i + 1));

  it('S2 — a matched REFUSED bowl on day 4 keeps the warning on the meal record', () => {
    const facts = cat([...refusing(3), matched('m4', 4, 'refused')], 4);
    expect(facts.trialDietRefusal).toMatchObject({
      refusedFeedings: 4,
      ratedFeedings: 4,
      population: 'meal_record',
    });
    expect(facts.rangeRefusal?.population).toBe('meal_record');
  });

  it('S2 — a matched UNRATED bowl on day 4 keeps the warning', () => {
    const facts = cat([...refusing(3), matched('m4', 4, null)], 4);
    expect(facts.trialDietRefusal).toMatchObject({
      refusedFeedings: 3,
      ratedFeedings: 3,
      population: 'meal_record',
    });
  });

  it('unrated feedings never stand it down, however many', () => {
    const unrated = Array.from({ length: 10 }, (_, i) => matched(`m${i}`, 4 + (i % 5), null, 8 + i));
    const facts = cat([...refusing(3), ...unrated], 8);
    expect(facts.trialDietRefusal?.population).toBe('meal_record');
    expect(facts.rangeRefusal?.population).toBe('meal_record');
  });

  it('stands down once the meal record says eating and the now-fact has stopped — not at the tie', () => {
    const finished = (k: number) =>
      Array.from({ length: k }, (_, i) => matched(`f${i}`, 4 + i, 'all'));
    // Three refused, four finished: 4 of 7 clears 1 - REFUSAL_SHARE and the now-fact
    // (3 of 7) no longer fires.
    const released = cat([...refusing(3), ...finished(4)], 7);
    expect(released.trialDietRefusal).toBeNull();
    expect(released.rangeRefusal).toBeNull();
    expect(released.recentRatedFeedings).toBe(4); // the narrow population speaks again
    // The tie: 3 of 6 is both "half finished" and "half unfinished". The now-fact still
    // fires over the meal record, so the hold keeps it (the second adversarial pass).
    const tie = cat([...refusing(3), ...finished(3)], 6);
    expect(tie.trialDietRefusal).toMatchObject({ refusedFeedings: 3, ratedFeedings: 6, population: 'meal_record' });
    // Below the stand-down's count: 2 of 5 finished.
    expect(cat([...refusing(3), ...finished(2)], 5).trialDietRefusal?.population).toBe('meal_record');
  });

  it('a matched bowl on the same minute as a refusal does not cut that refusal', () => {
    const facts = cat([...refusing(3), matched('m3', 3, null)], 4);
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 3, population: 'meal_record' });
  });

  it('a fallback that never fired is unchanged: below the floor, one match keeps the narrow lane', () => {
    const facts = cat([...refusing(REFUSAL_MIN_RATED - 1), matched('m3', 3, 'refused')], 3);
    // Narrow: one rated trial-diet feeding, below every floor.
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
    expect(facts.recentRatedFeedings).toBe(1);
  });

  it('a match that came FIRST is unchanged (B-579’s partial miss, still B-529’s)', () => {
    const facts = cat([matched('m0', 1, null, 8), ...refusing(3)], 3);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
  });

  it('holds while the fallback spoke inside the window, even as its first refusals age out', () => {
    // Refusals on days 1–3, a match on day 4, read on day 15: day 1 has left today's
    // window, but the fallback was speaking on day 4, which has not (the second pass).
    const record = [...refusing(3), matched('m4', 4, 'refused')];
    const facts = cat(record, 15);
    expect(facts.trialDietRefusal).toMatchObject({ refusedFeedings: 3, population: 'meal_record' });
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 4, population: 'meal_record' });
    // The match's day is the last day inside the window: still held.
    expect(cat(record, 4 + REFUSAL_WINDOW_DAYS - 1).rangeRefusal?.population).toBe('meal_record');
  });

  it('unrated bowls never stand it down once only the range fact is left', () => {
    // Read on day 15: day 1 has aged out of today's window, so the now-fact over the
    // meal record no longer fires and only the stand-down can release the hold.
    const unrated = Array.from({ length: 10 }, (_, i) => matched(`m${i}`, 4 + i, null));
    const facts = cat([...refusing(3), ...unrated], 15);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 3, population: 'meal_record' });
  });

  it('measures the fallback over the window that ended at the match, so old finished bowls do not dilute it', () => {
    // Five finished unmatched bowls on days 1–5, refusals on days 20–22, a match on 23.
    // The match's window opens on day 10, so the fallback was speaking 3 of 3.
    const early = Array.from({ length: 5 }, (_, i) => unmatched(i + 1, 'all'));
    const late = [20, 21, 22].map((d) => unmatched(d));
    const facts = cat([...early, ...late, matched('m23', 23, 'refused')], 23);
    expect(facts.trialDietRefusal).toMatchObject({ refusedFeedings: 4, population: 'meal_record' });
  });

  it('leaves the lane on the trial diet while the trial diet fires for itself, run line and all', () => {
    // Three unmatched refusals, then four matched refusals with one finished rival bowl
    // between them: the narrow now-fact fires 4 of 4 with a run, so nothing is held.
    const rival = feeding({ eventId: 'r', occurredAt: at(day(5), 8), foodItemId: 'tuna', foodKey: 'tuna', intakeRating: 'all' });
    const facts = cat(
      [...refusing(3), matched('m4', 4, 'refused'), rival, matched('m5', 5, 'refused'), matched('m6', 6, 'refused'), matched('m7', 7, 'refused')],
      7,
    );
    expect(facts.trialDietRefusal).toMatchObject({ refusedFeedings: 4, population: 'trial_diet' });
    expect(facts.trialDietRefusal?.run?.feedings).toBe(4);
  });

  it('never trades a firing trial-diet range fact for a diluted meal-record one', () => {
    // The second pass's record: rival bowls finished twice a day on days 1–7, rival
    // refusals on days 20–21, matched refusals on days 22–23 inside 12 hours (so the
    // narrow now-fact misses its span), read on day 35. The narrow range fact fires.
    const rivalAt = (id: string, d: number, h: number, intakeRating: string) =>
      feeding({ eventId: id, occurredAt: at(day(d), h), foodItemId: 'tuna', foodKey: 'tuna', intakeRating });
    const early = Array.from({ length: 14 }, (_, i) => rivalAt(`e${i}`, 1 + Math.floor(i / 2), i % 2 ? 20 : 8, 'all'));
    const record = [
      ...early,
      rivalAt('r1', 20, 8, 'refused'),
      rivalAt('r2', 20, 20, 'refused'),
      rivalAt('r3', 21, 8, 'refused'),
      matched('m1', 22, 'refused', 23),
      matched('m2', 23, 'refused', 1),
      matched('m3', 23, 'refused', 2),
    ];
    const facts = cat(record, 35);
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 3, population: 'trial_diet' });
  });

  // CUL-2015, ruling (a) (PM, 2026-10-19): the hold has no recency scope. A fallback
  // that last spoke before today's window is held, in the past tense, until the
  // stand-down. This was the KNOWN LIMIT test that matched main.
  it('CUL-2015 — a fallback that last spoke before today’s window is held, not withdrawn', () => {
    const aged = cat([...refusing(3), matched('m4', 4, null)], 4 + REFUSAL_WINDOW_DAYS);
    expect(aged.trialDietRefusal).toBeNull();
    expect(aged.rangeRefusal).toMatchObject({ refusedFeedings: 3, ratedFeedings: 3, population: 'meal_record' });
    expect(aged.rangeRefusal?.history?.unfinishedInRecentWindow).toBe(false);
  });

  it('CUL-2015 — the executed record: 20 refusals, then two weeks of recognised unrated bowls', () => {
    // Unmatched refusals on days 1–20, matched unrated bowls on days 21–34, read on
    // day 35. With no match the card shows 20 of 20 in the past tense; so must this.
    const unrated = Array.from({ length: 14 }, (_, i) => matched(`m${i}`, 21 + i, null));
    const record = [...refusing(20), ...unrated];
    const facts = cat(record, 35);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 20, ratedFeedings: 20, population: 'meal_record' });
    // The same record with no recognised bowl at all says the same thing.
    const unmatchedOnly = cat(refusing(20), 35);
    expect(unmatchedOnly.rangeRefusal).toMatchObject({ refusedFeedings: 20, ratedFeedings: 20, population: 'meal_record' });
  });

  it('CUL-2015 — refusals that were already past tense at the first match are held (the range fact)', () => {
    // Refusals on days 1–3, the first recognised bowl on day 30: the window that ended
    // at the match holds no refusal, so only the range fact was speaking. It still was.
    const facts = cat([...refusing(3), matched('m30', 30, null)], 31);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 3, population: 'meal_record' });
  });

  it('CUL-2015 — past the window, only the stand-down releases it', () => {
    // Refusals on days 1–3, then four finished recognised bowls on days 30–33, read on
    // day 33: four recent ratings, all finished, so the meal record says eating.
    const finished = Array.from({ length: 4 }, (_, i) => matched(`f${i}`, 30 + i, 'all'));
    const released = cat([...refusing(3), ...finished], 33);
    expect(released.trialDietRefusal).toBeNull();
    expect(released.rangeRefusal).toBeNull();
    expect(released.recentRatedFeedings).toBe(4); // the narrow population speaks again
    // Two finished bowls is below the stand-down's count: still held.
    const twoFinished = cat([...refusing(3), ...finished.slice(0, 2)], 31);
    expect(twoFinished.rangeRefusal?.population).toBe('meal_record');
  });

  it('CUL-2015 — the trial diet’s own range fact keeps the lane, run line and all', () => {
    // The pass-1 record: unmatched refusals days 1–3, matched refusals days 4–5, one
    // finished unmatched bowl on day 10, a matched refusal on day 30, read on day 30.
    // The narrow range fact fires 3 of 3 with a run; holding traded it for a diluted
    // meal-record fact with no run.
    const rivalAte = unmatched(10, 'all');
    const facts = cat([...refusing(3), matched('m4', 4, 'refused'), matched('m5', 5, 'refused'), rivalAte, matched('m30', 30, 'refused')], 30);
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 3, ratedFeedings: 3, population: 'trial_diet' });
    expect(facts.rangeRefusal?.run?.feedings).toBe(3);
  });

  it('CUL-2015 — inside the window, a live meal-record now-fact still holds over a trial-diet range fact', () => {
    // Unmatched refusals days 1–3, then three matched refusals inside 12 hours across
    // the midnight into day 5 (two days, so the narrow range fact fires; the narrow
    // now-fact misses its span), read on day 5: the meal record fires in the present
    // tense, so it keeps speaking.
    const facts = cat([...refusing(3), matched('m4', 4, 'refused', 22), matched('m5a', 5, 'refused', 1), matched('m5b', 5, 'refused', 2)], 5);
    expect(cat([matched('m4', 4, 'refused', 22), matched('m5a', 5, 'refused', 1), matched('m5b', 5, 'refused', 2)], 5).rangeRefusal)
      .toMatchObject({ population: 'trial_diet' }); // the narrow range fact does fire on its own
    expect(facts.trialDietRefusal).toMatchObject({ refusedFeedings: 6, population: 'meal_record' });
  });

  it('CUL-2015 — inside the window, a trial-diet range fact under the span guard does not unhold the meal record', () => {
    // Adversarial pass 2 (P1): unmatched refusals days 2–4, matched refusals across one
    // midnight on days 15–16 inside 12 hours, read on day 18. The narrow range fact
    // fires 3 of 3 but the card withholds it (span); the meal record must keep 6 of 6.
    const at2 = (id: string, n: number, h: number) =>
      feeding({ eventId: id, occurredAt: at(day(n), h), foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused' });
    const record = [unmatched(2), unmatched(3), unmatched(4), at2('m15', 15, 23), at2('m16a', 16, 1), at2('m16b', 16, 2)];
    const facts = cat(record, 18);
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 6, ratedFeedings: 6, population: 'meal_record' });
    expect(facts.rangeRefusalSpansEpisodes).toBe(true);
  });

  it('CUL-2015 — past the window, a firing trial-diet range fact keeps its run whatever the meal record says now', () => {
    // Adversarial pass 2 (P3b): unmatched refusals days 1–3, nine finished unmatched
    // bowls on day 16, matched refusals on day 15 and three on day 20, unmatched
    // refusals days 25–26 and a finished one late on day 26, read on day 30. The meal
    // record's now-fact fires, but holding on it dropped the trial diet's 4 of 4 and
    // its run for a run-less 5 of 6.
    const finishedRival = Array.from({ length: 9 }, (_, i) =>
      feeding({ eventId: `fin${i}`, occurredAt: at(day(16), 1 + i), foodItemId: 'dry-duck-rephotographed', foodKey: 'royal caninduck dry kibble', intakeRating: 'all' }),
    );
    const late = feeding({ eventId: 'x26', occurredAt: at(day(26), 21), foodItemId: 'dry-duck-rephotographed', foodKey: 'royal caninduck dry kibble', intakeRating: 'all' });
    const record = [
      ...refusing(3),
      ...finishedRival,
      matched('m15', 15, 'refused'),
      matched('m20a', 20, 'refused', 1),
      matched('m20b', 20, 'refused', 8),
      matched('m20c', 20, 'refused', 23),
      unmatched(25),
      unmatched(26),
      late,
    ];
    const facts = cat(record, 30);
    expect(facts.rangeRefusal).toMatchObject({ refusedFeedings: 4, ratedFeedings: 4, population: 'trial_diet' });
    expect(facts.rangeRefusal?.run?.feedings).toBe(4);
  });

  it('CUL-2015 — the pre-match now-fact is measured over the window that ended at the match', () => {
    // Finished unmatched bowls days 1–5, unmatched refusals days 20–22, a matched
    // unrated bowl on day 23, unmatched refusals days 38–40, read on day 40. Measured
    // over the match's window the meal record was speaking 3 of 3; over today's it
    // would not have been, and the live refusals this week would sit on the trial diet.
    const early = Array.from({ length: 5 }, (_, i) => unmatched(i + 1, 'all'));
    const mid = [20, 21, 22].map((d) => unmatched(d));
    const late = [38, 39, 40].map((d) =>
      feeding({ eventId: `q${d}`, occurredAt: at(day(d), 8), foodItemId: 'dry-duck-rephotographed', foodKey: 'royal caninduck dry kibble', intakeRating: 'refused' }),
    );
    const facts = cat([...early, ...mid, matched('m23', 23, null), ...late], 40);
    expect(facts.trialDietRefusal).toMatchObject({ refusedFeedings: 3, population: 'meal_record' });
  });

  it('CUL-2015 — a pre-match record that never fired still lets the trial diet speak, however old', () => {
    const facts = cat([...refusing(REFUSAL_MIN_RATED - 1), matched('m30', 30, 'refused')], 31);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal).toBeNull();
    expect(facts.recentRatedFeedings).toBe(1);
  });
});

describe('R2 · CUL-54(a) — the range fact carries its own dates', () => {
  // Three refusals on Jul 1 (08:00, 20:00) and Jul 2 (08:00): two days, 24h span, so
  // the range fact holds; one recent day at most, so the now-fact never does.
  const REFUSALS = [at('2026-07-01', 8), at('2026-07-01', 20), at('2026-07-02', 8)];
  /** The last day whose window still holds Jul 2: window start = today - (W - 1). */
  const LAST_RECENT_DAY = 2 + REFUSAL_WINDOW_DAYS - 1;

  function refusedThenQuiet(nowDay: number, extra: TrialFeeding[] = []) {
    return computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: [
        ...REFUSALS.map((occurredAt, i) =>
          feeding({
            eventId: `r${i}`,
            occurredAt,
            foodItemId: DRY_DUCK.foodItemId,
            foodKey: DRY_DUCK.foodKey,
            intakeRating: 'refused',
          }),
        ),
        ...extra,
      ],
      nowMs: new Date(2026, 6, nowDay, 20).getTime(),
    });
  }

  it('an unfinished feeding on the window’s first day is recent', () => {
    const facts = refusedThenQuiet(LAST_RECENT_DAY);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal?.history?.unfinishedInRecentWindow).toBe(true);
  });

  it('one day later it is not, and the dates are the refusal days', () => {
    const facts = refusedThenQuiet(LAST_RECENT_DAY + 1);
    expect(facts.trialDietRefusal).toBeNull();
    expect(facts.rangeRefusal?.history).toEqual({
      firstUnfinishedDayIndex: localDayIndexOf('2026-07-01'),
      lastUnfinishedDayIndex: localDayIndexOf('2026-07-02'),
      ratedSinceLastUnfinished: 0,
      ratedMealsSinceLastUnfinished: 0,
      unfinishedInRecentWindow: false,
      unfinishedSinceElsewhere: false,
    });
  });

  it('counts the rated feedings after the last refusal, and only those', () => {
    const later = feeding({
      eventId: 'ate',
      occurredAt: at('2026-07-05'),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
      intakeRating: 'all',
    });
    const unrated = feeding({
      eventId: 'unrated',
      occurredAt: at('2026-07-06'),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
    });
    const facts = refusedThenQuiet(LAST_RECENT_DAY + 1, [later, unrated]);
    expect(facts.rangeRefusal?.history?.ratedSinceLastUnfinished).toBe(1);
  });

  it('a recent FINISHED rating is not an unfinished one', () => {
    const ate = feeding({
      eventId: 'ate-recent',
      occurredAt: at(`2026-07-${LAST_RECENT_DAY + 1}`),
      foodItemId: DRY_DUCK.foodItemId,
      foodKey: DRY_DUCK.foodKey,
      intakeRating: 'all',
    });
    const facts = refusedThenQuiet(LAST_RECENT_DAY + 1, [ate]);
    expect(facts.rangeRefusal?.history?.unfinishedInRecentWindow).toBe(false);
    expect(facts.rangeRefusal?.history?.ratedSinceLastUnfinished).toBe(1);
  });

  it('a refused meal of another food inside the window keeps it recent; a finished one is counted as rated since', () => {
    const rival = (rating: string) => feeding({
      eventId: `rival-${rating}`,
      occurredAt: at(`2026-07-${LAST_RECENT_DAY + 1}`),
      foodItemId: 'rival',
      foodKey: 'rival kibble',
      intakeRating: rating,
    });
    const refused = refusedThenQuiet(LAST_RECENT_DAY + 1, [rival('refused')]);
    expect(refused.rangeRefusal?.population).toBe('trial_diet');
    expect(refused.rangeRefusal?.history?.unfinishedInRecentWindow).toBe(true);
    const finished = refusedThenQuiet(LAST_RECENT_DAY + 1, [rival('all')]);
    expect(finished.rangeRefusal?.history).toMatchObject({
      unfinishedInRecentWindow: false,
      ratedSinceLastUnfinished: 0,
      ratedMealsSinceLastUnfinished: 1,
    });
  });

  // The second adversarial pass's S1d: trial-diet refusals, two finished, then a run
  // of refused bowls of a re-photographed bag, all before the window.
  it('a later unfinished meal of another food marks the dated refusals as not the latest', () => {
    const later = [4, 5, 6].map((d) => feeding({
      eventId: `bag-${d}`,
      occurredAt: at(`2026-07-0${d}`),
      foodItemId: 'dry-duck-rephotographed',
      foodKey: 'royal caninduck dry kibble',
      intakeRating: 'refused',
    }));
    const facts = refusedThenQuiet(LAST_RECENT_DAY + 10, later);
    expect(facts.rangeRefusal?.population).toBe('trial_diet');
    expect(facts.rangeRefusal?.history).toMatchObject({
      unfinishedInRecentWindow: false,
      unfinishedSinceElsewhere: true,
    });
  });

  it('a treat counts: refused today keeps it recent; finished since is something rated', () => {
    const treat = (rating: string, d: number) => feeding({
      eventId: `treat-${rating}`,
      occurredAt: at(`2026-07-${d}`),
      foodItemId: 'chew',
      foodKey: 'chew',
      foodType: 'treat',
      intakeRating: rating,
    });
    const refusedToday = refusedThenQuiet(LAST_RECENT_DAY + 1, [treat('refused', LAST_RECENT_DAY + 1)]);
    expect(refusedToday.rangeRefusal?.history?.unfinishedInRecentWindow).toBe(true);
    const refusedEarlier = refusedThenQuiet(LAST_RECENT_DAY + 10, [treat('refused', 5)]);
    expect(refusedEarlier.rangeRefusal?.history).toMatchObject({
      unfinishedInRecentWindow: false,
      unfinishedSinceElsewhere: true,
    });
    const finished = refusedThenQuiet(LAST_RECENT_DAY + 1, [treat('all', 5)]);
    expect(finished.rangeRefusal?.history).toMatchObject({
      unfinishedInRecentWindow: false,
      unfinishedSinceElsewhere: false,
      ratedSinceLastUnfinished: 0,
      ratedMealsSinceLastUnfinished: 1,
    });
  });

  it('is never set on the now-fact', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: [at('2026-07-09', 8), at('2026-07-09', 20), at('2026-07-10', 8)].map((occurredAt, i) =>
        feeding({
          eventId: `n${i}`,
          occurredAt,
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: 'refused',
        }),
      ),
      nowMs: new Date(2026, 6, 10, 20).getTime(),
    });
    expect(facts.trialDietRefusal).not.toBeNull();
    expect(facts.trialDietRefusal?.history).toBeUndefined();
  });
});

describe('R4 · CUL-57 — the trailing run of refused or picked ratings', () => {
  const NOW = new Date(2026, 6, 20, 20).getTime();
  function rated(entries: Array<[Date, string | null]>, nowMs = NOW) {
    return computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: entries.map(([when, rating], i) =>
        feeding({
          eventId: `f${i}`,
          occurredAt: when.toISOString(),
          foodItemId: DRY_DUCK.foodItemId,
          foodKey: DRY_DUCK.foodKey,
          intakeRating: rating,
        }),
      ),
      nowMs,
    });
  }
  const jul = (d: number, h: number, m = 0) => new Date(2026, 6, d, h, m);
  const runOf = (f: ReturnType<typeof rated>) => f.trialDietRefusal?.run ?? f.rangeRefusal?.run ?? null;

  it('three refused-or-picked feedings across a day make a run, dated at its first', () => {
    const facts = rated([
      [jul(18, 18), 'refused'],
      [jul(19, 8), 'picked'],
      [jul(19, 18), 'refused'],
    ]);
    expect(runOf(facts)).toEqual({
      feedings: 3,
      startedAt: jul(18, 18).toISOString(),
      startDayIndex: localDayIndexOf('2026-07-18'),
    });
    // One population, so both facts carry the same run.
    expect(facts.rangeRefusal?.run).toEqual(facts.trialDietRefusal?.run);
  });

  // The ruling's adversarial counterexample R4 #3: under the narrow population a
  // finished topper is not in the run, so it neither breaks it nor joins it.
  it('a finished topper does not break a trial-diet run', () => {
    const facts = computeTrialFacts({
      trial: { ...TRIAL, species: 'cat' },
      allowedFoods: [DRY_DUCK],
      feedings: [
        ...[jul(18, 18), jul(19, 8), jul(19, 18)].map((when, i) => feeding({
          eventId: `d${i}`, occurredAt: when.toISOString(),
          foodItemId: DRY_DUCK.foodItemId, foodKey: DRY_DUCK.foodKey, intakeRating: 'refused',
        })),
        feeding({
          eventId: 'topper', occurredAt: jul(19, 19).toISOString(),
          foodItemId: 'tuna', foodKey: 'tuna topper', intakeRating: 'all',
        }),
      ],
      nowMs: NOW,
    });
    expect(facts.trialDietRefusal?.population).toBe('trial_diet');
    expect(runOf(facts)?.feedings).toBe(3);
  });

  it('two members are not a run', () => {
    // Two members a full 22h apart, so only the count floor can refuse them.
    const facts = rated([
      [jul(17, 18), 'refused'],
      [jul(18, 8), 'some'],
      [jul(18, 20), 'picked'],
      [jul(19, 18), 'refused'],
    ]);
    expect(facts.rangeRefusal).not.toBeNull();
    expect(runOf(facts)).toBeNull();
  });

  it('a Some ends the run; an unrated feeding does not', () => {
    const broken = rated([
      [jul(17, 18), 'refused'],
      [jul(18, 8), 'refused'],
      [jul(18, 18), 'some'],
      [jul(19, 8), 'refused'],
      [jul(19, 18), 'refused'],
    ]);
    expect(runOf(broken)).toBeNull();
    const skipped = rated([
      [jul(18, 18), 'refused'],
      [jul(19, 8), null],
      [jul(19, 12), 'picked'],
      [jul(19, 18), 'refused'],
    ]);
    expect(runOf(skipped)?.feedings).toBe(3);
  });

  it('spans at least twelve hours, and not a minute less', () => {
    const SPAN_H = REFUSAL_MIN_SPAN_MS / 3_600_000;
    // A refused Jul 17 keeps the range fact firing (two days); the Jul 18 'all'
    // ends the run, so the run is exactly the three Jul 19 members.
    const withRunFrom = (startMinute: number) =>
      rated([
        [jul(17, 18), 'refused'],
        [jul(18, 18), 'all'],
        [jul(19, 6, startMinute), 'refused'],
        [jul(19, 12), 'refused'],
        [jul(19, 6 + SPAN_H), 'refused'],
      ]);
    const exact = withRunFrom(0);
    expect(exact.rangeRefusal).not.toBeNull();
    expect(runOf(exact)?.feedings).toBe(3);
    const minuteShort = withRunFrom(1);
    expect(minuteShort.rangeRefusal).not.toBeNull();
    expect(runOf(minuteShort)).toBeNull();
  });

  it('its latest member must be inside the recency window', () => {
    // Window start for a Jul 20 read: Jul 20 - (W - 1).
    const firstRecent = 20 - (REFUSAL_WINDOW_DAYS - 1);
    const inside = rated([
      [jul(firstRecent - 2, 18), 'refused'],
      [jul(firstRecent - 1, 18), 'refused'],
      [jul(firstRecent, 18), 'refused'],
    ]);
    expect(runOf(inside)?.feedings).toBe(3);
    const outside = rated([
      [jul(firstRecent - 3, 18), 'refused'],
      [jul(firstRecent - 2, 18), 'refused'],
      [jul(firstRecent - 1, 18), 'refused'],
    ]);
    expect(outside.rangeRefusal).not.toBeNull();
    expect(runOf(outside)).toBeNull();
  });
});
