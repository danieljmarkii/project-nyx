// CUL-3527 (with CUL-3521 and CUL-3522): Ask reads the saved warnings once and judges them once.
// Run with: deno test --allow-read=supabase/functions supabase/functions/ask/savedWarnings.test.ts
//
// ONE TABLE THROUGH EVERY READER. Each row is a saved `ai_signals.findings` value. It goes through the
// safety line, what the model is handed, the declines that answer before a record read, and the real
// handler over a stubbed network. A rule one reader misses shows up as two readers disagreeing.

import * as assert from 'node:assert/strict'
import { CREDIT_SAVE_MS, handler, mapEngineFindings, ONLY_READ_MS, refusedRowsAnswer, SECOND_READ_MS } from './index.ts'
import { bothReads, buildDeflection, dispatchTool, everySavedWarning, GENERIC_SAFETY_LEAD, findingsAt, leadingSafetyText, NOT_EATING_FIELDS, type AskDataContext } from './answer.ts'
import { FLOOR_ASK } from '../../../lib/incidentAskWords.ts'
import { INSIGHT_TYPES, WARNING_ONLY_FIELDS } from '../../../lib/savedInsight.ts'
import type { Finding } from '../generate-signal/detection.ts'
import { templateForFinding } from '../generate-signal/phrasing.ts'
import { bookedVisitSentence } from '../generate-signal/careState.ts'
import { templateStoodDown, type StoodDownMarker } from '../generate-signal/standDown.ts'
import { RECORD_READING_COPY_VERSION } from '../summarize-record/gate.ts'

type Row = Record<string, unknown>
const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 29, 12)
const NAME = 'Luna'
const UID = '11111111-1111-4111-8111-111111111111'
const PET = '33333333-3333-4333-8333-333333333333'
const EVENT = '44444444-4444-4444-8444-444444444444'

const card = (text: unknown, finding: Row | undefined) => ({ rank: 1, text, finding })
const safety = (type: string, text: string, over: Row = {}) => card(text, { type, priorityClass: 'safety', ...over })
const without = (c: { text: unknown; finding: Row | undefined }, ...keys: string[]) => card(c.text, Object.fromEntries(Object.entries(c.finding ?? {}).filter(([k]) => !keys.includes(k))))

const SOFT_LOW = `${NAME} has eaten less than usual today — worth keeping an eye on, and a word with your vet if it carries on.`
const FIRMED = `${NAME} has eaten less than usual today, and hasn't eaten most of any meal you rated in the last 24 hours — ${FLOOR_ASK.inline}.`
/** Luna's "eating less" card, her last good meal `hours` before START. */
const unfed = (hours: number, over: Row = {}) => safety('intake_decline', SOFT_LOW, {
  trigger: 'consecutive_low', species: 'cat', daysBelowBaseline: 1, noGoodMeal24h: false, lastGoodMealIso: new Date(START - hours * HOUR).toISOString(), ...over,
})
const NOW_WORDS = `The read of ${NAME}'s stool on December 28 says to call your vet now.`
const TODAY = safety('incident_red_flag', `The read of ${NAME}'s vomit on December 28 says to ${FLOOR_ASK.inline}.`, { tier: 'call_today' })
const NOW_CARD = safety('incident_red_flag', NOW_WORDS, { tier: 'call_now' })
const SOFT = safety('symptom_worsening', `${NAME} has had loose stool on 5 of the last 7 days — worth a word with your vet.`, { tier: 'soft' })
const booked = (on: unknown, over: Row = {}) => safety('symptom_chronicity', `${NAME} has vomited most weeks since August.`, {
  tier: 'standard', careState: { state: 'visit_booked', bookedVisit: { on, appointmentId: 'a', passed: false } }, ...over,
})
const EATS = card(`${NAME} eats salmon most.`, { type: 'reflection', priorityClass: 'insight' })
const DOWN = card(templateStoodDown({ symptomType: 'vomit', tier: 'standard', recencyDays: 14 } as StoodDownMarker, NAME), { type: 'stood_down', priorityClass: 'insight' })
const GENERIC = GENERIC_SAFETY_LEAD.replace('{pet}', NAME)
const JAN_4 = { on: '2027-01-04', appointmentId: 'a', passed: false }
const sayBooked = (what: string, passed = false) => bookedVisitSentence({ ...JAN_4, passed }, Date.UTC(2027, 0, 4) / 86_400_000, Date.UTC(2026, 11, 29) / 86_400_000, `${NAME}'s ${what}`)
const BOOKED_WEIGHT = safety('weight_loss', sayBooked('weight'), { tier: 'soft', careState: { state: 'visit_booked', bookedVisit: JAN_4 } })
const VET_KNOWS = safety('symptom_chronicity', `${NAME}'s vomiting, your vet knows. Since Dec 20, 9 days: 2 episodes, with something logged on 9 of 9.`, { tier: 'firm', careState: { state: 'with_vet' } })
const WORDLESS = safety('intake_decline', '', { trigger: 'consecutive_low', species: 'dog' })

/** What a row must say. `lead` null is a list with no warning in it; `unread` is a list Ask could not read.
 *  `first` is the first card's own text, where it has no words and the line takes another's. */
interface Case { name: string; findings: unknown; lead: string | null; first?: string; types: string[]; unread?: true; error?: true; atHours?: number }
const TABLE: Case[] = [
  // ── good: to the letter, as before ──
  { name: 'nothing saved', findings: [], lead: null, types: [] },
  { name: 'an insight alone', findings: [EATS], lead: null, types: ['reflection'] },
  { name: 'a stood-down line alone', findings: [DOWN], lead: null, types: [] },
  { name: 'a soft warning', findings: [EATS, SOFT], lead: SOFT.text as string, types: ['symptom_worsening', 'reflection'] },
  { name: 'a call today', findings: [TODAY, SOFT], lead: TODAY.text as string, types: ['incident_red_flag', 'symptom_worsening'] },
  { name: 'a call now under a call today', findings: [TODAY, NOW_CARD], lead: NOW_WORDS, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'a real booking stays quiet, under a raised card', findings: [booked('2027-01-04'), SOFT], lead: SOFT.text as string, types: ['symptom_worsening', 'symptom_chronicity'] },
  { name: 'a burden card that asks for a visit', findings: [safety('symptom_burden', 'Worth booking a vet visit soon.', { tier: 'soon' })], lead: 'Worth booking a vet visit soon.', types: ['symptom_burden'] },
  // ── the clock ──
  { name: 'a cat at 20 hours', findings: [unfed(20)], lead: SOFT_LOW, types: ['intake_decline'] },
  { name: 'the same cat 4 hours later', findings: [unfed(20)], atHours: 4, lead: FIRMED, types: ['intake_decline'] },
  // ── damaged: CUL-3521's list ──
  { name: 'now said only in the words, after a call today', findings: [TODAY, without(NOW_CARD, 'tier')], lead: NOW_WORDS, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'now said in the words over a tier that says today', findings: [safety('incident_red_flag', NOW_WORDS, { tier: 'call_today' }), TODAY], lead: NOW_WORDS, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'no type, a wordless card whose tier is now', findings: [SOFT, card('', { priorityClass: 'safety', tier: 'call_now' })], lead: `${GENERIC} Call your vet now.`, types: ['safety_flag', 'symptom_worsening'] },
  { name: 'no type, soft words, a tier that is today', findings: [SOFT, card(`${NAME}: a word with your vet.`, { symptomType: 'vomit', priorityClass: 'safety', tier: 'today' })], lead: `${NAME}: a word with your vet. ${FLOOR_ASK.imperative}`, types: ['safety_flag', 'symptom_worsening'] },
  ...['0000-01-01', '0099-12-31', '2026-02-30', 7].map((on): Case => ({ name: `a booking on ${on} quiets nothing`, findings: [booked('2027-01-04', { careState: { state: 'with_vet' } }), booked(on)], lead: booked(on).text as string, types: ['symptom_chronicity', 'symptom_chronicity'] })),
  { name: 'neither type nor class, words that call', findings: [SOFT, card(NOW_WORDS, {})], lead: NOW_WORDS, types: ['safety_flag', 'symptom_worsening'] },
  { name: 'neither type nor class, softer words about a vet', findings: [EATS, card(`${NAME}: a word with your vet.`, { symptomType: 'vomit' })], lead: `${NAME}: a word with your vet.`, types: ['safety_flag', 'reflection'] },
  { name: 'neither type nor class, words that may be no warning', findings: [card(`${NAME} eats salmon most.`, {})], lead: GENERIC, types: ['safety_flag'] },
  { name: 'a safety card with no type', findings: [card(SOFT.text, { priorityClass: 'safety', symptomType: 'diarrhea' }), EATS], lead: SOFT.text as string, types: ['safety_flag', 'reflection'] },
  // ── damaged: the same class, one step out ──
  { name: 'an entry with nothing in it', findings: [null, SOFT], lead: SOFT.text as string, types: ['symptom_worsening', 'safety_flag'] },
  { name: 'only an entry with nothing in it', findings: [7], lead: GENERIC, types: ['safety_flag'] },
  { name: 'an intake card with no type, past its 24 hours', findings: [without(unfed(25), 'type')], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an intake card with no type and no class', findings: [without(unfed(25), 'type', 'priorityClass')], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an intake card with no type and no trigger', findings: [without(unfed(25), 'type', 'trigger')], lead: `${SOFT_LOW} ${NAME} hasn't eaten most of any meal you rated in the last 24 hours, so ${FLOOR_ASK.inline}.`, types: ['intake_decline'] },
  { name: 'a photo flag with no type and no tier', findings: [SOFT, card(`${NAME}: worth a look.`, { priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'] })], lead: `${NAME}: worth a look. ${FLOOR_ASK.imperative}`, types: ['incident_red_flag', 'symptom_worsening'] },
  { name: 'a warning saved as an insight', findings: [card(SOFT_LOW, { ...unfed(25).finding, priorityClass: 'insight' })], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an insight whose words call', findings: [card(NOW_WORDS, { type: 'reflection', priorityClass: 'insight' })], lead: NOW_WORDS, types: ['reflection'] },
  { name: 'a stood-down line saved as a warning', findings: [card(DOWN.text, { type: 'stood_down', priorityClass: 'safety' })], lead: GENERIC, types: ['safety_flag'] },
  { name: 'a stood-down line with no class', findings: [card(DOWN.text, { type: 'stood_down' })], lead: GENERIC, types: ['safety_flag'] },
  // Adversarial pass 1.
  { name: 'an intake card under a garbled name, saved as an insight', findings: [card(SOFT_LOW, { ...unfed(30).finding, type: 'intake', priorityClass: 'insight' })], lead: FIRMED, types: ['intake_decline'] },
  { name: 'an unnamed call now beside a cat who has not eaten', findings: [unfed(30), card(NOW_WORDS, { priorityClass: 'safety' })], lead: NOW_WORDS, types: ['safety_flag', 'intake_decline'] },
  { name: 'a last good meal in the future', findings: [unfed(-24 * 365)], lead: FIRMED, types: ['intake_decline'] },
  { name: 'a last good meal a minute ahead, by skew', findings: [unfed(-1 / 60)], lead: SOFT_LOW, types: ['intake_decline'] },
  { name: 'a wordless photo flag whose tier cannot be read', findings: [TODAY, safety('incident_red_flag', '', { tier: 'CALL_NOW' })], lead: `${GENERIC} Call your vet now.`, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'a tier that cannot be read over words that say today', findings: [safety('incident_red_flag', TODAY.text as string, { tier: 'x' })], lead: TODAY.text as string, types: ['incident_red_flag'] },
  // Adversarial pass 2.
  { name: 'a real warning renamed as a stood-down line', findings: [card('Worth booking a vet visit.', { type: 'stood_down', priorityClass: 'safety', tier: 'firm' })], lead: 'Worth booking a vet visit.', types: ['safety_flag'] },
  { name: 'a burden card under a garbled name, saved as an insight', findings: [EATS, card('Worth booking a vet visit soon.', { type: 'zzz', priorityClass: 'insight', tier: 'soon' })], lead: 'Worth booking a vet visit soon.', types: ['zzz', 'reflection'] },
  { name: 'a warning with no type, saved as an insight', findings: [card('Worth booking a vet visit soon.', { priorityClass: 'insight' })], lead: `Worth booking a vet visit soon. ${GENERIC}`, types: ['safety_flag'] },
  { name: 'a wordless warning beside words that may be no warning', findings: [safety('intake_decline', '', { trigger: 'consecutive_low', species: 'dog' }), card('A vet visit is booked for Jan 4.', {})], lead: GENERIC, types: ['intake_decline', 'safety_flag'] },
  { name: 'an insight whose tier is now', findings: [card('Eats salmon most.', { type: 'reflection', priorityClass: 'insight', tier: 'call_now' })], lead: `${GENERIC} Call your vet now.`, types: ['reflection'] },
  { name: 'a stood-down line that also calls', findings: [card(`${DOWN.text} Or ${FLOOR_ASK.inline}.`, { type: 'stood_down', priorityClass: 'safety' })], lead: `${DOWN.text} Or ${FLOOR_ASK.inline}.`, types: ['safety_flag'] },
  { name: 'a burden card with no class keeps its words', findings: [card(`${NAME} has vomited 4 times.`, { type: 'symptom_burden', tier: 'soon' })], lead: `${NAME} has vomited 4 times.`, types: ['symptom_burden'] },
  { name: 'a named warning that mentions an all-clear keeps its words', findings: [safety('symptom_chronicity', "A quiet week isn't an all-clear. Worth booking a vet visit.", { tier: 'firm' })], lead: "A quiet week isn't an all-clear. Worth booking a vet visit.", types: ['symptom_chronicity'] },
  { name: 'two unnamed cards, one of them classed', findings: [card(`${NAME}: ask a vet.`, { symptomType: 'vomit' }), card(`${NAME}: a word with your vet.`, { symptomType: 'vomit', priorityClass: 'safety' })], lead: `${NAME}: a word with your vet.`, types: ['safety_flag', 'safety_flag'] },
  { name: 'a burden card with no tier', findings: [SOFT, safety('symptom_burden', `${NAME} has vomited 4 times.`)], lead: `${NAME} has vomited 4 times. ${FLOOR_ASK.imperative}`, types: ['symptom_burden', 'symptom_worsening'] },
  { name: 'a care state over words that call', findings: [SOFT, safety('symptom_chronicity', `${NAME}: ${FLOOR_ASK.inline}.`, { careState: { state: 'with_vet' } })], lead: `${NAME}: ${FLOOR_ASK.inline}.`, types: ['symptom_chronicity', 'symptom_worsening'] },
  // ── damaged: CUL-3543, two things wrong at once ──
  // A quiet card never speaks for a wordless one that asks.
  { name: 'a wordless warning beside a weight card with a visit booked', findings: [BOOKED_WEIGHT, WORDLESS], lead: GENERIC, types: ['intake_decline', 'weight_loss'] },
  { name: 'the same, the booking lost and its words left', findings: [without(BOOKED_WEIGHT, 'careState'), WORDLESS], lead: GENERIC, types: ['intake_decline', 'weight_loss'] },
  { name: 'the same, a booking said in words the engine does not use', findings: [card(`${NAME} goes in on Monday.`, BOOKED_WEIGHT.finding), WORDLESS], lead: `${NAME} goes in on Monday. ${GENERIC}`, first: GENERIC, types: ['intake_decline', 'weight_loss'] },
  { name: 'a care state that means nothing on a card does not cost its words', findings: [unfed(5, { species: 'dog', careState: { state: 'with_vet' } }), safety('symptom_worsening', '', { tier: 'firm' })], lead: `${SOFT_LOW} ${GENERIC}`, first: SOFT_LOW, types: ['intake_decline', 'symptom_worsening'] },
  { name: 'nor does it cost a photo card what it saw', findings: [safety('incident_red_flag', `${NAME}: the photo shows blood.`, { tier: 'call_today', careState: { state: 'with_vet' } }), safety('incident_red_flag', '', { tier: 'call_today' })], lead: `${NAME}: the photo shows blood. ${GENERIC} ${FLOOR_ASK.imperative}`, first: `${NAME}: the photo shows blood. ${FLOOR_ASK.imperative}`, types: ['incident_red_flag', 'incident_red_flag'] },
  { name: 'a quiet sentence with an ask in it keeps the ask', findings: [card(`${BOOKED_WEIGHT.text} Still worth raising with your vet.`, BOOKED_WEIGHT.finding), WORDLESS], lead: `${BOOKED_WEIGHT.text} Still worth raising with your vet. ${GENERIC}`, first: GENERIC, types: ['intake_decline', 'weight_loss'] },
  { name: 'nor does one that asks go ahead of an unnamed one, for the line or the model', findings: [card(`${NAME}: a word with your vet.`, { type: 'reflection', priorityClass: 'insight', tier: 'soft' }), card(`${NAME}: worth booking a vet visit.`, { symptomType: 'vomit' })], lead: `${NAME}: worth booking a vet visit.`, types: ['safety_flag', 'reflection'] },
  { name: 'nor of a vet-knows card whose words ask', findings: [card(`${NAME}: a word with your vet.`, { type: 'reflection', priorityClass: 'insight', tier: 'soft' }), card(`${NAME}: worth booking a vet visit.`, VET_KNOWS.finding)], lead: `${NAME}: worth booking a vet visit.`, first: `${NAME}: a word with your vet.`, types: ['reflection', 'symptom_chronicity'] },
  { name: 'two of them, one quiet: the one that asks leads', findings: [card(VET_KNOWS.text, { ...VET_KNOWS.finding, type: 'reflection', priorityClass: 'insight' }), card(SOFT.text, { ...SOFT.finding, type: 'timing_story', priorityClass: 'insight' })], lead: SOFT.text as string, types: ['timing_story', 'reflection'] },
  { name: 'a quiet card under an insight’s name goes behind an unnamed one that asks', findings: [card(BOOKED_WEIGHT.text, { ...BOOKED_WEIGHT.finding, type: 'reflection', priorityClass: 'insight' }), card(SOFT.text, { symptomType: 'diarrhea' })], lead: SOFT.text as string, types: ['safety_flag', 'reflection'] },
  { name: 'the same, beside a card that asks', findings: [BOOKED_WEIGHT, WORDLESS, SOFT], lead: SOFT.text as string, first: GENERIC, types: ['intake_decline', 'weight_loss', 'symptom_worsening'] },
  { name: 'a wordless warning beside a vet-knows card renamed', findings: [card(VET_KNOWS.text, { ...VET_KNOWS.finding, type: 'stood_down' }), safety('symptom_worsening', '', { tier: 'soft' })], lead: GENERIC, types: ['symptom_worsening', 'safety_flag'] },
  { name: 'a weight card with a visit booked, alone and beside a card with words', findings: [BOOKED_WEIGHT, SOFT], lead: BOOKED_WEIGHT.text as string, types: ['weight_loss', 'symptom_worsening'] },
  { name: 'a vet-knows card with no words beside one with them stays quiet', findings: [card('', VET_KNOWS.finding), VET_KNOWS], lead: VET_KNOWS.text as string, first: GENERIC, types: ['symptom_chronicity', 'symptom_chronicity'] },
  { name: 'a wordless call beside quiet words that call', findings: [safety('symptom_burden', '', { tier: 'today' }), safety('symptom_chronicity', `Your vet knows, and ${FLOOR_ASK.inline}.`, { careState: { state: 'with_vet' } })], lead: `Your vet knows, and ${FLOOR_ASK.inline}.`, first: `${GENERIC} ${FLOOR_ASK.imperative}`, types: ['symptom_burden', 'symptom_chronicity'] },
  // A warning under an insight's name.
  { name: 'an ongoing card renamed as an insight', findings: [EATS, card(`${NAME} has vomited most weeks since August.`, { type: 'reflection', priorityClass: 'insight', activeWeeks: 6 })], lead: GENERIC, types: ['reflection', 'reflection'] },
  { name: 'the same, its words about a vet', findings: [card(SOFT.text, { ...SOFT.finding, type: 'reflection', priorityClass: 'insight', symptomType: 'diarrhea', currentDays: 5 }), EATS], lead: SOFT.text as string, types: ['reflection', 'reflection'] },
  { name: 'only a warning’s tier is left of it', findings: [card(`${NAME}: worth booking a vet visit soon.`, { type: 'timing_story', priorityClass: 'insight', tier: 'soon' })], lead: `${NAME}: worth booking a vet visit soon.`, types: ['timing_story'] },
  { name: 'a warning renamed as a stood-down line, saved as an insight', findings: [card('Worth booking a vet visit.', { type: 'stood_down', priorityClass: 'insight', tier: 'firm' })], lead: 'Worth booking a vet visit.', types: ['safety_flag'] },
  { name: 'the same with a warning’s field, under the marker’s own words', findings: [card(DOWN.text, { ...DOWN.finding, activeWeeks: 6 })], lead: GENERIC, types: ['safety_flag'] },
  { name: 'nothing left of it but words about a vet', findings: [EATS, card(`${NAME}: a word with your vet.`, { type: 'reflection', priorityClass: 'insight' })], lead: `${NAME}: a word with your vet. ${GENERIC}`, types: ['reflection', 'reflection'] },
  { name: 'a stood-down line that lost its words', findings: [card('', DOWN.finding)], lead: GENERIC, types: ['safety_flag'] },
  // An intake card that lost its finding: the soft words were soft because of a clock that is gone.
  // The words stand, since they name what was seen, and the generic line follows them (ruling A).
  { name: 'an intake card with nothing but its soft words', findings: [card(SOFT_LOW, undefined)], lead: `${SOFT_LOW} ${GENERIC}`, types: ['safety_flag'] },
  { name: 'the same, still classed', findings: [card(SOFT_LOW, { priorityClass: 'safety' })], lead: `${SOFT_LOW} ${GENERIC}`, types: ['safety_flag'] },
  { name: 'the same, beside a weight card with a visit booked', findings: [BOOKED_WEIGHT, card(SOFT_LOW, undefined)], lead: `${SOFT_LOW} ${GENERIC}`, first: BOOKED_WEIGHT.text as string, types: ['weight_loss', 'safety_flag'] },
  { name: 'the same, saved ahead of a vomiting card with no type', findings: [card(SOFT_LOW, { priorityClass: 'safety' }), card(SOFT.text, { priorityClass: 'safety', symptomType: 'diarrhea' })], lead: `${SOFT_LOW} ${GENERIC}`, types: ['safety_flag', 'safety_flag'] },
  { name: 'another warning with nothing but its words keeps what it named', findings: [card(SOFT.text, undefined)], lead: `${SOFT.text} ${GENERIC}`, types: ['safety_flag'] },
  { name: 'eating words that call only if', findings: [card(`${NAME} ate less today, so call your vet if she skips another meal.`, undefined)], lead: `${NAME} ate less today, so call your vet if she skips another meal. ${GENERIC}`, types: ['safety_flag'] },
  { name: 'eating words that only sound like the vet knows', findings: [card(`${NAME} ate less today. Your vet knows her best, so mention it.`, undefined), BOOKED_WEIGHT], lead: `${NAME} ate less today. Your vet knows her best, so mention it. ${GENERIC}`, first: BOOKED_WEIGHT.text as string, types: ['weight_loss', 'safety_flag'] },
  { name: 'a vet-knows card with nothing but its words, alone', findings: [card(VET_KNOWS.text, undefined)], lead: VET_KNOWS.text as string, types: ['safety_flag'] },
  { name: 'an intake card with nothing left but words that call', findings: [card(FIRMED, undefined)], lead: FIRMED, types: ['safety_flag'] },
  // ── damaged: CUL-3598, another warning's name ──
  ...['symptom_worsening', 'symptom_chronicity', 'weight_loss'].flatMap((type): Case[] => [
    { name: `a cat's eating card named ${type}, at 25 hours`, findings: [unfed(25, { type })], lead: FIRMED, types: ['intake_decline'] },
    { name: `the same at 20 hours, 4 hours later`, findings: [unfed(20, { type })], atHours: 4, lead: FIRMED, types: ['intake_decline'] },
    { name: `the same, with a care state that would quiet it`, findings: [SOFT, unfed(25, { type, careState: { state: 'with_vet' } })], lead: FIRMED, types: ['intake_decline', 'symptom_worsening'] },
  ]),
  { name: 'words that say now keep it under another name', findings: [card(NOW_WORDS, unfed(25, { type: 'symptom_worsening' }).finding)], lead: NOW_WORDS, types: ['symptom_worsening'] },
  { name: 'an eating card named as a photo flag keeps that call', findings: [unfed(25, { type: 'incident_red_flag', tier: 'call_now' })], lead: `${SOFT_LOW} Call your vet now.`, types: ['incident_red_flag'] },
  { name: 'a photo flag named as a vomiting card is a call', findings: [safety('symptom_worsening', `${NAME}: worth a look.`, { incidentType: 'vomit', flags: ['blood'] })], lead: `${NAME}: worth a look. ${FLOOR_ASK.imperative}`, types: ['incident_red_flag'] },
  // ── damaged: CUL-3625, one trace left under a calm name ──
  { name: 'only the memory kept beside it is left', findings: [{ ...card('Saved words.', { type: 'timing_story', priorityClass: 'insight' }), memory: { ownCard: { finding: SOFT.finding } } }], lead: GENERIC, types: ['timing_story'] },
  { name: 'only a tier nobody writes', findings: [card('Saved words.', { type: 'timing_story', priorityClass: 'insight', tier: 'firm ' })], lead: GENERIC, types: ['timing_story'] },
  // ── not read ──
  { name: 'the read fails', findings: [NOW_CARD], error: true, unread: true, lead: null, types: [] },
  { name: 'the saved value is not a list', findings: 'x', unread: true, lead: null, types: [] },
  { name: 'the saved value is null', findings: null, unread: true, lead: null, types: [] },
]

Deno.test('CUL-3527 — the insight names are the engine’s own, held by its types', () => {
  // A new insight type in the engine fails the type check here until it is listed.
  const ENGINE: Record<Extract<Finding, { priorityClass: 'insight' }>['type'], true> = {
    food_symptom_correlation: true, reflection: true, weight_recheck: true, postprandial_timing: true, empty_stomach_timing: true,
    timing_story: true, trial_response: true, gap_shortening: true, timeofday_clustering: true,
  }
  assert.deepEqual([...INSIGHT_TYPES].sort(), [...Object.keys(ENGINE), 'stood_down'].sort())
})

type Of<C extends Finding['priorityClass']> = Extract<Finding, { priorityClass: C }>
type WarningOf<T extends Finding['type']> = Extract<Finding, { type: T }>
type KeysOf<T> = T extends unknown ? keyof T : never
const day = (daysAgo: number) => new Date(START - daysAgo * 24 * HOUR).toISOString()
const kg = (v: number, confirmed: boolean) => ({ kg: v, occurredAt: day(3), source: 'clinic' as const, confirmed })
const BANDS = { rapid: 4, mid: 1, long: 1 }
const assoc = { associationalOnly: true } as const
/** One of every card the engine writes, with every field it always gives it, held by its types. */
const INSIGHTS: { [T in Of<'insight'>['type']]: Extract<Finding, { type: T }> } = {
  food_symptom_correlation: {
    type: 'food_symptom_correlation', priorityClass: 'insight', tier: 'early', symptomType: 'vomit', protein: 'beef', proteins: ['beef'], jointCandidate: false, jointGuidance: null,
    matchedPairs: 6, caseExposed: 5, controlExposed: 1, discordantCaseOnly: 5, discordantControlOnly: 1, riskDifference: 0.6, pValue: 0.04, correctedAlpha: 0.05, symptomEventCount: 6,
    correlationWindowHours: 12, attributionFloor: 'high', ...assoc,
  },
  reflection: { type: 'reflection', priorityClass: 'insight', symptomType: 'vomit', currentCount: 2, priorCount: 4, direction: 'improving', windowDays: 7, density: { comparable: true, currentLoggingDays: 7, priorLoggingDays: 7 } },
  weight_recheck: { type: 'weight_recheck', priorityClass: 'insight', loneLow: true, windowDays: 365, latest: kg(3.7, false), highBefore: kg(4.4, true), latestDay: '2026-12-26', highBeforeDay: '2026-09-30', latestEnteredDay: '2026-12-27', ...assoc },
  postprandial_timing: {
    type: 'postprandial_timing', priorityClass: 'insight', symptomType: 'vomit', rapidCount: 4, eligibleCount: 6, totalEpisodes: 7, rapidWindowMinutes: 30, lastTwoEligibleRapid: true,
    medianMinutesSinceFeeding: 12, feedingFormsInEvidence: ['dry'], windowDays: 56, rapidEpisodeOnsets: [START], medContext: { drugLabel: 'Cerenia', doseCount: 2 }, ...assoc,
  },
  empty_stomach_timing: {
    type: 'empty_stomach_timing', priorityClass: 'insight', symptomType: 'vomit', longCount: 4, eligibleCount: 6, bandCounts: BANDS, totalEpisodes: 7, longGapHours: 8, lastTwoEligibleLong: true,
    medianHoursSinceFeeding: 10, longAfterRefusalCount: 1, feedingFormsInEvidence: ['dry'], clockBand: { startLocalHour: 4, windowHours: 4 }, clockCount: 3, longEpisodeOnsets: [START], windowDays: 56, ...assoc,
  },
  timing_story: {
    type: 'timing_story', priorityClass: 'insight', symptomType: 'vomit', bandCounts: BANDS, eligibleCount: 6, totalEpisodes: 7, rapidWindowMinutes: 30, longGapHours: 8, windowDays: 56,
    rapid: { count: 4, medianMinutesSinceFeeding: 12, lastTwoEligible: true, feedingFormsInEvidence: ['dry'] },
    long: { count: 3, medianHoursSinceFeeding: 10, lastTwoEligible: true, afterRefusalCount: 1, feedingFormsInEvidence: ['dry'] }, ...assoc,
  },
  trial_response: {
    type: 'trial_response', priorityClass: 'insight', trialDayNumber: 30, targetDurationDays: 56, trialLoggedDays: 28, baselineLoggedDays: 40, baselineWindowDays: 49, pooledTrialCount: 9, pooledBaselineCount: 4,
    rapid: { trial: 3, baseline: 1 }, mid: { trial: 3, baseline: 1 }, long: { trial: 3, baseline: 2 }, longAfterRefusal: { trial: 0, baseline: 0 }, rapidWindowMinutes: 30, longGapHours: 8,
    treatShare: { trial: null, baseline: null }, mealsPerDay: { trial: 2, baseline: 2 }, comparisonDirection: 'more_during_trial', densityComparable: true, trialWindowDays: 30, ...assoc,
  },
  gap_shortening: { type: 'gap_shortening', priorityClass: 'insight', symptomType: 'vomit', recentGapsHours: [96, 48, 20], medianGapHours: 72, latestGapHours: 20, gapCount: 5, episodeCount: 6, lastOnsetIso: day(1), ...assoc },
  timeofday_clustering: { type: 'timeofday_clustering', priorityClass: 'insight', symptomType: 'vomit', clusterStartLocalHour: 4, clusterWindowHours: 4, clusterCount: 5, eligibleCount: 6, totalEpisodes: 7, timezone: 'UTC', windowDays: 56, clusterEpisodeOnsets: [START], ...assoc },
}
const WARNINGS: { [T in Of<'safety'>['type']]: Extract<Finding, { type: T }>[] } = {
  incident_red_flag: (['call_now', 'call_today', undefined] as const).map((tier) => ({ type: 'incident_red_flag', priorityClass: 'safety', incidentType: 'vomit', flags: ['blood'], mostRecentFlaggedIso: day(1), flaggedIncidentCount: 1, windowDays: 14, ...(tier ? { tier, tierIso: day(1), tierReadIso: day(1) } : {}) })),
  intake_decline: (['dog', 'cat'] as const).flatMap((species) => (['consecutive_low', 'refused_normal_food', 'refused_then_vomited'] as const).map((trigger) => ({
    type: 'intake_decline' as const, priorityClass: 'safety' as const, trigger, species, baselineScore: 3.6, recentScore: 1.5, daysBelowBaseline: 1, refusedFoodLabel: trigger === 'refused_normal_food' ? 'salmon' : null,
    ratedMealsConsidered: 12, lastFullMealIso: day(1), lastGoodMealIso: new Date(START - 5 * HOUR).toISOString(), noGoodMeal24h: false,
    ...(trigger === 'refused_then_vomited' ? { refusedThenVomited: { episodeCount: 2, dayCount: 2, firstIso: day(4), firstLocalDay: '2026-12-25', windowMinutes: 60 } } : {}),
  }))),
  symptom_worsening: (['firm', 'standard', 'soft'] as const).map((tier) => ({ type: 'symptom_worsening', priorityClass: 'safety', symptomType: 'diarrhea', currentCount: 5, priorCount: 2, currentDays: 4, priorDays: 2, trigger: 'more_episodes', tier, windowDays: 7 })),
  symptom_burden: (['today', 'soon'] as const).map((tier) => ({ type: 'symptom_burden', priorityClass: 'safety', symptomType: 'vomit', count: 5, days: 4, runDays: 3, daysSinceRunEnd: 0, countArm: true, persistenceArm: true, tier, windowDays: 7, ...assoc })),
  weight_loss: (['firm', 'soft'] as const).map((tier) => ({ type: 'weight_loss', priorityClass: 'safety', tier, basis: 'confirmed_levels', high: kg(4.4, true), low: kg(3.7, true), mixedInstruments: false, planned: false, juvenile: false, windowDays: 365, latest: kg(3.7, true), highBefore: kg(4.4, true), latestDay: '2026-12-26', highBeforeDay: '2026-09-30', ...assoc })),
  symptom_chronicity: (['firm', 'standard'] as const).map((tier) => ({ type: 'symptom_chronicity', priorityClass: 'safety', symptomType: 'vomit', episodeCount: 14, spanDays: 40, activeWeeks: 6, episodeWeeks: 6, symptomDays: 12, daysSinceLastEpisode: 1, firstOnsetIso: day(41), tier, windowDays: 56, ...assoc })),
}
type Entry = { text: unknown; finding: Row }
const entry = (f: Finding): Entry => ({ text: templateForFinding(f, NAME), finding: { ...f } })
const CALM: Entry[] = [...Object.values(INSIGHTS).map(entry), ...(['firm', 'standard'] as const).map((tier) => {
  const marker: StoodDownMarker = { type: 'stood_down', priorityClass: 'insight', symptomType: 'vomit', recencyDays: 14, tier, lastEpisodeIso: day(15), stoodDownAt: day(1), formerRank: 0, associationalOnly: true }
  return { text: templateStoodDown(marker, NAME), finding: { ...marker } }
})]
/** Every warning, and the two kinds that carry a care state in every one of them, in the engine's words. */
const LOUD: Entry[] = Object.values(WARNINGS).flat().map(entry)
const inCare = (e: Entry, what: string): Entry[] => {
  const state = (care: Row, text: unknown = e.text): Entry => ({ text, finding: { ...e.finding, careState: { ackId: null, lapsed: [], text: null, ...care } } })
  const bookings = [false, true].map((passed) => state({ state: 'visit_booked', bookedVisit: { ...JAN_4, passed } }, sayBooked(what, passed)))
  if (e.finding.type !== 'symptom_chronicity') return e.finding.type === 'weight_loss' ? bookings : [state({ state: 'raised' }), state({ state: 'with_vet' }, `${NAME}'s ${what}, your vet knows. You said on Dec 20 ${NAME}'s vet knows.`)]
  return [
    ...bookings, state({ state: 'raised' }), state({ state: 'raised_again' }, `Back because the ${what} is coming more often. ${e.text}`),
    state({ state: 'with_vet' }, `${NAME}'s ${what}, your vet knows. Since Dec 20, 9 days.`), state({ state: 'recheck_booked' }, `${NAME}'s ${what}, your vet knows. Recheck booked for Jan 4.`),
  ]
}
const WORD: Row = { symptom_chronicity: 'vomiting', symptom_worsening: 'loose stool', weight_loss: 'weight' }
const CARED: Entry[] = LOUD.filter((e) => String(e.finding.type) in WORD).flatMap((e) => inCare(e, String(WORD[String(e.finding.type)])))
const read = (findings: unknown[], nowMs = START) => {
  const raw = mapEngineFindings([{ findings }])!
  return { lead: leadingSafetyText(raw, NAME, nowMs), cards: findingsAt(raw, NAME, nowMs) }
}

Deno.test('CUL-3543 — a warning’s own fields are the engine’s own, and no insight or marker has one', () => {
  // A field added to a warning, or given to an insight, fails the type check here until the list agrees.
  type Own = Exclude<KeysOf<Of<'safety'>>, KeysOf<Of<'insight'>> | keyof StoodDownMarker>
  const OWN: Record<Own, true> = {
    incidentType: true, flags: true, mostRecentFlaggedIso: true, flaggedIncidentCount: true, tierIso: true, laterCallTodayIso: true, tierReadIso: true, callTodaySaidIso: true, callOnly: true,
    mostRecentFlaggedLocalDay: true, tierLocalDay: true, laterCallTodayLocalDay: true, trigger: true, species: true, baselineScore: true, recentScore: true, daysBelowBaseline: true, refusedFoodLabel: true,
    ratedMealsConsidered: true, lastFullMealIso: true, refusedThenVomited: true, sustainedRefusal: true, allRefused: true, lastGoodMealIso: true, noGoodMeal24h: true, currentDays: true, priorDays: true,
    count: true, days: true, runDays: true, daysSinceRunEnd: true, countArm: true, persistenceArm: true, basis: true, high: true, low: true, mixedInstruments: true, since: true, planned: true, juvenile: true,
    spanDays: true, activeWeeks: true, episodeWeeks: true, symptomDays: true, daysSinceLastEpisode: true, firstOnsetIso: true, coughVomitAdjacent: true, compare: true,
  }
  // Stamped by the pipeline on warnings alone. No type says so: `carriedFrom` sits on the base of every finding.
  const STAMPED = ['careState', 'careCarry', 'raisedAgainLatch', 'askSinceIso', 'bookedVisit', 'carriedFrom', 'ownCard', 'photoReads', 'earlierCall']
  assert.deepEqual([...WARNING_ONLY_FIELDS].sort(), [...Object.keys(OWN), ...STAMPED].sort())
})

Deno.test('CUL-3543 — every card the engine writes reads as it was saved, and no insight is raised', () => {
  assert.ok(CALM.length === INSIGHT_TYPES.size + 1 && LOUD.length === 18 && CARED.length === 22)
  for (const calm of CALM) {
    assert.equal(read([calm]).lead, null, String(calm.finding.type))
    for (const loud of [...LOUD, ...CARED]) {
      const { lead, cards } = read([calm, loud])
      assert.equal(lead, loud.text)
      assert.equal((cards[0].payload as Row).text, loud.text)
      assert.deepEqual(cards[1], { type: calm.finding.type, priorityClass: 'insight', payload: { text: calm.text, ...calm.finding } })
    }
  }
})

Deno.test('CUL-3543 — no warning left with a field of its own is silent under any insight’s name', () => {
  for (const e of [...LOUD, ...CARED]) for (const type of INSIGHT_TYPES) {
    for (const key of Object.keys(e.finding).filter((k) => WARNING_ONLY_FIELDS.has(k))) for (const text of [e.text, '', null]) {
      const { lead, cards } = read([{ text, finding: { type, priorityClass: 'insight', [key]: e.finding[key] } }])
      assert.ok(lead, `${e.finding.type}.${key} as ${type}`)
      assert.equal(cards[0].priorityClass, 'safety')
    }
  }
  // Every name on the list, the pipeline's stamps included, whatever became of its value.
  for (const key of WARNING_ONLY_FIELDS) for (const type of INSIGHT_TYPES) for (const value of [day(1), null]) {
    assert.ok(read([{ text: '', finding: { type, priorityClass: 'insight', [key]: value } }]).lead, `${key} as ${type}`)
  }
})

Deno.test('CUL-3543 — beside a wordless warning no quiet sentence leads, whatever became of its state or its name', () => {
  const quiet = CARED.filter((e) => ['visit_booked', 'with_vet', 'recheck_booked'].includes((e.finding.careState as Row).state as string))
  assert.ok(quiet.length === 15)
  for (const e of quiet) for (const wordless of LOUD) {
    const { careState: _c, ...bare } = e.finding
    for (const finding of [e.finding, bare, { ...e.finding, type: 'stood_down' }, { ...bare, type: undefined }]) for (const flip of [false, true]) {
      const pair = [{ text: e.text, finding }, { text: '', finding: wordless.finding }]
      const { lead } = read(flip ? pair.reverse() : pair)
      assert.notEqual(lead, null)
      assert.ok(!lead!.startsWith(String(e.text)), `${lead} beside a wordless ${wordless.finding.type}`)
    }
  }
})

Deno.test('CUL-3543 — a card kept from under an insight’s name never takes the line from one that asks', () => {
  const isQuiet = (e: Entry) => ['visit_booked', 'with_vet', 'recheck_booked'].includes(String((e.finding.careState as Row | undefined)?.state))
  for (const other of [...LOUD, ...CARED]) {
    const { type: _t, ...unnamed } = other.finding
    for (const finding of [other.finding, unnamed]) {
      const alone = read([{ text: other.text, finding }]).lead
      for (const kept of [...LOUD, ...CARED].filter((k) => !['intake_decline', 'incident_red_flag'].includes(String(k.finding.type)) && k.finding.tier !== 'today')) for (const text of [kept.text, '']) {
        const renamed = { text, finding: { ...kept.finding, type: 'reflection', priorityClass: 'insight' } }
        for (const list of [[renamed, { text: other.text, finding }], [{ text: other.text, finding }, renamed]]) {
          const { lead, cards } = read(list)
          if (!isQuiet(other)) assert.equal(lead, alone)
          // Beside a quiet card alone it is heard: a warning with no words is never left to "a visit is booked".
          else if (text === '') assert.equal(lead, GENERIC)
          if (!isQuiet(other)) assert.equal(cards[1].type, 'reflection')
        }
      }
    }
  }
})

Deno.test('CUL-3543 — a care state never costs a card its words, whatever card it is on', () => {
  for (const e of LOUD) for (const state of [{ state: 'with_vet' }, { state: 'visit_booked', bookedVisit: JAN_4 }, { state: 'recheck_booked' }]) for (const wordless of LOUD) {
    const held = { text: e.text, finding: { ...e.finding, careState: state } }
    const plain = read([held]).cards[0]
    const { lead, cards } = read([held, { text: '', finding: wordless.finding }])
    // Its words lead, or the other card asks for more and has none.
    assert.ok(lead!.includes(String(e.text)) || lead!.startsWith(GENERIC) && cards[0].payload !== plain.payload && !String((cards[0].payload as Row).text).includes(String(e.text)), `${lead}`)
  }
})

Deno.test('CUL-3543 — an intake card stripped to its words keeps them, with the generic line after, whatever the pet or the food is called', () => {
  for (const name of [NAME, 'Callie', 'Booker', 'Cal']) for (const food of ['salmon', 'Call of the Wild salmon', 'Book & Bowl']) {
    for (const f of WARNINGS.intake_decline) for (const finding of [undefined, {}, { priorityClass: 'safety' }, { type: 'zzz', priorityClass: 'insight' }]) {
      const text = templateForFinding(f.refusedFoodLabel === null ? f : { ...f, refusedFoodLabel: food }, name)
      const raw = mapEngineFindings([{ findings: [{ text, finding }] }])!
      const both = `${text} ${GENERIC_SAFETY_LEAD.replace('{pet}', name)}`
      assert.equal(leadingSafetyText(raw, name, START), both)
      assert.equal((findingsAt(raw, name, START)[0].payload as Row).text, both)
    }
  }
})

Deno.test('CUL-3543 — soft words with no type get the generic line after them, unless a field no eating card has is beside them', () => {
  // An eating card given one of these fields fails the type check here.
  type Shared = keyof WarningOf<'intake_decline'> & ('symptomType' | 'highBefore' | 'tier')
  const none: [Shared] extends [never] ? true : false = true
  assert.ok(none)
  assert.deepEqual(NOT_EATING_FIELDS, ['symptomType', 'highBefore', 'tier'])
  // However a model once worded it, in the shapes the old phrasing prompt asked for.
  for (const text of [
    `${NAME} has been leaving more of her dinner than usual today, so keep an eye on her and have a word with your vet if it continues.`,
    `${NAME} just passed on the salmon she normally finishes, so it's worth keeping an eye on and mentioning to your vet.`,
    `${NAME} barely touched the Sensitive Stool kibble. Worth a word with your vet.`,
    `${NAME} vomited, then skipped dinner. Worth a word with your vet.`,
  ]) for (const finding of [undefined, { priorityClass: 'safety' }, { species: 'cat', daysBelowBaseline: 1 }, { type: 'reflection', priorityClass: 'insight', refusedFoodLabel: 'x' }]) assert.equal(read([{ text, finding }]).lead, `${text} ${GENERIC}`)
  for (const e of [...LOUD, ...CARED].filter((x) => !['intake_decline', 'incident_red_flag'].includes(String(x.finding.type)))) {
    const { type: _t, ...rest } = e.finding
    assert.ok(NOT_EATING_FIELDS.some((k) => k in rest))
    assert.equal(read([{ text: e.text, finding: rest }]).lead, e.text)
  }
  // Down to its words alone, no warning says less than it did: they lead, with a call or the generic line.
  // The engine's quiet sentences say whose they are, so they stand as they are. One that never mentions a vet
  // (a visit that has passed) is not trusted without a class, as before.
  for (const e of [...LOUD, ...CARED]) {
    const lead = read([{ text: e.text, finding: undefined }]).lead!
    const quiet = ['visit_booked', 'with_vet', 'recheck_booked'].includes(String((e.finding.careState as Row | undefined)?.state))
    if (!/\bvet\b/.test(String(e.text))) assert.equal(lead, GENERIC)
    else assert.equal(lead, quiet || e.finding.type === 'incident_red_flag' || e.finding.tier === 'today' ? e.text : `${e.text} ${GENERIC}`)
  }
})

Deno.test('CUL-3527 — no field handed to the model is softer than the sentence beside it', () => {
  const first = (...findings: unknown[]) => {
    const raw = mapEngineFindings([{ findings }])
    return (dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: START } as AskDataContext).result as ReturnType<typeof handed>).findings[0].payload
  }
  assert.equal(first(safety('incident_red_flag', NOW_WORDS, { tier: 'call_today' })).tier, 'call_now')
  assert.equal(first(safety('symptom_burden', 'Worth a look.', { tier: 'x' })).tier, 'today')
  assert.equal(first(safety('symptom_worsening', `${NAME}: ${FLOOR_ASK.inline}.`, { tier: 'soft' })).tier, 'call_today')
  assert.equal(first(SOFT).tier, 'soft')
  assert.equal(first(unfed(-9999)).lastGoodMealIso, null)
  // A good card keeps every field as saved, and gains none.
  assert.equal(first(TODAY).tier, 'call_today')
  assert.equal('tier' in first(without(TODAY, 'tier')), false)
  assert.equal('tier' in first(unfed(30)), false)
})

Deno.test('CUL-3625 — what Ask takes off a card is every key the engine keeps beside one', async () => {
  const src = async (f: string) => await Deno.readTextFile(new URL(f, import.meta.url))
  const keys = (code: string, name: string) => [...(new RegExp(`const ${name}[^=]*= \\[([^\\]]+)\\]`).exec(code)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1])
  const engine = keys(await src('../generate-signal/photoMemory.ts'), 'MEMORY_KEYS')
  assert.ok(engine.length > 0)
  assert.deepEqual(keys(await src('./index.ts'), 'KEPT_BESIDE'), ['memory', ...engine])
})

Deno.test('CUL-3625 — every warning down to its words alone is one under every calm name, unless its words ask for nothing', () => {
  for (const e of [...LOUD, ...CARED]) for (const type of INSIGHT_TYPES) {
    const quiet = ['visit_booked', 'with_vet', 'recheck_booked'].includes(String((e.finding.careState as Row | undefined)?.state))
    const { lead } = read([{ text: e.text, finding: { type, priorityClass: 'insight' } }])
    if (!quiet) assert.ok(lead, `${e.text} as ${type}`)
  }
})

Deno.test('CUL-3598 — no warning under another warning’s name asks for less than it did under its own, or than that name alone', () => {
  const call = (r: ReturnType<typeof read>) => (/call your vet now/i.test(r.lead!) ? 2 : /call (?:to )?your vet today/i.test(r.lead!) ? 1 : 0)
  const NAMES = Object.keys(WARNINGS)
  let raised = 0
  for (const e of LOUD) for (const type of NAMES) for (const at of [0, 25]) {
    const own = read([{ text: e.text, finding: e.finding }], START + at * HOUR)
    const other = read([{ text: e.text, finding: { ...e.finding, type } }], START + at * HOUR)
    assert.ok(call(other) >= call(own), `${e.finding.type} as ${type} at ${at}: ${other.lead}`)
    if (type !== e.finding.type && call(own) > 0) raised += 1
  }
  assert.ok(raised > 40)
})

interface Run { sent: string[]; body: Row; rpcs: string[]; selects: string[]; landed?: number }
type Said = { name: string; input: Row }
const wait = (ms = 0) => new Promise<void>((done) => { if (ms > 0) Deno.unrefTimer(setTimeout(done, ms)); else done() })
/** What the second read of the saved row finds. Absent: the same row. */
type Again = { findings: unknown; afterMs?: number } | 'fails' | 'throws' | 'never'
const ANSWER: Said = { name: 'provide_answer', input: { headline: `${NAME} had an entry logged.`, detail: 'PLANTED-MODEL-WORDS', followups: ['PLANTED-CHIP about it?'] } }

/** The real handler over a stubbed network. The clock is START, moved on by `writesFor` hours once the
 *  model's last request is in: the time it spends writing. */
async function ask(row: Pick<Case, 'findings' | 'error'>, opts: { writesFor?: number; open?: Said[]; say?: Said; asked?: Row; bloody?: boolean; breaks?: 'trial' | 'key' | 'events'; again?: Again; firstAfterMs?: number; caps?: Row; dayCount?: number; monthCount?: number; credit?: Again; stuck?: 'ai_usage' | 'ask_message' } = {}): Promise<Run> {
  const run: Run = { sent: [], body: {}, rpcs: [], selects: [] }
  const script = [opts.open ?? [{ name: 'engine_findings', input: {} }], [opts.say ?? ANSWER]]
  let clock = START
  const yes = (scope: string) => ({ user_id: UID, scope, granted: true, copy_version: RECORD_READING_COPY_VERSION })
  const tables: Record<string, Row[]> = {
    pets: [{ name: NAME, species: 'cat' }],
    ai_consent: [yes('ai_boundary'), yes('record_reading')],
    app_config: [{ key: 'ask_enabled', value: { enabled: false, allowlist: [UID] } }, ...(opts.caps ? [{ key: 'ai_caps', value: { ask: opts.caps } }] : [])],
    ai_usage: opts.monthCount === undefined ? [] : [{ count: opts.monthCount }],
    ai_signals: [{ findings: row.findings }],
    events: [{ id: EVENT, event_type: 'vomit', occurred_at: new Date(START - 5 * HOUR).toISOString(), occurred_at_confidence: 'witnessed', event_attachments: [{ id: 'a' }] }],
    event_ai_analysis: opts.bloody ? [{ event_id: EVENT, incident_type: 'vomit', status: 'completed', blood_present: 'fresh_red', recommendation: 'worth_a_call' }] : [],
  }
  const real = { fetch: globalThis.fetch, env: Deno.env.get, warn: console.warn, error: console.error, now: Date.now }
  const env: Record<string, string> = { SUPABASE_URL: 'http://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', ANTHROPIC_API_KEY: opts.breaks === 'key' ? '' : 'key' }
  Deno.env.get = (k: string) => env[k]
  Date.now = () => clock
  console.warn = console.error = () => {}
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'api.anthropic.com') {
      const n = run.sent.push(String(init?.body))
      if (n === script.length) clock += (opts.writesFor ?? 0) * HOUR
      return Response.json({ content: script[n - 1].map((t, i) => ({ type: 'tool_use', id: `t${n}${i}`, ...t })), stop_reason: 'tool_use' })
    }
    if (url.pathname.startsWith('/auth/')) return Response.json({ id: UID, aud: 'authenticated', role: 'authenticated' })
    if (url.pathname.includes('/rpc/')) {
      const sent = String(init?.body)
      run.rpcs.push(sent)
      if (opts.stuck && sent.includes(opts.stuck)) return await new Promise<Response>(() => {})
      if (sent.includes('ask_conversation') && opts.credit !== undefined) {
        if (opts.credit === 'never') return await new Promise<Response>(() => {})
        if (opts.credit === 'throws') throw new TypeError('network')
        if (opts.credit === 'fails') return Response.json({ message: 'unreachable' }, { status: 500 })
        await wait(opts.credit.afterMs)
        run.landed = (run.landed ?? 0) + 1
      }
      return Response.json([{ day_count: opts.dayCount ?? 1, month_count: 1 }])
    }
    const table = url.pathname.split('/').pop()!
    run.selects.push(table)
    if (table === opts.stuck) return await new Promise<Response>(() => {})
    if (table === 'diet_trials' && opts.breaks === 'trial') return Response.json({ message: 'unreachable' }, { status: 500 })
    const nth = run.selects.filter((t) => t === 'ai_signals').length
    if (table === 'ai_signals' && nth > 1 && opts.again !== undefined) {
      if (opts.again === 'never') return await new Promise<Response>(() => {})
      if (opts.again === 'throws') throw new TypeError('network')
      if (opts.again === 'fails') return Response.json({ message: 'unreachable' }, { status: 500 })
      await wait(opts.again.afterMs)
      return Response.json([{ findings: opts.again.findings }])
    }
    if (table === 'ai_signals') await wait(opts.firstAfterMs)
    if (table === 'events' && opts.breaks === 'events') return Response.json({ message: 'unreachable' }, { status: 400 })
    if (table === 'ai_signals' && row.error) return Response.json({ message: 'unreachable' }, { status: 500 })
    let rows = tables[table] ?? []
    const type = url.searchParams.get('event_type')
    if (type) rows = rows.filter((r) => `eq.${r.event_type}` === type)
    const scope = url.searchParams.get('scope')
    if (scope?.startsWith('eq.')) rows = rows.filter((r) => r.scope === scope.slice(3))
    if ((new Headers(init?.headers).get('Accept') ?? '').includes('vnd.pgrst.object')) {
      return rows.length ? Response.json(rows[0]) : Response.json({ code: 'PGRST116', details: 'The result contains 0 rows', message: 'none' }, { status: 406 })
    }
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
  }) as typeof fetch
  try {
    const res = await handler(new Request('http://localhost/ask', {
      method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pet_id: PET, question: 'How is she?', timezone: 'UTC', ...opts.asked }),
    }))
    run.body = await res.json()
    return run
  } finally {
    Object.assign(globalThis, { fetch: real.fetch })
    Deno.env.get = real.env
    Date.now = real.now
    console.warn = real.warn
    console.error = real.error
  }
}
const noTimers = { sanitizeOps: false, sanitizeResources: false } // the supabase client keeps a timer
const credits = (r: Run) => r.rpcs.filter((b) => b.includes('ask_conversation')).length
/** The findings the model was handed, read off the request that carried them. */
const handed = (r: Run) => {
  const { messages } = JSON.parse(r.sent[1]) as { messages: { content: { content: string }[] }[] }
  return JSON.parse(messages.at(-1)!.content[0].content) as { hasFindings: boolean; findings: { type: string; priorityClass: string; payload: Row }[] }
}

for (const row of TABLE) {
  Deno.test(`CUL-3527 — ${row.name}: every reader says the same`, noTimers, async () => {
    const at = START + (row.atHours ?? 0) * HOUR
    const raw = mapEngineFindings(row.error ? null : [{ findings: row.findings }])
    assert.equal(raw === null, row.unread === true)
    // 1. The safety line.
    assert.equal(leadingSafetyText(raw, NAME, at), row.lead)
    // 2. What the model is handed.
    const call = dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: at } as AskDataContext)
    assert.equal(call.ok, !row.unread)
    if (!row.unread) {
      const { findings, hasFindings } = call.result as ReturnType<typeof handed>
      assert.deepEqual(findings.map((f) => f.type), row.types)
      assert.equal(hasFindings, row.types.length > 0)
      if (row.lead !== null) {
        assert.equal(findings[0].priorityClass, 'safety')
        assert.equal(findings[0].payload.text, row.first ?? row.lead)
      }
      for (const f of findings.filter((x) => x.priorityClass === 'safety')) if ('priorityClass' in f.payload) assert.equal(f.payload.priorityClass, 'safety')
    }
    if (row.atHours) return // the handler's clock is driven below
    // 3. A decline sent before the record is read, and 4. the whole question.
    const declined = await ask(row, { asked: { refused_rows: true } })
    assert.equal(declined.body.safetyLead, row.lead)
    assert.equal(declined.body.headline, buildDeflection('refused_rows', NAME).headline)
    const whole = await ask(row)
    assert.equal(whole.body.safetyLead, row.lead)
    assert.equal(whole.selects.filter((t) => t === 'ai_signals').length, 2) // read again before it goes out
    if (row.unread) {
      assert.deepEqual(whole.sent, [])
      assert.equal(whole.body.headline, buildDeflection('llm_unavailable', NAME).headline)
      assert.equal(whole.body.substantive, false)
      assert.equal(credits(whole), 0)
    } else {
      assert.deepEqual(handed(whole).findings.map((f) => f.type), row.types)
      assert.equal(whole.body.detail, 'PLANTED-MODEL-WORDS')
      assert.equal(credits(whole), 1)
    }
  })
}

Deno.test('CUL-3521 — a care state that did not hold is never told to the model, and one that held is', () => {
  const state = (c: { text: unknown; finding: Row | undefined }) => {
    const raw = mapEngineFindings([{ findings: [c] }])
    const r = dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: START } as AskDataContext).result as ReturnType<typeof handed>
    return r.findings[0].payload.careState
  }
  const visit = { state: 'visit_booked', bookedVisit: { on: '2027-01-04', appointmentId: 'a', passed: false } }
  for (const s of ['raised', 'raised_again', 'with_vet', 'recheck_booked']) assert.deepEqual(state(booked('x', { careState: { state: s } })), { state: s })
  assert.deepEqual(state(booked('2027-01-04')), { state: 'visit_booked' })
  // The weight card says a booking and keeps its ask, as the engine writes it.
  assert.deepEqual(state(safety('weight_loss', 'Worth raising with your vet.', { careState: visit })), { state: 'visit_booked' })
  assert.equal(state(safety('weight_loss', 'Worth raising with your vet.', { careState: { state: 'visit_booked' } })), null)
  assert.equal(state(booked('0099-01-04')), null)
  assert.equal(state(booked('2027-01-04', { careState: { state: 'fine' } })), null)
  assert.equal(state(unfed(1, { careState: { state: 'with_vet' } })), null)
  assert.equal(state(safety('symptom_worsening', 'Coming more often.', { careState: visit })), null)
  assert.equal(state(safety('symptom_chronicity', `${NAME}: ${FLOOR_ASK.inline}.`, { careState: visit })), null)
})

Deno.test('CUL-3625 — what is kept beside a card is never told to the model, only the judge that it is there', noTimers, async () => {
  const memory = { photoReads: [{ id: 'PLANTED-MEMORY' }], ownCard: { finding: { type: 'PLANTED-MEMORY' } } }
  for (const c of [TODAY, SOFT, EATS]) for (const saved of [{ ...c, memory }, { ...c, finding: { ...c.finding, memory, ...memory } }]) {
    const { sent, body } = await ask({ findings: [saved] })
    assert.notEqual(body.safetyLead, null)
    assert.ok(sent.length >= 2)
    assert.doesNotMatch(`${sent.join()} ${JSON.stringify(body)}`, /PLANTED-MEMORY|keptBeside|photoReads|ownCard/)
  }
})

Deno.test('CUL-3527 — a warning that changes while the model writes: its words go, and the credit is not spent', noTimers, async () => {
  const before = await ask({ findings: [unfed(20)] }, { writesFor: 3.9 })
  assert.equal(before.body.safetyLead, SOFT_LOW)
  assert.equal(before.body.detail, 'PLANTED-MODEL-WORDS')
  assert.equal(credits(before), 1)

  const over = await ask({ findings: [unfed(20)] }, { writesFor: 4 })
  assert.equal(handed(over).findings[0].payload.text, SOFT_LOW) // what it wrote under
  assert.equal(over.body.safetyLead, FIRMED)
  assert.doesNotMatch(JSON.stringify(over.body), /PLANTED/)
  assert.equal(over.body.headline, buildDeflection('llm_unavailable', NAME).headline)
  assert.equal(over.body.substantive, false)
  assert.equal(over.body.conversationCredited, false)
  assert.equal(credits(over), 0)

  // The line can stand still while a warning under it does not.
  const under = await ask({ findings: [NOW_CARD, unfed(20)] }, { writesFor: 4 })
  // The words that went may have said either warning, so both are said (CUL-3595).
  assert.equal(under.body.safetyLead, `${NOW_WORDS}\n\n${FIRMED}`)
  assert.doesNotMatch(JSON.stringify(under.body), /PLANTED/)
  // A dog's card has no 24 hours to run out.
  assert.equal((await ask({ findings: [unfed(20, { species: 'dog' })] }, { writesFor: 40 })).body.detail, 'PLANTED-MODEL-WORDS')
})

Deno.test('CUL-3527 — the swap covers a clarifying question, and leaves a decline in the app’s own words alone', noTimers, async () => {
  const asks: Said = { name: 'decline', input: { reason: 'ambiguous', clarifier: 'Did you mean PLANTED, or her meals?' } }
  assert.match(String((await ask({ findings: [unfed(20)] }, { say: asks })).body.detail), /PLANTED/)
  const over = await ask({ findings: [unfed(20)] }, { say: asks, writesFor: 4 })
  assert.doesNotMatch(JSON.stringify(over.body), /PLANTED/)
  assert.equal(over.body.safetyLead, FIRMED)
  // The app's own question is not the model's, so it stands.
  const ours = await ask({ findings: [unfed(20)] }, { say: { name: 'decline', input: { reason: 'ambiguous' } }, writesFor: 4 })
  assert.equal(ours.body.detail, buildDeflection('ambiguous', NAME).detail)
  assert.equal(ours.body.safetyLead, FIRMED)
  const own = await ask({ findings: [unfed(20)] }, { say: { name: 'decline', input: { reason: 'clinical_judgment' } }, writesFor: 4 })
  assert.equal(own.body.headline, buildDeflection('clinical_judgment', NAME).headline)
  assert.equal(own.body.safetyLead, FIRMED)
})

Deno.test('CUL-3527 — the swap keeps every photo warning the question had in hand', noTimers, async () => {
  for (const open of [{ name: 'read_photo', input: { event_id: EVENT } }, { name: 'recall_event', input: { event_id: EVENT } }]) {
    const over = await ask({ findings: [unfed(20)] }, { open: [open], writesFor: 4, bloody: true })
    assert.equal(over.body.safetyLead, FIRMED)
    assert.doesNotMatch(JSON.stringify(over.body), /PLANTED/)
    assert.match(String(over.body.readLine), /what looks like blood/, open.name)
    assert.deepEqual((over.body.provenance as Row).tapThrough, { kind: 'events', eventIds: [EVENT] })
  }
})

Deno.test('CUL-3527 — a reply sent because something else failed still leads with the live warning', noTimers, async () => {
  for (const breaks of ['trial', 'key'] as const) {
    const { body, sent } = await ask({ findings: [NOW_CARD] }, { breaks })
    assert.deepEqual(sent, [])
    assert.equal(body.outcome, 'llm_unavailable')
    assert.equal(body.safetyLead, NOW_WORDS, breaks)
  }
})

// ── CUL-3544: the saved row is read again before the reply goes out ──
const DECLINE: Said = { name: 'decline', input: { reason: 'clinical_judgment' } }
const NO_NEWS: Again[] = ['fails', { findings: 'x' }, { findings: null }, { findings: [] }]

Deno.test('CUL-3544 — a warning saved while the model writes is in that reply, and the words written without it are not', noTimers, async () => {
  for (const first of [[], [EATS], [SOFT], [unfed(20)]]) {
    const { body, rpcs } = await ask({ findings: first }, { again: { findings: [NOW_CARD, ...first] } })
    assert.ok(String(body.safetyLead).startsWith(NOW_WORDS), String(body.safetyLead))
    assert.doesNotMatch(JSON.stringify(body), /PLANTED/)
    assert.equal(body.headline, buildDeflection('llm_unavailable', NAME).headline)
    assert.equal(body.substantive, false)
    assert.equal(rpcs.filter((b) => b.includes('ask_conversation')).length, 0)
  }
  // A softer one, under a warning that has not moved, is said too, and the louder still leads.
  const under = await ask({ findings: [NOW_CARD] }, { again: { findings: [NOW_CARD, unfed(20)] } })
  assert.equal(under.body.safetyLead, `${NOW_WORDS}\n\n${SOFT_LOW}`)
  assert.doesNotMatch(JSON.stringify(under.body), /PLANTED/)
})

Deno.test('CUL-3544 — a second read with no news leaves the first one’s reply exactly as it was', noTimers, async () => {
  for (const say of [ANSWER, DECLINE]) for (const findings of [[NOW_CARD], [unfed(20)], [NOW_CARD, unfed(20)], [EATS], []]) {
    const same = await ask({ findings }, { say })
    for (const again of NO_NEWS) {
      const run = await ask({ findings }, { say, again })
      assert.deepEqual(run.body, same.body, JSON.stringify([say.name, again]))
      assert.equal(credits(run), credits(same))
    }
  }
  // An insight that changed is not a warning, so the answer stands.
  const insight = await ask({ findings: [NOW_CARD] }, { again: { findings: [NOW_CARD, EATS] } })
  assert.equal(insight.body.detail, 'PLANTED-MODEL-WORDS')
})

Deno.test('CUL-3544 — a warning in the first read and gone or softer in the second still leads', noTimers, async () => {
  assert.equal((await ask({ findings: [NOW_CARD] }, { again: { findings: [EATS] } })).body.safetyLead, NOW_WORDS)
  const softer = await ask({ findings: [NOW_CARD] }, { again: { findings: [SOFT] } })
  assert.ok(String(softer.body.safetyLead).startsWith(`${NOW_WORDS}\n\n`))
  // The clock still runs on the first read's cards when the second one fails.
  assert.equal((await ask({ findings: [unfed(20)] }, { writesFor: 4, again: 'fails' })).body.safetyLead, FIRMED)
  // A damaged entry beside nothing else is a warning that cannot be read, never a quiet one.
  const damaged = await ask({ findings: [NOW_CARD] }, { again: { findings: [null, 7] } })
  assert.ok(String(damaged.body.safetyLead).startsWith(NOW_WORDS))
})

Deno.test('CUL-3544 — a slow second read cannot hold the reply', noTimers, async () => {
  for (const say of [ANSWER, DECLINE]) {
    const from = performance.now()
    const { body } = await ask({ findings: [NOW_CARD] }, { say, again: 'never' })
    assert.ok(performance.now() - from < SECOND_READ_MS + 1_500)
    assert.equal(body.safetyLead, NOW_WORDS)
    if (say === ANSWER) assert.equal(body.detail, 'PLANTED-MODEL-WORDS')
  }
  assert.ok(SECOND_READ_MS <= 1_000)
})

Deno.test('CUL-3544 — the replies the model did not write carry a new warning too, in their own words', noTimers, async () => {
  const again = { findings: [NOW_CARD] }
  const declined = await ask({ findings: [] }, { say: DECLINE, again })
  assert.equal(declined.body.headline, buildDeflection('clinical_judgment', NAME).headline)
  assert.equal(declined.body.safetyLead, NOW_WORDS)
  // Entries still on the phone, and a first read that failed: nothing is sent to the model.
  for (const [row, asked, reason] of [[{ findings: [] }, { unsent_rows: true }, 'unsent_rows'], [{ findings: [], error: true }, {}, 'llm_unavailable']] as const) {
    const run = await ask(row, { asked, again })
    assert.deepEqual(run.sent, [])
    assert.equal(run.body.headline, buildDeflection(reason, NAME).headline)
    assert.equal(run.body.safetyLead, NOW_WORDS)
  }
  // Something else failed: what was read before it is kept, whatever the next read does.
  for (const next of ['fails', 'throws', 'never', { findings: [] }] as Again[]) assert.equal((await ask({ findings: [NOW_CARD] }, { breaks: 'trial', again: next })).body.safetyLead, NOW_WORDS)
  assert.equal((await ask({ findings: [] }, { breaks: 'trial', again })).body.safetyLead, NOW_WORDS)
})

Deno.test('CUL-3544 — a first read still on its way when another read fails is waited for, not dropped', noTimers, async () => {
  // At 1.3 seconds it is later than the second read may be, and the second no longer has its warning.
  for (const firstAfterMs of [60, SECOND_READ_MS + 300]) for (const next of ['fails', 'never', { findings: [] }, { findings: [SOFT] }] as Again[]) {
    const from = performance.now()
    const run = await ask({ findings: [NOW_CARD] }, { breaks: 'events', firstAfterMs, again: next })
    assert.equal(run.body.headline, buildDeflection('llm_unavailable', NAME).headline)
    assert.equal(run.body.safetyLead, NOW_WORDS, JSON.stringify(next))
    assert.ok(performance.now() - from < 2 * SECOND_READ_MS + 1_500)
  }
  // The other way round: a late first read leaves the second one its time.
  for (const findings of [[], [SOFT]]) {
    const run = await ask({ findings }, { breaks: 'events', firstAfterMs: SECOND_READ_MS + 300, again: { findings: [NOW_CARD], afterMs: SECOND_READ_MS + 500 } })
    assert.equal(run.body.safetyLead, NOW_WORDS)
  }
  // Neither ever answers: the reply still goes out.
  const from = performance.now()
  assert.equal((await ask({ findings: [NOW_CARD] }, { breaks: 'events', firstAfterMs: 60_000, again: 'never' })).body.safetyLead, null)
  assert.ok(performance.now() - from < ONLY_READ_MS + 1_500)
})

Deno.test('CUL-3544 — with no first read the second may take longer, and still has an end', noTimers, async () => {
  const slow = await ask({ findings: [], error: true }, { again: { findings: [NOW_CARD], afterMs: SECOND_READ_MS + 300 } })
  assert.equal(slow.body.safetyLead, NOW_WORDS)
  const from = performance.now()
  assert.equal((await ask({ findings: [], error: true }, { again: 'never' })).body.safetyLead, null)
  assert.ok(performance.now() - from < ONLY_READ_MS + 1_500)
})

Deno.test('CUL-3544 — a call today the app worded before the second read is raised to a new warning that says now', noTimers, async () => {
  const say: Said = { name: 'provide_answer', input: { headline: 'This is kidney disease.', detail: 'Call your vet today.' } }
  assert.equal((await ask({ findings: [] }, { say })).body.headline, 'Call your vet today.')
  assert.equal((await ask({ findings: [] }, { say, again: { findings: [NOW_CARD] } })).body.headline, 'Call your vet now.')
  // The same where a photo's own "today" is the headline, on a refused reply and on one swapped out. The photo is still said.
  const open = [{ name: 'read_photo', input: { event_id: EVENT } }]
  const fine: Said = { name: 'provide_answer', input: { headline: `${NAME} had an entry logged.`, detail: 'Call your vet today.' } }
  for (const [its, before] of [[say, /: Call your vet today\.$/], [fine, /today/]] as const) {
    assert.match(String((await ask({ findings: [] }, { say: its, open, bloody: true })).body.headline), before)
    const { body } = await ask({ findings: [] }, { say: its, open, bloody: true, again: { findings: [NOW_CARD] } })
    assert.equal(body.headline, 'Call your vet now.')
    assert.equal(body.safetyLead, NOW_WORDS)
    assert.match(String(body.readLine), /what looks like blood/)
  }
})

Deno.test('CUL-3544 — two reads together never ask for less than either, for every pair of saved cards', () => {
  const cards = [...CALM, ...LOUD, ...CARED].map((e) => ({ text: e.text, finding: e.finding }))
  const rows = [...TABLE.map((r) => (r.error ? null : mapEngineFindings([{ findings: r.findings }]))), ...cards.map((c) => mapEngineFindings([{ findings: [c] }]))]
  const loud = (raw: ReturnType<typeof mapEngineFindings>) => {
    const { text, callsNow } = everySavedWarning(raw, NAME, START)
    const lead = leadingSafetyText(raw, NAME, START) ?? ''
    return text === null ? 0 : callsNow || /call your vet now/i.test(lead) ? 3 : /call (?:to )?your vet today/i.test(lead) ? 2 : 1
  }
  for (const a of rows) for (const b of rows) {
    const both = bothReads(a, b)
    assert.ok(loud(both) >= Math.max(loud(a), loud(b)), JSON.stringify([a, b]))
    // Every warning the first read held is still said.
    const said = everySavedWarning(both, NAME, START).text ?? ''
    for (const f of findingsAt(a, NAME, START).filter((x) => x.priorityClass === 'safety')) assert.ok(said.includes(String((f.payload as Row).text)), said)
  }
  assert.equal(bothReads(null, null), null)
})

// ── CUL-3672: a limit reply leads with the saved warning ──
const turns = (n: number, substantive = true) => Array.from({ length: n }, () => [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a', substantive }]).flat()
const FULL = { asked: { conversation: turns(10) } }
const LIMITS = [
  ['this conversation is full', FULL, 'message', 'daily'],
  ['the month is used up', { caps: { conversation_monthly: 3 }, monthCount: 3 }, 'conversation', 'monthly'],
  ['the day is used up', { dayCount: 41 }, 'message', 'daily'],
] as const

Deno.test('CUL-3672 — every limit reply carries the saved warning, and is as it was without one', noTimers, async () => {
  for (const [name, opts, grain, cap] of LIMITS) {
    const bare = { cap_reached: true, grain, cap, function: grain === 'message' ? 'ask_message' : 'ask_conversation', resets_at: cap === 'daily' ? '2026-12-30T00:00:00.000Z' : '2027-01-01T00:00:00.000Z' }
    for (const row of TABLE.filter((r) => !r.atHours)) {
      const run = await ask(row, opts)
      assert.deepEqual(run.body, row.lead === null ? bare : { ...bare, safetyLead: row.lead }, `${name}: ${row.name}`)
      assert.deepEqual([run.sent.length, credits(run)], [0, 0])
    }
  }
})

Deno.test('CUL-3672, CUL-3673 — a stuck read holds no limit reply and no decline', noTimers, async () => {
  // One of each, since they share one read; the test above drives all three limits.
  for (const opts of [FULL, { asked: { refused_rows: true } }]) {
    const at = performance.now()
    const { body } = await ask({ findings: [NOW_CARD] }, { ...opts, firstAfterMs: 60_000 })
    assert.equal(body.safetyLead ?? null, null)
    assert.ok(performance.now() - at < ONLY_READ_MS + 1_500)
  }
  // A slow one that still makes it is said.
  assert.equal((await ask({ findings: [NOW_CARD] }, { ...FULL, firstAfterMs: SECOND_READ_MS + 300 })).body.safetyLead, NOW_WORDS)
})

// ── CUL-3673: the credit save has an end ──
Deno.test('CUL-3673 — a stuck, failed or slow credit save never holds or changes the reply, and is sent once', noTimers, async () => {
  const usual = await ask({ findings: [NOW_CARD] })
  for (const credit of ['never', 'throws', 'fails', { findings: [], afterMs: CREDIT_SAVE_MS + 300 }] as Again[]) {
    const from = performance.now()
    const run = await ask({ findings: [NOW_CARD] }, { credit })
    assert.ok(performance.now() - from < CREDIT_SAVE_MS + 1_000)
    assert.deepEqual(run.body, usual.body, JSON.stringify(credit))
    assert.equal(run.body.conversationCredited, true)
    assert.equal(credits(run), 1)
  }
  // The next question in that conversation is not charged again, whatever became of the save.
  assert.equal(credits(await ask({ findings: [] }, { asked: { conversation: turns(1) }, credit: 'never' })), 0)
})

Deno.test('CUL-3673 — a count that never comes back holds no reply, and is asked for once', noTimers, async () => {
  for (const stuck of ['ai_usage', 'ask_message'] as const) {
    const from = performance.now()
    const run = await ask({ findings: [NOW_CARD] }, { stuck, caps: { conversation_monthly: 3 } })
    assert.ok(performance.now() - from < ONLY_READ_MS + 1_500)
    assert.equal(run.body.safetyLead, NOW_WORDS, stuck)
    assert.equal(run.rpcs.filter((b) => b.includes('ask_message')).length, 1)
  }
})

Deno.test('CUL-3673 — a save past its limit is left to land, and the runtime is asked to wait for it', noTimers, async () => {
  const kept: Promise<unknown>[] = []
  const g = globalThis as { EdgeRuntime?: unknown }
  g.EdgeRuntime = { waitUntil: (p: Promise<unknown>) => { kept.push(p) } }
  try {
    const run = await ask({ findings: [] }, { credit: { findings: [], afterMs: CREDIT_SAVE_MS + 300 } })
    assert.deepEqual([credits(run), run.landed ?? 0, kept.length], [1, 0, 2]) // the question's count and the credit; the reply is out before it lands
    const held = setTimeout(() => {}, 5_000) // the stub's own timer does not keep the test alive
    await Promise.all(kept)
    clearTimeout(held)
    assert.equal(run.landed, 1)
  } finally { delete g.EdgeRuntime }
  // The limits themselves never move: a day or a month used up still stops the next question.
  for (const [, opts] of LIMITS) assert.equal((await ask({ findings: [] }, { ...opts, credit: 'never' })).body.cap_reached, true)
})

Deno.test('CUL-3522 — a read that throws is a read that failed, on the paths that answer before the record', async () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    const client = { from: () => { throw new Error('network') } } as unknown as Parameters<typeof refusedRowsAnswer>[0]
    const body = await refusedRowsAnswer(client, PET, NAME, false)
    assert.equal(body.safetyLead, null)
    // Nothing in the reply can stand in for a look at the warnings.
    assert.doesNotMatch(`${body.headline} ${body.detail}`, /flag|warning|\bno\b|\d/i)
  } finally { console.warn = warn }
})

Deno.test('CUL-3664 — a warning nobody can name that asks to book a visit leads the ones that ask for less', () => {
  const BOOK = `An earlier read of ${NAME}'s record, on December 28, showed a pattern — worth booking a vet visit.`
  const UNNAMED = card(BOOK, { priorityClass: 'safety', tier: 'firm' })
  const LIGHTER = safety('weight_loss', `${NAME} weighs less than in September — worth raising with your vet.`, { tier: 'soft' })
  const FIRM = safety('symptom_chronicity', `${NAME} has vomited most weeks since August — worth booking a vet visit.`, { tier: 'firm' })
  const order = (...cards: unknown[]) => {
    const raw = mapEngineFindings([{ findings: cards }])!
    const said = findingsAt(raw, NAME, START).map((f) => (f.payload as Row).text)
    assert.equal(leadingSafetyText(raw, NAME, START), said[0])
    return said
  }
  for (const list of [[LIGHTER, UNNAMED], [UNNAMED, LIGHTER]]) assert.deepEqual(order(...list), [BOOK, LIGHTER.text])
  assert.deepEqual(order(SOFT, UNNAMED), [BOOK, SOFT.text])
  // One that asks for the same is still led by the card that says what it is, and named cards keep their order.
  assert.deepEqual(order(UNNAMED, FIRM), [FIRM.text, BOOK])
  assert.deepEqual(order(FIRM, UNNAMED, LIGHTER), [BOOK, LIGHTER.text, FIRM.text])
  assert.deepEqual(order(FIRM, LIGHTER), [LIGHTER.text, FIRM.text])
  // With its class lost too (CUL-3675): no insight asks to book a visit, so the words say it is a warning.
  for (const over of [{}, { priorityClass: 'insight' }, { priorityClass: 7, type: 'zz' }]) for (const list of [[LIGHTER, card(BOOK, { symptomType: 'vomit', tier: 'firm', ...over })], [card(BOOK, { symptomType: 'vomit', ...over }), LIGHTER]]) assert.deepEqual(order(...list), [BOOK, LIGHTER.text])
  // It never goes ahead of a call, and one that asks for a word goes last, as before.
  assert.deepEqual(order(UNNAMED, LIGHTER, TODAY), [TODAY.text, BOOK, LIGHTER.text])
  const WORD = card(BOOK.replace('booking a vet visit', 'a word with your vet'), { priorityClass: 'safety', tier: 'standard' })
  assert.deepEqual(order(WORD, LIGHTER), [LIGHTER.text, WORD.text])
})

Deno.test('CUL-3675 — a warning nobody can name that asked for a visit and lost its words is spoken for beside a softer one', () => {
  const LIGHTER = safety('weight_loss', `${NAME} weighs less than in September — worth raising with your vet.`, { tier: 'soft' })
  const FIRM = safety('symptom_chronicity', `${NAME} has vomited most weeks since August — worth booking a vet visit.`, { tier: 'firm' })
  const lead = (...cards: unknown[]) => leadingSafetyText(mapEngineFindings([{ findings: cards }])!, NAME, START)
  for (const tier of ['firm', 'soon']) for (const text of ['', null, 7, undefined]) for (const over of [{ priorityClass: 'safety' }, {}]) {
    const lost = card(text, { ...over, symptomType: 'vomit', tier })
    for (const list of [[LIGHTER, lost], [lost, LIGHTER]]) assert.equal(lead(...list), `${LIGHTER.text} ${GENERIC}`)
    // One that asks for the same, or for a call, already says as much.
    assert.equal(lead(lost, FIRM), FIRM.text)
    assert.equal(lead(lost, LIGHTER, TODAY), TODAY.text)
  }
  // Nor do words left on it that ask for nothing, first or last.
  const bare = card(`${NAME} has vomited most weeks since August.`, { type: 'zz', priorityClass: 'safety', symptomType: 'vomit', tier: 'firm' })
  assert.equal(lead(LIGHTER, bare), `${LIGHTER.text} ${GENERIC}`)
  assert.equal(lead(bare, FIRM), FIRM.text)
  // Words that already have the generic line after them get it once.
  const old = card(`${NAME} was off her food, worth a word with your vet.`, { priorityClass: 'safety' })
  assert.equal(lead(old, card('', { priorityClass: 'safety', symptomType: 'vomit', tier: 'firm' })), `${old.text} ${GENERIC}`)
  // One that asked for a word, and one the engine can name, change nothing.
  for (const same of [card('', { priorityClass: 'safety', symptomType: 'vomit', tier: 'standard' }), safety('symptom_chronicity', '', { symptomType: 'vomit', tier: 'firm' })]) assert.equal(lead(LIGHTER, same), LIGHTER.text)
  // A stand-down that lost its name and class is not one that asked for a visit.
  assert.equal(lead(LIGHTER, card(DOWN.text, { symptomType: 'vomit', tier: 'firm' })), LIGHTER.text)
})

Deno.test('CUL-3675 — an eating card nobody can name, with a photo’s two marks on it, is handed over as an eating card and still calls', () => {
  for (const over of [{}, { species: 'dog', trigger: 'refused_normal_food' }]) {
    const raw = mapEngineFindings([{ findings: [card(SOFT_LOW, { ...(unfed(5, { refusedFoodLabel: null, ratedMealsConsidered: 9, ...over }).finding as Row), type: 'zz', incidentType: 'vomit', flags: null })] }])!
    assert.equal(leadingSafetyText(raw, NAME, START), `${SOFT_LOW} ${FLOOR_ASK.imperative}`)
    assert.equal(findingsAt(raw, NAME, START)[0].type, 'intake_decline')
  }
})

Deno.test('CUL-3527 wiring — one select of the saved warnings, and one judge of them', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = async (f: string) => blankComments(await Deno.readTextFile(new URL(`./${f}`, import.meta.url)))
  const [index, answer, tools] = [await src('index.ts'), await src('answer.ts'), await src('tools.ts')]
  assert.equal([index, answer, tools].join('\n').split("from('ai_signals')").length - 1, 1)
  assert.equal(answer.split('safetyCardsAt(').length - 1, 3) // its definition and its two readers
  assert.doesNotMatch(tools, /with_vet|visit_booked|recheck_booked/)
})

// ── CUL-3481: the time zone and a booked visit's code stay on our server ──
const ZONE = 'America/Los_Angeles'
const BOOKING = '57568862-6ca2-49c8-8a68-bdd3235638e2'
const VISIT = { on: '2027-01-04', appointmentId: BOOKING, passed: false }
/** Every finding the engine writes, in care and out of it, with both values everywhere one could sit. */
const planted = () => [...CALM, ...LOUD, ...CARED].map((e) => ({
  text: e.text,
  finding: {
    ...e.finding, timezone: ZONE, bookedVisit: VISIT, careContext: [{ kind: 'visit', anchorOn: '2026-12-01', timezone: ZONE, deeper: { appointmentId: BOOKING, kept: 1 } }],
    ...(e.finding.careState ? { careState: { ...(e.finding.careState as Row), timezone: ZONE, bookedVisit: VISIT } } : {}),
  } as Row,
}))

Deno.test('CUL-3481 — a relayed finding of every kind carries no time zone and no booking code, and loses nothing else', () => {
  const seen = new Set<string>()
  for (const e of planted()) {
    const raw = mapEngineFindings([{ findings: [e] }])!
    const { findings } = dispatchTool('engine_findings', {}, { engineFindingsRaw: raw, petName: NAME, nowMs: START } as AskDataContext).result as ReturnType<typeof handed>
    assert.equal(findings.length, 1)
    seen.add(String(e.finding.type))
    const { careState: told, ...sent } = findings[0].payload
    const said = JSON.stringify(findings)
    for (const gone of [ZONE, BOOKING, 'timezone', 'appointmentId']) assert.equal(said.includes(gone), false, `${e.finding.type} relayed ${gone}`)
    // Beside what the warnings' one judge hands over, only the two values are gone.
    const { careState: judged, ...whole } = findingsAt(raw, NAME, START)[0].payload as Row
    assert.deepEqual(sent, {
      ...Object.fromEntries(Object.entries(whole).filter(([k]) => k !== 'timezone')),
      bookedVisit: { on: VISIT.on, passed: false }, careContext: [{ kind: 'visit', anchorOn: '2026-12-01', deeper: { kept: 1 } }],
    })
    assert.deepEqual(told, judged ? { state: (judged as Row).state } : judged)
  }
  // The marker is planted under a warning's field, so it is relayed as an unnamed one and is counted here too.
  assert.deepEqual([...seen].sort(), [...INSIGHT_TYPES, ...Object.keys(WARNINGS)].sort())
})

Deno.test('CUL-3481 — neither is anywhere in what Ask sends the AI, and the time of day card keeps its local hours', noTimers, async () => {
  const run = await ask({ findings: planted() }, { asked: { timezone: ZONE } })
  assert.ok(run.sent.length >= 2)
  for (const body of run.sent) for (const gone of [ZONE, BOOKING, 'appointmentId']) assert.equal(body.includes(gone), false, gone)
  // The card alone, as the engine saves it: the words and the hours an answer rests on are there.
  const clock = CALM.find((e) => e.finding.type === 'timeofday_clustering')!
  const [{ payload }] = handed(await ask({ findings: [clock] })).findings
  assert.deepEqual([payload.text, payload.clusterStartLocalHour, payload.clusterWindowHours], [clock.text, 4, 4])
})
