// Ask leads with the card Home leads with, at any hour (CUL-3505). `lib/warningClock.ts` is the one
// rule under both; Ask's own words and fallbacks are supabase/functions/ask/answer.test.ts's, and
// the phone's surfaces are held together by warningUrgency.test.ts.
jest.mock('./supabase', () => ({ supabase: {} }));

import { FLOOR_ASK } from './incidentAskWords';
import type { CachedFinding, SignalCacheRow, SignalFinding } from './signal';
import { evidenceText, intakeMeetsCatFloor, intakeSentenceAt, NO_GOOD_MEAL_CLAUSE, WARNING_URGENCY, warningUrgency } from './signalCopy';
import { withWarningsBeside } from './signalKept';
import { visibleFindings } from './signalVisible';

// Required, not imported: Ask's files name their Supabase types by URL, which `tsc` cannot resolve.
const { leadingSafetyText } = jest.requireActual('../supabase/functions/ask/answer') as {
  leadingSafetyText: (raw: { type: unknown; priorityClass: unknown; payload: unknown }[], petName: string, nowMs: number) => string | null;
};

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-29T18:00:00Z');
const intake = { type: 'intake_decline', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, refusedFoodLabel: null, ratedMealsConsidered: 9, noGoodMeal24h: false, lastGoodMealIso: new Date(NOW - 20 * HOUR).toISOString() };
const chronic = { type: 'symptom_chronicity', symptomType: 'vomit', tier: 'firm', episodeCount: 14, spanDays: 40, daysSinceLastEpisode: 1, firstOnsetIso: '2026-08-03T12:00:00Z', windowDays: 56 };
const burden = { type: 'symptom_burden', symptomType: 'vomit', count: 5, days: 4, runDays: 3, windowDays: 7 };

/** Cards whose ask or place the clock or the care state can move, and the calls they meet. */
const CARDS: Record<string, object> = {
  'eating less': intake,
  'eating less, a dog': { ...intake, species: 'dog' },
  'turned a food down': { ...intake, trigger: 'refused_normal_food' },
  'refused then vomited': { ...intake, trigger: 'refused_then_vomited' },
  'all refused': { ...intake, allRefused: true },
  'a trigger not known': { ...intake, trigger: 'someday' },
  'burden, today': { ...burden, tier: 'today' },
  'burden, soon': { ...burden, tier: 'soon' },
  'red flag': { type: 'incident_red_flag', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: '2026-12-28T12:00:00Z', flaggedIncidentCount: 1, windowDays: 14 },
  chronic,
  'chronic, the vet knows': { ...chronic, careState: { state: 'with_vet', text: 'Your vet knows.' } },
  'chronic, a visit booked': { ...chronic, careState: { state: 'visit_booked', text: 'Booked.', bookedVisit: { on: '2027-01-04', appointmentId: 'a', passed: false } } },
  'chronic, a booking that cannot be read': { ...chronic, careState: { state: 'visit_booked', text: 'Booked.' } },
  'chronic, a booking on no real day': { ...chronic, careState: { state: 'visit_booked', text: 'Booked.', bookedVisit: { on: '2026-02-30', appointmentId: 'a', passed: false } } },
  'a type not known': { type: 'constructor', symptomType: 'vomit' },
  worse: { type: 'symptom_worsening', symptomType: 'itch', tier: 'firm', trigger: 'more_episodes', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 2, windowDays: 7 },
};
const NAMES = Object.keys(CARDS);
/** `leadingSafetyText` over saved cards, each a warning. */
const askLeads = (cards: { text: string; finding: object }[]) => leadingSafetyText(cards.map(({ text, finding }) => ({ type: (finding as { type?: unknown }).type, priorityClass: 'safety', payload: { text, ...finding } })), 'Luna', NOW);
const PAIRS = NAMES.flatMap((a) => NAMES.filter((b) => b !== a).map((b) => [a, b] as const));

describe.each([['before her 24 hours run out', NOW], ['after', NOW + 5 * HOUR]])('Ask and Home lead with the same card, %s', (_when, nowMs) => {
  it.each(PAIRS)('%s, saved over %s', (...names) => {
    const saved: CachedFinding[] = names.map((name, rank) => ({ rank, text: `${name}.`, finding: { ...CARDS[name], priorityClass: 'safety' } as unknown as SignalFinding }));
    const home = visibleFindings(saved, false, nowMs)[0];
    const asked = saved.map(({ text, finding }) => ({ type: finding.type, priorityClass: 'safety', payload: { text, ...finding } }));
    // The stand-in sentences name the card and ask nothing, so a call among them gets the floor's.
    const said = intakeSentenceAt(home.finding, 'Luna', home.text, nowMs);
    const calls = warningUrgency(home.finding, nowMs) === WARNING_URGENCY.call && !said.includes(FLOOR_ASK.inline);
    expect(leadingSafetyText(asked, 'Luna', nowMs)).toBe(calls ? `${said} ${FLOOR_ASK.imperative}` : said);
  });
});

// Where the two part on purpose (CUL-3543): with no name Ask knows and no sign, the words may be an eating
// card's whose 24 hours have run out, so Ask says its own line after them.
it('a type not known with no sign: Ask adds the generic line, and nothing quiet speaks for it', () => {
  const bare = { text: 'a type not known.', finding: { type: 'constructor' } };
  const booked = { text: "A vet visit is booked for Jan 4. Worth mentioning Luna's vomiting.", finding: CARDS['chronic, a booking that cannot be read'] };
  for (const cards of [[bare], [bare, { text: 'Your vet knows.', finding: CARDS['chronic, the vet knows'] }], [bare, booked]]) {
    expect(askLeads(cards)).toMatch(/^a type not known\. The Signal has a safety flag up for Luna/);
  }
  // Words that are not one of the engine's quiet sentences stand, with the line after them.
  expect(askLeads([bare, { ...booked, text: 'Booked.' }])).toMatch(/^Booked\. The Signal has a safety flag up for Luna/);
  expect(askLeads([bare, { text: 'worse.', finding: CARDS.worse }])).toBe('worse.');
});

// CUL-3617: counted from, a meal the clock has not reached held a cat's card soft for as long as it stood.
describe('a last good meal dated ahead of the clock', () => {
  const SOFT = 'Luna has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.';
  const MIN = 60_000;
  const ahead = (ms: number, over: object = {}) => ({ ...intake, priorityClass: 'safety', lastGoodMealIso: new Date(NOW + ms).toISOString(), ...over }) as unknown as SignalFinding;

  it.each(['consecutive_low', 'refused_normal_food', 'refused_then_vomited'])('%s: the phone calls, and never says the 24 hours were checked', (trigger) => {
    for (const ms of [5 * MIN + 1, 3 * HOUR, 200 * 24 * HOUR]) {
      const card = ahead(ms, { trigger });
      expect(warningUrgency(card, NOW)).toBe(WARNING_URGENCY.call);
      for (const said of [intakeSentenceAt(card, 'Luna', SOFT, NOW), evidenceText(card, 'Luna', NOW)]) {
        expect(said).toContain(FLOOR_ASK.inline);
        expect(said).not.toContain(NO_GOOD_MEAL_CLAUSE);
      }
    }
  });

  it('the engine’s own yes is still a check, whatever the meal says', () => {
    expect(intakeSentenceAt(ahead(3 * HOUR, { noGoodMeal24h: true }), 'Luna', SOFT, NOW)).toContain(NO_GOOD_MEAL_CLAUSE);
  });

  it('within five minutes it is believed, and once the clock gets there the 24 hours run from it', () => {
    expect(intakeSentenceAt(ahead(5 * MIN), 'Luna', SOFT, NOW)).toBe(SOFT);
    const card = ahead(3 * HOUR);
    expect(intakeSentenceAt(card, 'Luna', SOFT, NOW + 3 * HOUR)).toBe(SOFT);
    expect(intakeSentenceAt(card, 'Luna', SOFT, NOW + 27 * HOUR)).toContain(NO_GOOD_MEAL_CLAUSE);
  });

  // Adversarial pass 1, B1: the later copy won the tie, and its call ended when the clock reached its meal.
  it.each([[-30 * HOUR, 3 * HOUR], [3 * HOUR, -30 * HOUR]])('of two copies that call, the one whose call will not lapse stands (%d in hand, %d saved)', (held, saved) => {
    const row = (ms: number, builtMs: number) => ({ findings: [{ rank: 0, text: SOFT, finding: ahead(ms) }], generatedAt: new Date(builtMs).toISOString() }) as unknown as SignalCacheRow;
    const both = withWarningsBeside(row(held, NOW - 5 * HOUR), row(saved, NOW - HOUR), false, NOW);
    expect(both.findings.map((f) => warningUrgency(f.finding, NOW + 4 * HOUR))).toEqual([WARNING_URGENCY.call]);
  });

  it('a dog’s card never takes it', () => {
    expect(intakeMeetsCatFloor(ahead(200 * 24 * HOUR, { species: 'dog' }), NOW)).toBe(false);
    expect(intakeSentenceAt(ahead(200 * 24 * HOUR, { species: 'dog' }), 'Luna', SOFT, NOW)).toBe(SOFT);
  });

  // Ask keeps its own check (`isFutureMeal`), so its five minutes and these must stay one number. The call
  // is compared, not the sentence: Ask still gives the 24 hours as its reason.
  it.each([-MIN, 0, 5 * MIN, 5 * MIN + 1, 10 * MIN, 200 * 24 * HOUR])('Ask calls when the phone does, %d ms ahead', (ms) => {
    const card = ahead(ms);
    const asked = leadingSafetyText([{ type: 'intake_decline', priorityClass: 'safety', payload: { text: SOFT, ...card } }], 'Luna', NOW);
    expect(asked?.includes(FLOOR_ASK.inline)).toBe(ms > 5 * MIN);
    expect(intakeMeetsCatFloor(card as never, NOW)).toBe(ms > 5 * MIN);
  });
});
