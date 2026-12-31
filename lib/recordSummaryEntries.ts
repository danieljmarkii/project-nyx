// Which entries stand behind a number in Record's written summary (CUL-3339, lifted from
// `summarize-record/facts.ts`; docs/nyx-record-requirements.md §6.3, §9 criterion 20). Pure.
//
// ONE RULE, RUN TWICE. The server counts with it when it writes a number, and the phone counts
// with it again before it draws one and when that number is tapped. Two copies could drift, and
// then a tap would open 27 entries under "28 vomits".
//
// Inside the Edge Functions' import closure (C-26): nothing here is owner-facing copy, and
// nothing that only the phone needs belongs here.

import { trialEffectiveEndDayIndex } from './dietTrial.ts';
import { dayKeyFromIndex, localDayIndex, localDayIndexOf } from './utils.ts';
import { latestVisitBefore } from './visitWindow.ts';

export interface Entry {
  id: string;
  type: string;
  /** When it happened. */
  ms: number;
  note: string | null;
  /** Every food in it: one, or each food of a mixed bowl. */
  meal?: { foods: readonly { key: string; name: string | null }[]; treat: boolean; rating: string | null; freeFed: boolean };
  dose?: { drugKey: string; drug: string | null; adherence: string | null };
  kg?: number;
  /** Marked or typed on what a photo showed. The server's alone: this phone keeps no copy of those. */
  marked?: { blood: boolean; colour: boolean; foreign: boolean };
}

export interface Span { from: string; to: string }
export type Src =
  | ({ what: 'sign'; type: string } & Span)
  | ({ what: 'meals'; kind: 'meal' | 'treat' | 'refused' | 'unfinished' | 'unrated' | 'treat_left' | 'bowl_left' } & Span)
  | ({ what: 'food'; food: string; kind: 'logged' | 'refused' | 'unfinished' } & Span)
  | ({ what: 'doses'; drug: string; kind: 'logged' | 'short' | 'unmarked' } & Span)
  | ({ what: 'notes'; of: NoteOf; /** The entries whose note the words quote. */ except: readonly string[] } & Span)
  | { what: 'entry'; id: string };

/** What a note is on: a symptom, or an entry that is not one (a meal, a dose, a weigh-in, a formed stool). */
export type NoteOf = 'symptom' | 'ordinary';
/** A printed "the last on", and what it is the last of: a meal, or one medicine's dose. */
export interface Last { src: Src; day: string }

/** What a record needs before there is a summary to write, or to offer. */
export const MIN_DAYS = 14;
export const MIN_ENTRIES = 10;

/** An answer this old goes, whatever the record did. With nothing logged since, "entries on all 29
 *  days" goes on reading as today's, and the days with nothing are what an owner should see. */
export const MAX_AGE_MS = 3 * 86_400_000;

const FINISHED = new Set(['most', 'all']);
const RATED = new Set(['refused', 'picked', 'some', 'most', 'all']);

/** Meals whose rating says how much was eaten: not a treat, not a bowl left out all day. */
const counted = (e: Entry): boolean => !!e.meal && !e.meal.treat && !e.meal.freeFed;

export function isUneaten(e: Entry): boolean {
  return counted(e) && e.meal!.rating !== null && RATED.has(e.meal!.rating) && !FINISHED.has(e.meal!.rating);
}

/** The owner marked it refused, picked at or part eaten, whatever it was. A treat or a bowl left
 *  out all day is in no rate, and is still something they saw (adversarial pass 3, B5). */
const isLeft = (e: Entry): boolean => {
  const rating = e.meal?.rating ?? null;
  return rating !== null && RATED.has(rating) && !FINISHED.has(rating);
};

/** Refused, missed or given in part. One nobody confirmed is not known to be any of them, and is said as
 *  itself: the app leaves a dose unconfirmed when the food it was in was not finished. */
export const isShort = (e: Entry): boolean => !!e.dose && e.dose.adherence !== null && e.dose.adherence !== 'given';

/** What an owner's note can say of blood, or of what looks like it (CUL-3585). */
export type BloodSign = 'blood' | 'red' | 'black' | 'grounds';
// Errs toward saying it: a note this misses is one nobody hears of. A test for it counts, whatever it found.
const BLOOD_WORDS: readonly (readonly [BloodSign, RegExp])[] = [
  ['blood', /bl+(?:o+|ou|u)d(?!geon)|\bha?emoc|\boccult\b|\bguaiac|\bfobt\b|bleed|\b(?:nose)?bled\b|\bha?emor|\bha?emat|\bha?emopt|epistaxis|\bmela?ena\b|(?<!\b(?:milk|cream|fur|hair) )\bclot(?:s|ted)?\b(?! (?:of )?(?:cream|milk|fur|hair|litter))|\u{1FA78}/iu],
  ['red', /\b(?:red(?:d?ish|ness|dened)?|pink(?:ish)?|maroon|burgundy|crimson|scarlet|rust(?:y|[\s-]colou?red)?|raspberry|wine[\s-]colou?red)\b/i],
  ['black', /\b(?:black(?:ish|ened)?|tar(?:ry|[\s-]?like)?)\b/i],
  ['grounds', /\bcoff?ee?[\s-]*(?:grounds?|colou?red)\b|\bground\s+coff?ee?\b/i],
];
/** Where a color is as likely a bowl, a pill or an ear. */
const COLOUR_CAN_BE_ELSEWHERE: ReadonlySet<string> = new Set(['meal', 'medication', 'weight_check', 'itch', 'lethargy']);
const COLOUR = '(?:red|reddish|pink|pinkish|black|blackish)';
/** A note that is only a color and a thing that has one: "Red, itchy ears", "Ears are red", "Black bowl". The
 *  WHOLE note, because every rule that read a part of one hid something ("Stool was black, swollen belly",
 *  "Red bumps in stool"): one word more, and the color is said. */
const ONLY_A_COLOURED_THING: readonly RegExp[] = [
  new RegExp(`^(?:(?:her|his|their|the|a|both|left|right) )*${COLOUR}(?:,? (?:and )?(?:itchy|sore|dry|swollen|irritated|inflamed|hot))* (?:ears?|paws?|skin|bell(?:y|ies)|tumm(?:y|ies)|eyes?|legs?|bumps?|rash|coat|fur|bowls?|dish|plate|couch|sofa|carpet|rug|blanket|towel|toys?|collar|leash|harness|crate|car|pills?|capsules?|tablets?|bottles?|labels?)\\.?$`, 'i'),
  new RegExp(`^(?:(?:her|his|their|the|both|left|right|front|back|inner|inside) )*(?:ears?|paws?|skin|bell(?:y|ies)|tumm(?:y|ies)|eyes?)(?: (?:is|are|was|were|looks?|looked|a|bit|little|very|really|still|quite|itchy|sore|swollen|hot))* ${COLOUR}\\.?$`, 'i'),
];

/** A note that is wholly "No blood this time", beside no more than what else it looked like (CUL-3600). The WHOLE
 *  note and one line of it, as with a color: "No blood at first, now there is" and "No blood in vomit, some in
 *  stool" hold a word more, and are said. A second place is one of those words. */
const ONLY_NO_BLOOD = /^(?:(?:and|bile|clear|foam|foamy|formed|froth|frothy|liquid|loose|mucus|runny|slimy|soft|white|yellow)(?:, ?|\. ?| ))*(?:no|without)(?: (?:visible|obvious|any|signs? of))* (?:blood|bleeding)(?: seen| visible)?(?: in (?:it|(?:the |her |his |their )?(?:vomit|stool|poop)))?(?: (?:this time|this morning|today|tonight|at all))?(?:(?:, ?|\. ?| )(?:and|bile|clear|foam|foamy|formed|froth|frothy|liquid|loose|mucus|runny|slimy|soft|white|yellow))*\.?$/i;
/** A reading off a meter, where the note opens with it. Anywhere else "blood, glucose 250" is two things. */
const BLOOD_SUGAR = /^blood[ -](?:glucose|sugar)\b/i;

/** A note that is only the clinic's: "Bloodwork booked", "Blood pressure 140" (CUL-3641). The WHOLE note and one
 *  line of it: "Blood test strip positive on stool" holds a word more, and is said. So is a result, whatever it is. */
const ONLY_THE_CLINICS = /^(?:(?:the|a|an|her|his|their|for|at|and|vet|clinic|booked|scheduled|due|done|taken|today|tomorrow|meds?|medication|medicine|pills?|tablets?|given|blood[ -]?(?:work|tests?|panels?|draws?)|blood[ -]?pressure(?::? \d{2,3}(?:\/\d{2,3})?)?)(?:, ?|\. ?| |$))+$/i;

/** Read off the raw note, whatever kind of entry holds it. */
export function bloodIn(e: Pick<Entry, 'type' | 'note'>): BloodSign[] {
  const note = (e.note ?? '').normalize('NFKC').trim().replace(/[ \t]+/g, ' ');
  return ONLY_NO_BLOOD.test(note) || ONLY_THE_CLINICS.test(note) ? [] : bloodNamed({ type: e.type, note: note.replace(BLOOD_SUGAR, '') });
}

/** Every blood word in it, "no blood" included: what is typed on a photo is let go by the field beside it alone. */
export function bloodNamed(e: Pick<Entry, 'type' | 'note'>): BloodSign[] {
  const note = (e.note ?? '').normalize('NFKC');
  // As typed ("bLOOD"), and with words run together pulled apart ("RedStreaks", "red_streaks").
  const read = [note, note.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').replace(/_/g, ' ')];
  const letGo = COLOUR_CAN_BE_ELSEWHERE.has(e.type) && ONLY_A_COLOURED_THING.some((re) => re.test(note.trim()));
  const said = BLOOD_WORDS.filter(([sign, re]) => !(letGo && (sign === 'red' || sign === 'black')) && read.some((t) => re.test(t))).map(([sign]) => sign);
  // "Bright red blood" is one thing, not two.
  return said.includes('blood') ? said.filter((sign) => sign !== 'red') : said;
}

/** The kinds of entry that can be ordinary. Any other is a sign, a weigh-in, one under Other, or a kind
 *  this build does not know. */
const CAN_BE_ORDINARY = new Set(['meal', 'medication', 'stool_normal']);

/** What this entry's note is on, or null with none to count (CUL-3600). What it says is never asked: a list of
 *  the words that matter always misses one. An entry under Other is counted as itself. */
export function noteOf(e: Pick<Entry, 'type' | 'note'>): NoteOf | null {
  if ((e.note ?? '').trim() === '' || e.type === 'other') return null;
  return CAN_BE_ORDINARY.has(e.type) || e.type === 'weight_check' ? 'ordinary' : 'symptom';
}

/** An entry an answer written before it would hide. Only a meal, a dose or a formed stool with nothing
 *  wrong on it, and no dose in doubt, leaves the words standing, so a kind added later takes them down until somebody says
 *  otherwise (CUL-3585). */
export function takesDown(e: Entry): boolean {
  return !CAN_BE_ORDINARY.has(e.type) || isLeft(e) || (!!e.dose && e.dose.adherence !== 'given') || bloodIn(e).length > 0 || !!e.marked;
}

/** A meal, whatever was eaten of it. Treats alone are not one. */
export const isMeal = (e: Entry): boolean => !!e.meal && !e.meal.treat;

/** A whole day with no meal in it. One is enough: a cat's limit is 48 hours, and with a visit in
 *  between, no other phrase on the server's sheet names a meal. */
const FED_GAP_DAYS = 2;
/** Or this long, whatever the calendar says: a meal just after midnight has only one day behind it
 *  at 47 hours, and an hour more on the night the clocks go back (CUL-3475). */
const FED_GAP_MS = 47 * 3_600_000;

/** Must a summary say when the last meal was? Time alone brings it on, so the phone asks this too,
 *  as its clock moves: an answer written before then never says it (CUL-3489). */
export function lastMealOwed(lastMealMs: number, nowMs: number, tz: string): boolean {
  return nowMs - lastMealMs >= FED_GAP_MS || localDayIndex(nowMs, tz) - localDayIndex(lastMealMs, tz) >= FED_GAP_DAYS;
}

/** What a summary speaks from beside the entries. */
export interface Trial { startedAt: string; endedAt: string | null; targetDurationDays: number | null }
export interface RecordContext {
  /** Exam days ('YYYY-MM-DD'): in the clinic only (`lib/visitWindow.ts`). */
  exams: readonly string[];
  trials: readonly Trial[];
}

export interface TrialDays { first: number; last: number | null; closed: boolean }

/** The trials begun by `todayIx`, in days, oldest first. */
export function trialDays(trials: readonly Trial[], todayIx: number): TrialDays[] {
  const out: TrialDays[] = [];
  for (const t of trials) {
    const first = localDayIndexOf(t.startedAt);
    if (first === null || first > todayIx) continue;
    // An end after `today` had not happened yet when these facts were true.
    const ended = t.endedAt ? localDayIndexOf(t.endedAt) : null;
    const closed = ended !== null && ended <= todayIx;
    const last = closed ? ended : trialEffectiveEndDayIndex(t);
    if (last !== null && last < first) continue;
    out.push({ first, last, closed });
  }
  return out.sort((a, b) => a.first - b.first);
}

/** Is there a visit on this very day? The last one is then not the last (CUL-3585). */
export const visitedOn = (exams: readonly string[], dayIx: number): boolean => exams.some((d) => localDayIndexOf(d) === dayIx);

/** The visit and trials an answer speaks from. "Since the last visit" is false after the next one.
 *  A new day alone can move it, so the phone asks this too, as its clock moves (CUL-3504). */
export function contextOf(c: RecordContext, ms: number, tz: string): string {
  const todayIx = localDayIndex(ms, tz);
  return JSON.stringify([latestVisitBefore(c.exams, dayKeyFromIndex(todayIx)), visitedOn(c.exams, todayIx), trialDays(c.trials, todayIx).map((t) => [t.first, t.closed ? t.last : null, t.last !== null && t.last < todayIx])]);
}

/** The phone raises an eating warning to "call today" by the clock alone, with no new finding
 *  (`lib/signalCopy.ts`): so the day having passed is part of the warning's state, on the server
 *  that judges an answer beside it and on the phone that draws one. */
export function agedOut(f: Readonly<Record<string, unknown>>, nowMs: number): string {
  if (f.type !== 'intake_decline') return '';
  return ['lastGoodMealIso', 'lastFullMealIso'].map((k) => {
    const v = f[k];
    const ms = typeof v === 'string' ? Date.parse(v) : NaN;
    return `${k}:${Number.isNaN(ms) ? 'none' : nowMs - ms >= 86_400_000 ? 'over a day' : 'within a day'}`;
  }).join(';');
}

/** One medicine is one key, however a dose reached it: its course and its library item differ. */
export function drugKeyOf(drug: string | null, fallback: string): string {
  return drug ? drug.trim().toLowerCase() : `dose:${fallback}`;
}

// A day key costs an Intl format, and every selector asks for every entry's: read once per entry.
const DAYS = new WeakMap<Entry, { tz: string; ms: number; ix: number; key: string }>();
export function dayIn(e: Entry, tz: string): { ix: number; key: string } {
  const had = DAYS.get(e);
  if (had && had.tz === tz && had.ms === e.ms) return had;
  const ix = localDayIndex(e.ms, tz);
  const d = { tz, ms: e.ms, ix, key: dayKeyFromIndex(ix) };
  DAYS.set(e, d);
  return d;
}

export function matching<T extends Entry>(src: Src, entries: readonly T[], tz: string): T[] {
  if (src.what === 'entry') return entries.filter((e) => e.id === src.id);
  return entries.filter((e) => {
    const day = dayIn(e, tz).key;
    if (day < src.from || day > src.to) return false;
    switch (src.what) {
      case 'sign': return e.type === src.type;
      case 'notes': return noteOf(e) === src.of && !src.except.includes(e.id);
      case 'food':
        if (!e.meal?.foods.some((f) => f.key === src.food)) return false;
        return src.kind === 'logged' ? true : isLeft(e) && (src.kind === 'refused') === (e.meal.rating === 'refused');
      case 'doses':
        if (e.dose?.drugKey !== src.drug) return false;
        return src.kind === 'logged' ? true : src.kind === 'unmarked' ? e.dose.adherence === null : isShort(e);
      case 'meals':
        if (!e.meal) return false;
        if (src.kind === 'treat') return e.meal.treat;
        if (src.kind === 'meal') return !e.meal.treat;
        if (src.kind === 'refused') return counted(e) && e.meal.rating === 'refused';
        if (src.kind === 'unfinished') return isUneaten(e) && e.meal.rating !== 'refused';
        if (src.kind === 'treat_left') return e.meal.treat && isLeft(e);
        if (src.kind === 'bowl_left') return !e.meal.treat && e.meal.freeFed && isLeft(e);
        return !e.meal.treat && (e.meal.rating === null || !RATED.has(e.meal.rating));
    }
  });
}

/** The last day that may be printed of what a selector counts, or null (CUL-3604, CUL-3629). The server prints
 *  by this, and a printed day stands only while this still gives it.
 *
 *  A wrong last dose can bring a second one, and one medicine can be logged under two names. Nothing on record can
 *  show that two names are two medicines, and they are never guessed to be one. So a later dose under any other
 *  name, or none, leaves no day to print: not even as "the last of those", which is read as the last dose.
 *
 *  Asked of doses not given, it is a day with none given on it either, under any name: "refused on Nov 18, and none
 *  on a later day" would hide the one that went in that evening (CUL-3641). */
export function lastSaid(src: Src, entries: readonly Entry[], tz: string): string | null {
  if (src.what === 'entry') return null;
  const top = (es: readonly Entry[]) => es.reduce<string | null>((m, e) => { const d = dayIn(e, tz).key; return m === null || d > m ? d : m; }, null);
  const day = top(matching({ ...src, to: '9999-12-31' }, entries, tz));
  if (src.what !== 'doses') return day;
  if (top(entries.filter((e) => e.dose)) !== day) return null;
  return src.kind !== 'logged' && entries.some((e) => e.dose?.adherence === 'given' && dayIn(e, tz).key === day) ? null : day;
}

/** Is a printed "the last on" still the last? */
export const lastStands = (last: Last, entries: readonly Entry[], at: { nowMs: number; tz: string }): boolean =>
  lastSaid(last.src, entries.filter((e) => e.ms <= at.nowMs), at.tz) === last.day;
