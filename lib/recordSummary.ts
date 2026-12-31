// Record's written summary on the phone (CUL-3339; docs/nyx-record-requirements.md §6.3, §9
// criteria 15, 20 and 21): the one client of `summarize-record`, the one decoder of its answer,
// and the check an answer passes before any word of it is drawn.
//
// THE PHONE COUNTS AGAIN. The server's facts are true of its copy of the record at one moment.
// The phone's copy is the one the owner is looking at, so every number is counted here too, by
// the same rule (`lib/recordSummaryEntries.ts`), and the ids it finds ARE what a tap opens. One
// number that differs takes the whole answer down: the page is then the plain one, with no word
// said about it (§6.1 rule 8).
//
// `record_summaries` IS NEVER READ FROM HERE. Only the function's `read` makes the checks that
// hide an answer whose words are no longer true.
//
// Anything not recognised is no answer. Nothing here throws at a caller but a failed local read.

import { dayKeyFromIndex, localDayIndex, resolveIanaZone } from './utils';
import { filterNoun, type HistoryTypeKey } from './historyDays';
import { getDeviceTimezone } from './profile';
import type { RecordChapter } from './recordChapters';
import { spanDatesText } from './recordCounts';
import { recordDay } from './recordDates';
import { contextOf, isMeal, type Last, lastMealOwed, lastStands, matching, MAX_AGE_MS, MIN_DAYS, MIN_ENTRIES, takesDown, type RecordContext, type Src } from './recordSummaryEntries';
import type { SummaryEntry } from './recordSummaryReads';
import type { RecordView } from './recordViews';
import { supabase } from './supabase';
import { kgToLbs } from './weightUnits';

export const ANSWER_VERSION = 'record-1';

// ── The answer ───────────────────────────────────────────────────────────────────

export interface Seg {
  t: string;
  n?: number;
  src?: Src;
  last?: Last;
}
export interface AiChapter {
  from: string;
  to: string;
  name: string;
  caveat: string | null;
}
export interface AiNote {
  /** The Sunday of its week. */
  week: string;
  title: string;
  body: Seg[];
  caveat: string | null;
}
export interface Answer {
  summary: Seg[][];
  more: Seg[][];
  chapters: AiChapter[];
  notes: AiNote[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v);
const isCaveat = (v: unknown): v is string | null => v === null || isText(v);

const KINDS: Record<'meals' | 'food' | 'doses', readonly string[]> = {
  meals: ['meal', 'treat', 'refused', 'unfinished', 'unrated', 'treat_left', 'bowl_left'],
  food: ['logged', 'refused', 'unfinished'],
  doses: ['logged', 'short', 'unmarked'],
};

function srcOf(v: unknown): Src | null {
  if (!isObject(v)) return null;
  if (v.what === 'entry') return isText(v.id) ? { what: 'entry', id: v.id } : null;
  if (!isDay(v.from) || !isDay(v.to)) return null;
  const span = { from: v.from, to: v.to };
  if (v.what === 'sign') return isText(v.type) ? { what: 'sign', type: v.type, ...span } : null;
  if (v.what === 'notes') {
    const except = listOf(v.except, (x) => (isText(x) ? x : null));
    return except !== null && (v.of === 'symptom' || v.of === 'ordinary') ? { what: 'notes', of: v.of, except, ...span } : null;
  }
  if (v.what !== 'meals' && v.what !== 'food' && v.what !== 'doses') return null;
  if (typeof v.kind !== 'string' || !KINDS[v.what].includes(v.kind)) return null;
  if (v.what === 'food' && !isText(v.food)) return null;
  if (v.what === 'doses' && !isText(v.drug)) return null;
  const subject = v.what === 'food' ? { food: v.food } : v.what === 'doses' ? { drug: v.drug } : {};
  // Every field was just tested against the union's own arms.
  return { what: v.what, kind: v.kind, ...subject, ...span } as Src;
}

/** One list, or null when any member is not what it should be: never a part of an answer. */
function listOf<T>(v: unknown, one: (x: unknown) => T | null): T[] | null {
  if (!Array.isArray(v)) return null;
  const out: T[] = [];
  for (const x of v) {
    const got = one(x);
    if (got === null) return null;
    out.push(got);
  }
  return out;
}

function segOf(v: unknown): Seg | null {
  if (!isObject(v) || !isText(v.t)) return null;
  // A count whose selector older builds don't know comes in its own field (`check.ts` Seg).
  if (v.later !== undefined) return isObject(v.later) && v.later.n !== undefined && v.src === undefined && v.n === undefined ? segOf({ t: v.t, n: v.later.n, src: v.later.src }) : null;
  if (v.last !== undefined) {
    const of = isObject(v.last) ? srcOf(v.last.src) : null;
    return of !== null && isObject(v.last) && isDay(v.last.day) && v.src === undefined && v.n === undefined ? { t: v.t, last: { src: of, day: v.last.day } } : null;
  }
  if (v.src === undefined) return v.n === undefined ? { t: v.t } : null;
  const src = srcOf(v.src);
  if (src === null || (v.n !== undefined && !Number.isInteger(v.n))) return null;
  return { t: v.t, src, ...(v.n !== undefined ? { n: v.n as number } : {}) };
}
const lineOf = (v: unknown): Seg[] | null => {
  const segs = listOf(v, segOf);
  return segs !== null && segs.length > 0 ? segs : null;
};

export function decodeAnswer(v: unknown): Answer | null {
  if (!isObject(v) || v.version !== ANSWER_VERSION) return null;
  const summary = listOf(v.summary, lineOf);
  const more = listOf(v.more, lineOf);
  const chapters = listOf(v.chapters, (c): AiChapter | null =>
    isObject(c) && isDay(c.from) && isDay(c.to) && isText(c.name) && isCaveat(c.caveat) ? { from: c.from, to: c.to, name: c.name, caveat: c.caveat } : null);
  const notes = listOf(v.notes, (n): AiNote | null => {
    const body = isObject(n) ? lineOf(n.body) : null;
    return isObject(n) && body !== null && isDay(n.week) && isText(n.title) && isCaveat(n.caveat) ? { week: n.week, title: n.title, body, caveat: n.caveat } : null;
  });
  if (summary === null || summary.length === 0 || more === null || chapters === null || notes === null) return null;
  return { summary, more, chapters, notes };
}

// ── The calls ────────────────────────────────────────────────────────────────────

export type ReadResult =
  | { kind: 'answer'; answer: Answer; asOfMs: number; tz: string; signalAtMs: number }
  /** The server answered, and there is nothing to show. `reason` is for the caller's next step. */
  | { kind: 'none'; reason: string }
  /** No connection: whatever was last read may stay. */
  | { kind: 'unreached' };

async function call(action: 'read' | 'write', petId: string, timezone: string): Promise<{ body: Json | null; reached: boolean }> {
  try {
    // `unsent_rows` is false because a phone holding unsent entries never gets here
    // (`hooks/useRecordSummary.ts`): the record the server holds is then short.
    const { data, error } = await supabase.functions.invoke('summarize-record', { body: { action, pet_id: petId, timezone, unsent_rows: false } });
    if (error) return { body: null, reached: (error as { name?: unknown }).name !== 'FunctionsFetchError' };
    return { body: isObject(data) ? data : null, reached: true };
  } catch {
    return { body: null, reached: false };
  }
}

export async function readSummary(petId: string): Promise<ReadResult> {
  const timezone = getDeviceTimezone();
  if (timezone === null) return { kind: 'none', reason: 'no_timezone' };
  const { body, reached } = await call('read', petId, timezone);
  if (!reached) return { kind: 'unreached' };
  if (body === null || body.ok !== true) return { kind: 'none', reason: typeof body?.reason === 'string' ? body.reason : 'failed' };
  const answer = decodeAnswer(body.answer);
  const asOfMs = typeof body.as_of === 'string' ? Date.parse(body.as_of) : NaN;
  const tz = resolveIanaZone(typeof body.timezone === 'string' ? body.timezone : null);
  const signalAtMs = typeof body.signal_at === 'string' ? Date.parse(body.signal_at) : NaN;
  return answer === null || !Number.isFinite(asOfMs) || !Number.isFinite(signalAtMs) || tz === null ? { kind: 'none', reason: 'malformed' } : { kind: 'answer', answer, asOfMs, tz, signalAtMs };
}

/** Ask for a new one. When one was written, `readSummary` then has it; when not, `reason` is the
 *  server's, or null where it gave none. */
export async function writeSummary(petId: string): Promise<{ written: boolean; reason: string | null }> {
  const timezone = getDeviceTimezone();
  if (timezone === null) return { written: false, reason: null };
  const { body } = await call('write', petId, timezone);
  return { written: body?.ok === true, reason: typeof body?.reason === 'string' ? body.reason : null };
}

/** Reasons a new one would be refused for too: asking would only spend a request. */
export const NO_WRITE_AFTER: ReadonlySet<string> = new Set(['consent_needed', 'flag_off', 'not_found', 'unauthorized', 'bad_request', 'no_timezone', 'warning_unread', 'unsent']);

// ── The check ────────────────────────────────────────────────────────────────────

/** A run of text as it is drawn. `ids` on one the owner can tap: exactly what it opens. */
export interface DrawnSeg {
  t: string;
  opens?: { ids: readonly string[]; label: string };
}
export interface Drawn {
  asOfDay: string;
  summary: DrawnSeg[][];
  more: DrawnSeg[][];
  chapters: AiChapter[];
  notes: { week: string; title: string; body: DrawnSeg[]; caveat: string | null; signs: readonly string[] }[];
  /** When the last meal was, if these words don't say it and would have to once it is owed. */
  unsaidMealMs: number | null;
  /** This phone's visits and trials: a new day alone can make "since the last visit" untrue. */
  context: RecordContext;
}

/** Enough on record to write about, so enough to offer to (§7, day five). The server's floor. */
export function enoughToWrite(entries: readonly SummaryEntry[], nowMs: number, tz: string): boolean {
  const past = entries.filter((e) => e.ms <= nowMs);
  if (past.length < MIN_ENTRIES) return false;
  const first = Math.min(...past.map((e) => localDayIndex(e.ms, tz)));
  return localDayIndex(nowMs, tz) - first + 1 >= MIN_DAYS;
}

/** What the page calls the entries behind a number. */
export function sourceLabel(src: Src, found: readonly SummaryEntry[], today: string): string {
  const n = found.length;
  if (src.what === 'entry') return 'One entry';
  const when = spanDatesText({ fromDay: src.from, toDay: src.to }, today);
  const say = (one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}, ${when}`;
  switch (src.what) {
    case 'sign': {
      const filter = { kind: 'type', type: src.type as HistoryTypeKey } as const;
      return say(filterNoun(filter, 1), filterNoun(filter, 2));
    }
    case 'notes':
      return src.of === 'symptom' ? say('note on a symptom', 'notes on symptoms') : say('note on a meal, treat, dose, weigh-in or stool', 'notes on meals, treats, doses, weigh-ins or stools');
    case 'meals':
      return src.kind === 'treat' ? say('treat', 'treats')
        : src.kind === 'refused' ? say('meal refused', 'meals refused')
        : src.kind === 'unfinished' ? say('meal not finished', 'meals not finished')
        : src.kind === 'unrated' ? say('meal with no mark', 'meals with no mark')
        : src.kind === 'treat_left' ? say('treat refused or not finished', 'treats refused or not finished')
        : src.kind === 'bowl_left' ? say('meal from a bowl left out, refused or not finished', 'meals from a bowl left out, refused or not finished')
        : say('meal', 'meals');
    case 'food': {
      const food = found[0]?.meal?.foods.find((f) => f.key === src.food)?.name ?? 'this food';
      return src.kind === 'refused' ? say(`time ${food} was refused`, `times ${food} was refused`)
        : src.kind === 'unfinished' ? say(`time ${food} was not finished`, `times ${food} was not finished`)
        : say(`entry with ${food}`, `entries with ${food}`);
    }
    case 'doses': {
      const drug = found[0]?.dose?.drug?.trim() || 'medicine';
      return src.kind === 'short' ? say(`${drug} dose not given in full`, `${drug} doses not given in full`)
        : src.kind === 'unmarked' ? say(`${drug} dose unconfirmed`, `${drug} doses unconfirmed`)
        : say(`${drug} dose logged`, `${drug} doses logged`);
    }
  }
}

/** One entry named by itself: a quoted note must still hold those words, and a weight must still
 *  be that weight. */
function stillSays(seg: Seg, e: SummaryEntry): boolean {
  const quote = /^“(.+)”$/.exec(seg.t);
  if (quote) return e.note?.includes(quote[1]) ?? false;
  return e.kg !== undefined && seg.t.startsWith(`${kgToLbs(e.kg)} lb on `);
}

/** Every entry a summary would have to answer for, as it stood when the server last vouched for the
 *  answer. An edit made since is told by this, not by the time on it: the phone's clock and the
 *  server's can be minutes apart. The visit and trials it spoke from are in it too, as they stood at
 *  the answer's own moment: the clock moving them is `ranOut`'s. */
export const vouchedOf = (entries: readonly SummaryEntry[], context: RecordContext, s: { asOfMs: number; tz: string }): ReadonlySet<string> =>
  new Set([...entries.filter(takesDown).map((e) => `${e.id} ${e.touchedMs}`), `context ${contextOf(context, s.asOfMs, s.tz)}`]);
export const stillVouched = (s: { vouched: ReadonlySet<string>; asOfMs: number; tz: string }, entries: readonly SummaryEntry[], context: RecordContext): boolean =>
  [...vouchedOf(entries, context, s)].every((k) => s.vouched.has(k));

/** The line the server's `last_meal` fact opens with, wherever it stands in a sentence. */
const LAST_MEAL = 'the last meal logged on ';

/** What the answer says of the last meal: that line, or null. It is owed in the first part, so it is
 *  looked for there. Read off the answer, never worked out from the entries: one deleted or added
 *  since would have the phone believe in a line that was never written. */
function lastMealLine(answer: Answer): string | null {
  const said = answer.summary.flat().find((s) => s.src === undefined && s.t.toLowerCase().startsWith(LAST_MEAL));
  return said === undefined ? null : said.t.slice(LAST_MEAL.length);
}

const latest = (es: readonly SummaryEntry[]): number | null => (es.length > 0 ? Math.max(...es.map((e) => e.ms)) : null);

/** Has the clock alone made these words untrue? Asked at every render (`useWrittenByAi`), so it needs
 *  no read, no sync and no connection. */
export function ranOut(s: { asOfMs: number; tz: string; drawn: Pick<Drawn, 'unsaidMealMs' | 'context'> }, nowMs: number): boolean {
  const { unsaidMealMs, context } = s.drawn;
  // A clock behind the server's has not gone back to before the answer: no day has moved.
  const movedOn = () => contextOf(context, Math.max(nowMs, s.asOfMs), s.tz) !== contextOf(context, s.asOfMs, s.tz);
  return nowMs - s.asOfMs > MAX_AGE_MS || (unsaidMealMs !== null && lastMealOwed(unsaidMealMs, nowMs, s.tz)) || movedOn();
}

/** Is a live warning about eating itself? Then the server owes no last meal (`facts.ts` `domainsOf`,
 *  its `own`), so neither does this phone. Anything not plainly that one is a no. */
export const eatingWarned = (findings: readonly { finding?: unknown }[]): boolean =>
  findings.some((f) => isObject(f?.finding) && f.finding.type === 'intake_decline' && f.finding.priorityClass === 'safety');

/**
 * The answer as this phone may draw it, or null for the plain page. Counted over the entries that
 * had happened by the answer's own moment, in the zone it was counted in (`tz`), which is what its
 * numbers say: in another zone a late entry is another day's.
 */
export function drawnOf(answer: Answer, asOfMs: number, entries: readonly SummaryEntry[], at: { nowMs: number; tz: string; today: string; eatingWarned: boolean; context: RecordContext }): Drawn | null {
  // Something it would now hide: after it was written, or logged or changed since and dated earlier.
  if (entries.some((e) => e.ms <= at.nowMs && (e.ms > asOfMs || e.touchedMs > asOfMs) && takesDown(e))) return null;
  const asOfDay = dayKeyFromIndex(localDayIndex(asOfMs, at.tz));
  const meals = entries.filter((e) => isMeal(e) && e.ms <= at.nowMs);
  const lastMealMs = latest(meals);
  const said = lastMealLine(answer);
  if (said !== null) {
    // It names a day, and whether that meal was refused: drawn only while both are still the last meal's.
    const day = lastMealMs === null ? null : recordDay(dayKeyFromIndex(localDayIndex(lastMealMs, at.tz)), asOfDay);
    const refused = meals.some((e) => e.ms === lastMealMs && e.meal?.rating === 'refused');
    if (day === null || said !== `${day}${refused ? ', which was refused' : ''}`) return null;
  }
  // One that may be a treat can't put off the last meal; with no other, the first of them stands.
  const fedMs = latest(meals.filter((e) => !e.mealUnsure)) ?? (meals.length > 0 ? Math.min(...meals.map((e) => e.ms)) : null);
  const unsaidMealMs = said === null && !at.eatingWarned ? fedMs : null;
  if (ranOut({ asOfMs, tz: at.tz, drawn: { unsaidMealMs, context: at.context } }, at.nowMs)) return null;
  const then = entries.filter((e) => e.ms <= asOfMs);
  let holds = true;
  const line = (segs: readonly Seg[]): DrawnSeg[] =>
    segs.map((seg): DrawnSeg => {
      if (seg.last !== undefined && !lastStands(seg.last, entries, { nowMs: at.nowMs, tz: at.tz })) holds = false;
      if (seg.src === undefined) return { t: seg.t };
      const found = matching(seg.src, then, at.tz);
      if (seg.src.what === 'entry' ? found.length !== 1 || !stillSays(seg, found[0]) : seg.n === undefined || found.length !== seg.n) holds = false;
      return { t: seg.t, opens: { ids: found.map((e) => e.id), label: sourceLabel(seg.src, found, at.today) } };
    });
  const drawn: Drawn = {
    asOfDay,
    unsaidMealMs,
    context: at.context,
    summary: answer.summary.map(line),
    more: answer.more.map(line),
    chapters: answer.chapters,
    notes: answer.notes.map((n) => ({
      week: n.week, title: n.title, body: line(n.body), caveat: n.caveat,
      signs: n.body.flatMap((s) => (s.src?.what === 'sign' ? [s.src.type] : [])),
    })),
  };
  return holds ? drawn : null;
}

// ── Where it is drawn ────────────────────────────────────────────────────────────

const NAMED_BY_AI = 'Named by AI.';

/** The page's chapters under the names AI gave them. Matched by both dates; the last one was
 *  still open when it was named, so it ends on the answer's own day. No match, the plain name. */
export function namedChapters(chapters: readonly RecordChapter[], drawn: Drawn | null): readonly RecordChapter[] {
  if (drawn === null || drawn.chapters.length === 0) return chapters;
  return chapters.map((c, i) => {
    const toDay = i === chapters.length - 1 ? drawn.asOfDay : c.range.toDay;
    const named = drawn.chapters.find((a) => a.from === c.range.fromDay && a.to === toDay);
    return named ? { ...c, name: named.name, aside: named.caveat === null ? NAMED_BY_AI : `${NAMED_BY_AI} ${named.caveat}` } : c;
  });
}

/** The notes a view's chart holds: all of them under All, a symptom's own under that symptom. */
export function notesOn(view: RecordView, drawn: Drawn | null): Drawn['notes'] {
  if (drawn === null) return [];
  if (view.kind === 'all') return drawn.notes;
  if (view.kind !== 'symptom') return [];
  return drawn.notes.filter((n) => n.signs.some((type) => (view.types as readonly string[]).includes(type)));
}

/** A piece of a line as laid out: a word, or a whole run the owner can tap. */
export interface Cell {
  key: string;
  pieces: DrawnSeg[];
}

/** A line cut where it may wrap. A tap target keeps its words together, and the comma after one
 *  stays on its line. */
export function cellsOf(line: readonly DrawnSeg[]): Cell[] {
  const cells: Cell[] = [];
  let open: DrawnSeg[] = [];
  const close = () => {
    if (open.length > 0) cells.push({ key: String(cells.length), pieces: open });
    open = [];
  };
  for (const seg of line) {
    if (seg.opens !== undefined) {
      open.push(seg);
      continue;
    }
    seg.t.split(/(\s+)/).forEach((word) => {
      if (word === '') return;
      if (/^\s+$/.test(word)) close();
      else open.push({ t: word });
    });
  }
  close();
  return cells;
}

/** The server's own line on cause (`check.ts` CAUSE_LINE), which ends the part it belongs to. */
export const isCauseLine = (line: readonly DrawnSeg[]): boolean => /^It doesn’t show .+ was the cause\.$/.test(textOf(line));

export const textOf = (line: readonly DrawnSeg[]): string => line.map((s) => s.t).join('');
