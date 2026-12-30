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
// One gap stands (CUL-3597), stated below: Ask alone knows a warning saved under an insight's name by the fields, the tier or the words it kept.
jest.mock('./supabase', () => ({ supabase: {} }));

import { EMPTY_CARE_RECORD } from '../supabase/functions/generate-signal/careState';
import { templateStoodDown, type StoodDownMarker } from '../supabase/functions/generate-signal/standDown';
import { runSignalPipeline, templatePayload } from '../supabase/functions/generate-signal/pipeline';
import { warningUrgency } from './signalCopy';
import { readEntries } from './signalEntry';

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
    const entry = (e ?? {}) as { text?: unknown; finding?: Row };
    const f = (typeof entry.finding === 'object' && entry.finding !== null ? entry.finding : {}) as Row;
    return { type: f.type, priorityClass: f.priorityClass, payload: { ...f, text: entry.text } };
  });
  return leadingSafetyText(raw, 'Rex', NOW) !== null;
};

/** A calm card carrying a warning's `carriedFrom`: the only rows of the table that meet the gap (CUL-3597). */
const renamed = (findings: unknown): boolean => {
  const f = Array.isArray(findings) ? (findings[0]?.finding as Row | undefined) : undefined;
  return f?.priorityClass === 'insight' && (f.type === 'reflection' || f.type === 'stood_down') && 'carriedFrom' in f;
};

describe('a damaged saved entry, read by all three', () => {
  let carried = 0;
  let unread = 0;
  it.each(lists)('%s', (_name, findings) => {
    const phone = phoneSees(findings);
    const written = rebuilt(findings);
    const after = phoneSees(written);

    if (phone.unreadable || phone.warnings.length > 0 || (askSees(findings) && !renamed(findings))) expect(written.length).toBeGreaterThan(0);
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

  // Delete this case, and `renamed`, when the phone and the rebuild learn the rule.
  it('CUL-3597: only Ask sees a warning saved under a calm name by the field or the words it kept', () => {
    const kept: Row[] = [{ ...HEALTHY.chronicity, type: 'reflection', priorityClass: 'insight' }, { ...HEALTHY.chronicity, type: 'stood_down', priorityClass: 'insight' }, { type: 'reflection', priorityClass: 'insight', tier: 'firm' }, HEALTHY.stoodDown];
    for (const finding of kept) {
      const saved = [{ rank: 0, text: 'Saved words.', finding }];
      expect(askSees(saved)).toBe(true);
      expect(rebuilt(saved)).toEqual([]);
      expect(phoneSees(saved)).toMatchObject({ unreadable: false, warnings: [] });
    }
  });

  it('checked both answers, and leaves a healthy calm row calm', () => {
    expect(carried).toBeGreaterThan(100);
    expect(unread).toBeGreaterThan(50);
    for (const calm of ['reflection', 'stoodDown']) expect(rebuilt([{ rank: 0, text: 'x', finding: HEALTHY[calm] }])).toEqual([]);
  });
});
