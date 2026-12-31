// CUL-3538: three readers of one saved Signal entry, held to the same answer.
//
// `ai_signals.findings` is a column its owner can write. The phone reads it in `readEntry`
// (lib/signalEntry.ts), Ask in `safetyCardsAt` (supabase/functions/ask/answer.ts), and a rebuild over a
// record it could only partly read in `readPriorSafetyEntries` (generate-signal/pipeline.ts). They
// cannot be one function: the phone's reaches phone modules no Edge Function loads, Ask may quote the
// saved words, and the rebuild may not. So this is what keeps them together:
//   · where the phone or Ask sees a possible warning, the rebuild carries it or leaves it unread;
//   · the row the rebuild writes is read by the phone as the same warning, never as calm;
//   · it never asks for less than the phone did.
// Whether an insight's name is true (CUL-3597), and what a warning is under another's (CUL-3598), are
// rules all three import (lib/savedInsight.ts).
jest.mock('./supabase', () => ({ supabase: {} }));

import { EMPTY_CARE_RECORD } from '../supabase/functions/generate-signal/careState';
import { templateStoodDown, type StoodDownMarker } from '../supabase/functions/generate-signal/standDown';
import type { Finding } from '../supabase/functions/generate-signal/detection';
import { templateForFinding } from '../supabase/functions/generate-signal/phrasing';
import { runSignalPipeline, templatePayload } from '../supabase/functions/generate-signal/pipeline';
import { hasWarningField, INSIGHT_TYPES, VETLESS_INSIGHTS, WARNING_ONLY_FIELDS } from './savedInsight';
import { intakeSentenceAt, warningUrgency } from './signalCopy';
import { readEntries } from './signalEntry';
import { signalHomeLabel, signalHomeLine } from './signalHomeLine';

type Row = Record<string, unknown>;
// By `require`: a typed import would take Ask's https modules into the app's type check, which cannot resolve them.
const { leadingSafetyText } = require('../supabase/functions/ask/answer') as { leadingSafetyText: (raw: unknown, petName: string, nowMs: number) => string | null };
const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const GEN = '2026-12-29T12:00:00.000Z';
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const HEALTHY: Record<string, Row> = {
  chronicity: { type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', tier: 'standard', episodeCount: 14, spanDays: 40, activeWeeks: 5, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: '2026-11-03T12:00:00Z', windowDays: 56 },
  worsening: { type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'itch', tier: 'soft', trigger: 'more_episodes', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 2, windowDays: 7 },
  burden: { type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', tier: 'soon', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: true, windowDays: 7 },
  weight: { type: 'weight_loss', priorityClass: 'safety', tier: 'soft' },
  intake: { type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', species: 'dog', daysBelowBaseline: 2, refusedFoodLabel: null, ratedMealsConsidered: 9, lastGoodMealIso: ago(5), noGoodMeal24h: false },
  photo: { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: ago(50), flaggedIncidentCount: 1, windowDays: 14 },
  photoNow: { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'stool', flags: ['blood'], tier: 'call_now', tierIso: ago(4), tierReadIso: ago(4), mostRecentFlaggedIso: ago(4), flaggedIncidentCount: 1, windowDays: 14 },
  callOnly: { type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: [], callOnly: true, tier: 'call_today', tierIso: ago(4), tierReadIso: ago(4), mostRecentFlaggedIso: ago(4), flaggedIncidentCount: 0, windowDays: 14 },
  reflection: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 1, priorCount: 1 },
  stoodDown: { type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', tier: 'standard', recencyDays: 14 },
};

/** Every field the rebuild reads off a card that has it: lost, then odd four ways, one at a time. */
const FIELDS = ['type', 'priorityClass', 'tier', 'symptomType', 'incidentType', 'flags', 'trigger', 'species', 'callOnly', 'carriedFrom', 'currentCount', 'priorCount', 'noGoodMeal24h', 'lastGoodMealIso'];
const ODD: unknown[] = [undefined, null, 'zz', 7, {}];
// A stand-down is known by its words (CUL-3543), so its row carries the engine's.
const wordsOf = (name: string): string => (name === 'stoodDown' ? templateStoodDown(HEALTHY.stoodDown as unknown as StoodDownMarker, 'Rex') : 'Saved words.');
const lists: [string, unknown][] = [
  ...[null, undefined, 'zz', 7, {}].map((v): [string, unknown] => [`the list is ${JSON.stringify(v)}`, v]),
  ...[null, 'zz', 7, {}, { rank: 0, text: 'x' }, { rank: 0, text: 'x', finding: null }, { rank: 0, text: 'x', finding: 'zz' }].map((v): [string, unknown] => [`the entry is ${JSON.stringify(v)}`, [v]]),
  ...Object.entries(HEALTHY).flatMap(([name, f]) => [
    [name, [{ rank: 0, text: wordsOf(name), finding: f }]] as [string, unknown],
    ...FIELDS.filter((field) => field in f || field === 'carriedFrom').flatMap((field) => ODD.map((v): [string, unknown] => {
      const { [field]: _lost, ...rest } = f;
      return [`${name}, ${field} ${v === undefined ? 'lost' : JSON.stringify(v)}`, [{ rank: 0, text: wordsOf(name), finding: v === undefined ? rest : { ...rest, [field]: v } }]];
    })),
    [`${name}, stored as an insight`, [{ rank: 0, text: wordsOf(name), finding: { ...f, priorityClass: 'insight' } }]] as [string, unknown],
    ...[{ tier: 'call_now' }, { tier: 'today' }, { noGoodMeal24h: true }, { incidentType: 'vomit' }].map((over): [string, unknown] => [`${name}, as an insight with ${JSON.stringify(over)}`, [{ rank: 0, text: wordsOf(name), finding: { ...f, priorityClass: 'insight', ...over } }]]),
    ...[undefined, null, '', 7, {}].map((text): [string, unknown] => [`${name}, its sentence ${text === undefined ? 'lost' : JSON.stringify(text)}`, [{ rank: 0, ...(text === undefined ? {} : { text }), finding: f }]]),
    [`${name}, saying a call, as an insight`, [{ rank: 0, text: 'Call your vet today.', finding: { ...f, priorityClass: 'insight' } }]] as [string, unknown],
    [`${name}, stored as a warning`, [{ rank: 0, text: wordsOf(name), finding: { ...f, priorityClass: 'safety' } }]] as [string, unknown],
  ]),
];

const rebuilt = (findings: unknown) =>
  templatePayload(runSignalPipeline({
    rows: { pet: { name: 'Rex', species: 'dog' }, symptoms: [], meals: [], activeTrials: [], arrangements: [], timezone: 'UTC', regimens: [], doseEvents: [], incidentAnalyses: [] },
    incompletePulls: ['symptoms'],
    prior: { findings, generatedAt: GEN, engineFlags: { on: [], readOk: true } },
    priorReadFailed: false,
    nowMs: NOW,
    engineFlags: { on: [], readOk: true },
    careRecord: EMPTY_CARE_RECORD,
    careContextFacts: null,
    weightFacts: null,
  })).findings;

const phoneSees = (findings: unknown) => {
  const { findings: drawn, unreadable } = readEntries(findings, NOW);
  const warnings = drawn.filter((f) => f.finding.priorityClass === 'safety');
  return { unreadable, warnings, urgency: Math.min(...warnings.map((f) => warningUrgency(f.finding, NOW))) };
};
/** The rows as Ask's shell hands them to its judge; a list it cannot read is a warning there too. */
const askSees = (findings: unknown): boolean => {
  if (!Array.isArray(findings)) return true;
  const raw = findings.map((e) => {
    const entry = (e ?? {}) as { text?: unknown; finding?: Row; memory?: unknown };
    const f = (typeof entry.finding === 'object' && entry.finding !== null ? entry.finding : {}) as Row;
    return { type: f.type, priorityClass: f.priorityClass, payload: { ...f, text: entry.text }, keptBeside: hasWarningField(entry.memory) };
  });
  return leadingSafetyText(raw, 'Rex', NOW) !== null;
};

describe('a damaged saved entry, read by all three', () => {
  let carried = 0;
  let unread = 0;
  it.each(lists)('%s', (_name, findings) => {
    const phone = phoneSees(findings);
    const written = rebuilt(findings);
    const after = phoneSees(written);

    if (phone.unreadable || phone.warnings.length > 0 || askSees(findings)) expect(written.length).toBeGreaterThan(0);
    // Whatever was written is a warning on the phone, or one it says it could not read.
    if (written.length > 0) expect(after.unreadable || after.warnings.length > 0).toBe(true);
    // Never a softer ask than Home was making; what cannot be said again is left unread.
    if (phone.warnings.length > 0 && !after.unreadable) expect(after.urgency).toBeLessThanOrEqual(phone.urgency);
    // A photo read that lost a flag or its tier says so on both rows; every other lost field is mended to its
    // loudest. (Saved as an insight, the phone marks it for the server's sake and nothing was lost.)
    const asInsight = Array.isArray(findings) && findings[0]?.finding?.priorityClass === 'insight';
    if (!asInsight && phone.unreadable && phone.warnings.some((w) => w.finding.type === 'incident_red_flag')) expect(after.unreadable).toBe(true);
    // The saved words are never sent on.
    for (const e of written) expect(e.text === '' || e.text.startsWith('An earlier read of ')).toBe(true);
    if (after.warnings.length > 0) carried += 1;
    if (after.unreadable) unread += 1;
  });

  // CUL-3597. The words are the warning's own, so what each reader does with them is seen too.
  it('a warning saved under a calm name is a warning to all three, by the field, the tier or the words it kept', () => {
    const words = 'Rex has had vomiting across 5 weeks, worth a word with your vet.';
    const renames = ['chronicity', 'weight', 'photo', 'intake', 'burden', 'worsening'].flatMap((name) => [...INSIGHT_TYPES].map((type): [Row, string] => [{ ...HEALTHY[name], type, priorityClass: 'insight' }, words]));
    const kept: [Row, string][] = [
      ...renames,
      ...[...WARNING_ONLY_FIELDS].flatMap((key) => [...INSIGHT_TYPES].map((type): [Row, string] => [{ type, priorityClass: 'insight', [key]: null }, ''])),
      [{ type: 'reflection', priorityClass: 'insight', tier: 'firm' }, 'Saved words.'],
      [{ type: 'weight_recheck', priorityClass: 'insight', basis: 'one_reading' }, 'Saved words.'],
      [HEALTHY.stoodDown, 'Saved words.'],
      ...[...VETLESS_INSIGHTS].map((type): [Row, string] => [{ type, priorityClass: 'insight' }, words]),
    ];
    for (const [finding, text] of kept) {
      const saved = [{ rank: 0, text, finding }];
      // A whole photo is said as itself too (CUL-3664).
      const whole = 'mostRecentFlaggedIso' in finding && 'flags' in finding ? 'incident_red_flag' : null;
      expect(askSees(saved)).toBe(true);
      const phone = phoneSees(saved);
      expect(phone.unreadable).toBe(true);
      // The rebuild hands on that it was lost, and none of its words.
      const written = rebuilt(saved);
      expect(written.map((e) => e.finding.type)).toEqual(whole === null ? [undefined] : [whole, undefined]);
      // Its line is kept beside it, and a whole eating card that does not call leaves the general line alone.
      expect(written[written.length - 1]).toMatchObject({ text: 'ratedMealsConsidered' in finding && 'species' in finding ? expect.stringContaining('showed a pattern — worth a word with your vet') : whole ? expect.stringContaining('showed a pattern — call your vet today') : '', finding: { priorityClass: 'safety' } });
      expect(phoneSees(written).unreadable).toBe(true);
    }
  });

  it('CUL-3597: Home draws none of them as calm, and keeps one it would keep with no class', () => {
    for (const type of INSIGHT_TYPES) {
      const { findings } = readEntries([{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.chronicity, type, priorityClass: 'insight' } }], NOW);
      expect(findings.map((f) => f.finding.type)).toEqual(['weight_recheck', 'gap_shortening'].includes(type) ? [type] : []);
    }
  });

  it('CUL-3625: what the engine keeps beside a warning marks one to all three', () => {
    for (const memory of [{ ownCard: { finding: HEALTHY.weight } }, { photoReads: [] }, { earlierCall: null }]) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { type: 'timing_story', priorityClass: 'insight' }, memory }];
      expect([askSees(saved), rebuilt(saved).length, phoneSees(saved).unreadable]).toEqual([true, 1, true]);
    }
    for (const memory of [null, 7, 'x', {}]) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { type: 'timing_story', priorityClass: 'insight' }, memory }];
      expect([askSees(saved), rebuilt(saved).length, phoneSees(saved).unreadable]).toEqual([false, 0, false]);
    }
  });

  it('CUL-3625: so does a tier nobody writes, or an ask only a warning makes, under every calm name', () => {
    for (const type of INSIGHT_TYPES) {
      const own = type === 'stood_down' ? wordsOf('stoodDown') : 'Saved words.';
      const kept: [Row, string][] = [
        ...['CALL_NOW', 'firm ', 3].map((tier): [Row, string] => [{ tier }, own]),
        ...['Worth booking a vet visit soon.', 'Worth a word with your vet.', 'Worth raising with your vet.'].map((text): [Row, string] => [{}, text]),
      ];
      for (const [over, text] of kept) {
        const saved = [{ rank: 0, text, finding: { type, priorityClass: 'insight', ...over } }];
        expect([type, text, askSees(saved), rebuilt(saved).length, phoneSees(saved).unreadable]).toEqual([type, text, true, 1, true]);
      }
    }
  });

  it('CUL-3598: a cat’s eating card under any other warning’s name keeps its 24 hours on Home, and a rebuild never drops it', () => {
    const cat = (hours: number, type: string, over: Row = {}) => [{ rank: 0, text: 'Rex has eaten less than usual for 2 days — worth keeping an eye on, and a word with your vet if it carries on.', finding: { ...HEALTHY.intake, species: 'cat', lastGoodMealIso: ago(hours), type, ...over } }];
    for (const type of ['symptom_worsening', 'symptom_chronicity', 'weight_loss', 'zzz']) for (const over of [{}, { careState: { state: 'with_vet' } }]) {
      const { warnings, urgency, unreadable } = phoneSees(cat(30, type, over));
      expect([warnings.map((w) => w.finding.type), urgency, unreadable]).toEqual([['intake_decline'], 0, true]);
      const after = phoneSees(rebuilt(cat(30, type, over)));
      expect(after.unreadable || after.urgency === 0).toBe(true);
    }
    // A screen holds a reading past the hours it was read at, and says nothing it does not know.
    for (const type of ['symptom_worsening', 'symptom_chronicity', 'weight_loss', 'symptom_burden']) {
      const { findings: [held], unreadable } = readEntries(cat(1, type, { tier: 'soon' }), NOW);
      for (const hours of [0, 22, 24]) expect(warningUrgency(held.finding, NOW + hours * 3_600_000)).toBe(0);
      expect([held.finding.type, unreadable]).toEqual(['intake_decline', true]);
      expect(intakeSentenceAt(held.finding, 'Rex', held.text, NOW)).toBe('Rex has eaten less than usual for 2 days — call your vet today.');
      expect(readEntries([held], NOW).findings).toEqual([held]);
    }
    // A name that already calls stands.
    for (const type of ['incident_red_flag', 'symptom_burden']) {
      const { warnings, urgency } = phoneSees(cat(30, type));
      expect([warnings.map((w) => w.finding.type), urgency]).toEqual([[type], 0]);
    }
  });

  it('CUL-3598: a photo’s "now" and a burden’s "today" keep their call on Home under any other warning’s name', () => {
    for (const [name, types] of [['photoNow', ['intake_decline', 'symptom_burden', 'weight_loss', 'symptom_worsening']], ['burden', ['weight_loss', 'symptom_worsening', 'symptom_chronicity']]] as const) for (const type of types) {
      const own = name === 'burden' ? { ...HEALTHY.burden, tier: 'today' } : HEALTHY[name];
      const { warnings, urgency } = phoneSees([{ rank: 0, text: 'Saved words.', finding: { ...own, type } }]);
      expect([warnings[0].finding.type, (warnings[0].finding as { tier?: unknown }).tier, urgency]).toEqual([own.type, own.tier, 0]);
      const after = phoneSees(rebuilt([{ rank: 0, text: 'Saved words.', finding: { ...own, type } }]));
      expect([after.warnings[0].finding.type, after.urgency]).toEqual([own.type, 0]);
    }
  });

  it('CUL-3598: a warning under a name nobody knows is drawn as what its fields say, whatever its words', () => {
    for (const text of ['Saved words.', 'Call your vet now.']) {
      const cat = phoneSees([{ rank: 0, text, finding: { ...HEALTHY.intake, species: 'cat', lastGoodMealIso: ago(30), type: 'zzz' } }]);
      expect([cat.warnings[0].finding.type, cat.urgency, cat.unreadable]).toEqual(['intake_decline', 0, true]);
    }
  });

  it('CUL-3598: a rebuild carries an eating card under any warning’s name, and never asks for less than Home did', () => {
    for (const type of ['incident_red_flag', 'symptom_burden', 'symptom_worsening', 'symptom_chronicity', 'weight_loss']) for (const species of ['cat', 'dog']) for (const hours of [1, 23, 30]) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.intake, species, lastGoodMealIso: ago(hours), type } }];
      const [home, after] = [phoneSees(saved), phoneSees(rebuilt(saved))];
      expect(after.warnings).toHaveLength(1);
      if (species === 'cat') expect([after.warnings[0].finding.type, after.urgency]).toEqual(['intake_decline', 0]);
      expect(after.unreadable || after.urgency <= home.urgency).toBe(true);
    }
  });

  it('CUL-3598: one stray or damaged field never costs a rebuild the warning its name can still say', () => {
    const weight: Row = { ...HEALTHY.weight, highBefore: { kg: 4.4 }, latest: { kg: 3.7 } };
    for (const own of [weight, HEALTHY.burden, HEALTHY.chronicity, HEALTHY.worsening]) {
      for (const over of [{ tier: 'today' }, { mostRecentFlaggedIso: ago(5) }, { mostRecentFlaggedIso: null }, { incidentType: null }, { lastGoodMealIso: ago(5) }, { noGoodMeal24h: true }, { trigger: 'consecutive_low' }]) {
        const saved = [{ rank: 0, text: 'Saved words.', finding: { ...own, ...over } }];
        const written = rebuilt(saved);
        const after = phoneSees(written);
        expect([after.warnings.length, `${written.map((e) => e.text).join()} ${phoneSees(saved).warnings.map((w) => signalHomeLabel(signalHomeLine(w.finding, null, NOW)!)).join()}`]).toEqual([1, expect.not.stringContaining('undefined')]);
        expect(after.warnings[0].finding.type).toBe(own.type);
      }
    }
  });

  it('CUL-3651: a warning nobody can name is said to be unread on Home, and a rebuild keeps its ask for Ask', () => {
    const lost: [string, Row, string | null][] = [
      ...['zzz', 'reflection', undefined].flatMap((type): [string, Row, string | null][] => [
        ['chronicity', { type, tier: 'firm' }, 'worth booking a vet visit'], ['worsening', { type }, 'worth a word with your vet'],
        ['burden', { type, tier: 'today' }, 'call your vet today'], ['burden', { type }, 'worth booking a vet visit'], ['weight', { type, tier: 'firm' }, 'worth booking a vet visit'],
      ]),
      ...['zzz', undefined, null, 7].flatMap((v): [string, Row, string | null][] => [
        // Home still draws these, so it has no need to say it could not read them.
        ['chronicity', { symptomType: v }, null], ['burden', { symptomType: v, tier: 'today' }, null], ['photoNow', { incidentType: v }, null], ['photo', { incidentType: v }, null],
      ]),
    ];
    for (const [name, over, ask] of lost) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY[name], ...over } }];
      if (ask !== null) expect([name, over, phoneSees(saved).unreadable]).toEqual([name, over, true]);
      else expect(phoneSees(saved).warnings).toHaveLength(1);
      const written = rebuilt(saved);
      const said = ask ?? { chronicity: 'worth a word with your vet', burden: 'call your vet today', photoNow: 'call your vet now', photo: 'call your vet today' }[name];
      expect([name, over, written.map((e) => e.text)]).toEqual([name, over, [expect.stringContaining(`showed a pattern — ${said}. Part of`)]]);
      expect([phoneSees(written).unreadable, leadingSafetyText([{ type: undefined, priorityClass: 'safety', payload: { ...(written[0].finding as unknown as Row), text: written[0].text } }], 'Rex', NOW)]).toEqual([true, written[0].text]);
    }
  });

  it('CUL-3651: under a name nobody knows, a card whose own fields say what it is comes back as that', () => {
    for (const type of ['zzz', undefined]) for (const [name, over] of [['intake', { species: 'cat', lastGoodMealIso: ago(30) }], ['photoNow', {}], ['callOnly', {}]] as const) {
      const after = phoneSees(rebuilt([{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY[name], ...over, type } }]));
      expect([name, after.warnings[0]?.finding.type, after.urgency, after.unreadable]).toEqual([name, HEALTHY[name].type, 0, true]);
    }
  });

  it('CUL-3651: under a name nobody knows, an eating card’s stray field never takes a photo’s call off Home', () => {
    for (const over of [{ lastGoodMealIso: null }, { noGoodMeal24h: false }, { trigger: 'refused_normal_food', species: 'dog' }]) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.photoNow, ...over, type: 'zzz' } }];
      for (const seen of [phoneSees(saved), phoneSees(rebuilt(saved))]) {
        expect([seen.unreadable, seen.warnings.map((w) => signalHomeLine(w.finding, null, NOW)?.ask)]).toEqual([true, ['call your vet now']]);
      }
    }
  });

  it('CUL-3651: nor does a photo’s stray field, or a call’s tier, take an eating card nobody named off Home or a rebuild', () => {
    for (const over of [{ tier: 'call_today' }, { tier: 'call_now' }, { incidentType: null }, { incidentType: 'vomit' }, { flags: [] }, { mostRecentFlaggedIso: null }]) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.intake, species: 'cat', lastGoodMealIso: ago(30), ...over, type: 'zzz' } }];
      const written = rebuilt(saved);
      for (const seen of [phoneSees(saved), phoneSees(written)]) expect([over, seen.warnings.map((w) => w.finding.type), seen.urgency, seen.unreadable]).toEqual([over, ['intake_decline'], 0, true]);
      if ('tier' in over) expect(written[1].text).toContain(over.tier === 'call_now' ? 'call your vet now' : 'call your vet today');
    }
  });

  it('CUL-3651: Ask leads with the ask of a weight card nobody can name, not the softer one it holds', () => {
    for (const type of ['zzz', undefined, 'reflection', 'symptom_chronicity', 'incident_red_flag']) {
      const saved = [{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.weight, type, tier: 'firm', carriedFrom: ago(72) }, memory: { ownCard: { finding: HEALTHY.weight, from: ago(24) } } }];
      const raw = rebuilt(saved).map((e) => ({ type: e.finding.type, priorityClass: 'safety', payload: { ...(e.finding as unknown as Row), text: e.text } }));
      expect([type, leadingSafetyText(raw, 'Rex', NOW)]).toEqual([type, expect.stringMatching(/booking a vet visit|call your vet (?:today|now)/)]);
    }
  });

  it('CUL-3651: a photo’s kind and flags on a card with a real name never rename it', () => {
    const { warnings } = phoneSees([{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.chronicity, incidentType: 'vomit', flags: ['blood'] } }]);
    expect(warnings.map((w) => w.finding.type)).toEqual(['symptom_chronicity']);
  });

  it('CUL-3651: Ask leads with a card it can name over a general line that asks for the same', () => {
    const [entry] = rebuilt([{ rank: 0, text: 'Saved words.', finding: { type: 'zzz', priorityClass: 'safety', symptomType: 'vomit', tier: 'today' } }]);
    const refused = 'Rex has refused every meal you rated: call your vet today.';
    const raw = [
      { type: undefined, priorityClass: 'safety', payload: { ...(entry.finding as unknown as Row), text: entry.text } },
      { type: 'intake_decline', priorityClass: 'safety', payload: { ...HEALTHY.intake, text: refused } },
    ];
    expect([entry.text.includes('call your vet today'), leadingSafetyText(raw, 'Rex', NOW)]).toEqual([true, refused]);
  });

  it('CUL-3625: a warning’s field beside any calm name, or on one nobody knows, is one to all three', () => {
    for (const saved of [
      ...[{ careState: null }, { lastGoodMealIso: ago(5) }].map((memory) => [{ rank: 0, text: 'Saved words.', finding: { type: 'timing_story', priorityClass: 'insight' }, memory }]),
    ]) expect([askSees(saved), rebuilt(saved).length, phoneSees(saved).unreadable]).toEqual([true, 1, true]);
    // Under a name nobody knows, a rebuild says what it is as well (CUL-3651).
    const cat = [{ rank: 0, text: 'Saved words.', finding: { ...HEALTHY.intake, species: 'cat', type: 'zzz', priorityClass: 'insight' } }];
    expect([askSees(cat), rebuilt(cat).map((e) => e.finding.type), phoneSees(cat).unreadable]).toEqual([true, ['intake_decline', undefined], true]);
    expect(phoneSees([{ rank: 0, text: 'A new insight.', finding: { type: 'zzz', priorityClass: 'insight' } }]).unreadable).toBe(false);
  });

  it('CUL-3625: every calm card the engine writes, in every wording, is calm to all three', () => {
    const kg = (v: number, confirmed = true) => ({ kg: v, occurredAt: ago(72), source: 'clinic', confirmed });
    const timing = { symptomType: 'vomit', eligibleCount: 6, totalEpisodes: 7, windowDays: 56, rapidWindowMinutes: 30, longGapHours: 8 };
    const band = { startLocalHour: 4, windowHours: 4 };
    const food = { symptomType: 'vomit', protein: 'chicken and duck', proteins: ['chicken', 'duck'], matchedPairs: 6, correlationWindowHours: 12 };
    const trial = { trialDayNumber: 30, baselineWindowDays: 49, pooledTrialCount: 9, pooledBaselineCount: 4, trialLoggedDays: 28, baselineLoggedDays: 40, targetDurationDays: 56, densityComparable: true, comparisonDirection: 'more_during_trial' };
    const CARDS: Record<string, Row[]> = {
      food_symptom_correlation: ['early', 'established'].flatMap((tier) => [{ jointCandidate: false, jointGuidance: null }, { jointCandidate: true, jointGuidance: 'feed_apart' }, { jointCandidate: true, jointGuidance: 'ask_vet' }, { jointCandidate: true, jointGuidance: null }].map((o) => ({ ...food, tier, ...o }))),
      reflection: [[2, 2, 'flat'], [1, 4, 'improving'], [2, 4, 'improving']].flatMap(([currentCount, priorCount, direction]) => [true, false].map((comparable) => ({ symptomType: 'vomit', windowDays: 7, currentCount, priorCount, direction, density: { comparable } }))),
      weight_recheck: [true, false].map((loneLow) => ({ loneLow, latest: kg(3.7, !loneLow), highBefore: kg(4.4), latestDay: '2026-12-26', highBeforeDay: '2026-09-30', latestEnteredDay: '2026-12-27', windowDays: 365 })),
      postprandial_timing: [true, false].map((lastTwoEligibleRapid) => ({ ...timing, rapidCount: 4, lastTwoEligibleRapid, medianMinutesSinceFeeding: 12 })),
      empty_stomach_timing: [0, 2].map((longAfterRefusalCount) => ({ ...timing, longCount: 4, lastTwoEligibleLong: longAfterRefusalCount > 0, longAfterRefusalCount, clockBand: band, clockCount: 3 })),
      timing_story: [{ afterRefusalCount: 0 }, { afterRefusalCount: 2, clockBand: band, clockCount: 3 }].map((o) => ({ ...timing, rapid: { count: 4 }, long: { count: 3, ...o } })),
      trial_response: [{}, { countIsFloor: true }, { trialDayNumber: 60, pooledTrialCount: 1 }].map((o) => ({ ...trial, ...o })),
      gap_shortening: [[96, 48, 20], [96, 72, 48]].map((recentGapsHours) => ({ symptomType: 'vomit', recentGapsHours, medianGapHours: 72, latestGapHours: recentGapsHours[2], gapCount: 5, episodeCount: 6, lastOnsetIso: ago(20) })),
      timeofday_clustering: [4, 23].map((clusterStartLocalHour) => ({ ...timing, clusterStartLocalHour, clusterWindowHours: 4, clusterCount: 5, timezone: 'UTC' })),
      stood_down: ['firm', 'standard'].map((tier) => ({ ...HEALTHY.stoodDown, tier })),
    };
    expect(Object.keys(CARDS).sort()).toEqual([...INSIGHT_TYPES].sort());
    for (const [type, cards] of Object.entries(CARDS)) for (const over of cards) for (const name of ['Rex', 'Vet']) {
      const finding: Row = { type, priorityClass: 'insight', ...over };
      const text = type === 'stood_down' ? templateStoodDown(finding as unknown as StoodDownMarker, name) : templateForFinding(finding as unknown as Finding, name);
      const saved = [{ rank: 0, text, finding }];
      expect([text, askSees(saved), rebuilt(saved), phoneSees(saved)]).toMatchObject([text, false, [], { unreadable: false, warnings: [] }]);
      expect(readEntries(saved, NOW).findings).toEqual(saved);
    }
  });

  // CUL-3664: what Ask says of a list, and what it says of the row a rebuild leaves in its place.
  const askSays = (findings: Row[]) => leadingSafetyText(findings.map((e) => ({ type: (e.finding as Row).type, priorityClass: (e.finding as Row).priorityClass, payload: { ...(e.finding as Row), text: e.text } })), 'Rex', NOW) ?? '';
  const one = (finding: Row, text = 'Saved words.'): Row[] => [{ rank: 0, text, finding }];
  const rebuiltRows = (findings: Row[]) => rebuilt(findings) as unknown as Row[];
  const homeRows = (findings: unknown) => phoneSees(findings).warnings.map((w) => [w.finding.type, signalHomeLine(w.finding, null, NOW)?.ask]);

  it('CUL-3664: a photo whose tier cannot be read keeps the "now" Ask was saying, and Home says what it said', () => {
    const now = 'The read of Rex’s stool on December 30 says to call your vet now.';
    const [today, silent] = ['Worth a look — call your vet today.', 'Saved words.'];
    for (const [tier, text, calls] of [['zz', silent, 'now'], [7, silent, 'now'], ['zz', now, 'now'], [undefined, now, 'now'], [null, now, 'now'], ['call_today', now, 'now'], ['zz', today, 'today'], [undefined, silent, 'today'], [null, silent, 'today'], ['call_today', silent, 'today']] as const) {
      const saved = one({ ...HEALTHY.photoNow, tier }, text);
      const written = rebuiltRows(saved);
      expect([tier, text, askSays(saved).toLowerCase(), askSays(written)]).toEqual([tier, text, expect.stringContaining(`call your vet ${calls}`), expect.stringContaining(`call your vet ${calls}`)]);
      expect(homeRows(written)).toEqual(homeRows(saved));
      expect(rebuiltRows(written).map((e) => e.text)).toEqual(written.map((e) => e.text));
    }
  });

  it('CUL-3664: a whole photo or eating card under a calm name, classed an insight, comes back as itself, and says so on Home', () => {
    for (const type of INSIGHT_TYPES) for (const [name, over] of [['photo', {}], ['photoNow', {}], ['intake', { species: 'cat', lastGoodMealIso: ago(30) }]] as const) {
      const saved = one({ ...HEALTHY[name], ...over, type, priorityClass: 'insight' });
      const written = rebuiltRows(saved);
      const call = name === 'photoNow' ? 'call your vet now' : 'call your vet today';
      expect([type, name, askSays(saved).toLowerCase(), askSays(written)]).toEqual([type, name, expect.stringContaining(call), expect.stringContaining(call)]);
      expect([homeRows(written), phoneSees(written).unreadable]).toEqual([[[HEALTHY[name].type, call]], true]);
    }
  });

  it('CUL-3664: a whole eating card under a calm name that does not call yet leaves the general line, a cat’s at today', () => {
    for (const type of INSIGHT_TYPES) for (const [over, ask] of [[{ species: 'cat', lastGoodMealIso: ago(20) }, 'call your vet today'], [{ species: 'cat', lastGoodMealIso: ago(-48) }, 'call your vet today'], [{ species: 'dog' }, 'worth a word with your vet']] as const) {
      const written = rebuiltRows(one({ ...HEALTHY.intake, ...over, type, priorityClass: 'insight' }));
      expect([type, over, written.map((e) => e.text)]).toEqual([type, over, [expect.stringContaining(`showed a pattern — ${ask}. Part of`)]]);
    }
    // A stray trigger never hides a whole photo.
    expect(rebuiltRows(one({ ...HEALTHY.photo, trigger: 'consecutive_low', type: 'reflection', priorityClass: 'insight' }))[0].text).toContain('possible blood — call your vet today');
  });

  it('CUL-3664: a stray warning field or two on a calm card never makes a rebuild name a warning', () => {
    const stray: Row = { ...HEALTHY.photo, ...HEALTHY.intake };
    const keys = Object.keys(stray).filter((k) => WARNING_ONLY_FIELDS.has(k));
    expect(keys.length).toBeGreaterThan(8);
    for (const a of keys) for (const b of keys) {
      const written = rebuiltRows(one({ ...HEALTHY.reflection, [a]: stray[a], [b]: stray[b] }));
      expect([a, b, written.map((e) => e.text)]).toEqual([a, b, ['']]);
    }
  });

  it('CUL-3664: another warning named an eating card keeps its call and its place, and is never said to be eating less', () => {
    const cards: [string, Row][] = [['weight', { highBefore: { kg: 4.4 } }], ['weight', { tier: 'firm' }], ['chronicity', {}], ['burden', {}], ['worsening', {}], ['photo', {}], ['callOnly', {}]];
    for (const [name, over] of cards) {
      const saved = one({ ...HEALTHY[name], ...over, type: 'intake_decline' });
      const written = rebuiltRows(saved);
      expect([name, askSays(saved).toLowerCase(), written.map((e) => e.text)]).toEqual([name, expect.stringContaining('call your vet today'), [expect.stringContaining('showed a pattern — call your vet today. Part of')]]);
      expect(homeRows(written)).toEqual(homeRows(saved));
      expect(rebuiltRows(written).map((e) => e.text)).toEqual(written.map((e) => e.text));
    }
    // An eating card with a stray field of another's is still one.
    for (const over of [{ tier: 'firm' }, { symptomType: 'vomit' }, { highBefore: null }, { incidentType: null }]) for (const lost of [{}, { trigger: undefined }]) {
      expect(rebuiltRows(one({ ...HEALTHY.intake, species: 'cat', ...over, ...lost }))[0].text).toContain('eating less than usual');
    }
  });

  it('CUL-3675: another warning named an eating card is about its own subject on Home, before and after a rebuild', () => {
    const headline = (findings: unknown) => phoneSees(findings).warnings.map((w) => { const l = signalHomeLine(w.finding, null, NOW); return [l?.headline, l?.ask]; });
    const readings = { latest: { kg: 3.7 }, highBefore: { kg: 4.4 }, latestDay: '2026-12-26', highBeforeDay: '2026-09-30' };
    const cards: [string, Row, string][] = [
      ['weight', readings, 'Weighed 8.2 lb on Dec 26, 2026, down from 9.7 lb on Sep 30, 2026'], ['weight', { highBefore: null }, 'A drop in weight between two weigh-ins'],
      ['chronicity', {}, 'Vomiting'], ['burden', {}, 'Vomiting'], ['worsening', {}, 'Itching'], ['photo', {}, 'Possible blood in a vomit photo'],
      // Nothing left says what it was about.
      ['weight', { tier: 'firm' }, 'Something in recent meals'], ['burden', { basis: 'x' }, 'Something in recent meals'], ['chronicity', { symptomType: 'zz' }, 'Something in recent meals'],
    ];
    for (const [name, over, said] of cards) {
      const saved = one({ ...HEALTHY[name], ...over, type: 'intake_decline' });
      expect([name, headline(saved)]).toEqual([name, [[said, 'call your vet today']]]);
      expect(headline(rebuiltRows(saved))).toEqual(headline(saved));
    }
  });

  it('CUL-3675: an eating card named a photo or several days is said as one on Home, and still calls', () => {
    const titles = { consecutive_low: 'Eating less than usual', refused_normal_food: 'Refused the usual food', refused_then_vomited: 'Vomited after a refused meal' };
    for (const type of ['incident_red_flag', 'symptom_burden']) for (const [trigger, headline] of Object.entries(titles)) for (const species of ['cat', 'dog']) {
      const [{ finding }] = phoneSees(one({ ...HEALTHY.intake, trigger, species, type })).warnings;
      const line = signalHomeLine(finding, null, NOW);
      expect([line?.eyebrow, line?.headline, line?.ask]).toEqual([null, headline, expect.stringMatching(/call .*today/)]);
    }
    // A photo that lost its kind, and a sound one, are still photos.
    for (const over of [{ incidentType: undefined }, {}]) expect(signalHomeLine({ ...HEALTHY.photo, ...over } as never, null, NOW)?.eyebrow).toMatch(/^Photo read/);
  });

  it('CUL-3675: an eating card nobody can name, with a photo’s two marks, comes back as an eating card that calls', () => {
    for (const type of ['zz', undefined]) for (const flags of [null, [], 'zz']) for (const over of [{}, { species: 'cat' }, { species: 'cat', lastGoodMealIso: ago(30) }, { trigger: undefined }]) {
      const saved = one({ ...HEALTHY.intake, ...over, type, incidentType: 'vomit', flags });
      const written = rebuiltRows(saved);
      expect(written.map((e) => e.text)).toEqual([expect.stringContaining('eating less than usual — call your vet today'), '']);
      expect([askSays(saved), askSays(written)]).toEqual([expect.stringMatching(/call your vet today/i), expect.stringContaining('call your vet today')]);
      expect(homeRows(written)).toEqual([['intake_decline', 'call your vet today']]);
    }
    // Anything more of a photo's, and it is the photo.
    for (const over of [{ flags: ['blood'] }, { mostRecentFlaggedIso: ago(4) }, { tier: 'call_now' }, { tier: 'zz' }]) {
      expect(rebuiltRows(one({ ...HEALTHY.intake, type: 'zz', incidentType: 'vomit', flags: null, ...over }))[0].text).toMatch(/a photo of vomiting showing|a vomit read that called/);
    }
  });

  it('CUL-3664: with only its trigger left, an eating card is still one', () => {
    expect(rebuiltRows(one({ type: 'intake_decline', priorityClass: 'safety', trigger: 'consecutive_low', tier: 'firm' }))[0].text).toContain('eating less than usual');
  });

  it('checked both answers, and leaves a healthy calm row calm', () => {
    expect(carried).toBeGreaterThan(100);
    expect(unread).toBeGreaterThan(50);
    for (const calm of ['reflection', 'stoodDown']) {
      const saved = [{ rank: 0, text: wordsOf(calm), finding: HEALTHY[calm] }];
      expect([rebuilt(saved), askSees(saved), phoneSees(saved)]).toMatchObject([[], false, { unreadable: false, warnings: [] }]);
    }
  });
});
