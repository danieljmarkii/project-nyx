// CUL-3563: which instant a Signal build starts at. The order itself is the save's (migration 138);
// this is what a build hands it. saveOnce.test.ts runs the handler, and
// scripts/probes/ai-signals-one-row-138/overlap.sh runs it against the real database functions.

import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { buildStartFrom, startMicros } from './index.ts'

const T = Date.UTC(2026, 11, 30, 12, 0, 0, 123)
const MIN = 60_000
const at = (ms: number, micros = '') => new Date(ms).toISOString().replace('Z', `${micros}+00:00`)

Deno.test('microseconds are read whole, in any offset, and nothing but an instant is read', () => {
  assertEquals(startMicros('2026-12-30T12:00:00.123456+00:00'), T * 1000 + 456)
  assertEquals(startMicros('2026-12-30T17:30:00.123456+05:30'), T * 1000 + 456)
  // Postgres drops trailing zeros.
  assertEquals(startMicros('2026-12-30T12:00:00.1234+00:00'), T * 1000 + 400)
  assertEquals(startMicros('2026-12-30T12:00:00.1+00:00'), (T - 23) * 1000)
  assertEquals(startMicros('2026-12-30T12:00:00Z'), (T - 123) * 1000)
  // The top of a millisecond stays in it: rounded up, the build would start after itself.
  assertEquals(Date.parse('2026-12-30T12:00:00.123999+00:00'), T)
  assertEquals(startMicros('2026-12-30T12:00:00.123999+00:00'), T * 1000 + 999)
  for (const bad of [null, undefined, '', '5', 'infinity', '2026-12-30', '2026-12-30T12:00:00', '2026-13-45T12:00:00Z', T, [at(T)], ` ${at(T)}`]) {
    assertEquals(startMicros(bad), null, String(bad))
  }
})

Deno.test('the database\'s time is used as it came, whatever this server\'s clock says', () => {
  for (const own of [T, T - 90 * MIN, T + 90 * MIN]) {
    assertEquals(buildStartFrom(at(T, '456'), own, null), { iso: at(T, '456'), ms: T })
  }
})

Deno.test('it moves only past a row still ahead of it, and by no more than five minutes', () => {
  const db = at(T, '456')
  const same = { iso: db, ms: T }
  const after = (ms: number, micros: string) => ({ iso: new Date(ms).toISOString().replace('Z', `${micros}Z`), ms })
  const cases: [string, string | null, unknown][] = [
    ['a row behind', at(T - 10), same],
    // Inside one millisecond: compared any coarser, the stamp would go ahead of the clock.
    ['a microsecond behind', at(T, '455'), same],
    ['the same microsecond', db, after(T, '457')],
    ['a microsecond ahead', at(T, '457'), after(T, '458')],
    ['30 s ahead', at(T + 30_000, '999'), after(T + 30_001, '000')],
    ['five minutes ahead', at(T + 5 * MIN, '456'), after(T + 5 * MIN, '457')],
    ['past five minutes', at(T + 5 * MIN, '457'), same],
    ['unreadable', 'infinity', same],
  ]
  for (const [name, row, want] of cases) {
    const got = buildStartFrom(db, T, row)
    assertEquals(got, want, name)
    if (got.iso !== db) assertEquals(startMicros(got.iso)! - startMicros(row)!, 1, `${name}: just after the row`)
  }
})

Deno.test('an older build that follows a row never passes a newer one that did not need to', () => {
  // Every microsecond around a row the database did not start: the first to ask is never the later.
  const row = T * 1000 + 500
  const stamp = (us: number) => at(Math.floor(us / 1000), String(us % 1000).padStart(3, '0'))
  const started = Array.from({ length: 2_000 }, (_, i) => startMicros(buildStartFrom(stamp(row - 1_000 + i), T, stamp(row)).iso)!)
  assertEquals(started.findIndex((us, i) => i > 0 && us < started[i - 1]), -1)
  assert(started[999] > row && started[0] > row, 'and all of them are after the row')
})

Deno.test('with no answer it goes by its own clock, after the row that beat it, within an hour', () => {
  const ms = (row: string | null) => buildStartFrom(null, T, row)
  assertEquals(ms(null), { iso: new Date(T).toISOString(), ms: T })
  assertEquals(ms(at(T - MIN)).ms, T)
  assertEquals(ms(at(T, '900')), { iso: new Date(T).toISOString().replace('Z', '901Z'), ms: T })
  assertEquals(ms(at(T)).iso, new Date(T).toISOString().replace('Z', '001Z'), 'a row at the same instant')
  // A server slow by more than the save's five minutes.
  assertEquals(ms(at(T + 6 * MIN, '999')).ms, T + 6 * MIN + 1)
  assertEquals(ms(at(T + 60 * MIN)).ms, T + 60 * MIN)
  assertEquals(ms(at(T + 60 * MIN, '001')).ms, T)
  assertEquals(buildStartFrom('5', T, null).ms, T)
})
