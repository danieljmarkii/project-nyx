// The recheck's candidate dates (Correct the visit, CUL-2822; spec §4.5 CV-06.1).
//
// *2 weeks* and *6 weeks* count from THE LATER OF THE VISIT'S DAY AND TODAY. A vet's "two
// weeks" is two weeks from the visit, so a visit logged the same day counts from it; a
// visit reopened months later would otherwise offer a date already past, and a past
// recheck is a date nobody can keep. The seed is a suggestion the owner confirms with
// *Set*: nothing downstream treats it as what the vet said.
//
// Dates are built from LOCAL calendar components at noon (C-29): a day question is never
// answered through `toISOString()`, and noon keeps a DST shift from moving the day.

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

function localNoon(year: number, monthIdx: number, day: number): Date {
  return new Date(year, monthIdx, day, 12, 0, 0, 0);
}

/** The day the chips count from: the visit's local day, or today when that is later. */
export function recheckBaseDay(visitDayKey: string | null | undefined, now: Date = new Date()): Date {
  const today = localNoon(now.getFullYear(), now.getMonth(), now.getDate());
  const m = DAY_KEY.exec(visitDayKey ?? '');
  if (!m) return today;
  const visit = localNoon(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // An unreal day (month 13) rolls over inside `Date`; it then no longer matches its key.
  if (Number.isNaN(visit.getTime()) || visit.getMonth() !== Number(m[2]) - 1) return today;
  return visit.getTime() > today.getTime() ? visit : today;
}

/** Local noon `weeks` on from the base day. */
export function recheckChipDate(weeks: number, visitDayKey: string | null | undefined, now: Date = new Date()): Date {
  const d = recheckBaseDay(visitDayKey, now);
  d.setDate(d.getDate() + weeks * 7);
  return d;
}
