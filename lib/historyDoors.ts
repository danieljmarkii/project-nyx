// Every link into History, one row per sender (History v2 · the record you can read, HV-11 /
// CUL-1168; spec §5.8, H-7, AC 36–37).
//
// A link into History is a promise about what the owner will see when they get there: the
// count Ask spoke, the day the month showed, the course the medication screen described. Nine
// places make one. This file lists them, and `guards/historyDoorways.test.ts` fails the build
// on a route to History found anywhere in the repository that no row here accounts for, so a
// tenth cannot ship without saying where it lands.
//
// ── THE RULE A ROW FOLLOWS (H-7) ─────────────────────────────────────────────────
//
//   • The widget is FROZEN: it runs on the owner's home screen and does not update with the
//     app, so History reads what it sends (`dayScopeFromParams`, CUL-1073) and it is never
//     edited to suit History.
//   • Every other sender may change with the app. The rollout flag and v1's screen retired
//     at GA (HV-14 / CUL-1175), so a link is written for History v2 alone.
//
// ── WHERE A LINK LANDS (§5.8, AC 37) ─────────────────────────────────────────────
//
// History keeps its list and applies the link to its scope in one update (`applyDoor`): the
// filter and the window it names, and a day it names is LANDED ON (the day card, or the gap
// line that holds it, outlined; the strip on its week), under All types and All time so the
// day is always in the window. The reading is `lib/historyDoorParams.ts`;
// `hooks/useHistoryDoor.ts` applies each tap once.
//
// What the rows below do not promise is written on the row: Ask's server count is UTC days
// until CUL-1251; the rundown lands on the ACTIVE pet (CUL-1252), so its scoped doors apply
// only when the rundown is about the pet on screen.

// ── THE DOORS TO PATTERNS (CUL-3335; Record spec §8, R-1) ───────────────────────────
//
// Record holds History and Patterns on one page, at History's route (T-2). So with `record`
// open for the account a door to Patterns is a door to that route too, and `PATTERNS_DOORS`
// lists each with where it lands in both states. `patternsHref` is the one place that chooses.
// Patterns' deep screens (`/insights/timing`, `/insights/trial`, one symptom's
// `/insights/[metric]`) are not Patterns' page: Record's own cards open them, and their doors
// do not move (§2.5).
//
// The rows above need no such column: their route is the same, and Record reads the same
// scope, so each lands on the same filter and days in both. How Record shows them: a kind with
// an icon over All time is that view; a day is that day under All; anything else is what was
// found, with the pills saying the filter and the days.

// Types only from the reader: a sender imports this file, and the reader's module graph
// reaches History's scope store, which a sender has no business loading.
import type { HistoryDoorParams } from './historyDoorParams';
import type { RundownHistoryDoor } from './rundown';

/** One sender's row. */
export interface HistoryDoor {
  id: HistoryDoorId;
  /** The files that make the link: where the owner taps, and where the route is pushed. */
  senders: readonly string[];
  /** A function that spells the route for the senders, and its file. Every file that names
   *  it must be one of `senders` (the guard's one hop). Null when the senders spell it. */
  builder: { file: string; fn: string } | null;
  /** What the link carries. */
  sends: string;
  /** Where it lands. */
  lands: string;
  /** The sender cannot ship with the app (the widget alone, H-7). */
  frozen: boolean;
  /** Drawn only with `record` closed for the account. For `history-count-line` this is checked:
   *  `history.recordDoors.test.tsx` taps every door Record draws from that line, and reds when
   *  the mark and the page disagree. */
  closedOnly?: true;
}

/** One sender's row for a door to Patterns. `sends` and `lands` are for Record open. */
export interface PatternsDoor extends Omit<HistoryDoor, 'id' | 'frozen'> {
  id: PatternsDoorId;
  /** Where it lands with `record` closed for the account. */
  landsClosed: string;
}

export type PatternsDoorId =
  | 'home-signal-foot'
  | 'home-coverage'
  | 'rundown-appetite'
  | 'ask-answer'
  | 'ask-patterns-chip'
  | 'history-count-line'
  | 'patterns-address';

export type HistoryDoorId =
  | 'widget-day'
  | 'month-day'
  | 'look-more-today'
  | 'noticed-card'
  | 'ask-provenance'
  | 'ask-chip'
  | 'medication-course'
  | 'rundown'
  | 'food-mixed-bowls'
  | 'visit-clips'
  | 'add-link-older'
  | 'weight-saved';

export const HISTORY_DOORS: readonly HistoryDoor[] = [
  {
    id: 'widget-day',
    senders: ['widgets/CulpritWidget.tsx'],
    builder: null,
    sends: '`date` (a LOCAL day), `pet`, `src=widget`, `ts` (minted when the widget draws, CUL-1177)',
    lands: 'lands on that day under All types and All time, on the widget\'s pet (switched once per tap, CUL-1119)',
    frozen: true,
  },
  {
    id: 'month-day',
    senders: ['components/surfaces/patterns/MonthInstrument.tsx'],
    builder: { file: 'lib/historyDateFilter.ts', fn: 'historyDayHref' },
    sends: '`day` (a LOCAL day, the month\'s own), `ts`',
    lands: 'lands on that day under All types and All time',
    frozen: false,
    closedOnly: true,
  },
  {
    id: 'look-more-today',
    // The look header folds the day's quiet looks behind this door (CUL-1220).
    senders: ['components/surfaces/home/LookHeader.tsx'],
    builder: { file: 'lib/lookCard.ts', fn: 'lookMoreTodayHref' },
    sends: '`type=check_in`, `window=today`, `ts`',
    lands: 'Noticed, Today',
    frozen: false,
  },
  {
    id: 'noticed-card',
    senders: ['app/insights/index.tsx'],
    builder: { file: 'lib/lookPatterns.ts', fn: 'noticedCardHref' },
    sends: '`type=check_in`, `ts`',
    lands: 'Noticed, All time',
    frozen: false,
    closedOnly: true,
  },
  {
    id: 'ask-provenance',
    senders: ['components/ask/AskAnswerCard.tsx', 'app/ask.tsx'],
    builder: { file: 'lib/ask.ts', fn: 'resolveTapThrough' },
    sends: '`type` (a History symptom), `window` (7d / 14d / 30d / trial, absent for all time), `ts`',
    lands:
      'that symptom over the window table\'s Last 7 / 14 / 30 days (local days), All time, or Since the trial started ' +
      'while History offers it for this pet today (else Patterns: CUL-498). Ask\'s server still counts 7 / 14 / 30 as UTC days (CUL-1251)',
    frozen: false,
  },
  {
    id: 'ask-chip',
    senders: ['app/ask.tsx'],
    builder: null,
    sends: '`date=today`, `ts` (the capped state\'s *History* chip)',
    lands: 'All types, Today. With Record open the one chip there is `ask-patterns-chip`\'s',
    frozen: false,
    closedOnly: true,
  },
  {
    id: 'medication-course',
    senders: ['app/medication/[id].tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'historyHref' },
    sends: '`type=medication`, `course` (the past course\'s key), `ts`',
    lands: 'that course, All time (CUL-488\'s per-course lens)',
    frozen: false,
  },
  {
    id: 'rundown',
    senders: ['app/rundown.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'rundownHistoryHref' },
    sends: 'per tile: `window=visit` · `type=symptoms&window=30d` · `course` · `type=weight_check` (the weight tile, only with `record` open; closed, it opens the Pet tab\'s card), with `ts`; nothing for another pet\'s appointment',
    lands:
      'since the last visit → Since the last vet visit; *None logged in 30 days* → All symptoms, Last 30 days; a past course ' +
      'with no regimen → that course, All time; weight → every weigh-in, All time. Only when the rundown is about the pet on screen; for another pet\'s ' +
      'appointment, the bare route (CUL-1252)',
    frozen: false,
  },
  {
    id: 'food-mixed-bowls',
    // Food detail's "In mixed bowls" lines (Mixed meals §7.4, CUL-2085).
    senders: ['app/food/[id].tsx'],
    builder: { file: 'lib/historyDateFilter.ts', fn: 'historyDayHref' },
    sends: '`day` (the LOCAL day of the line\'s newest bowl), `ts`',
    lands:
      'lands on that day under All types and All time, on the active pet (the pet whose bowls the section read); ' +
      'the line\'s earlier bowls are on earlier days of the same list',
    frozen: false,
  },
  {
    id: 'visit-clips',
    // The visit page's *To show the vet* block: its *All N* (Links PR-09 gave the door,
    // PR-10 points it; spec docs/nyx-links-requirements.md §2.3 (A)).
    senders: ['components/vetvisits/TodayVisit.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'visitClipsHistoryHref' },
    sends: '`type=linked`, `pet` (the BOOKING\'s pet), `ts`',
    lands:
      'With a video or link, All time, on the booking\'s pet (switched once per tap, as the widget\'s is). ' +
      'The block counts items (*All 14*); the filter counts logs, so the two may differ (spec §6\'s two counts)',
    frozen: false,
  },
  {
    id: 'add-link-older',
    // *Add to which log?*'s *Older logs* (Links PR-15, CUL-3224; spec
    // docs/nyx-links-requirements.md §3.3): a log older than the sheet's 7 days.
    senders: ['app/add-link.tsx'],
    builder: { file: 'lib/linkTargets.ts', fn: 'olderLogsHistoryHref' },
    sends: '`pet` (the SHEET\'s pet), `ts`',
    lands:
      'History as the owner left its type and window, on the sheet\'s pet (switched once per tap, as the widget\'s is). ' +
      'The owner opens the log and adds the link with the record\'s own door',
    frozen: false,
  },
  {
    id: 'weight-saved',
    // The weight sheet's saved line, beside Undo (CUL-3352; spec
    // docs/nyx-weight-log-requirements.md §2.3).
    senders: ['components/log/EventTypeSheet.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'savedWeightDoor' },
    sends: '`type=weight_check`, `pet` (the pet the weight was SAVED for), `ts`',
    lands:
      'Weight, All time, on that pet (switched once per tap, as the widget\'s is), so a weight dated back is in the ' +
      'list too. It reads *See it in History*; once Record is open for the account, *See it on Record*, and the same ' +
      'route is Record\'s Weight view (Record spec T-2)',
    frozen: false,
  },
];

export const PATTERNS_DOORS: readonly PatternsDoor[] = [
  {
    id: 'home-signal-foot',
    senders: ['components/surfaces/signal/SignalZoneFoot.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'patternsHref' },
    sends: '`type=all`, `ts`',
    lands: 'All, at today',
    landsClosed: 'Patterns',
  },
  {
    id: 'home-coverage',
    senders: ['components/surfaces/home/CoverageDoor.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'patternsHref' },
    sends: '`type=all`, `ts`',
    lands: 'All, at today',
    landsClosed: 'Patterns',
  },
  {
    id: 'rundown-appetite',
    senders: ['app/rundown.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'patternsHref' },
    sends: '`type=meal`, `ts`; `type=all` for another pet\'s rundown',
    lands:
      'Eating, at today: where refused and unfinished meals are (the tile counts rated meals over 30 days, Eating every ' +
      'meal, and each says its span). With no meal logged there is no Eating icon, so it is the Meal filter, saying so. For a rundown about a pet that is not on screen, All, ' +
      'on the pet on screen, as Patterns itself opens (CUL-1252)',
    landsClosed: 'Patterns',
  },
  {
    id: 'ask-answer',
    senders: ['components/ask/AskAnswerCard.tsx', 'app/ask.tsx'],
    builder: { file: 'lib/ask.ts', fn: 'resolveTapThrough' },
    sends: '`type=meal` for an answer that names no symptom, `type=all` for one this build does not know, and `ts` at the tap',
    lands:
      'Eating, at today: an answer that names no symptom is about how meals were finished, and refused and unfinished ' +
      'meals are said there. All, at today, for a kind it does not know. The answer counts rated meals in its own days; ' +
      'Eating counts every meal, and each says its span',
    landsClosed: 'Patterns',
  },
  {
    id: 'ask-patterns-chip',
    senders: ['app/ask.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'patternsHref' },
    sends: '`type=all`, `ts` (the capped state\'s one chip, *Record*; closed, it is *Patterns*, beside *History*)',
    lands: 'All, at today',
    landsClosed: 'Patterns',
  },
  {
    id: 'history-count-line',
    // History's own count line, which Record draws too, over what was found (`RecordFound.tsx`):
    // there it keeps the doors to one symptom, *The trial so far* and *Outside the trial diet*, none
    // of them Patterns' page, and leaves out the two that are. Record's line under the chart opens
    // only *Outside the trial diet*.
    senders: ['components/historyV2/CountLine.tsx', 'components/record/RecordCountLine.tsx'],
    builder: { file: 'lib/historyScreen.ts', fn: 'countLineDoorHref' },
    sends: 'nothing: Record leaves both doors to Patterns out of the line',
    lands: 'not drawn; `patterns-address` would send it on',
    landsClosed: 'Patterns, for *What you noticed* and for all symptoms',
    closedOnly: true,
  },
  {
    id: 'patterns-address',
    // `/insights` itself, for a door that cannot ask first and for any link left over.
    senders: ['app/insights/index.tsx'],
    builder: { file: 'lib/historyDoors.ts', fn: 'patternsHref' },
    sends: '`type=all`, `ts`',
    lands: 'All, at today, in place of Patterns, which is not left underneath',
    landsClosed: 'Patterns',
  },
];

// ── The builders ──────────────────────────────────────────────────────────────────

const HISTORY_PATHNAME = '/(tabs)/history';
const PATTERNS_PATHNAME = '/insights';

/** The `?type=` value for everything: no event type, so the reader gives All types over All
 *  time. Sent, not left out, because a bare route asks for nothing and Record would stay on
 *  whatever the owner last had open. */
export const ALL_TYPE_PARAM = 'all';

/** The `?type=` value for All symptoms. Not an event type; `lib/historyDoorParams.ts`
 *  reads it. */
export const SYMPTOMS_TYPE_PARAM = 'symptoms';

/** The `?type=` value for *With a video or link* (Links PR-10). Not an event type;
 *  `lib/historyDoorParams.ts` reads it. */
export const LINKED_TYPE_PARAM = 'linked';

/** The parameters an in-app sender builds; the nonce is `historyHref`'s to add. */
export type HistoryLinkParams = Omit<HistoryDoorParams, 'ts' | 'pet' | 'src'>;

export interface HistoryHref {
  pathname: typeof HISTORY_PATHNAME;
  params: Record<string, string>;
}

/**
 * A link into History with a nonce (`ts`): the tab stays mounted, so a tap is a new nonce,
 * never a remount, and History applies each tap once. Undefined parameters are left out, so
 * a link carries only what it asks for.
 */
export function historyHref(params: HistoryLinkParams, nowMs: number = Date.now()): HistoryHref {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (typeof v === 'string' && v !== '') out[k] = v;
  out.ts = String(nowMs);
  return { pathname: HISTORY_PATHNAME, params: out };
}

/**
 * A rundown tile's door into History (D2, PM 2026-09-25 on CUL-1168). When the rundown is
 * about a pet other than the one on screen, the bare route: History as the owner left it.
 * Otherwise each tile lands on the scope its claim is about:
 *   • since the last visit ........ Since the last vet visit (§5.8; the report's bound, H-11)
 *   • *None logged in 30 days* .... All symptoms, Last 30 days. The tile claims an absence, so
 *                                   History can only show more than it, never less; the
 *                                   tile's 30 days are UTC days (`calendarWindow`), the
 *                                   table's are local, and an entry near UTC midnight can
 *                                   sit in one and not the other
 *   • a past course, no regimen ... that course, All time: a course may end before the last
 *                                   visit, and a visit window would hide every dose of it
 *   • weight ...................... every weigh-in: Record's Weight view. Asked for only with
 *                                   Record open (CUL-3354); closed, the tile opens the Pet tab
 */
export function rundownHistoryHref(
  door: RundownHistoryDoor,
  scoped: boolean,
  nowMs: number = Date.now(),
): HistoryHref | typeof HISTORY_PATHNAME {
  if (!scoped) return HISTORY_PATHNAME;
  switch (door.scope) {
    case 'since-visit':
      return historyHref({ window: 'visit' }, nowMs);
    case 'symptoms-30d':
      return historyHref({ type: SYMPTOMS_TYPE_PARAM, window: '30d' }, nowMs);
    case 'course':
      return historyHref({ course: door.courseKey }, nowMs);
    case 'weight':
      return historyHref({ type: 'weight_check' }, nowMs);
  }
}

/**
 * A door to Patterns (`PATTERNS_DOORS`): Patterns with Record closed, exactly as it was; with it
 * open, Record on the view the door is about, All unless it names one. `recordOpen` is the
 * `record` switch, the one the tab reads.
 */
export function patternsHref(
  recordOpen: boolean,
  type: typeof ALL_TYPE_PARAM | 'meal' = ALL_TYPE_PARAM,
  nowMs: number = Date.now(),
): HistoryHref | typeof PATTERNS_PATHNAME {
  return recordOpen ? historyHref({ type }, nowMs) : PATTERNS_PATHNAME;
}

/**
 * The visit block's *All N* (Links PR-10): History's *With a video or link* over All time, on
 * the booking's pet. The pet rides as `pet`, the parameter History already honours once per
 * tap (`useWidgetPetLink`), so a visit for a pet other than the one on screen lands on that
 * pet's clips, never the active pet's. A pet the account no longer has is ignored there.
 */
export function visitClipsHistoryHref(petId: string, nowMs: number = Date.now()): HistoryHref {
  const href = historyHref({ type: LINKED_TYPE_PARAM }, nowMs);
  return { pathname: href.pathname, params: { ...href.params, pet: petId } };
}

/**
 * The saved weight's door: History on weights, on the pet it was saved for, or Record's
 * Weight view once Record is open. One route for both, because Record keeps `/history`
 * (Record spec T-2); only the words change. `recordOpen` is the `record` switch, the one the
 * tab's own name reads.
 */
export function savedWeightDoor(
  petId: string,
  recordOpen: boolean,
  nowMs: number = Date.now(),
): { label: string; href: HistoryHref } {
  const href = historyHref({ type: 'weight_check' }, nowMs);
  return {
    label: recordOpen ? 'See it on Record' : 'See it in History',
    href: { pathname: href.pathname, params: { ...href.params, pet: petId } },
  };
}

/**
 * The back button on Patterns' deep screens (one symptom, the trial so far, timing). Closed, it
 * says *Patterns* on iOS, as it always has. With Record open Patterns is gone, and these open from
 * Record, Ask and the visit rundown, so the arrow stands alone rather than name one of them.
 */
export function deepScreenBack(recordOpen: boolean): { headerBackTitle: string } | { headerBackButtonDisplayMode: 'minimal' } {
  return recordOpen ? { headerBackButtonDisplayMode: 'minimal' } : { headerBackTitle: 'Patterns' };
}
