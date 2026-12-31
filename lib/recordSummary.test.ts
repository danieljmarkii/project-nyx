// The written summary on the phone (CUL-3339; docs/nyx-record-requirements.md §9 criterion 20).
//
// THE SERVER'S OWN FACTS over its own invented records (`pets.testutil.ts`), counted again by the
// phone: every number printed is exactly how many entries a tap on it opens, and any change that
// makes one untrue takes the whole answer down.

import * as fs from 'fs';
import * as path from 'path';

const mockInvoke = jest.fn();
jest.mock('./supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
let mockZone: string | null = 'America/New_York';
jest.mock('./profile', () => ({ getDeviceTimezone: () => mockZone }));

import { buildSheet, domainsOf, mealsBack, notesTold, owesMore, type PetRecord, type Sheet, type Warning } from '../supabase/functions/summarize-record/facts';
import { ANSWER_VERSION as SERVER_VERSION, checkDraft } from '../supabase/functions/summarize-record/check';
import type { RecordView } from './recordViews';
import { MAX_AGE_MS, type Entry, type RecordContext } from './recordSummaryEntries';
import type { SummaryEntry } from './recordSummaryReads';
import { ANSWER_VERSION, cellsOf, decodeAnswer, drawnOf, eatingWarned, enoughToWrite, namedChapters, notesOn, readSummary, isCauseLine, stillVouched, textOf, vouchedOf, writeSummary, type Answer, type Drawn, type Seg } from './recordSummary';

// By `require`: what it imports for types has none here.
type Rating = { rating?: string | null; treat?: boolean };
interface Pet {
  entries: Entry[];
  record(): PetRecord;
  meals(from: number, to: number, food?: string, o?: Rating): Pet;
  meal(ago: number, food?: string, o?: Rating): Pet;
  sign(type: string, ago: number, note?: string | null, hour?: number): Pet;
  signs(type: string, agos: readonly number[]): Pet;
  dose(ago: number, drug?: string, adherence?: string | null): Pet;
  weigh(ago: number, kg: number): Pet;
  exam(day: string): Pet;
  trial(t: { startedAt: string; endedAt?: string | null; targetDurationDays?: number | null }): Pet;
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { at, NOW, Pet, randomPet, TZ } = require('../supabase/functions/summarize-record/pets.testutil') as {
  at: (ago: number, hour?: number) => number; NOW: number; TZ: string; Pet: new () => Pet; randomPet: (seed: number) => Pet;
};

const TODAY = '2026-12-21';
const phone = (p: Pet): SummaryEntry[] => p.entries.map((e) => ({ ...e, touchedMs: e.ms }));
const sheetOf = (p: Pet): Sheet | null => {
  const r = buildSheet(p.record(), { asOfMs: NOW, tz: TZ }, []);
  return r.ok ? r.sheet : null;
};
/** Every fact on the sheet, each as its own line: wider than any answer the model could write. */
const everyFact = (s: Sheet): Answer => ({ summary: [...s.facts, ...s.told, ...notesTold(s, new Set())].map((f) => f.parts.map((x): Seg => ({ ...x }))), more: [], chapters: [], notes: [] });
const draw = (a: Answer, entries: readonly SummaryEntry[], over: { nowMs?: number; asOf?: number; tz?: string; eatingWarned?: boolean; context?: RecordContext } = {}): Drawn | null =>
  drawnOf(a, over.asOf ?? NOW, entries, { nowMs: over.nowMs ?? NOW, tz: over.tz ?? TZ, today: TODAY, eatingWarned: over.eatingWarned ?? false, context: over.context ?? { exams: [], trials: [] } });

describe('criterion 20: a number is exactly what it opens', () => {
  it('over 120 records and every fact they give', () => {
    let numbers = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const p = randomPet(seed);
      const s = sheetOf(p);
      if (s === null) continue;
      const drawn = draw(everyFact(s), phone(p));
      expect(drawn).not.toBeNull();
      const ids = new Set(p.entries.map((e) => e.id));
      for (const seg of drawn!.summary.flat()) {
        if (seg.opens === undefined) continue;
        expect(new Set(seg.opens.ids).size).toBe(seg.opens.ids.length);
        expect(seg.opens.ids.every((id) => ids.has(id))).toBe(true);
        const printed = /^[\d,]+(?! ?lb|\.)/.exec(seg.t)?.[0];
        if (printed === undefined) continue;
        numbers++;
        expect(seg.opens.ids).toHaveLength(Number(printed.replace(/,/g, '')));
        // What the page then calls them says the same number.
        if (seg.opens.label !== 'One entry') expect(seg.opens.label).toMatch(new RegExp(`^${printed} `));
      }
    }
    expect(numbers).toBeGreaterThan(1000);
  });

  const usual = () => new Pet().meals(40, 0, undefined, { rating: 'all' }).signs('vomit', [30, 20, 9, 4]).dose(6, 'Motozol', 'refused').sign('other', 7).weigh(30, 4).weigh(5, 4.2).sign('itch', 8, 'Left ear');
  it.each<[string, (e: SummaryEntry[]) => SummaryEntry[]]>([
    ['a vomit removed', (e) => e.filter((x) => x.id !== e.find((y) => y.type === 'vomit')!.id)],
    ['a vomit moved to another week', (e) => e.map((x) => (x.type === 'vomit' && x.ms === at(4, 14) ? { ...x, ms: at(18) } : x))],
    ['a dose changed to partly given', (e) => e.map((x) => (x.dose ? { ...x, dose: { ...x.dose, adherence: 'partial' } } : x)).filter((x) => x.dose === undefined)],
    ['a weight corrected', (e) => e.map((x) => (x.kg === 4 ? { ...x, kg: 5 } : x))],
    ['the quoted note changed', (e) => e.map((x) => (x.note ? { ...x, note: 'Right ear' } : x))],
    ['the quoted entry removed', (e) => e.filter((x) => x.note === null)],
  ])('%s: the page is plain', (_name, change) => {
    const p = usual();
    const a = everyFact(sheetOf(p)!);
    expect(draw(a, phone(p))).not.toBeNull();
    expect(draw(a, change(phone(p)))).toBeNull();
  });

  it('a number with no entries behind it, or a wrong one, is not drawn', () => {
    const p = usual();
    const a = everyFact(sheetOf(p)!);
    const seg = a.summary.flat().find((x) => x.n !== undefined)!;
    seg.n = seg.n! + 1;
    expect(draw(a, phone(p))).toBeNull();
  });

  it('counts in the zone the answer was counted in, wherever the phone is now', () => {
    const p = new Pet().meals(40, 0);
    // 11:30 pm in New York is the next day in London.
    for (const ago of [21, 14, 7]) p.sign('vomit', ago, null, 23.5);
    const a = everyFact(sheetOf(p)!);
    expect(draw(a, phone(p))).not.toBeNull();
    expect(draw(a, phone(p), { tz: 'Europe/London' })).toBeNull();
  });
});

describe('an answer that would now hide something is not drawn', () => {
  const p = () => new Pet().meals(40, 0, undefined, { rating: 'all' }).signs('vomit', [20, 9]);
  const asOf = at(1, 12);
  const base = () => {
    const pet = p();
    const r = buildSheet(pet.record(), { asOfMs: asOf, tz: TZ }, []);
    if (!r.ok) throw new Error(r.reason);
    return { pet, answer: everyFact(r.sheet) };
  };
  it.each<[string, (pet: Pet) => Pet, boolean]>([
    ['nothing new', (x) => x, true],
    ['a meal eaten since', (x) => x.meal(0, undefined, { rating: 'all' }), true],
    ['a vomit since', (x) => x.sign('vomit', 0), false],
    ['a meal picked at since', (x) => x.meal(0, undefined, { rating: 'picked' }), false],
    ['a treat refused since', (x) => x.meal(0, 'Little Bites', { treat: true, rating: 'refused' }), false],
    ['a dose given since', (x) => x.dose(0), true],
    ['a dose refused since', (x) => x.dose(0, 'Motozol', 'refused'), false],
    ['a dose nobody confirmed since', (x) => x.dose(0, 'Motozol', null), false],
    ['a dose missed since', (x) => x.dose(0, 'Motozol', 'missed'), false],
    ['an entry under Other since', (x) => x.sign('other', 0, 'Seizure'), false],
    ['a formed stool since', (x) => x.sign('stool_normal', 0), true],
    ['a formed stool with a note of blood since', (x) => x.sign('stool_normal', 0, 'Some blood'), false],
    ['blood and a glucose reading on two lines, since', (x) => x.sign('stool_normal', 0, 'Vomited blood\nGlucose 250'), false],
    ['none in one place and some in another, since', (x) => x.sign('stool_normal', 0, 'No blood in vomit, some in stool'), false],
    ['a kind of entry this build does not know, since', (x) => x.sign('limp', 0), false],
    ['a weigh-in since', (x) => x.weigh(0, 4), false],
  ])('%s', (_name, more, stands) => {
    const { pet, answer } = base();
    expect(draw(answer, phone(more(pet)), { asOf }) !== null).toBe(stands);
  });

  it('a symptom logged since and dated before it', () => {
    const { pet, answer } = base();
    const late = phone(pet);
    // A kind the answer never counted, so no number moves.
    late.push({ id: 'late', type: 'lethargy', ms: at(12), note: null, touchedMs: NOW - 1000 });
    expect(draw(answer, late, { asOf })).toBeNull();
  });

  it('an old meal marked refused since, in an answer that counts none', () => {
    const { pet, answer } = base();
    const edited = phone(pet).map((e) => (e.ms === at(6, 8) ? { ...e, meal: { ...e.meal!, rating: 'refused' }, touchedMs: NOW - 1000 } : e));
    const noMeals = { ...answer, summary: answer.summary.filter((l) => !l.some((s) => s.src?.what === 'meals' || s.src?.what === 'food')) };
    expect(draw(noMeals, phone(pet), { asOf })).not.toBeNull();
    expect(draw(noMeals, edited, { asOf })).toBeNull();
  });

  it('a dose changed to refused since is told from one that was vouched for (CUL-3585)', () => {
    const { pet, answer } = base();
    const was = phone(pet.dose(6));
    const now = was.map((e) => (e.dose ? { ...e, dose: { ...e.dose, adherence: 'refused' }, touchedMs: NOW - 1000 } : e));
    const s = { asOfMs: asOf, tz: TZ };
    const c: RecordContext = { exams: [], trials: [] };
    expect(draw(answer, was, { asOf })).not.toBeNull();
    expect(draw(answer, now, { asOf })).toBeNull();
    expect(stillVouched({ ...s, vouched: vouchedOf(was, c, s) }, now, c)).toBe(false);
  });

  it('three days on, whatever was logged', () => {
    const { pet, answer } = base();
    // Under a warning about eating, so the last meal is not what takes it down first.
    const eatingWarned = true;
    expect(draw(answer, phone(pet), { asOf, eatingWarned, nowMs: asOf + MAX_AGE_MS })).not.toBeNull();
    expect(draw(answer, phone(pet), { asOf, eatingWarned, nowMs: asOf + MAX_AGE_MS + 1 })).toBeNull();
  });
});

describe('the last meal, once it is owed (CUL-3489)', () => {
  const HOUR = 3_600_000;
  const sheetAt = (p: Pet, ms: number, warnings: readonly Warning[] = []): Sheet => {
    const r = buildSheet(p.record(), { asOfMs: ms, tz: TZ }, warnings);
    if (!r.ok) throw new Error(r.reason);
    return r.sheet;
  };
  const warn = (type: string, more: object = {}): Warning => ({ type, state: '', text: 'x', ...more });
  /** Meals every day, the last of them `ago` days back at `hour`. */
  const fedUntil = (ago: number, hour: number) => {
    const p = new Pet().meals(40, ago + 1, undefined, { rating: 'all' }).signs('vomit', [20, 9]).weigh(30, 4).weigh(12, 4);
    return p.meal(ago, undefined, { rating: 'all' }), move(p, ago, hour);
  };
  /** The day's one meal, at this hour. */
  const move = (p: Pet, ago: number, hour: number): Pet => {
    const last = p.entries.filter((e) => e.meal).sort((a, b) => b.ms - a.ms)[0];
    last.ms = at(ago, hour);
    return p;
  };

  it('the phone takes an answer down in the very hour the server would, whatever warning stands', () => {
    const beside: [string, Warning[]][] = [
      ['none', []], ['eating', [warn('intake_decline')]], ['weight', [warn('weight_loss')]],
      ['vomiting', [warn('symptom_worsening', { symptomType: 'vomit' })]], ['eating and weight', [warn('weight_loss'), warn('intake_decline')]],
    ];
    const went = { early: 0, never: 0, said: 0 };
    for (const [name, warnings] of beside) {
      const findings = warnings.map((w) => ({ finding: { type: w.type, priorityClass: 'safety' } }));
      for (const [ago, hour] of [[0, 0.25], [0, 8], [0, 11.5], [1, 0.25], [1, 8], [1, 13], [1, 23.5], [2, 23.5], [3, 8]]) {
        const p = fedUntil(ago, hour);
        const then = sheetAt(p, NOW, warnings);
        const answer = everyFact(then);
        if (then.facts.some((f) => f.id === 'last_meal')) went.said++;
        let gone = false;
        for (let h = 0; h <= 72; h++) {
          const nowMs = NOW + h * HOUR;
          const server = owesMore(then, sheetAt(p, nowMs, warnings)) || mealsBack(then, p.record(), NOW, nowMs);
          expect([name, ago, hour, h, draw(answer, phone(p), { nowMs, eatingWarned: eatingWarned(findings) }) === null]).toEqual([name, ago, hour, h, server]);
          gone ||= server;
        }
        if (gone) went.early++; else went.never++;
      }
    }
    // Not vacuous: some go, some stay for their three days, and some already said it.
    expect(Math.min(went.early, went.never, went.said)).toBeGreaterThan(5);
  });

  it('knows an eating warning exactly where the server holds eating back', () => {
    const all = [warn('intake_decline'), warn('weight_loss'), warn('symptom_burden', { symptomType: 'vomit' }), warn('symptom_chronicity', { symptomType: 'itch' }), warn('incident_red_flag', { incidentType: 'vomit' })];
    for (const w of all) {
      expect([w.type, eatingWarned([{ finding: { type: w.type, priorityClass: 'safety' } }])]).toEqual([w.type, domainsOf([w])!.get('eating') === 'own']);
    }
    // Not plainly a live one: the words go.
    for (const f of [{}, { finding: null }, { finding: { type: 'intake_decline', priorityClass: 'insight' } }, { finding: { type: 'stood_down', priorityClass: 'safety' } }]) expect(eatingWarned([f])).toBe(false);
  });

  // The line as the server's checker writes it, opening a sentence and inside one.
  const written = (p: Pet, text: string): Answer => {
    const s = sheetAt(p, NOW);
    const c = checkDraft(s, { summary: [text, ...s.facts.filter((f) => f.required && !text.includes(`{${f.id}}`)).map((f) => `{pet} had {${f.id}}.`)], more: [], notes: [], chapters: [] });
    if (!c.ok) throw new Error(c.reasons.join());
    return decodeAnswer(JSON.parse(JSON.stringify(c.answer)))!;
  };
  it.each([['opening a sentence', '{last_meal}.'], ['inside one', 'The record shows {last_meal}.']])('reads the line the server writes, %s', (_name, text) => {
    const p = fedUntil(3, 8);
    const a = written(p, text);
    expect(draw(a, phone(p), { nowMs: NOW + 40 * HOUR })).not.toBeNull();
    const bare: Answer = { ...a, summary: a.summary.filter((l) => !/last meal/i.test(textOf(l))) };
    expect(draw(bare, phone(p))).toBeNull();
  });
  it('and one that was refused', () => {
    const p = fedUntil(3, 8);
    p.entries.find((e) => e.ms === at(3, 8))!.meal!.rating = 'refused';
    const a = written(p, '{last_meal}.');
    expect(a.summary.map(textOf).join()).toContain('which was refused');
    expect(draw(a, phone(p))).not.toBeNull();
    // One eaten later that same day: the day still fits, and the rest of the line does not.
    expect(draw(a, phone(p).concat({ ...phone(p)[0], id: 'new', ms: at(3, 18), touchedMs: at(3, 18) }))).toBeNull();
  });

  it('a line that names a meal which is no longer the last one is not drawn', () => {
    const p = fedUntil(3, 8);
    const a = everyFact(sheetAt(p, NOW));
    const only: Answer = { ...a, summary: a.summary.filter((l) => /last meal logged/.test(textOf(l))) };
    expect(draw(only, phone(p))).not.toBeNull();
    expect(draw(only, phone(p).filter((e) => e.ms !== at(3, 8)))).toBeNull();
    const nowMs = NOW + 2 * HOUR;
    const fed = (treat: boolean): SummaryEntry[] => [...phone(p), { id: 'new', type: 'meal', ms: NOW + HOUR, touchedMs: NOW + HOUR, note: null, meal: { foods: [], treat, rating: 'all', freeFed: false } }];
    expect(draw(only, fed(false), { nowMs })).toBeNull();
    // A treat is not a meal, for the line or for what is owed.
    expect(draw(only, fed(true), { nowMs })).not.toBeNull();
  });

  it('a meal whose food this phone has not got may be a treat, so it puts nothing off', () => {
    const p = fedUntil(1, 8);
    const all = everyFact(sheetAt(p, NOW));
    // Without the line that dates the last meal in its own words: a later one takes that down (CUL-3604).
    const a: Answer = { ...all, summary: all.summary.filter((l) => !l.some((x) => x.last)) };
    expect(a.summary.length).toBeLessThan(all.summary.length);
    const extra = (more: Partial<SummaryEntry>): SummaryEntry[] => [...phone(p), { id: 'new', type: 'meal', ms: NOW + 1000, touchedMs: NOW + 1000, note: null, meal: { foods: [{ key: 'x', name: null }], treat: false, rating: null, freeFed: false }, ...more }];
    const nowMs = at(-1, 0.5);
    expect(draw(a, extra({}), { nowMs })).not.toBeNull();
    expect(draw(a, extra({ mealUnsure: true }), { nowMs })).toBeNull();
    expect(draw(a, extra({ mealUnsure: true }), { nowMs: at(0, 23) })).not.toBeNull();
    // With no meal it is sure of, the first one stands, long past.
    const none = phone(p).map((e): SummaryEntry => (e.meal ? { ...e, mealUnsure: true } : e));
    expect(draw(a, none)).toBeNull();
  });

  it('a last meal deleted since: the line was never written, so the words go', () => {
    const p = fedUntil(0, 8);
    const a: Answer = { summary: [[{ t: 'Nyx had a visit.' }]], more: [], chapters: [], notes: [] };
    expect(draw(a, phone(p))).not.toBeNull();
    expect(draw(a, phone(p).filter((e) => !(e.meal && e.ms > at(3))))).toBeNull();
  });
});

describe('the visit and trials it speaks from, moved by the clock (CUL-3504)', () => {
  const HOUR = 3_600_000;
  /** What the server's own facts say of the trials at a moment: its words, never its rule. */
  const saysOf = (p: Pet, ms: number): string => {
    const r = buildSheet(p.record(), { asOfMs: ms, tz: TZ }, []);
    if (!r.ok) throw new Error(r.reason);
    return r.sheet.facts.filter((f) => f.id.startsWith('trial_')).map((f) => f.parts.map((x) => x.t).join('')).join();
  };
  const pets: [string, (p: Pet) => Pet, number | null][] = [
    // Hours from 9 pm on Dec 21 to the midnight that moves it, or null when none does.
    ['no visit and no trial', (p) => p, null],
    ['a visit a month ago', (p) => p.exam('2026-11-20'), null],
    ['a visit today', (p) => p.exam('2026-11-20').exam('2026-12-21'), 3],
    ['a first visit today', (p) => p.exam('2026-12-21'), 3],
    // On its own day it is the last one (CUL-3585).
    ['a visit saved for tomorrow', (p) => p.exam('2026-11-20').exam('2026-12-22'), 3],
    ['an open trial with weeks to go', (p) => p.trial({ startedAt: '2026-12-01' }), null],
    ['a trial that ended', (p) => p.trial({ startedAt: '2026-11-01', endedAt: '2026-12-10' }), null],
    ['a trial with no end planned', (p) => p.trial({ startedAt: '2026-11-22', targetDurationDays: null }), null],
    ['a trial that starts tomorrow', (p) => p.trial({ startedAt: '2026-12-22' }), 3],
  ];
  it.each(pets)('%s', (_name, more, hour) => {
    const p = more(new Pet().meals(40, 0, undefined, { rating: 'all' }).signs('vomit', [20, 9, 2]));
    const answer = everyFact(sheetOf(p)!);
    const context = p.record();
    for (let h = 0; h <= 72; h++) {
      const gone = draw(answer, phone(p), { nowMs: NOW + h * HOUR, eatingWarned: true, context }) === null;
      expect([h, gone]).toEqual([h, hour !== null && h >= hour]);
    }
  });

  it('a trial nobody closed goes on the very day the server first says it has no end recorded', () => {
    let moved = 0;
    for (let target = 20; target <= 35; target++) {
      const p = new Pet().meals(40, 0, undefined, { rating: 'all' }).signs('vomit', [20, 9]).trial({ startedAt: '2026-10-01', targetDurationDays: target });
      const answer = everyFact(sheetOf(p)!);
      for (let h = 0; h <= 72; h += 3) {
        const nowMs = NOW + h * HOUR;
        const server = saysOf(p, nowMs).includes('no end recorded') !== saysOf(p, NOW).includes('no end recorded');
        expect([target, h, draw(answer, phone(p), { nowMs, eatingWarned: true, context: p.record() }) === null]).toEqual([target, h, server]);
        if (server) moved++;
      }
    }
    expect(moved).toBeGreaterThan(10);
  });

  it('a phone clock behind the server’s has not moved a day back', () => {
    // Written just after a midnight the phone has not reached, the day after a visit.
    const asOf = at(0, 0) + 30_000;
    const p = new Pet().meals(40, 1, undefined, { rating: 'all' }).signs('vomit', [20, 9]).exam('2026-12-20');
    const r = buildSheet(p.record(), { asOfMs: asOf, tz: TZ }, []);
    if (!r.ok) throw new Error(r.reason);
    expect(draw(everyFact(r.sheet), phone(p), { asOf, nowMs: asOf - 60_000, context: p.record() })).not.toBeNull();
  });

  it('an edit is told from the clock: only what stood at the answer’s own moment is vouched for', () => {
    const s = { asOfMs: NOW, tz: TZ };
    const c = (exams: string[], trials: RecordContext['trials'] = []): RecordContext => ({ exams, trials });
    const held = (context: RecordContext) => ({ ...s, vouched: vouchedOf([], context, s) });
    const was = c(['2026-11-20'], [{ startedAt: '2026-11-22', endedAt: null, targetDurationDays: 56 }]);
    expect(stillVouched(held(was), [], was)).toBe(true);
    expect(stillVouched(held(was), [], c(['2026-11-25'], was.trials))).toBe(false);
    expect(stillVouched(held(was), [], c([], was.trials))).toBe(false);
    expect(stillVouched(held(was), [], c(was.exams as string[], [{ ...was.trials[0], endedAt: '2026-12-01' }]))).toBe(false);
    expect(stillVouched(held(was), [], c(was.exams as string[]))).toBe(false);
  });
});

describe('notes the words left out (CUL-3600)', () => {
  const noted = () => new Pet().meals(40, 0, undefined, { rating: 'all' }).sign('vomit', 9, 'Collapsed').sign('vomit', 6, 'Yellow foam').sign('itch', 4, 'odd').sign('stool_normal', 3, 'strained').sign('other', 2, 'Seizure');
  /** What the server sends, as JSON. */
  const wire = (p: Pet) => {
    const s = sheetOf(p)!;
    const c = checkDraft(s, { summary: s.facts.filter((f) => f.required).map((f) => `{pet} had {${f.id}}.`), more: ['You wrote {note_1}.'], notes: [], chapters: [] });
    if (!c.ok) throw new Error(c.reasons.join());
    return JSON.parse(JSON.stringify(c.answer));
  };
  const idsOf = (p: Pet, ...notes: string[]) => p.entries.filter((e) => notes.includes(e.note ?? '')).map((e) => e.id);

  it('the number opens exactly those entries, under words that say what they are', () => {
    const p = noted();
    const segs = draw(decodeAnswer(wire(p))!, phone(p))!.summary.flat();
    const opened = segs.filter((s) => / notes?$/.test(s.t));
    expect(opened.map((s) => [s.t, s.opens])).toEqual([
      ['2 notes', { ids: idsOf(p, 'Collapsed', 'odd'), label: '2 notes on symptoms, Nov 11 to Dec 21' }],
      ['1 note', { ids: idsOf(p, 'strained'), label: '1 note on a meal, treat, dose, weigh-in or stool, Nov 11 to Dec 21' }],
    ]);
  });

  it.each<[string, (e: SummaryEntry[]) => SummaryEntry[]]>([
    ['one this phone has not got', (e) => e.map((x) => (x.note === 'Collapsed' ? { ...x, note: null } : x))],
    ['one the server has not got', (e) => e.map((x, i) => (i === 0 ? { ...x, note: 'limping' } : x))],
    ['one on another kind of entry', (e) => e.map((x) => (x.note === 'strained' ? { ...x, note: '' } : x))],
  ])('%s: the whole summary goes', (_name, change) => {
    const p = noted();
    const a = decodeAnswer(wire(p))!;
    expect(draw(a, phone(p))).not.toBeNull();
    expect(draw(a, change(phone(p)))).toBeNull();
  });

  it('an app installed before it draws the whole line in words, and refuses nothing', () => {
    // `segOf` and the part of `srcOf` it needs, as `main` had them at 298718bdf.
    const known = ['sign', 'meals', 'food', 'doses', 'entry'];
    const oldSeg = (v: any): { t: string; opens: boolean } | null => {
      if (typeof v.t !== 'string' || v.t.length === 0) return null;
      if (v.src === undefined) return v.n === undefined ? { t: v.t, opens: false } : null;
      return known.includes(v.src.what) && (v.n === undefined || Number.isInteger(v.n)) ? { t: v.t, opens: true } : null;
    };
    const p = noted().dose(9).dose(5);
    const s = sheetOf(p)!;
    const c = checkDraft(s, { summary: s.facts.filter((f) => f.required).map((f) => `{pet} had {${f.id}}.`), more: ['The record also lists {medicine_1}.'], notes: [], chapters: [] });
    if (!c.ok) throw new Error(c.reasons.join());
    const lines = [...JSON.parse(JSON.stringify(c.answer)).summary, ...JSON.parse(JSON.stringify(c.answer)).more].map((l: any[]) => l.map(oldSeg));
    expect(lines.flat().every((x) => x !== null)).toBe(true);
    const said = lines.map((l) => l.map((x) => x!.t).join(''));
    expect(said).toContain('3 notes on symptoms aren’t in this summary, the last on Dec 17.');
    expect(said.join()).toContain('since then, the last on Dec 16');
    expect(lines.flat().find((x) => x!.t === '3 notes')!.opens).toBe(false);
    // The control: the same selector where that app reads one is a refusal of the whole answer.
    expect(oldSeg({ t: '3 notes', n: 3, src: { what: 'notes' } })).toBeNull();
  });
});

describe('"the last on" is still the last (CUL-3604)', () => {
  const only = (a: Answer, re: RegExp): Answer => ({ ...a, summary: a.summary.filter((l) => re.test(textOf(l))) });
  const p = () => new Pet().meals(40, 6, undefined, { rating: 'all' }).meals(4, 1, undefined, { rating: 'all' }).signs('vomit', [20, 9]).dose(9).dose(1).dose(8, 'Other').dose(1, 'Other');
  const later = NOW + 6 * 3_600_000;
  const add = (pet: Pet, more: Partial<SummaryEntry>): SummaryEntry[] => [...phone(pet), { id: 'new', type: 'medication', ms: NOW + 1000, touchedMs: NOW + 1000, note: null, ...more }];
  const dose = (drugKey: string, drug: string | null): Partial<SummaryEntry> => ({ dose: { drugKey, drug, adherence: 'given' } });
  const meal = (treat: boolean): Partial<SummaryEntry> => ({ type: 'meal', meal: { foods: [], treat, rating: 'all', freeFed: false } });
  it.each<[string, RegExp, Partial<SummaryEntry>, boolean]>([
    ['a dose of it', /first logged on Dec 12/, dose('motozol', 'Motozol'), false],
    ['a dose under another name on record, which may be this medicine (CUL-3629)', /first logged on Dec 12/, dose('other', 'Other'), false],
    ['a dose whose medicine this phone has not got', /first logged on Dec 12/, dose('dose:x', null), false],
    ['a meal, beside a dose’s day', /first logged on Dec 12/, meal(false), true],
    ['a meal', /meals.* the last on/, meal(false), false],
    ['a treat', /meals.* the last on/, meal(true), true],
    ['a dose, beside a meal’s day', /meals.* the last on/, dose('motozol', 'Motozol'), true],
  ])('%s: %#', (_name, line, more, stands) => {
    const pet = p();
    const a = only(everyFact(sheetOf(pet)!), line);
    expect(a.summary.map(textOf).join()).toContain('the last on Dec 20');
    expect(draw(a, phone(pet), { nowMs: later, eatingWarned: true })).not.toBeNull();
    expect(draw(a, add(pet, more), { nowMs: later, eatingWarned: true }) !== null).toBe(stands);
  });
  it.each<[string, Partial<SummaryEntry>, boolean]>([
    ['the same medicine under another name', { dose: { drugKey: 'generic', drug: 'Generic', adherence: 'given', items: ['i1'] } }, false],
    ['a medicine nobody had logged before', dose('new', 'New'), false],
    ['one with no name, logged since and dated before the answer', { ...dose('dose:x', null), ms: NOW - 3_600_000, touchedMs: NOW + 1000 }, false],
    ['one with no name, on record before the answer', { ...dose('dose:x', null), ms: NOW - 3_600_000, touchedMs: NOW - 3_600_000 }, false],
    ['one under another name, on that very day', { ...dose('other', 'Other'), ms: NOW - 86_400_000 }, true],
    ['one dated ahead of now', { ...dose('motozol', 'Motozol'), ms: later + 1000, touchedMs: later + 1000 }, true],
  ])('%s', (_name, more, stands) => {
    const pet = p();
    pet.entries.forEach((e) => { if (e.dose?.drug === 'Motozol') e.dose.items = ['i1']; });
    const a = only(everyFact(sheetOf(pet)!), /first logged on Dec 12/);
    // The day alone, with no count beside it to take the words down first.
    const day: Answer = { ...a, summary: a.summary.map((l) => l.filter((s) => s.last)).filter((l) => l.length > 0) };
    expect(day.summary).toHaveLength(1);
    expect(draw(day, add(pet, more), { nowMs: later, eatingWarned: true }) !== null).toBe(stands);
  });
  it('said of the doses counted beside it, it stands whatever the other name has, and goes with one of its own', () => {
    const pet = new Pet().meals(40, 0, undefined, { rating: 'all' }).signs('vomit', [20, 9]).dose(9).dose(5).dose(3, 'Generic');
    pet.entries.forEach((e) => { if (e.dose) e.dose.items = ['i1']; });
    const a = decodeAnswer(JSON.parse(JSON.stringify({ ...only(everyFact(sheetOf(pet)!), /first logged on Dec 12.*the last/), version: ANSWER_VERSION })))!;
    expect(textOf(a.summary[0])).toContain('2 doses logged since then, the last of those on Dec 16');
    const with_ = (key: string, drug: string) => draw(a, add(pet, { dose: { drugKey: key, drug, adherence: 'given', items: ['i1'] } }), { nowMs: later, eatingWarned: true });
    expect(draw(a, phone(pet), { eatingWarned: true })).not.toBeNull();
    expect(with_('generic', 'Generic')).not.toBeNull();
    expect(with_('motozol', 'Motozol')).toBeNull();
    // One that shares nothing with it may be it (CUL-3629).
    expect(draw(a, add(pet, dose('other', 'Other')), { nowMs: later, eatingWarned: true })).toBeNull();
  });
  it('a plain last day goes with a later dose under a name already on record', () => {
    const pet = p();
    pet.entries.forEach((e) => { if (e.dose) e.dose.items = ['i1']; });
    const a = only(everyFact(sheetOf(pet)!), /first logged on Dec 12.*the last on Dec 20/);
    expect(draw(a, phone(pet), { nowMs: later, eatingWarned: true })).not.toBeNull();
    expect(draw(a, add(pet, { dose: { drugKey: 'other', drug: 'Other', adherence: 'given', items: ['i1'] } }), { nowMs: later, eatingWarned: true })).toBeNull();
  });
  it('goes when that last one is deleted', () => {
    const pet = p();
    const a = only(everyFact(sheetOf(pet)!), /first logged on Dec 12/);
    const day: Answer = { ...a, summary: a.summary.map((l) => l.filter((s) => s.last)).filter((l) => l.length > 0) };
    expect(draw(day, phone(pet), { eatingWarned: true })).not.toBeNull();
    expect(draw(day, phone(pet).filter((e) => !(e.dose?.drug === 'Motozol' && e.ms > at(2))), { eatingWarned: true })).toBeNull();
  });
  it('one later the same day leaves the day true', () => {
    const pet = p();
    const a = only(everyFact(sheetOf(pet)!), /first logged on Dec 12/);
    expect(draw(a, add(pet, { ...dose('motozol', 'Motozol'), ms: NOW + 1000 }), { nowMs: NOW + 2000, eatingWarned: true })).toBeNull();
    const same = a.summary.map((l) => l.map((s) => (s.last ? { ...s, last: { ...s.last, day: TODAY } } : s)));
    expect(draw({ ...a, summary: same }, add(pet, { ...dose('motozol', 'Motozol'), ms: NOW + 1000 }), { nowMs: NOW + 2000, eatingWarned: true })).not.toBeNull();
  });
});

describe('the decoder', () => {
  const good = () => {
    const s = sheetOf(new Pet().meals(40, 0).signs('vomit', [20, 19, 18, 9]))!;
    const r = checkDraft(s, { summary: ['{pet} had {vomit_recent}.'], more: ['The record shows {meals}.'], notes: [{ fact: 'vomit_peak', text: 'The record shows {vomit_peak}.' }], chapters: [] });
    if (!r.ok) throw new Error(r.reasons.join());
    return JSON.parse(JSON.stringify(r.answer));
  };
  it('reads what the server’s checker writes, under the server’s version', () => {
    expect(ANSWER_VERSION).toBe(SERVER_VERSION);
    const a = decodeAnswer(good());
    expect(a?.summary).toHaveLength(1);
    expect(a?.notes[0].week).toBe('2026-11-29');
  });
  it.each<[string, (a: any) => void]>([
    ['another version', (a) => { a.version = 'record-2'; }],
    ['no summary', (a) => { a.summary = []; }],
    ['a summary that is not lines', (a) => { a.summary = 'She had 3 vomits.'; }],
    ['a number with nothing behind it', (a) => { delete a.summary[0].find((x: any) => x.src).src; }],
    ['a kind this build does not know', (a) => { a.summary[0].find((x: any) => x.src).src.what = 'looks'; }],
    ['a later count with nothing behind it', (a) => { a.summary[0].push({ t: '2 notes', later: { n: 2 } }); }],
    ['a later count with no number', (a) => { a.summary[0].push({ t: '2 notes', later: { src: { what: 'notes', of: 'symptom', except: [], from: '2026-12-01', to: '2026-12-21' } } }); }],
    ['a kind of note this build does not know', (a) => { a.summary[0].push({ t: '2 notes', later: { n: 2, src: { what: 'notes', of: 'looks', except: [], from: '2026-12-01', to: '2026-12-21' } } }); }],
    ['a last day said of nobody knows what', (a) => { a.summary[0].push({ t: ', the last on Dec 3', last: { src: { what: 'meals', kind: 'meal', from: '2026-12-01', to: '2026-12-21' }, day: '2026-12-03', own: 'x' } }); }],
    ['a last day of nothing', (a) => { a.summary[0].push({ t: ', the last on Dec 3', last: { day: '2026-12-03' } }); }],
    ['a span that is not days', (a) => { a.summary[0].find((x: any) => x.src).src.from = 'May'; }],
    ['one bad line in the second part', (a) => { a.more.push([{ t: 4 }]); }],
    ['a note with no caveat field', (a) => { delete a.notes[0].caveat; }],
  ])('%s is no answer, never part of one', (_name, spoil) => {
    const a = good();
    spoil(a);
    expect(decodeAnswer(a)).toBeNull();
  });
});

describe('the calls', () => {
  beforeEach(() => { mockInvoke.mockReset(); mockZone = 'America/New_York'; });
  it('send a pet, a zone and that nothing is unsent, and never a fact', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: false, reason: 'no_summary' }, error: null });
    expect(await readSummary('p1')).toEqual({ kind: 'none', reason: 'no_summary' });
    expect(mockInvoke).toHaveBeenCalledWith('summarize-record', { body: { action: 'read', pet_id: 'p1', timezone: 'America/New_York', unsent_rows: false } });
  });
  it('no connection keeps what was read; anything the server said does not', async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: 'FunctionsFetchError' } });
    expect(await readSummary('p1')).toEqual({ kind: 'unreached' });
    mockInvoke.mockRejectedValue(new Error('boom'));
    expect(await readSummary('p1')).toEqual({ kind: 'unreached' });
    mockInvoke.mockResolvedValue({ data: null, error: { name: 'FunctionsHttpError' } });
    expect(await readSummary('p1')).toEqual({ kind: 'none', reason: 'failed' });
    mockInvoke.mockResolvedValue({ data: { ok: true, answer: {}, as_of: '2026-12-21T00:00:00Z', timezone: TZ, signal_at: '2026-12-21T00:00:00Z' }, error: null });
    expect(await readSummary('p1')).toEqual({ kind: 'none', reason: 'malformed' });
  });
  it('with no zone nothing is asked', async () => {
    mockZone = null;
    expect([await readSummary('p1'), await writeSummary('p1')]).toEqual([{ kind: 'none', reason: 'no_timezone' }, false]);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

it('there is enough to write about at ten entries over two weeks', () => {
  expect(enoughToWrite(phone(new Pet().meals(13, 0)), NOW, TZ)).toBe(true);
  expect(enoughToWrite(phone(new Pet().meals(12, 0)), NOW, TZ)).toBe(false);
  expect(enoughToWrite(phone(new Pet().meals(13, 10)), NOW, TZ)).toBe(false);
});

describe('names and notes', () => {
  const drawn: Drawn = {
    asOfDay: '2026-12-19', unsaidMealMs: null, context: { exams: [], trials: [] }, summary: [], more: [],
    chapters: [{ from: '2026-05-14', to: '2026-07-25', name: 'On the diet trial', caveat: 'It doesn’t show the trial was the cause.' }, { from: '2026-10-21', to: '2026-12-19', name: 'The diet trial', caveat: null }],
    notes: [
      { week: '2026-10-18', title: 'The most in any week', body: [{ t: '6 vomits' }], caveat: null, signs: ['vomit'] },
      { week: '2026-07-26', title: 'The trial starts', body: [{ t: 'the diet trial' }], caveat: null, signs: [] },
    ],
  };
  const chapters = [
    { range: { fromDay: '2026-05-14', toDay: '2026-07-25' }, name: 'Before the trial' },
    { range: { fromDay: '2026-07-26', toDay: '2026-10-20' }, name: 'The rabbit trial' },
    { range: { fromDay: '2026-10-21', toDay: TODAY }, name: 'Since the last visit' },
  ];
  it('a name goes to the chapter with both its dates, and always says who named it and what it doesn’t show', () => {
    const named = namedChapters(chapters, drawn);
    expect(named.map((c) => c.name)).toEqual(['On the diet trial', 'The rabbit trial', 'The diet trial']);
    expect(named.map((c) => c.aside)).toEqual(['Named by AI. It doesn’t show the trial was the cause.', undefined, 'Named by AI.']);
    const moved = [{ ...chapters[0], range: { fromDay: '2026-05-14', toDay: '2026-07-24' } }, ...chapters.slice(1)];
    expect(namedChapters(moved, drawn)[0].name).toBe('Before the trial');
    expect(namedChapters(chapters, null)).toBe(chapters);
  });
  const view = (kind: string, types: string[] = []) => ({ key: kind, kind, types, label: kind, hasEntry: true }) as unknown as RecordView;
  it('a note is under All, and under the symptom it counts, and nowhere else', () => {
    const weeks = (v: RecordView) => notesOn(v, drawn).map((n) => n.week);
    expect(weeks(view('all'))).toEqual(['2026-10-18', '2026-07-26']);
    expect(weeks(view('symptom', ['vomit']))).toEqual(['2026-10-18']);
    for (const v of [view('symptom', ['itch']), view('noticed'), view('weight'), view('eating'), view('medicine'), view('found')]) expect(weeks(v)).toEqual([]);
  });
});

it('a line is cut between words, a tapped run stays whole, and the comma after it stays with it', () => {
  const opens = { ids: ['a'], label: 'x' };
  const line = [{ t: 'Nyx had ' }, { t: '6 vomits', opens }, { t: ', and ' }, { t: '16', opens }, { t: ' before.' }];
  expect(cellsOf(line).map((c) => c.pieces.map((p) => p.t).join('|'))).toEqual(['Nyx', 'had', '6 vomits|,', 'and', '16', 'before.']);
  expect(textOf(line)).toBe('Nyx had 6 vomits, and 16 before.');
});

it('knows every line on cause the server can write', () => {
  const source = fs.readFileSync(path.join(__dirname, '../supabase/functions/summarize-record/check.ts'), 'utf8');
  const lines = [.../CAUSE_LINE: [^{]*\{([^}]*)\}/.exec(source)![1].matchAll(/: '([^']+)'/g)].map((m) => m[1]);
  expect(lines).toHaveLength(4);
  for (const t of lines) expect(isCauseLine([{ t }])).toBe(true);
  expect(isCauseLine([{ t: 'Nyx had 6 vomits.' }])).toBe(false);
});
