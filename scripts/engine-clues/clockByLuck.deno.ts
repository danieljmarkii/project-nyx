// The live "around this time of day" card, fed vomits at random hours. How often does it come up?
//
//   deno run --no-lock --allow-read --allow-env scripts/engine-clues/clockByLuck.deno.ts
//
// Nothing here has a pattern, so every time the card comes up it is luck. It runs the live engine's own function, one
// vomit every four days, all of them seen. The last line reads the log again after each new vomit, the way the app does.

import { detectTimeOfDayClustering } from '../../supabase/functions/generate-signal/detection.ts'
import type { DetectionInput } from '../../supabase/functions/generate-signal/detection.ts'

const DAY = 86_400_000
const TRIES = 4000
const LAST_DAY = Date.UTC(2026, 6, 1)

let state = 20261226
const luck = (): number => {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const comesUp = (hours: number[]): boolean => {
  const input = {
    now: new Date(LAST_DAY + 23 * 3_600_000).toISOString(),
    timezone: 'UTC',
    symptomEvents: hours.map((h, i) => ({ id: String(i), type: 'vomit', occurredAt: new Date(LAST_DAY - (1 + i * 4) * DAY + h * 3_600_000).toISOString(), occurredAtConfidence: 'witnessed' })),
    meals: [],
  }
  return detectTimeOfDayClustering(input as unknown as DetectionInput).length > 0
}
const pct = (k: number): string => `${((100 * k) / TRIES).toFixed(1)}%`

for (const [label, from, hours] of [['Seen between 7 am and 11 pm', 7, 16], ['Seen at any hour', 0, 24]] as const) {
  console.log(label)
  for (let n = 5; n <= 14; n += 1) {
    let up = 0
    for (let i = 0; i < TRIES; i += 1) if (comesUp(Array.from({ length: n }, () => from + luck() * hours))) up += 1
    console.log(`  ${String(n).padStart(2)} vomits: up ${pct(up).padStart(6)}`)
  }
}
const by = new Map([6, 7, 8, 9, 10, 12].map((n) => [n, 0]))
for (let i = 0; i < TRIES; i += 1) {
  const hours = Array.from({ length: 12 }, () => 7 + luck() * 16)
  let ever = false
  for (let n = 6; n <= 12; n += 1) {
    ever = ever || comesUp(hours.slice(0, n))
    if (ever && by.has(n)) by.set(n, (by.get(n) ?? 0) + 1)
  }
}
console.log(`Read again after each new one, 7 am to 11 pm, ever up by the: ${[...by].map(([n, k]) => `${n}th ${pct(k)}`).join(', ')}`)
