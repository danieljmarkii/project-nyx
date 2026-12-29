// The most urgent ask first, on every surface (PM ruling A, CUL-3473 and CUL-3491).
//
// `warningUrgency` is the phone's one rule: Home's stack (`visibleFindings`), the banner across
// pets (`selectCrossPetSafetyFinding`) and Record's strip (`liveWarnings`) all read it, and the
// server mirrors it for the moment of the run (`safetyCallsToday`). This file holds the four
// together over one set of cards, every safety type at every tier, and holds the class to the
// words each card really prints, so a reworded ask cannot leave its card in the wrong class.
jest.mock('./supabase', () => ({ supabase: {} }));

import { compareSafetyFindings, safetyCallsToday, safetyRankOf, type Finding, type IntakeDeclineFinding as ServerIntakeDeclineFinding } from '../supabase/functions/generate-signal/detection';
import { templateIntakeDecline } from '../supabase/functions/generate-signal/phrasing';
import { liveWarnings } from './recordWarning';
import type { CachedFinding, SignalFinding } from './signal';
import { selectCrossPetSafetyFinding, WARNING_URGENCY, warningUrgency } from './signalCopy';
import { signalHomeLine } from './signalHomeLine';
import { visibleFindings } from './signalVisible';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-29T18:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString();

const base = { priorityClass: 'safety', associationalOnly: true };
const intake = { ...base, type: 'intake_decline', trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: ago(5), noGoodMeal24h: false };
const refusal = { sustainedRefusal: { meals: 5, refused: 5, days: 2, firstIso: ago(40), firstLocalDay: '2026-12-28' } };
const vomitedAfter = { trigger: 'refused_then_vomited', daysBelowBaseline: 0, ratedMealsConsidered: 0, refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: ago(60), firstLocalDay: '2026-12-27', windowMinutes: 30 } };
const unfed = { noGoodMeal24h: true, lastGoodMealIso: ago(30) };
const burden = { ...base, type: 'symptom_burden', symptomType: 'vomit', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: true, windowDays: 7 };
const weight = { ...base, type: 'weight_loss' };
const chronic = { ...base, type: 'symptom_chronicity', symptomType: 'vomit', episodeCount: 14, spanDays: 40, activeWeeks: 5, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: '2026-08-03T12:00:00Z', windowDays: 56 };
const worse = { ...base, type: 'symptom_worsening', symptomType: 'itch', trigger: 'more_episodes', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 2, windowDays: 7 };
const flag = { ...base, type: 'incident_red_flag', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: ago(50), flaggedIncidentCount: 1, windowDays: 14 };

/** Every safety card the server can write, by name. */
const CARDS: Record<string, object> = {
  'red flag, earlier rule': flag,
  'red flag, call today': { ...flag, tier: 'call_today', tierIso: ago(4), tierReadIso: ago(4) },
  'red flag, call now': { ...flag, tier: 'call_now', tierIso: ago(4), tierReadIso: ago(4) },
  'red flag, call now, dated': { ...flag, tier: 'call_now', tierIso: ago(50), tierReadIso: ago(50) },
  'cat, no meal eaten well': { ...intake, ...refusal, trigger: 'sustained_refusal' },
  'dog, no meal eaten well': { ...intake, ...refusal, trigger: 'sustained_refusal', species: 'dog' },
  'cat, all refused': { ...intake, allRefused: true },
  'cat, eating less, 24 h unfed': { ...intake, ...unfed },
  'cat, eating less': intake,
  'dog, eating less': { ...intake, species: 'dog' },
  'cat, turned a food down, 24 h unfed': { ...intake, ...unfed, trigger: 'refused_normal_food' },
  'cat, turned a food down': { ...intake, trigger: 'refused_normal_food' },
  'cat, refused then vomited, 24 h unfed': { ...intake, ...unfed, ...vomitedAfter },
  'cat, refused then vomited': { ...intake, ...vomitedAfter },
  'burden, today': { ...burden, tier: 'today' },
  'burden, soon': { ...burden, persistenceArm: false, tier: 'soon' },
  'weight, firm': { ...weight, tier: 'firm' },
  'weight, soft': { ...weight, tier: 'soft' },
  'chronic, firm': { ...chronic, tier: 'firm' },
  'chronic, standard': { ...chronic, tier: 'standard' },
  'worse, firm': { ...worse, tier: 'firm' },
  'worse, standard': { ...worse, tier: 'standard' },
  'worse, soft': { ...worse, tier: 'soft' },
};
const NAMES = Object.keys(CARDS);
const EN5 = NAMES.filter((n) => n.includes('refused then vomited'));
const watched = { ...chronic, tier: 'firm', careState: { state: 'with_vet', text: 'Your vet knows.' } };

const client = (name: string) => CARDS[name] as SignalFinding;
const server = (name: string) => CARDS[name] as Finding;
const cached = (findings: object[]): CachedFinding[] => findings.map((finding, rank) => ({ rank, text: 'x', finding: finding as SignalFinding }));
const home = (findings: object[], nowMs = NOW) => visibleFindings(cached(findings), false, nowMs).map((f) => f.finding);
const pets = (findings: object[]) => findings.map((finding, i) => ({ pet: { id: String(i) }, findings: cached([finding]) }));
const banner = (findings: object[], nowMs = NOW) => selectCrossPetSafetyFinding(pets(findings), nowMs)?.finding;
const nameOf = (f: unknown) => NAMES.find((n) => CARDS[n] === f);
const PAIRS = NAMES.flatMap((a) => NAMES.filter((b) => b !== a).map((b) => [a, b] as const));

describe('the class is the card’s own words', () => {
  it.each(NAMES)('%s', (name) => {
    const ask = signalHomeLine(client(name), null, NOW)?.ask ?? null;
    expect(ask).not.toBeNull();
    const calls = /\bcall\b.*\b(now|today)\b/i.test(ask as string);
    expect(warningUrgency(client(name), NOW)).toBe(calls ? WARNING_URGENCY.call : WARNING_URGENCY.asks);
    // The server's mirror, at the moment of the run.
    expect(safetyCallsToday(server(name))).toBe(calls);
  });
  it('one the vet knows about asks nothing, and is last', () => {
    expect(signalHomeLine(watched as unknown as SignalFinding, null, NOW)?.ask).toBeNull();
    expect(warningUrgency(watched as unknown as SignalFinding, NOW)).toBe(WARNING_URGENCY.vetKnows);
  });
  it('an intake trigger this build does not know calls today, as its words do', () => {
    const f = { ...intake, trigger: 'someday' } as unknown as SignalFinding;
    expect(signalHomeLine(f, null, NOW)?.ask).toBe('call your vet today');
    expect(warningUrgency(f, NOW)).toBe(WARNING_URGENCY.call);
  });
});

describe('a cat with no good meal on file whose last rating is over a week old', () => {
  // The server's fact needs an owner who still rates meals; the phone's clock fails toward the call.
  const cat = { ...intake, ...vomitedAfter, lastGoodMealIso: null, noGoodMeal24h: false };
  it('the server orders her by its own softer sentence, and Home by the words it draws', () => {
    const soon = CARDS['burden, soon'];
    expect(templateIntakeDecline(cat as unknown as ServerIntakeDeclineFinding, 'Miso')).not.toMatch(/call your vet today/);
    expect(safetyCallsToday(cat as unknown as Finding)).toBe(false);
    expect(signalHomeLine(cat as unknown as SignalFinding, null, NOW)?.ask).toBe('call your vet today');
    expect(home([soon, cat])).toEqual([cat, soon]);
    expect(banner([soon, cat])).toBe(cat);
  });
});

describe('no card sits below one that asks for less', () => {
  it('on the server, on Home, on Record and on the banner, whatever order they come in', () => {
    for (const [a, b] of PAIRS) {
      if (warningUrgency(client(a), NOW) >= warningUrgency(client(b), NOW)) continue;
      const pair = [CARDS[b], CARDS[a]];
      expect([a, b, compareSafetyFindings(server(a), server(b)) < 0]).toEqual([a, b, true]);
      expect(home(pair).map(nameOf)).toEqual([a, b]);
      expect(liveWarnings(cached(pair), NOW).said.map((f) => nameOf(f.finding))).toEqual([a, b]);
      // The banner never draws a weight card.
      if (!a.startsWith('weight')) expect(nameOf(banner(pair))).toBe(a);
    }
  });
  it('and the phone keeps the server’s order wherever the clock has not moved it', () => {
    const sorted = [...NAMES].sort((a, b) => compareSafetyFindings(server(a), server(b))).map((n) => CARDS[n]);
    expect(home(sorted)).toEqual(sorted);
    expect(liveWarnings(cached(sorted), NOW).said.map((f) => f.finding)).toEqual(sorted);
  });
  it('the reported card: a cat that refused, vomited and has not eaten well for a day', () => {
    const cat = CARDS['cat, refused then vomited, 24 h unfed'];
    const [soon, loss] = [CARDS['burden, soon'], CARDS['weight, soft']];
    expect(home([soon, loss, cat])).toEqual([cat, soon, loss]);
    expect(banner([soon, cat])).toBe(cat);
  });
});

describe('a cat’s 24 hours run out under a saved Signal', () => {
  // Written when she had eaten well 5 hours before: the server put her below, and rightly.
  const cat = CARDS['cat, refused then vomited'];
  const soon = CARDS['burden, soon'];
  it('Home, Record and the banner move her up when her words change, and not before', () => {
    for (const [hours, first] of [[18.9, soon], [19, cat]] as const) {
      const nowMs = NOW + hours * HOUR;
      expect(signalHomeLine(cat as SignalFinding, null, nowMs)?.ask).toBe(first === cat ? 'call your vet today' : 'worth mentioning to your vet');
      expect(home([soon, cat], nowMs)[0]).toBe(first);
      expect(liveWarnings(cached([soon, cat]), nowMs).said[0].finding).toBe(first);
      expect(banner([soon, cat], nowMs)).toBe(first);
    }
  });
});

describe('a cat’s 24 hours run out beside a burden card that already calls (adversarial pass 1, B1)', () => {
  // The run put burden first, since she only asked for an eye on her. Once she calls too, two calls
  // go by kind, as a fresh run would put them.
  const today = CARDS['burden, today'];
  it.each(['cat, eating less', 'cat, turned a food down'])('%s leads it again, on every surface', (name) => {
    const cat = CARDS[name];
    expect(home([today, cat])).toEqual([today, cat]);
    const later = NOW + 20 * HOUR;
    expect(home([today, cat], later)).toEqual([cat, today]);
    expect(liveWarnings(cached([today, cat]), later).said.map((f) => f.finding)).toEqual([cat, today]);
    expect(banner([today, cat], later)).toBe(cat);
  });
  it('the phone’s order at any hour is the one a fresh run would write, over every pair', () => {
    for (const hours of [0, 20, 60]) {
      const nowMs = NOW + hours * HOUR;
      // What the run would stamp by then: a non-dog's day without a good meal.
      const fresh = (name: string) => {
        const f = CARDS[name] as { type: string; species?: string };
        return (f.type === 'intake_decline' && f.species !== 'dog' && hours >= 20 ? { ...f, noGoodMeal24h: true } : f) as unknown as Finding;
      };
      for (const [a, b] of PAIRS) {
        if (compareSafetyFindings(fresh(a), fresh(b)) >= 0) continue;
        const lanes = [client(a), client(b)].map((f) => f.type);
        if (lanes[0] === lanes[1]) continue; // one lane keeps the stored order
        expect([hours, ...home([CARDS[b], CARDS[a]], nowMs).map(nameOf)]).toEqual([hours, a, b]);
      }
    }
  });
});

describe('what moves for an account without the refused then vomited card', () => {
  it('one pair: a burden card that calls today, over a not eating card that does not', () => {
    const moved = PAIRS.filter(([a, b]) => !EN5.includes(a) && !EN5.includes(b))
      .filter(([a, b]) => compareSafetyFindings(server(a), server(b)) < 0 && safetyRankOf(server(a)) > safetyRankOf(server(b)));
    expect(moved).toEqual([
      ['burden, today', 'cat, eating less'],
      ['burden, today', 'dog, eating less'],
      ['burden, today', 'cat, turned a food down'],
    ]);
  });
  it('nothing but a warning ever trades places', () => {
    const benign = { type: 'reflection', priorityClass: 'insight', symptomType: 'cough', currentCount: 2, priorCount: 2, direction: 'flat', windowDays: 7 };
    const gap = { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit' };
    const [less, today] = [CARDS['dog, eating less'], CARDS['burden, today']];
    expect(home([less, today, gap, benign])).toEqual([today, less, gap, benign]);
    // Even in a row no server writes, an insight keeps its own place.
    expect(home([benign, less, gap, today])).toEqual([benign, today, gap, less]);
  });
});
