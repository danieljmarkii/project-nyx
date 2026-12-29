// The cards' words (CUL-3330; docs/nyx-record-requirements.md §2.5). What a card leaves out is
// said beside what it counts, and nothing here says better, worse or normal.
import { filterNoun, formatCount } from '../../lib/historyDays';
import type { MedicineLastGiven, NotFinishedModel, TimeOfDayModel, TopFoodsModel } from '../../lib/recordCards';
import { recordDay } from '../../lib/recordDates';
import type { RecordView } from '../../lib/recordViews';

export const TIME_OF_DAY = 'Time of day';
export const TIME_SINCE_FOOD = 'Time since food';
export const LAST_GIVEN = 'Last given';
/** The quarters `TimeOfDayModel.quarters` counts, in its order. */
export const QUARTERS = ['12 to 6 AM', '6 AM to noon', 'Noon to 6 PM', '6 PM to 12'] as const;
export const EPISODES_NOTE = 'Vomits logged close together count as one episode here.';

/** Sentences and phrases as one label, with one stop between them. */
export const spoken = (parts: readonly (string | null)[]): string => parts.filter((p) => p !== null).map((p) => p.replace(/\.$/, '')).join('. ');

const dayText = (day: string, today: string): string => recordDay(day, today) ?? day;

/** 'vomits', 'coughs and sneezes'. */
function nounOf(view: RecordView, n: number): string {
  return view.types.length === 1 ? filterNoun({ kind: 'type', type: view.types[0] }, n) : view.label.toLowerCase();
}

export function timeOfDayLine(m: TimeOfDayModel, view: RecordView, start: string, today: string): string {
  const since = `since ${dayText(start, today)}`;
  if (m.timed === 0) return `None of the ${formatCount(m.total)} ${nounOf(view, m.total)} ${since} has an exact time, so there is nothing to draw.`;
  const of = m.untimed === 0 ? formatCount(m.total) : `${formatCount(m.timed)} of ${formatCount(m.total)}`;
  return `${of} ${nounOf(view, m.total)} ${since}`;
}

export function untimedLine(m: TimeOfDayModel): string | null {
  if (m.untimed === 0 || m.timed === 0) return null;
  return m.untimed === 1
    ? "1 was found later or has no exact time, so it isn't drawn."
    : `${formatCount(m.untimed)} were found later or have no exact time, so they aren't drawn.`;
}

export const topFoodsTitle = (m: TopFoodsModel, today: string): string => `Most logged foods since ${dayText(m.range.fromDay, today)}`;

export function topFoodsNotes(m: TopFoodsModel): string {
  const notes = [
    m.entries === 1 ? 'Of 1 meal or treat.' : `Of ${formatCount(m.entries)} meals and treats.`,
    m.more > 0 ? `${formatCount(m.more)} more ${m.more === 1 ? 'food' : 'foods'} logged.` : null,
    m.unnamed > 0 ? `${formatCount(m.unnamed)} ${m.unnamed === 1 ? 'entry names' : 'entries name'} no food.` : null,
    m.mixed ? 'A mixed bowl counts once for each food in it.' : null,
  ].filter((n) => n !== null);
  return notes.join(' ');
}

export const notFinishedTitle = (m: NotFinishedModel, today: string): string => `Not finished since ${dayText(m.range.fromDay, today)}`;

export function notFinishedRows(m: NotFinishedModel): { label: string; count: number }[] {
  return [
    { label: 'Refused', count: m.refused },
    { label: 'Picked at', count: m.picked },
    { label: 'Some left', count: m.someLeft },
  ].filter((r) => r.count > 0);
}

/** Every meal in the count, and what no mark means. */
export function notFinishedNotes(m: NotFinishedModel): string[] {
  const left = m.refused + m.picked + m.someLeft;
  const total = left + m.finished + m.unmarked;
  const notes: string[] = [];
  if (left > 0) {
    const parts = [`${formatCount(left)} not finished`];
    if (m.finished > 0) parts.push(`${formatCount(m.finished)} finished`);
    if (m.unmarked > 0) parts.push(`${formatCount(m.unmarked)} with no mark`);
    notes.push(`Of ${formatCount(total)} ${total === 1 ? 'meal' : 'meals'}: ${parts.join(', ')}.`);
    if (m.unmarked > 0) notes.push("A meal with no mark isn't counted as finished.");
  }
  const { treats, bowls, left: apart } = m.apart;
  // A treat is no meal, so treats alone are said only when some were left.
  if (bowls > 0 || apart > 0) {
    const kinds = [
      treats > 0 ? `${formatCount(treats)} ${treats === 1 ? 'treat' : 'treats'}` : null,
      bowls > 0 ? `${formatCount(bowls)} from an always available bowl` : null,
    ].filter((k) => k !== null);
    notes.push(`${left > 0 ? 'Not in these numbers' : 'Counted apart from meals'}: ${kinds.join(' and ')}.`);
    if (apart > 0) notes.push(`${formatCount(apart)} of these ${apart === 1 ? 'was' : 'were'} marked refused, picked at or some left.`);
  }
  return notes;
}

export const medicineName = (m: MedicineLastGiven): string => m.name ?? 'Medicine with no name';

export function lastGivenDate(m: MedicineLastGiven, today: string): string {
  if (m.last === null) return 'None marked given';
  return m.last.day === today ? 'Today' : dayText(m.last.day, today);
}

/** What the date alone would hide: a part dose, and every later one that is not known to have
 *  gone in. */
export function lastGivenNote(m: MedicineLastGiven): string | null {
  const later = m.last === null ? '' : ' since';
  const doses = (n: number) => `${formatCount(n)} ${n === 1 ? 'dose' : 'doses'}`;
  const notes = [
    m.last?.partial ? 'Only some of it was given' : null,
    m.unconfirmed > 0 ? `${doses(m.unconfirmed)}${later} not confirmed` : null,
    m.notGiven > 0 ? `${doses(m.notGiven)}${later} missed or refused` : null,
  ].filter((n) => n !== null);
  return notes.length > 0 ? notes.join('. ') : null;
}
