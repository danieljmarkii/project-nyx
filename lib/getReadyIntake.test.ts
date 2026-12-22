// CUL-2965: the visit page's device eating row carries the floor's ask whenever the device's
// own check meets the floor for any species but a dog. Driven through the REAL detector
// (C-35): the flags are what `detectIntakeDecline` returns over a meal record.

jest.mock('./supabase', () => ({ supabase: {} }));
jest.mock('./analytics', () => ({
  ...jest.requireActual('./analytics'),
  getIntakeDecline: jest.fn(),
}));

import { detectIntakeDecline, getIntakeDecline, type AnalyticsMeal, type IntakeDeclineFlag } from './analytics';
import { intakeDeclineFacts } from './dietTrialFacts';
import { DEFERENTIAL_ASK, FLOOR_ASK } from './incidentAskWords';
import { NO_GOOD_MEAL_CLAUSE } from './signalCopy';
import { BELOW_FLOOR_WORD_ASK, intakeBelowFloorOf, intakeFloorOf, readVisitIntakeDecline, visitDeclinesFor, visitIntakeDeclines, withUncheckedFloor } from './getReadyIntake';
import { allFromBefore, carryUnanswered } from './worthRaisingCarry';
import { buildWorthRaising, type WorthRaising, type WorthRaisingInput } from './getReady';
import { refusedThenVomitedSentence, templateIntakeDecline } from '../supabase/functions/generate-signal/phrasing';
import type { IntakeDeclineFinding as ServerIntakeDeclineFinding } from '../supabase/functions/generate-signal/detection';

const HOUR = 3_600_000;
const MINUTE = 60_000;
// The detector is handed this clock and an explicit zone, so nothing here reads the real one.
const NOW = Date.parse('2026-11-08T20:00:00Z');

const meal = (ms: number, intakeRating: string): AnalyticsMeal =>
  ({ ms, foodItemId: 'f1', foodLabel: 'Kibble', foodType: 'meal', primaryProtein: 'chicken', intakeRating }) as AnalyticsMeal;

/** Nine days of "All", the last `minutesAgo` before NOW, then "Some" at 08:00 and 18:00 today. */
function lowCat(minutesAgo: number): IntakeDeclineFlag[] {
  const lastAll = NOW - minutesAgo * MINUTE;
  const meals = [
    ...Array.from({ length: 9 }, (_, i) => meal(lastAll - i * 24 * HOUR, 'all')),
    meal(Date.parse('2026-11-08T08:00:00Z'), 'some'),
    meal(Date.parse('2026-11-08T18:00:00Z'), 'some'),
  ];
  const out = detectIntakeDecline({ timeZone: 'UTC', species: 'cat', nowMs: NOW, meals, freeFedSpans: [] });
  if (out.status !== 'watch') throw new Error('fixture: the detector did not fire');
  return out.flags;
}

/** Nine days of "All" ending `lastAllHours` ago, then every meal since refused. At 24 the not-eating
 *  floor (CUL-2394) replaces the all-refused card. */
function refusingCat(lastAllHours = 30): IntakeDeclineFlag[] {
  const meals = [
    ...Array.from({ length: 9 }, (_, i) => meal(NOW - lastAllHours * HOUR - i * 24 * HOUR, 'all')),
    meal(NOW - 20 * HOUR, 'refused'),
    meal(NOW - 12 * HOUR, 'refused'),
    meal(NOW - 2 * HOUR, 'refused'),
  ];
  const out = detectIntakeDecline({ timeZone: 'UTC', species: 'cat', nowMs: NOW, meals, freeFedSpans: [] });
  if (out.status !== 'watch') throw new Error('fixture: the detector did not fire');
  return out.flags;
}

describe('the device row asks for the call once the cat is a full day past a good meal', () => {
  it('23h59 after the last All: the fact alone, as before (the floor is not yet met)', () => {
    const flags = lowCat(23 * 60 + 59);
    expect(flags.map((f) => [f.trigger, f.noGoodMeal24h])).toEqual([['consecutive_low', false]]);
    const [row] = visitIntakeDeclines(flags, 'cat', 'Kiki');
    expect(row.floor).toBeNull();
    expect(row.headline).toBe('Kiki has eaten less than usual today.');
  });

  it('24h01 after the last All: the floor, in the Signal’s re-timed words', () => {
    const flags = lowCat(24 * 60 + 1);
    expect(flags.map((f) => [f.trigger, f.noGoodMeal24h])).toEqual([['consecutive_low', true]]);
    const [row] = visitIntakeDeclines(flags, 'cat', 'Kiki');
    // The same sentence `intakeSentenceAt` gives the Signal's card re-timed to the floor.
    expect(row.floor?.sentence).toBe(`Kiki has eaten less than usual today, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`);
    expect(row.floor?.signalTail).toBe(` Kiki ${NO_GOOD_MEAL_CLAUSE}, so ${FLOOR_ASK.inline}.`);
  });

  it('every meal refused: each row takes the floor, the refusal with the ask after it', () => {
    const rows = visitIntakeDeclines(refusingCat(), 'cat', 'Kiki');
    // CUL-2394: 30 hours past her last good meal, the not-eating floor is the card.
    expect(rows.map((r) => r.trigger)).toEqual(['sustained_refusal', 'refused_normal_food']);
    expect(rows[0].floor?.sentence).toBe(`Kiki hasn't eaten well at any meal you watched and rated in the 30 hours to now: 3 meals on 1 day. ${FLOOR_ASK.imperative}`);
    expect(rows[1].floor?.sentence).toBe(
      `Kiki just turned down Kibble, which Kiki normally eats, and ${NO_GOOD_MEAL_CLAUSE} — ${FLOOR_ASK.inline}.`,
    );
  });

  it('the sustained-refusal floor asks too, and the 24-hour clause is never added to a refusal', () => {
    const floor = intakeFloorOf({ trigger: 'sustained_refusal', headline: 'Kiki hasn’t eaten well at any meal you watched and rated lately.' }, 'cat', 'Kiki', false);
    expect(floor?.sentence).toBe(`Kiki hasn’t eaten well at any meal you watched and rated lately. ${FLOOR_ASK.imperative}`);
    expect(floor?.sentence).not.toContain(NO_GOOD_MEAL_CLAUSE);
  });

  it('a dog keeps the fact alone, at 24h01 and with every meal refused', () => {
    expect(visitIntakeDeclines(lowCat(24 * 60 + 1), 'dog', 'Rex').map((r) => r.floor)).toEqual([null]);
    expect(visitIntakeDeclines(refusingCat(), 'dog', 'Rex').map((r) => r.floor)).toEqual([null, null]);
  });

  it('an `other` pet follows the every-species-but-a-dog rule', () => {
    expect(visitIntakeDeclines(lowCat(24 * 60 + 1), 'other', 'Pip')[0].floor?.sentence).toContain(FLOOR_ASK.inline);
  });

  it('a 24-hour fact nobody checked counts as met for a cat (it can only add the floor)', () => {
    const [fact] = intakeDeclineFacts(lowCat(23 * 60 + 59), 'Kiki');
    // The trial input's copy carries no `floor` at all: unchecked.
    expect(withUncheckedFloor(fact, 'cat', 'Kiki').floor?.sentence).toContain(FLOOR_ASK.inline);
    expect(withUncheckedFloor(fact, 'dog', 'Kiki').floor).toBeNull();
    // A decline the pet's read already checked is left as its read said.
    const checked = visitIntakeDeclines(lowCat(23 * 60 + 59), 'cat', 'Kiki')[0];
    expect(withUncheckedFloor(checked, 'cat', 'Kiki')).toBe(checked);
  });

  it('an unknown decline (no trigger) meets the floor for any species but a dog, whatever the check says (CUL-2982)', () => {
    for (const species of ['cat', 'other', null, undefined] as const) {
      for (const noGoodMeal24h of [true, false, undefined]) {
        expect(intakeFloorOf({ trigger: null, headline: 'Kiki is off her food.' }, species, 'Kiki', noGoodMeal24h)).toEqual({
          sentence: `Kiki is off her food. ${FLOOR_ASK.imperative}`,
          signalTail: ` ${FLOOR_ASK.imperative}`,
        });
      }
    }
    expect(intakeFloorOf({ trigger: null, headline: 'Rex is off his food.' }, 'dog', 'Rex', undefined)).toBeNull();
  });
});

describe('readVisitIntakeDecline', () => {
  const pet = { id: 'pet-kiki', name: 'Kiki', species: 'cat' as const };

  it('maps the detector’s answer with its floor', async () => {
    (getIntakeDecline as jest.Mock).mockResolvedValueOnce({ status: 'watch', flags: lowCat(24 * 60 + 1) });
    const rows = await readVisitIntakeDecline(pet, NOW);
    expect(rows?.[0].floor?.sentence).toContain(FLOOR_ASK.inline);
    expect(getIntakeDecline).toHaveBeenLastCalledWith('pet-kiki', 'cat', NOW);
  });

  it('no decline is [], and a check that threw is null, never [] (CUL-1972)', async () => {
    (getIntakeDecline as jest.Mock).mockResolvedValueOnce({ status: 'none' });
    expect(await readVisitIntakeDecline(pet, NOW)).toEqual([]);
    jest.spyOn(console, 'error').mockImplementationOnce(() => {});
    (getIntakeDecline as jest.Mock).mockRejectedValueOnce(new Error('db closed'));
    expect(await readVisitIntakeDecline(pet, NOW)).toBeNull();
  });
});

describe('the pet read threw and only the trial input holds the decline (adversarial pass 1, B4)', () => {
  // The trial loader's copy of the decline: the shipped facts, with no 24-hour fact behind them.
  const trial = () => ({ intakeDeclineHeadline: 'Kiki has eaten less than usual today.', intakeDeclineFacts: intakeDeclineFacts(lowCat(23 * 60 + 59), 'Kiki') });

  it('a cat’s row asks for the call: nobody checked the 24 hours, so the floor counts as met', () => {
    const [row] = visitDeclinesFor(null, trial(), 'cat', 'Kiki');
    expect(row.floor?.sentence).toContain(FLOOR_ASK.inline);
  });

  it('a dog’s row stays the fact', () => {
    expect(visitDeclinesFor(null, trial(), 'dog', 'Rex').map((r) => r.floor)).toEqual([null]);
  });

  it('a pet read that answered keeps its own verdict over the trial copy', () => {
    const pet = visitIntakeDeclines(lowCat(23 * 60 + 59), 'cat', 'Kiki');
    expect(visitDeclinesFor(pet, trial(), 'cat', 'Kiki').map((r) => r.floor)).toEqual([null]);
  });
});

describe('a carried device row takes the floor once its read stops answering (adversarial pass 1, B1)', () => {
  // Built at 23h59: checked, not yet on the floor, so the row is the fact alone.
  const before = (): WorthRaising => {
    const [d] = visitIntakeDeclines(lowCat(23 * 60 + 59), 'cat', 'Kiki');
    return {
      rows: [{ id: 'intake-consecutive_low', text: d.headline, detail: null, source: 'intake', sourceLabel: 'from the record', isSafety: true, floorIfUnread: d.floorIfUnread }],
      signalUnavailable: false,
      intakeUnavailable: false,
    } as WorthRaising;
  };

  it('the 23h59 row is the fact, and its unread sentence is the floor', () => {
    expect(before().rows[0].text).toBe('Kiki has eaten less than usual today.');
    expect(before().rows[0].floorIfUnread).toContain(FLOOR_ASK.inline);
  });

  it('a rebuild whose device read did not answer carries it with the ask', () => {
    const next = { rows: [], signalUnavailable: false, intakeUnavailable: true } as unknown as WorthRaising;
    const out = carryUnanswered(before(), next, { petName: 'Kiki', nowMs: NOW + 2 * 24 * HOUR });
    expect(out.rows.map((r) => r.text)).toEqual([before().rows[0].floorIfUnread]);
  });

  it('a rebuild that threw carries it with the ask', () => {
    expect(allFromBefore(before(), { petName: 'Kiki', nowMs: NOW + 2 * 24 * HOUR }).rows[0].text).toContain(FLOOR_ASK.inline);
  });

  it('a carried row never repeats a new row that already says its floor (adversarial pass 2)', () => {
    const floored = before().rows[0].floorIfUnread as string;
    const next = {
      rows: [{ id: 'intake-consecutive_low', text: floored, detail: null, source: 'intake', sourceLabel: 'from the record', isSafety: true }],
      signalUnavailable: false,
      intakeUnavailable: true,
    } as unknown as WorthRaising;
    const out = carryUnanswered(before(), next, { petName: 'Kiki', nowMs: NOW + 2 * 24 * HOUR });
    expect(out.rows.map((r) => r.text)).toEqual([floored]);
  });

  it('a dog’s row has no unread floor, and is carried as the fact', () => {
    const [d] = visitIntakeDeclines(lowCat(24 * 60 + 1), 'dog', 'Rex');
    expect(d.floorIfUnread).toBeUndefined();
  });
});

// CUL-2971: below the floor the row is no longer the bare fact. It carries the ask Home's card gives
// the same decline: a dog's sustained refusal the deferential call today, every other decline the
// conditional word. Each tail is held to the SERVER's own sentence for that card (one source per
// fact), and driven through the real detector (C-35).
/** The quiet page: nothing but the device's declines (`lib/getReady.test.ts`'s default, C-35). */
const pageWithDeclines = (intakeDecline: WorthRaisingInput['intakeDecline']): WorthRaisingInput => ({
  findings: [],
  withholdFallingVomit: false,
  signalAnchor: { generatedAt: null, trial: null },
  screenSentences: new Map(),
  trialStrip: null,
  trialScreen: null,
  trialFacts: { status: 'unknown' },
  trialResponseCounts: null,
  intakeDecline,
  intakeUnavailable: false,
  rundown: {
    petName: 'Rex',
    generatedAtMs: NOW,
    tiles: [{ key: 'weight', label: 'Weight', value: '30.0–30.4 kg', tap: null }],
    pastMedications: [],
    facts: { courses: [], medItemNames: new Map(), lastVisitAt: null, weighIns: [{ weightKg: 30.2, occurredAt: new Date(NOW - 5 * 24 * HOUR).toISOString() }] },
  },
  nowMs: NOW,
} as WorthRaisingInput);

describe('below the floor the device row carries the ask Home gives that pet', () => {
  /** Eight meals refused over the last 72 hours: the sustained-refusal floor. */
  function refusing72h(species: 'dog' | 'cat'): IntakeDeclineFlag[] {
    const meals = Array.from({ length: 8 }, (_, i) => meal(NOW - 2 * HOUR - i * 9 * HOUR, 'refused'));
    const out = detectIntakeDecline({ timeZone: 'UTC', species, nowMs: NOW, meals, freeFedSpans: [] });
    if (out.status !== 'watch') throw new Error('fixture: the detector did not fire');
    return out.flags;
  }

  const pageWith = pageWithDeclines;

  /** The card the server writes for the same flag; `noGoodMeal24h` as the device read it. */
  function homeSentence(flag: IntakeDeclineFlag, species: 'dog' | 'cat', name: string): string {
    const finding = {
      type: 'intake_decline',
      priorityClass: 'safety',
      ...flag,
      species,
    } as unknown as ServerIntakeDeclineFinding;
    return templateIntakeDecline(finding, name);
  }

  /** What a sentence asks, after its fact: the em-dash tail, or the closing "That's …" sentence. */
  function askOf(sentence: string): string {
    const at = sentence.indexOf("That's ");
    return at >= 0 ? sentence.slice(at) : sentence.slice(sentence.lastIndexOf(' — '));
  }

  it('a dog’s sustained refusal: the deferential call today, Home’s exact ask', () => {
    const flags = refusing72h('dog');
    expect(flags.map((f) => f.trigger)).toEqual(['sustained_refusal']);
    const [row] = visitIntakeDeclines(flags, 'dog', 'Rex');
    expect(row.floor).toBeNull();
    expect(row.belowFloor).toBe(`${row.headline} That's ${DEFERENTIAL_ASK.inline}.`);
    expect(askOf(row.belowFloor as string)).toBe(askOf(homeSentence(flags[0], 'dog', 'Rex')));
  });

  it('a dog’s partial decline, and a dog refusing every meal: the conditional word, Home’s exact ask', () => {
    for (const flags of [lowCat(24 * 60 + 1), refusingCat(23)]) {
      const rows = visitIntakeDeclines(flags, 'dog', 'Rex');
      rows.forEach((row, i) => {
        expect(row.floor).toBeNull();
        expect(row.belowFloor).toBe(`${row.headline.replace(/\.$/, '')} — ${BELOW_FLOOR_WORD_ASK}.`);
        expect(askOf(row.belowFloor as string)).toBe(askOf(homeSentence(flags[i], 'dog', 'Rex')));
      });
    }
  });

  it('a turned-down usual food below the floor, dog and cat: the conditional word, Home’s exact ask', () => {
    const lastAll = NOW - 2 * HOUR;
    const meals = [
      ...Array.from({ length: 9 }, (_, i) => meal(lastAll - i * 24 * HOUR, 'all')),
      meal(NOW - 30 * MINUTE, 'refused'),
    ];
    for (const species of ['dog', 'cat'] as const) {
      const out = detectIntakeDecline({ timeZone: 'UTC', species, nowMs: NOW, meals, freeFedSpans: [] });
      if (out.status !== 'watch') throw new Error('fixture: the detector did not fire');
      const i = out.flags.findIndex((f) => f.trigger === 'refused_normal_food');
      expect(i).toBeGreaterThanOrEqual(0);
      const row = visitIntakeDeclines(out.flags, species, 'Rex')[i];
      expect(row.floor).toBeNull();
      expect(row.belowFloor).toBe(`Rex just turned down Kibble, which Rex normally eats — ${BELOW_FLOOR_WORD_ASK}.`);
      expect(askOf(row.belowFloor as string)).toBe(askOf(homeSentence(out.flags[i], species, 'Rex')));
    }
  });

  it('a cat’s partial decline below the floor (23h59): the conditional word, Home’s exact ask', () => {
    const flags = lowCat(23 * 60 + 59);
    const [row] = visitIntakeDeclines(flags, 'cat', 'Kiki');
    expect(row.floor).toBeNull();
    expect(row.belowFloor).toBe(`Kiki has eaten less than usual today — ${BELOW_FLOOR_WORD_ASK}.`);
    expect(askOf(row.belowFloor as string)).toBe(askOf(homeSentence(flags[0], 'cat', 'Kiki')));
  });

  it('at the floor the floor’s sentence stands, with no below-floor sentence beside it', () => {
    for (const [flags, sp] of [[lowCat(24 * 60 + 1), 'cat'], [refusingCat(), 'cat'], [refusingCat(23).filter((f) => f.trigger === 'consecutive_low'), 'cat'], [refusing72h('cat'), 'cat']] as const) {
      for (const row of visitIntakeDeclines(flags, sp, 'Kiki')) {
        expect(row.floor?.sentence).toContain(FLOOR_ASK.inline.slice(1));
        expect(row.belowFloor).toBeUndefined();
      }
    }
  });

  it('the page draws the ask: the row text is the below-floor sentence, never the bare fact', () => {
    const rows = visitIntakeDeclines(refusing72h('dog'), 'dog', 'Rex');
    const page = buildWorthRaising(pageWith(rows));
    const row = page.rows.find((r) => r.source === 'intake');
    expect(row?.text).toBe(rows[0].belowFloor);
    expect(row?.text).toContain(DEFERENTIAL_ASK.inline);
  });

  it('a dog the trial input alone holds (the pet read threw) still carries the ask', () => {
    const [d] = visitDeclinesFor(null, { intakeDeclineHeadline: 'Rex has left most of their food for 2 days.', intakeDeclineFacts: [{ trigger: 'consecutive_low', refusedFoodLabel: null, headline: 'Rex has left most of their food for 2 days.', allRefused: false }] } as never, 'dog', 'Rex');
    expect(d.belowFloor).toBe(`Rex has left most of their food for 2 days — ${BELOW_FLOOR_WORD_ASK}.`);
  });

  it('a refused-then-vomited decline asks as Home’s card does, never the conditional word', () => {
    const headline = 'Rex has eaten less than usual today.';
    const home = refusedThenVomitedSentence({ windowMinutes: 15, episodeCount: 2, dayCount: 2, firstLocalDay: '2026-11-06' } as Parameters<typeof refusedThenVomitedSentence>[0], 'Rex');
    const row = intakeBelowFloorOf({ trigger: 'refused_then_vomited', headline }, 'dog') as string;
    expect(askOf(row)).toBe(askOf(home));
  });

  it('an unknown decline on a dog takes the deferential call, the louder of a dog’s two asks (CUL-2982)', () => {
    expect(intakeBelowFloorOf({ trigger: null, headline: 'Rex is off his food.' }, 'dog')).toBe(`Rex is off his food. That's ${DEFERENTIAL_ASK.inline}.`);
    // On any other species the floor is met, so the below-floor sentence is never the one drawn.
    expect(intakeBelowFloorOf({ trigger: null, headline: 'Kiki is off her food.' }, 'cat')).toBeUndefined();
  });
});

// CUL-2982: a decline the phone cannot name (a trial input carrying only its headline) never reaches
// the visit page as the bare fact. Driven through the page's own builder over the input that state
// is: `localIntakeDeclines` turns a headline with no facts into `trigger: null`.
describe('an unknown decline carries an ask on the visit page (CUL-2982)', () => {
  const headlineOnly = (headline: string) => ({ intakeDeclineHeadline: headline, intakeDeclineFacts: undefined }) as never;
  const pageRow = (rows: ReturnType<typeof visitDeclinesFor>) => buildWorthRaising(pageWithDeclines(rows)).rows.find((r) => r.source === 'intake');

  it('a cat: the fact, then the floor’s imperative', () => {
    const rows = visitDeclinesFor(null, headlineOnly('Mochi refused every meal you rated today.'), 'cat', 'Mochi');
    expect(rows.map((r) => r.trigger)).toEqual([null]);
    expect(pageRow(rows)?.text).toBe(`Mochi refused every meal you rated today. ${FLOOR_ASK.imperative}`);
    // And a carried row whose read stops answering keeps the ask.
    expect(rows[0].floorIfUnread).toBe(`Mochi refused every meal you rated today. ${FLOOR_ASK.imperative}`);
  });

  it('a dog: the fact, then the deferential call', () => {
    const rows = visitDeclinesFor(null, headlineOnly('Rex refused every meal you rated today.'), 'dog', 'Rex');
    expect(rows[0].floor).toBeNull();
    expect(pageRow(rows)?.text).toBe(`Rex refused every meal you rated today. That's ${DEFERENTIAL_ASK.inline}.`);
  });

  it('no pet (species unknown): the floor, as for any pet that is not a dog', () => {
    const rows = visitDeclinesFor(null, headlineOnly('Your pet refused every meal you rated today.'), null, '');
    expect(pageRow(rows)?.text).toBe(`Your pet refused every meal you rated today. ${FLOOR_ASK.imperative}`);
  });
});
