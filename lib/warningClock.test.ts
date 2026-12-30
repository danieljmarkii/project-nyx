// Ask leads with the card Home leads with, at any hour (CUL-3505). `lib/warningClock.ts` is the one
// rule under both; Ask's own words and fallbacks are supabase/functions/ask/answer.test.ts's, and
// the phone's surfaces are held together by warningUrgency.test.ts.
jest.mock('./supabase', () => ({ supabase: {} }));

import { FLOOR_ASK } from './incidentAskWords';
import type { CachedFinding, SignalFinding } from './signal';
import { intakeSentenceAt, WARNING_URGENCY, warningUrgency } from './signalCopy';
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
