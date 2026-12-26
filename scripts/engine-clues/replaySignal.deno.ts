// Replays TODAY'S shipped Signal over a pet's record, one evening at a time.
//
//   deno run --no-lock --allow-read --allow-write scripts/engine-clues/replaySignal.deno.ts \
//     --record <private>/q1.json --meals <private>/q2.json --from 2026-05-20 --to 2026-12-25 \
//     [--tz America/Chicago] [--at 2026-12-25T18:00:04.824Z] [--incomplete] [--out <private>/ledger.json]
//
// Why a second replay beside scripts/engine-replay/signalReplay.deno.ts: that one stops at the
// detectors on their default settings. This one runs the whole live path (`runSignalPipeline`) with
// the same switches the pet's account has on, so it also has the weight card, the owner's answers,
// the visit and trial context, mixed bowls and the previous evening's Signal. It imports the
// engine and restates nothing. Never tune a number on its output: it is one pet.

import { runSignalPipeline, templatePayload, type SignalPayload } from '../../supabase/functions/generate-signal/pipeline.ts'
import { CARE_STATE_CONFIG } from '../../supabase/functions/generate-signal/careState.ts'
import { localToUtc } from '../../supabase/functions/generate-signal/eval/asOf.ts'
import type { EngineFlags } from '../../supabase/functions/_shared/engineFlags.ts'
import { careFactsAtT, careRecordAtT, parseDump, rowsAtT, weightFactsAtT, type Dump } from './dumpRows.ts'

const DAY = 86_400_000
/** The switches on the account at the last stored Signal. */
export const LIVE_FLAGS: EngineFlags = {
  on: ['engines_v3_en0', 'engines_v3_en3', 'engines_v3_en4', 'engines_v3_en5', 'engines_v3_en8', 'engines_v3_en9', 'engines_v3_en10', 'engines_v3_en11'],
  readOk: true,
} as EngineFlags

export interface ReplayCard { type: string; sign: string | null; tier: string | null; safety: boolean; text: string }
export interface ReplayEvening { day: string; at: string; cards: ReplayCard[]; summary: string | null }

export function makeReplayer(d: Dump, opts: { doses?: boolean } = {}) {
  let prior: { payload: SignalPayload; at: string } | null = null
  return (T: number, incomplete: string[] = []): { payload: SignalPayload; cards: ReplayCard[] } => {
    const result = runSignalPipeline({
      rows: rowsAtT(d, T, opts.doses === true),
      incompletePulls: incomplete,
      prior: prior ? { findings: prior.payload.findings, generatedAt: prior.at, engineFlags: LIVE_FLAGS.on } : null,
      priorReadFailed: false,
      nowMs: T,
      engineFlags: LIVE_FLAGS,
      careRecord: careRecordAtT(d, T, CARE_STATE_CONFIG.referenceDays),
      careContextFacts: careFactsAtT(d, T),
      weightFacts: weightFactsAtT(d, T),
    })
    const payload = templatePayload(result)
    prior = { payload, at: new Date(T).toISOString() }
    const cards = payload.findings.map((e) => {
      const f = (e as { finding?: unknown }).finding as Record<string, unknown> | undefined
      return {
        type: String(f?.type ?? 'stood_down'),
        sign: (f?.symptomType ?? f?.incidentType ?? null) as string | null,
        tier: (f?.tier ?? null) as string | null,
        safety: f?.priorityClass === 'safety',
        text: String((e as { text?: unknown }).text ?? ''),
      }
    })
    return { payload, cards }
  }
}

export function readJson(path: string) {
  return JSON.parse(Deno.readTextFileSync(path))
}

function arg(name: string, fallback?: string): string {
  const i = Deno.args.indexOf(`--${name}`)
  if (i >= 0 && Deno.args[i + 1] !== undefined) return Deno.args[i + 1]
  if (fallback === undefined) throw new Error(`missing --${name}`)
  return fallback
}

if (import.meta.main) {
  const d = parseDump(readJson(arg('record')), readJson(arg('meals')))
  // The profile's zone is the phone's latest one, so a trip changes it. --tz sets the home zone.
  d.tz = arg('tz', d.tz)
  const run = makeReplayer(d, { doses: Deno.args.includes('--doses') })
  const out: ReplayEvening[] = []
  const last = arg('at', '')
  for (let t = Date.parse(`${arg('from')}T12:00:00Z`); t <= Date.parse(`${arg('to')}T12:00:00Z`); t += DAY) {
    const day = new Date(t).toISOString().slice(0, 10)
    const T = localToUtc(day, 21, 'America/Chicago')
    if (last !== '' && T >= Date.parse(last)) break
    const { payload, cards } = run(T)
    out.push({ day, at: new Date(T).toISOString(), cards, summary: payload.summary?.text ?? null })
  }
  if (last !== '') {
    const { payload, cards } = run(Date.parse(last), Deno.args.includes('--incomplete') ? ['unsent'] : [])
    out.push({ day: last.slice(0, 10), at: last, cards, summary: payload.summary?.text ?? null })
    if (Deno.args.includes('--print')) console.log(JSON.stringify(payload, null, 1))
  }
  const file = arg('out', '')
  if (file) Deno.writeTextFileSync(file, JSON.stringify(out, null, 1))
  console.log(`${out.length} evenings`)
  const byType = new Map<string, number>()
  for (const e of out) for (const k of new Set(e.cards.map((c) => `${c.type}${c.sign ? `:${c.sign}` : ''}`))) byType.set(k, (byType.get(k) ?? 0) + 1)
  for (const [k, n] of [...byType].sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(4)}  ${k}`)
}
