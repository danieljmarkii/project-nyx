// Unit tests for generate-signal's T2-3 cap/flag gate helpers.
// Run with: deno test -A supabase/functions/generate-signal/index.test.ts
//
// The detection / phrasing / summary logic has its own dedicated suites
// (detection.test.ts / phrasing.test.ts / summary.test.ts). This file covers only
// the monetization gate helpers added to index.ts (§4–§5): the pure cap/flag
// decision, flag/caps resolution, and the reset-timestamp math. The handler's
// wiring (getUser, per-pet record_ai_usage scope, skip-regeneration-on-cap,
// phrasing-flag threading) is an integration concern verified against the deployed
// function.

import { assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import {
  resolveGateState,
  modelPhrasingAllowed,
  resolveFlagValue,
  resolveCaps,
  computeResetsAt,
  mapMedDoseFacts,
  readCareContextFacts,
  SIGNAL_DOSE_LANES_ON,
  type FunctionCaps,
  type RegimenRow,
  type MedDoseEventRow,
} from './index.ts'
import type { IntakeRating } from './detection.ts'

// generate-signal free caps: 12/pet/day, 240/pet/month (§4.4).
const SIGNAL_CAPS: FunctionCaps = { daily: 12, monthly: 240 }

Deno.test('resolveGateState (signal) — the cap is the only denial; the 12th regen proceeds, the 13th is capped', () => {
  // generate-signal always passes flagEnabled=true (the phrasing flag does not gate
  // the function), so only the cap arm can deny.
  assertEquals(resolveGateState(true, { dayCount: 12, monthCount: 30 }, SIGNAL_CAPS), { allow: true })
  assertEquals(resolveGateState(true, { dayCount: 13, monthCount: 30 }, SIGNAL_CAPS), {
    allow: false, reason: 'cap_reached', cap: 'daily',
  })
  assertEquals(resolveGateState(true, { dayCount: 2, monthCount: 240 }, SIGNAL_CAPS), { allow: true })
  assertEquals(resolveGateState(true, { dayCount: 2, monthCount: 241 }, SIGNAL_CAPS), {
    allow: false, reason: 'cap_reached', cap: 'monthly',
  })
})

Deno.test('resolveGateState (signal) — RPC error (null counts) fails open so the signal still regenerates', () => {
  assertEquals(resolveGateState(true, null, SIGNAL_CAPS), { allow: true })
})

Deno.test('resolveFlagValue (signal) — the phrasing flag defaults on for a missing/typo value (fail-open)', () => {
  assertStrictEquals(resolveFlagValue(true, true), true)
  assertStrictEquals(resolveFlagValue(false, true), false)
  assertStrictEquals(resolveFlagValue(undefined, true), true)
  assertStrictEquals(resolveFlagValue('false', true), true)
})

Deno.test('resolveCaps (signal) — override tunes the per-pet backstop; empty keeps defaults', () => {
  assertEquals(resolveCaps({}, 'generate_signal', SIGNAL_CAPS), SIGNAL_CAPS)
  assertEquals(resolveCaps({ generate_signal: { daily: 6 } }, 'generate_signal', SIGNAL_CAPS), {
    daily: 6, monthly: 240,
  })
})

Deno.test('computeResetsAt (signal) — UTC day / month boundaries', () => {
  const t = Date.parse('2026-07-14T22:00:00Z')
  assertStrictEquals(computeResetsAt('daily', t), '2026-07-15T00:00:00.000Z')
  assertStrictEquals(computeResetsAt('monthly', t), '2026-08-01T00:00:00.000Z')
})

// ── B-422 — the trial-staleness gate on `pet.dietTrialActive` ────────────────
//
// The handler now derives that flag through `lib/dietTrial.ts`'s `isTrialRunning`
// rather than from the bare presence of a `status = 'active'` row. This suite
// pins the two things a Deno-side test can pin that the client-side suite cannot:
// that the shared module RESOLVES across the function boundary (a new import, on
// the same path convention `./protein.ts` already uses), and that its answers are
// identical under Deno's clock and Intl.
//
// What the flag buys is entirely suppression and promotion — it fully mutes
// detectors ⑧ staple-washout, ⑨ meal-type-collapse and ⑩ diet-churn, and promotes
// `food_symptom_correlation` to band 1. Read off a trial that finished in March,
// all four are wrong in the same direction, and the symptom is a permanently
// MISSING finding rather than a wrong one. That is why it went unnoticed, and why
// the boundary is worth a test of its own.
Deno.test('B-422 — isTrialRunning is the gate generate-signal reads, and it resolves under Deno', async () => {
  const { isTrialRunning, TRIAL_OVERRUN_GRACE_DAYS } = await import('../../../lib/dietTrial.ts')
  // Day 1 on 2026-01-01 with a 28-day target: target ends 2026-01-28, grace ends
  // 2026-03-25. The handler passes no `status` — the query filters it in SQL.
  const trial = { startedAt: '2026-01-01', targetDurationDays: 28 }
  assertStrictEquals(TRIAL_OVERRUN_GRACE_DAYS, 56)
  assertStrictEquals(isTrialRunning(trial, Date.parse('2026-01-15T12:00:00Z')), true)
  // Day 84 — ACVIM's >=12-week GI ceiling, which the grace is sized to cover.
  assertStrictEquals(isTrialRunning(trial, Date.parse('2026-03-25T12:00:00Z')), true)
  assertStrictEquals(isTrialRunning(trial, Date.parse('2026-03-26T12:00:00Z')), false)
  assertStrictEquals(isTrialRunning(trial, Date.parse('2026-07-24T12:00:00Z')), false)
  // The owner's zone, as the handler passes it — a DATE-only start is a calendar
  // day, so the widget, the report and the engine cannot disagree about staleness.
  assertStrictEquals(isTrialRunning(trial, Date.parse('2026-03-26T12:00:00Z'), 'Pacific/Auckland'), false)
  // No target ⇒ no window to overrun ⇒ the flag stays on, as it did before.
  assertStrictEquals(
    isTrialRunning({ startedAt: '2026-01-01', targetDurationDays: 0 }, Date.parse('2027-01-01T12:00:00Z')),
    true,
  )
})

// ── SR-4 (§5.4): mapMedDoseFacts — the administered + nameable dose glue ──────────
// Adversarial: a fact is emitted ONLY for a dose that was actually ON BOARD (the
// confounder pass's own filter, doseToMedicationWindow — missed / refused / the B-174
// in-doubt combo dose dropped) AND actually NAMEABLE (regimen drug_name, else library
// brand/generic). Everything else is excluded, so the med-on-board count can never
// include a non-administration or an unnameable drug.

const ISO = '2026-05-20T09:00:00.000Z'

const regimen = (over: Partial<RegimenRow> = {}): RegimenRow => ({
  id: 'reg-1',
  drug_name: 'Apoquel',
  medication_item_id: null,
  started_at: '2026-05-01',
  ended_at: null,
  ...over,
})

const doseEvent = (
  occurred_at: string,
  opts: {
    adherence?: string | null
    medication_id?: string | null
    medication_item_id?: string | null
    brand?: string | null
    generic?: string | null
    paired_event_id?: string | null
  } = {},
): MedDoseEventRow => ({
  occurred_at,
  medication_administrations: {
    medication_id: opts.medication_id ?? null,
    medication_item_id: opts.medication_item_id ?? null,
    medication_items:
      opts.brand !== undefined || opts.generic !== undefined
        ? { generic_name: opts.generic ?? null, brand_name: opts.brand ?? null }
        : null,
    // Preserve an EXPLICIT null adherence (the B-174 in-doubt case); only default when
    // the caller omits it — `?? 'given'` would wrongly coerce a deliberate null.
    adherence: ('adherence' in opts ? opts.adherence : 'given') as string | null,
    paired_event_id: opts.paired_event_id ?? null,
  },
})

const noIntake = new Map<string, IntakeRating | null>()

Deno.test('mapMedDoseFacts — an administered regimen-linked dose is named by the regimen drug_name', () => {
  const facts = mapMedDoseFacts([regimen()], [doseEvent(ISO, { medication_id: 'reg-1', adherence: 'given' })], noIntake)
  assertEquals(facts, [{ occurredAt: ISO, drugLabel: 'Apoquel' }])
})

Deno.test('mapMedDoseFacts — missed / refused doses are NEVER counted (not on board)', () => {
  const facts = mapMedDoseFacts(
    [regimen()],
    [
      doseEvent(ISO, { medication_id: 'reg-1', adherence: 'missed' }),
      doseEvent(ISO, { medication_id: 'reg-1', adherence: 'refused' }),
    ],
    noIntake,
  )
  assertEquals(facts, [])
})

Deno.test('mapMedDoseFacts — the B-174 in-doubt combo dose (null adherence + refused vehicle) is dropped', () => {
  const mealIntake = new Map<string, IntakeRating | null>([['meal-1', 'refused']])
  const facts = mapMedDoseFacts(
    [regimen()],
    [doseEvent(ISO, { medication_id: 'reg-1', adherence: null, paired_event_id: 'meal-1' })],
    mealIntake,
  )
  assertEquals(facts, [], 'the carrier was refused → the drug was not delivered → not on board')
})

Deno.test('mapMedDoseFacts — a standalone null-adherence dose defaults to administered (counted)', () => {
  const facts = mapMedDoseFacts([regimen()], [doseEvent(ISO, { medication_id: 'reg-1', adherence: null })], noIntake)
  assertEquals(facts.length, 1)
})

Deno.test('mapMedDoseFacts — a partial dose is on board (counted)', () => {
  const facts = mapMedDoseFacts([regimen()], [doseEvent(ISO, { medication_id: 'reg-1', adherence: 'partial' })], noIntake)
  assertEquals(facts.length, 1)
})

Deno.test('mapMedDoseFacts — an ad-hoc dose (no regimen link) is named by the library item', () => {
  const facts = mapMedDoseFacts(
    [],
    [doseEvent(ISO, { medication_item_id: 'item-1', brand: 'Apoquel', generic: 'oclacitinib', adherence: 'given' })],
    noIntake,
  )
  assertEquals(facts, [{ occurredAt: ISO, drugLabel: 'Apoquel' }])
})

Deno.test('mapMedDoseFacts — an unnameable dose (no regimen, no library) is excluded', () => {
  assertEquals(mapMedDoseFacts([], [doseEvent(ISO, { adherence: 'given' })], noIntake), [])
})

Deno.test('mapMedDoseFacts — a dose whose regimen is absent from the set and has no library item is excluded', () => {
  assertEquals(mapMedDoseFacts([], [doseEvent(ISO, { medication_id: 'reg-x', adherence: 'given' })], noIntake), [])
})

Deno.test('mapMedDoseFacts — no doses → no facts', () => {
  assertEquals(mapMedDoseFacts([regimen()], [], noIntake), [])
})

// ── EN-F wiring (Engines v3 PR-11a) ─────────────────────────────────────────────────────
// The handler has no fake-client harness, so its three Engines v3 wirings are pinned on
// the source; each rule itself is tested where it lives (engineStamps.test.ts,
// standDown.test.ts). Proven by mutation when written: dropping any one of them reds this.

Deno.test('EN-F wiring — the prior row is read with its flags, and minting is gated on them', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  // PR-11b moved the gate into the pure pipeline; the read stays in the shell. Both halves
  // are pinned where they now live: the shell selects the stamp and hands it over, and the
  // pipeline gates the prior on it (behaviour: signalPipeline.test.ts).
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  const priorRead = src.slice(src.indexOf(".from('ai_signals')"), src.indexOf('runSignalPipeline({'))
  assertStrictEquals(/\.select\('[^']*\bengine_flags\b[^']*'\)/.test(priorRead), true, 'the prior read no longer selects engine_flags')
  assertStrictEquals(/engineFlags:\s*priorRow\.engine_flags\b/.test(priorRead), true, 'the prior read no longer hands its flags to the pipeline')
  const pipeline = blankComments(await Deno.readTextFile(new URL('./pipeline.ts', import.meta.url)))
  assertStrictEquals(
    /priorForStandDowns\(\s*readPriorEntries\(priorSignal\.findings\),\s*standDownMintAllowed\(priorSignal\.engineFlags,\s*engineFlags,\s*SIGNAL_ENGINE_KEYS\),?\s*\)/
      .test(pipeline),
    true,
    'the prior payload no longer passes through the EN-F gate',
  )
  // The hand-over itself (code review, PR-11b): dropping `prior` or the flags from the call
  // passes every pin above and mints no stand-down, or gates on nothing.
  const call = src.slice(src.indexOf('runSignalPipeline({'), src.indexOf('careRecord:', src.indexOf('runSignalPipeline({')))
  for (const field of ['prior', 'nowMs', 'engineFlags']) {
    assertStrictEquals(new RegExp(`\\b${field},`).test(call), true, `the shell no longer hands the pipeline its ${field}`)
  }
  assertStrictEquals(/payload\.standDownError !== null\)\s*\{\s*console\.warn\(/.test(src), true, 'a stand-down failure is no longer logged')
  for (const [file, text] of [['index.ts', src], ['pipeline.ts', pipeline]]) {
    assertStrictEquals(/prior = readPriorEntries\(/.test(text), false, `an ungated prior assignment is back in ${file}`)
  }
})

Deno.test('CUL-1663 wiring — both ways the prior read can fail say so, and the pipeline is told', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  // The rule lives in careState.ts (careState.test.ts, signalPipeline.test.ts); the shell's half
  // is that an error AND a throw each set the flag, a missing row does not, and the call hands it over.
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  const read = src.slice(src.indexOf('let priorReadFailed'), src.indexOf('runSignalPipeline({'))
  assertStrictEquals(/^let priorReadFailed = false\n/.test(read), true, 'the flag no longer starts false (a missing row is not a failed read)')
  const errorBranch = read.slice(read.indexOf('if (priorError) {'), read.indexOf('} else if (priorRow)'))
  assertStrictEquals(/\bpriorReadFailed = true\b/.test(errorBranch), true, 'a read error no longer sets the flag')
  const catchBranch = read.slice(read.indexOf('} catch (priorErr) {'))
  assertStrictEquals(/\bpriorReadFailed = true\b/.test(catchBranch), true, 'a thrown read no longer sets the flag')
  assertStrictEquals((read.match(/\bpriorReadFailed = true\b/g) ?? []).length, 2, 'the flag is set somewhere other than the two failure branches')
  const call = src.slice(src.indexOf('runSignalPipeline({'), src.indexOf('careRecord:', src.indexOf('runSignalPipeline({')))
  assertStrictEquals(/\bpriorReadFailed,/.test(call), true, 'the shell no longer hands the pipeline the failed read')
  const pipeline = blankComments(await Deno.readTextFile(new URL('./pipeline.ts', import.meta.url)))
  assertStrictEquals(/priorReadFailed: args\.priorReadFailed,/.test(pipeline), true, 'the pipeline no longer hands the care step the failed read')
})

Deno.test('EN-F wiring — the flag is read for the pet\'s owner, and the cache row carries the stamps', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  assertStrictEquals(/readEngineFlags\(supabase,[^)]*pet\.user_id/.test(src), true, 'the flag is not read for the pet\'s owner')
  const save = src.slice(src.indexOf('await saveSignal(supabase, {'))
  assertStrictEquals(/\bstamps: signalStampValues\(engineFlags, fingerprint\)/.test(save.slice(0, save.indexOf('})'))), true, 'the cache row lost its stamps')
})

// ── CUL-2844: the row is stamped when the build starts reading ───────────────────────────
// Home's backstops (lib/signal.ts `landedReadRebuildKey`, lib/vetVisits.ts `visitMovedNearBuild`)
// call a change at or after `generated_at` unseen. Stamped by the column's NOW() at the insert, a
// change landing early in a build slower than LANDED_READ_RACE_MS sorted as seen and Home kept the
// old warning. CUL-3563: the instant is the database's, asked for beside the sign-in check, or this
// server's when there is no answer. saveOnce.test.ts runs the handler over both; the order of every
// read against it is pinned here on the source. The backstops' behaviour over a slow build is
// proven in lib/readCopy.test.ts and lib/vetVisits tests.
Deno.test('CUL-2844 — generated_at is the instant taken before the build\'s first read', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  const save = src.slice(src.indexOf('await saveSignal(supabase, {'))
  const fields = save.slice(0, save.indexOf('})'))
  assertStrictEquals(/\bgenerated_at:\s*start\.iso,/.test(fields), true, 'the cache row is no longer stamped with the build\'s start')
  const handler = src.slice(src.indexOf('async function buildSignal('))
  const asked = handler.indexOf('askBuildStart(supabase)')
  const start = handler.indexOf('const start = buildStartFrom(')
  const stamp = handler.indexOf('const nowMs = start.ms')
  assertStrictEquals(asked > 0 && start > asked && stamp > start, true, 'the handler no longer takes nowMs from the start it asked for')
  assertStrictEquals((handler.match(/\bbuildStartFrom\(|\bstart = /g) ?? []).length, 2, 'the start is taken more than once')
  assertStrictEquals((handler.match(/\bconst nowMs\b|\bnowMs = /g) ?? []).length, 1, 'nowMs is taken or reassigned more than once')
  // Every read of the database comes after the stamp: the gate config, the usage read, the pulls
  // and the prior row. The sign-in check reads no record and runs beside the ask.
  for (const call of ['readGateConfig(', 'readUsage(', ".from('pets')", ".from('ai_signals')"]) {
    const at = handler.indexOf(call)
    assertStrictEquals(at > stamp, true, `${call} runs before the stamp is taken`)
  }
})

// ── CUL-1099 (Engines v3 PR-22a): the dose pull resolves, and the engine stays dark to it ──
// The adversarial pass found the dose lanes can suppress a true food correlate and add claims,
// so turning them on is CUL-1425's, behind an Engines key. Until then the pull is READ (so a
// failure throws like every pull) and the pipeline is handed nothing, which is the output
// production has shown since June. Pinned on the source, as the EN-F wirings above are.
Deno.test('CUL-1099 — the dose pull names its FK, throws on failure, and feeds the engine nothing yet', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  assertStrictEquals(
    src.includes('medication_administrations!medication_administrations_event_id_fkey('),
    true,
    'the dose embed lost its FK hint (PGRST201 on the live API)',
  )
  assertStrictEquals(/readDosesAsToday|isAmbiguousEmbed/.test(src), false, 'an error-as-empty dose wrapper is back')
  // Dark: CUL-1425 flips this through a registered Engines key, never by editing the constant.
  assertStrictEquals(SIGNAL_DOSE_LANES_ON, false, 'the dose lanes were turned on outside an Engines key')
  const call = src.slice(src.indexOf('runSignalPipeline({'), src.indexOf('careRecord:', src.indexOf('runSignalPipeline({')))
  assertStrictEquals(/doseEvents: SIGNAL_DOSE_LANES_ON \? doseEventsPull\.rows : \[\],/.test(call), true, 'the pipeline is handed dose rows ungated')
  const incomplete = src.slice(src.indexOf('incompletePullNames({'), src.indexOf('incidentAnalyses:', src.indexOf('incompletePullNames({')))
  assertStrictEquals(/\.\.\.\(SIGNAL_DOSE_LANES_ON \? \{ doseEvents: doseEventsPull \} : \{\}\)/.test(incomplete), true, 'an unread dose pull can mark the record incomplete')
})

// ── EN-10's reads (Engines v3 PR-22, CUL-1420) ─────────────────────────────────────────
// The shell reads `vet_visits` and the logging pull only while engines_v3_en10 is on, by one
// column, and fails toward no lines. The gate and the prompt rule are pinned on the source;
// the reads themselves run against a fake client that records every call.

type Call = { table: string; ops: [string, unknown[]][] }
function fakeClient(answer: (c: Call) => { data: unknown; error: unknown; count?: number }) {
  const calls: Call[] = []
  const client = {
    from(table: string) {
      const call: Call = { table, ops: [] }
      calls.push(call)
      const builder: Record<string, unknown> = {}
      for (const op of ['select', 'eq', 'neq', 'is', 'lt', 'lte', 'gte', 'order', 'limit', 'range', 'in', 'maybeSingle']) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, args])
          return builder
        }
      }
      builder.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        Promise.resolve().then(() => answer(call)).then(res, rej)
      return builder
    },
  }
  return { client: client as unknown as Parameters<typeof readCareContextFacts>[0], calls }
}
const LOOKBACK = '2026-04-01T00:00:00.000Z'
const LOGGED = [{ id: 'e1', occurred_at: '2026-09-20T09:00:00.000Z' }, { id: 'e2', occurred_at: '2026-09-21T09:00:00.000Z' }]

Deno.test('EN-10 reads — one column of the last visit before today, and every event but a look', async () => {
  const { client, calls } = fakeClient((c) =>
    c.table === 'vet_visits' ? { data: [{ visited_at: '2026-09-16' }], error: null } : { data: LOGGED, error: null, count: 2 },
  )
  const facts = await readCareContextFacts(client, 'pet-1', LOOKBACK, '2026-09-27')
  assertEquals(facts, {
    lastVisitOn: '2026-09-16', lastContactOn: '2026-09-16', loggedAt: LOGGED.map((r) => r.occurred_at), readSinceIso: LOOKBACK,
  })
  const visit = calls.find((c) => c.table === 'vet_visits')!
  assertEquals(visit.ops, [
    ['select', ['visited_at']],
    ['eq', ['pet_id', 'pet-1']],
    ['is', ['deleted_at', null]],
    ['eq', ['channel', 'in_clinic']],
    ['lt', ['visited_at', '2026-09-27']],
    ['order', ['visited_at', { ascending: false }]],
    ['limit', [1]],
  ])
  const events = calls.find((c) => c.table === 'events')!
  assertEquals(events.ops.filter(([op]) => op !== 'range').slice(0, 5), [
    ['select', ['id, occurred_at', { count: 'exact' }]],
    ['eq', ['pet_id', 'pet-1']],
    ['neq', ['event_type', 'check_in']],
    ['is', ['deleted_at', null]],
    ['gte', ['occurred_at', LOOKBACK]],
  ])
  // CUL-2765: the second vet_visits read is the contact read for masking, every channel.
  const contact = calls.filter((c) => c.table === 'vet_visits')[1]
  assertEquals(contact.ops, [
    ['select', ['visited_at']],
    ['eq', ['pet_id', 'pet-1']],
    ['is', ['deleted_at', null]],
    ['lt', ['visited_at', '2026-09-27']],
    ['order', ['visited_at', { ascending: false }]],
    ['limit', [1]],
  ])
  assertEquals(calls.map((c) => c.table).sort(), ['events', 'vet_visits', 'vet_visits'])
})

// CUL-2765 Vet contacts AC 10 — the care context's visit date is an EXAM's. A phone call
// yesterday sets no visit date. The fake EVALUATES the chain's filters over a table that holds
// both rows, so the test drives the read's real predicate rather than a canned answer: delete
// the `.eq('channel', 'in_clinic')` and the call's day comes back.
function evaluatingClient(rows: Record<string, unknown>[]) {
  return fakeClient((c) => {
    if (c.table !== 'vet_visits') return { data: LOGGED, error: null, count: 2 }
    let out = rows.slice()
    for (const [op, args] of c.ops) {
      const [col, val] = args as [string, unknown]
      if (op === 'eq') out = out.filter((r) => r[col] === val)
      if (op === 'is') out = out.filter((r) => (r[col] ?? null) === val)
      if (op === 'lt') out = out.filter((r) => String(r[col]) < String(val))
      if (op === 'order') out.sort((a, b) => (String(a[col]) < String(b[col]) ? 1 : -1))
      if (op === 'limit') out = out.slice(0, Number(args[0]))
    }
    return { data: out.map((r) => ({ visited_at: r.visited_at })), error: null }
  })
}

Deno.test('CUL-2765 AC 10 — a phone contact yesterday sets no visit date; the exam before it does', async () => {
  const exam = { pet_id: 'pet-1', visited_at: '2026-09-18', deleted_at: null, channel: 'in_clinic' }
  const call = { pet_id: 'pet-1', visited_at: '2026-11-13', deleted_at: null, channel: 'phone' }
  const facts = await readCareContextFacts(evaluatingClient([exam, call]).client, 'pet-1', LOOKBACK, '2026-11-14')
  assertStrictEquals(facts?.lastVisitOn, '2026-09-18')
  // ...and the call still masks (R5): it is the last CONTACT, read for masking only.
  assertStrictEquals(facts?.lastContactOn, '2026-11-13')
  // Every remote channel, and nothing else on record: no visit date at all.
  for (const channel of ['phone', 'text', 'email']) {
    const only = await readCareContextFacts(
      evaluatingClient([{ ...call, channel }]).client, 'pet-1', LOOKBACK, '2026-11-14',
    )
    assertStrictEquals(only?.lastVisitOn, null, channel)
    assertStrictEquals(only?.lastContactOn, '2026-11-13', channel)
  }
  // Non-vacuity: the same fake hands back an exam yesterday, so the filter is what dropped the call.
  const examYesterday = await readCareContextFacts(
    evaluatingClient([{ ...call, channel: 'in_clinic' }]).client, 'pet-1', LOOKBACK, '2026-11-14',
  )
  assertStrictEquals(examYesterday?.lastVisitOn, '2026-11-13')
})

Deno.test('EN-10 reads — no visit on record is an answer; a failed visit read or a short pull is no lines', async () => {
  const none = await readCareContextFacts(
    fakeClient((c) => (c.table === 'vet_visits' ? { data: [], error: null } : { data: LOGGED, error: null, count: 2 })).client,
    'pet-1', LOOKBACK, '2026-09-27',
  )
  assertStrictEquals(none?.lastVisitOn, null)
  const failed = await readCareContextFacts(
    fakeClient((c) => (c.table === 'vet_visits' ? { data: null, error: { message: 'x' } } : { data: LOGGED, error: null, count: 2 })).client,
    'pet-1', LOOKBACK, '2026-09-27',
  )
  assertStrictEquals(failed, null)
  // CUL-2765: the CONTACT read failing alone is no lines too, never lines without its masking.
  const contactFailed = await readCareContextFacts(
    fakeClient((c) => {
      if (c.table !== 'vet_visits') return { data: LOGGED, error: null, count: 2 }
      const exam = c.ops.some(([op, args]) => op === 'eq' && (args as unknown[])[0] === 'channel')
      return exam ? { data: [{ visited_at: '2026-09-16' }], error: null } : { data: null, error: { message: 'x' } }
    }).client,
    'pet-1', LOOKBACK, '2026-09-27',
  )
  assertStrictEquals(contactFailed, null)
  // The count says 5 rows exist and the read returned 2: incomplete, so no lines.
  const short = await readCareContextFacts(
    fakeClient((c) => (c.table === 'vet_visits' ? { data: [], error: null } : { data: LOGGED, error: null, count: 5 })).client,
    'pet-1', LOOKBACK, '2026-09-27',
  )
  assertStrictEquals(short, null)
  const thrown = await readCareContextFacts(
    fakeClient(() => { throw new Error('network') }).client,
    'pet-1', LOOKBACK, '2026-09-27',
  )
  assertStrictEquals(thrown, null)
})

Deno.test('EN-8 reads — every weigh-in on the record, whatever its age (CUL-3478), with its source, and the birthday; a failed or partial read is no lane', async () => {
  const { readWeightFacts } = await import('./index.ts')
  const ROWS = [
    { id: 'w2', weight_kg: 3.73, source: 'clinic', source_basis: 'owner', created_at: '2026-09-16T22:55:00.000Z', events: { occurred_at: '2026-09-16T22:51:00.000Z' } },
    { id: 'w1', weight_kg: '4.40', source: 'home_scale', source_basis: 'legacy', created_at: '2026-06-15T09:01:00.000Z', events: { occurred_at: '2026-06-15T09:00:00.000Z' } },
    // Dropped, never guessed: an unknown source, a non-positive weight, a missing parent.
    { id: 'w0', weight_kg: 4.1, source: 'scale', source_basis: 'entry', events: { occurred_at: '2026-06-01T09:00:00.000Z' } },
    { id: 'wz', weight_kg: 0, source: 'home_scale', source_basis: 'entry', events: { occurred_at: '2026-06-02T09:00:00.000Z' } },
    { id: 'wn', weight_kg: 4.2, source: 'home_scale', source_basis: 'entry', events: null },
  ]
  const { client, calls } = fakeClient((c) =>
    c.table === 'pets' ? { data: { date_of_birth: '2023-09-01' }, error: null } : { data: ROWS, error: null, count: ROWS.length },
  )
  const facts = await readWeightFacts(client, 'pet-1')
  assertEquals(facts, {
    readings: [
      { kg: 3.73, occurredAt: '2026-09-16T22:51:00.000Z', source: 'clinic', sourceBasis: 'owner', createdAt: '2026-09-16T22:55:00.000Z' },
      { kg: 4.4, occurredAt: '2026-06-15T09:00:00.000Z', source: 'home_scale', sourceBasis: 'legacy', createdAt: '2026-06-15T09:01:00.000Z' },
    ],
    dateOfBirth: '2023-09-01',
  })
  const w = calls.find((c) => c.table === 'weight_checks')!
  assertEquals(w.ops.filter(([op]) => op !== 'range'), [
    ['select', ['id, weight_kg, source, source_basis, created_at, events!inner(occurred_at)', { count: 'exact' }]],
    ['eq', ['pet_id', 'pet-1']],
    ['is', ['events.deleted_at', null]],
    ['order', ['created_at', { ascending: false }]],
    ['order', ['id', { ascending: false }]],
  ])
  // A partial pull (the count says more rows exist) and a failed read are no lane, never part of one.
  const partial = await readWeightFacts(
    fakeClient((c) => (c.table === 'pets' ? { data: { date_of_birth: null }, error: null } : { data: ROWS.slice(0, 1), error: null, count: 9 })).client,
    'pet-1',
  )
  assertStrictEquals(partial, null)
  const failed = await readWeightFacts(
    fakeClient((c) => (c.table === 'pets' ? { data: null, error: { message: 'x' } } : { data: ROWS, error: null, count: ROWS.length })).client,
    'pet-1',
  )
  assertStrictEquals(failed, null)
  const thrown = await readWeightFacts(fakeClient(() => { throw new Error('network') }).client, 'pet-1')
  assertStrictEquals(thrown, null)
})

Deno.test('CUL-2652 reads — the appointments by date (and, CUL-2793, a phantom flag from the reason); a failed or short read takes every answer and booking away', async () => {
  const { readCareRecord } = await import('./index.ts')
  const { EMPTY_CARE_RECORD } = await import('./careState.ts')
  const NOW = Date.parse('2026-11-07T23:00:00.000Z')
  const APPTS = [
    { id: 'a1', scheduled_at: '2026-11-14T15:00:00+00:00', cancelled_at: null, deleted_at: null, reason: 'Annual exam, the lump on her leg', vet_visit_id: null },
    { id: 'a2', scheduled_at: '2026-11-12T15:00:00+00:00', cancelled_at: null, deleted_at: null, reason: ' Recheck ', vet_visit_id: null },
    { id: 'a3', scheduled_at: '2026-11-10T15:00:00+00:00', cancelled_at: null, deleted_at: null, reason: null, vet_visit_id: null },
  ]
  const answer = (appt: { data: unknown; error: unknown; count?: number }) => (c: Call) =>
    c.table === 'vet_appointments' ? appt : { data: [], error: null, count: 0 }
  const { client, calls } = fakeClient(answer({ data: APPTS, error: null, count: 3 }))
  const rec = await readCareRecord(client, 'pet-1', LOOKBACK, NOW)
  // CUL-2793: the reason is reduced to one boolean at the mapping line; its text goes no further.
  assertEquals(rec.appointments, [
    { id: 'a1', scheduledAt: '2026-11-14T15:00:00+00:00', cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' },
    { id: 'a2', scheduledAt: '2026-11-12T15:00:00+00:00', cancelledAt: null, deletedAt: null, possibleRecheckPhantom: true, attendance: 'unlinked' },
    { id: 'a3', scheduledAt: '2026-11-10T15:00:00+00:00', cancelledAt: null, deletedAt: null, possibleRecheckPhantom: false, attendance: 'unlinked' },
  ])
  assertStrictEquals(JSON.stringify(rec).includes('lump'), false, 'no reason text reaches the care record')
  const a = calls.find((c) => c.table === 'vet_appointments')!
  assertEquals(a.ops.filter(([op]) => op !== 'range'), [
    // Never the questions, the clinic, the vet or the notes (AC 10). The reason only for CUL-2793's
    // phantom flag (PM go, 2026-11-15); the visit link only for CUL-2829's attendance (PM go,
    // 2026-11-20), resolved to one of three words below.
    ['select', ['id, scheduled_at, cancelled_at, deleted_at, reason, vet_visit_id', { count: 'exact' }]],
    ['eq', ['pet_id', 'pet-1']],
    // From the Signal's lookback (ruling A reads back to the course's onset).
    ['gte', ['scheduled_at', LOOKBACK]],
    ['order', ['scheduled_at', { ascending: false }]],
    ['order', ['id', { ascending: false }]],
  ])
  // A short read (the count says 5 exist) or a failed one is the empty record: no booking quiets anything.
  assertEquals(await readCareRecord(fakeClient(answer({ data: APPTS, error: null, count: 5 })).client, 'pet-1', LOOKBACK, NOW), EMPTY_CARE_RECORD)
  assertEquals(await readCareRecord(fakeClient(answer({ data: null, error: { message: 'x' } })).client, 'pet-1', LOOKBACK, NOW), EMPTY_CARE_RECORD)
  // vet_appointments is read inside readCareRecord and nowhere else in the shell.
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  assertStrictEquals(src.split(".from('vet_appointments')").length - 1, 1)
  assertStrictEquals(src.slice(src.indexOf('export async function readCareRecord(')).includes(".from('vet_appointments')"), true)
})

Deno.test('CUL-2841 / CUL-2934 A reads — each visit answer carries its visit\'s channel and current day; a link the read did not return is null; a short or failed visit read empties the record', async () => {
  const { readCareRecord } = await import('./index.ts')
  const { EMPTY_CARE_RECORD } = await import('./careState.ts')
  const NOW = Date.parse('2026-09-30T21:00:00.000Z')
  const ack = (id: string, source: string, vetVisitId: string | null) =>
    ({ id, symptom_type: 'vomit', source, anchor_on: '2026-09-18', vet_visit_id: vetVisitId, diet_trial_id: null, medication_id: null, retracts: null, created_at: '2026-09-18T20:00:00.000Z' })
  const ACKS = [
    ack('exam', 'visit_answer', 'v-exam'),
    ack('call', 'visit_answer', 'v-call'),
    ack('tick', 'at_vet_tick', 'v-gone'),
    ack('unlinked', 'visit_answer', null),
    ack('missing', 'visit_answer', 'v-missing'),
    ack('knows', 'my_vet_knows', null),
  ]
  // v-call was re-dated after its answer (Sep 18 → Sep 16): the fact carries the day it holds NOW.
  const VISITS = [
    { id: 'v-exam', channel: 'in_clinic', deleted_at: null, visited_at: '2026-09-18' },
    { id: 'v-call', channel: 'phone', deleted_at: null, visited_at: '2026-09-16' },
    { id: 'v-gone', channel: 'in_clinic', deleted_at: '2026-09-20T10:00:00.000Z', visited_at: null },
  ]
  const answer = (visits: { data: unknown; error: unknown; count?: number }) => (c: Call) =>
    c.table === 'care_acknowledgements' ? { data: ACKS, error: null, count: ACKS.length }
      : c.table === 'vet_visits' ? visits
      : { data: [], error: null, count: 0 }
  const { client, calls } = fakeClient(answer({ data: VISITS, error: null, count: VISITS.length }))
  const rec = await readCareRecord(client, 'pet-1', LOOKBACK, NOW)
  assertEquals(rec.acknowledgements.map((a) => [a.id, a.visit]), [
    ['exam', { channel: 'in_clinic', deleted: false, visitedOn: '2026-09-18' }],
    ['call', { channel: 'phone', deleted: false, visitedOn: '2026-09-16' }],
    ['tick', { channel: 'in_clinic', deleted: true, visitedOn: null }],
    ['unlinked', null],
    ['missing', null],
    ['knows', null],
  ])
  const ackCall = calls.find((c) => c.table === 'care_acknowledgements')!
  assertEquals(ackCall.ops[0], ['select', ['id, symptom_type, source, anchor_on, vet_visit_id, diet_trial_id, medication_id, retracts, created_at', { count: 'exact' }]])
  const v = calls.filter((c) => c.table === 'vet_visits')
  assertStrictEquals(v.length, 1, 'one visit read')
  assertEquals(v[0].ops.filter(([op]) => op !== 'range'), [
    // The channel, the tombstone and the day only (CUL-2934 A): never a clinic, a vet, a reason or a note.
    ['select', ['id, channel, deleted_at, visited_at', { count: 'exact' }]],
    ['eq', ['pet_id', 'pet-1']],
    ['in', ['id', ['v-exam', 'v-call', 'v-gone', 'v-missing']]],
    ['order', ['visited_at', { ascending: false }]],
    ['order', ['id', { ascending: false }]],
  ])
  // A short visit read (the count says more exist) or a failed one empties the record: no answer
  // of any source quiets anything on a read that did not answer.
  assertEquals(await readCareRecord(fakeClient(answer({ data: VISITS, error: null, count: 9 })).client, 'pet-1', LOOKBACK, NOW), EMPTY_CARE_RECORD)
  assertEquals(await readCareRecord(fakeClient(answer({ data: null, error: { message: 'x' } })).client, 'pet-1', LOOKBACK, NOW), EMPTY_CARE_RECORD)
  // No visit answer: no visit read at all.
  const quiet = fakeClient((c) => (c.table === 'care_acknowledgements' ? { data: [ack('knows', 'my_vet_knows', null)], error: null, count: 1 } : { data: [], error: null, count: 0 }))
  await readCareRecord(quiet.client, 'pet-1', LOOKBACK, NOW)
  assertStrictEquals(quiet.calls.some((c) => c.table === 'vet_visits'), false)
})

Deno.test('CUL-2829 reads — an appointment\'s attendance link resolves to unlinked, exam or not_exam in the one visit read', async () => {
  const { readCareRecord } = await import('./index.ts')
  const NOW = Date.parse('2026-11-07T23:00:00.000Z')
  const appt = (id: string, link: string | null) => ({ id, scheduled_at: '2026-11-03T15:00:00+00:00', cancelled_at: null, deleted_at: null, reason: null, vet_visit_id: link })
  const APPTS = [appt('none', null), appt('exam', 'v-exam'), appt('call', 'v-call'), appt('gone', 'v-gone'), appt('null', 'v-null'), appt('missing', 'v-missing')]
  const VISITS = [
    { id: 'v-exam', channel: 'in_clinic', deleted_at: null },
    { id: 'v-call', channel: 'text', deleted_at: null },
    { id: 'v-gone', channel: 'in_clinic', deleted_at: '2026-11-04T10:00:00.000Z' },
    { id: 'v-null', channel: null, deleted_at: null },
  ]
  const { client, calls } = fakeClient((c: Call) =>
    c.table === 'vet_appointments' ? { data: APPTS, error: null, count: APPTS.length }
      : c.table === 'vet_visits' ? { data: VISITS, error: null, count: VISITS.length }
      : { data: [], error: null, count: 0 })
  const rec = await readCareRecord(client, 'pet-1', LOOKBACK, NOW)
  assertEquals(rec.appointments.map((a) => [a.id, a.attendance]), [
    ['none', 'unlinked'], ['exam', 'exam'], ['call', 'not_exam'], ['gone', 'not_exam'], ['null', 'not_exam'], ['missing', 'not_exam'],
  ])
  // The link id is reduced at the mapping line and goes no further.
  assertStrictEquals(JSON.stringify(rec).includes('v-exam'), false, 'no visit id reaches the care record')
  const v = calls.filter((c) => c.table === 'vet_visits')
  assertStrictEquals(v.length, 1, 'one visit read, shared with the answers')
  assertEquals(v[0].ops.find(([op]) => op === 'in'), ['in', ['id', ['v-exam', 'v-call', 'v-gone', 'v-null', 'v-missing']]])
})

Deno.test('EN-10 wiring — flag-off makes neither read, and the facts reach the pipeline', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  // The one call site, behind the key.
  assertStrictEquals(src.split('readCareContextFacts(').length - 1, 2, 'readCareContextFacts is defined once and called once')
  assertStrictEquals(
    /isEngineKeyOn\(engineFlags, 'engines_v3_en10'\) \|\| en9On\s*\?\s*await readCareContextFacts\(/.test(src),
    true,
    'the EN-10 reads are no longer behind engines_v3_en10 (or EN-9\'s key, which counts over them)',
  )
  // EN-9 (PR-23): the care record is read behind its key and the facts, and handed in whole.
  assertStrictEquals(/const en9On = isEngineKeyOn\(engineFlags, 'engines_v3_en9'\)/.test(src), true, 'EN-9\'s key is no longer read')
  assertStrictEquals(
    /en9On && careContextFacts !== null\s*\?\s*await readCareRecord\(/.test(src),
    true,
    'the care-record reads are no longer behind engines_v3_en9',
  )
  assertStrictEquals(src.split('readCareRecord(').length - 1, 2, 'readCareRecord is defined once and called once')
  const call = src.slice(src.indexOf('runSignalPipeline({'), src.indexOf('})', src.indexOf('runSignalPipeline({')))
  assertStrictEquals(/\bcareContextFacts,/.test(call), true, 'the shell no longer hands the pipeline its EN-10 facts')
  assertStrictEquals(/\bcareRecord,/.test(call), true, 'the shell no longer hands the pipeline its care record')
  // EN-8 (PR-19, CUL-1413): the weigh-ins are read behind their key, once, and handed in.
  assertStrictEquals(
    /const en8On = isEngineKeyOn\(engineFlags, 'engines_v3_en8'\)/.test(src) && /en8On \? await readWeightFacts\(/.test(src),
    true,
    'the weight reads are no longer behind engines_v3_en8',
  )
  assertStrictEquals(src.split('readWeightFacts(').length - 1, 2, 'readWeightFacts is defined once and called once')
  assertStrictEquals(src.split(".from('weight_checks')").length - 1, 1, 'weight_checks is read outside readWeightFacts')
  assertStrictEquals(/\bweightFacts,/.test(call), true, 'the shell no longer hands the pipeline its weight facts')
  // A failed weight read under the key makes the run incomplete, so a shown card is carried.
  assertStrictEquals(
    // Q14 (CUL-772) wraps the list in withUnsentRows; the weight arm inside it is unchanged.
    /const incompletePulls = withUnsentRows\(\s*en8On && weightFacts === null \? \[\.\.\.readPulls, 'weights'\] : readPulls,/.test(src),
    true,
    'a failed weight read no longer marks the run incomplete',
  )
  // EN-11 (PR-32, CUL-1141) and EN-5 (PR-30s, CUL-1725): the fingerprint hashes the config the
  // pipeline detects with, through the ONE function the pipeline also calls (signalDetectionConfig),
  // so the two sites cannot pick different configs. Its key reads are pinned in pipeline.test.ts.
  assertStrictEquals(
    /config:\s*signalDetectionConfig\(engineFlags\)/.test(src),
    true,
    'the fingerprint no longer hashes the config the pipeline detects with',
  )
  // vet_visits is read twice inside readCareContextFacts since CUL-2765, the exam's day (the
  // visit line) and the last contact's (masking only), and once inside readCareRecord since
  // CUL-2841 (an answer's visit channel). Nowhere else in the shell.
  const start = src.indexOf('export async function readCareContextFacts(')
  const fn = src.slice(start, src.indexOf('\nexport ', start + 1))
  const recStart = src.indexOf('export async function readCareRecord(')
  const rec = src.slice(recStart, src.indexOf('\nasync function readCareHistory(', recStart))
  assertStrictEquals(src.split(".from('vet_visits')").length - 1, 3)
  assertStrictEquals(fn.split(".from('vet_visits')").length - 1, 2)
  assertStrictEquals(rec.split(".from('vet_visits')").length - 1, 1)
})

Deno.test('EN-10 — Ask\'s rule 10 is in the phrasing and summary prompts', async () => {
  const { PHRASING_SYSTEM } = await import('./phrasing.ts')
  const { SUMMARY_SYSTEM } = await import('./summary.ts')
  for (const [name, prompt] of [['phrasing', PHRASING_SYSTEM], ['summary', SUMMARY_SYSTEM]] as const) {
    assertStrictEquals(prompt.includes('VISITS, CARE AND TREATMENTS'), true, name)
    assertStrictEquals(prompt.includes('DATED FACT beside a COUNT'), true, name)
    assertStrictEquals(prompt.includes('under control'), true, name)
    assertStrictEquals(prompt.includes('helping or working'), true, name)
  }
})


// ── CUL-1630: the summary's one model call sits behind the safety gate ─────────────────────
// summary.ts says safety summaries are template-only by PM ruling and that `modelMayPhraseSummary`
// is the one gate the Edge Function asks. The gate's logic is tested in summary.test.ts; this pins
// the wiring, which the adversarial pass bypassed (`if (!SUMMARY_MODEL_PHRASING_ENABLED)`) with
// every suite green. Proven by that mutation when written.
Deno.test('CUL-1630 — the summary model call is reached only past modelMayPhraseSummary', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  const start = src.indexOf('async function phraseSummaryText(')
  assertStrictEquals(start >= 0, true, 'phraseSummaryText is gone: re-point this pin')
  const body = src.slice(start, src.indexOf('api.anthropic.com', start))
  assertStrictEquals(
    /if \(!modelMayPhraseSummary\(packet, SUMMARY_MODEL_PHRASING_ENABLED\)\) \{\s*return templated\s*\}/.test(body),
    true,
    'the summary reaches the model without the safety gate',
  )
  // One summary model request in the file, so a second path cannot skip the gate.
  assertStrictEquals(src.split('system: SUMMARY_SYSTEM').length - 1, 1, 'a second summary model request exists')
})

// ── CUL-552 PR 2: no recorded yes, no phrasing call; the Signal is never blank ─────────────
// D10 is the whole boundary, so the Signal's phrasing model joins the consent gate. Declined
// (a no, no row, a failed read) is the phrasing-flag-off path: every finding and the summary
// render their templates. The handler has no fake-client harness, so the wiring is pinned
// on the source, as the EN-F pins above are; the read's own rule is aiConsent.test.ts's.

Deno.test('CUL-552 — modelPhrasingAllowed needs the flag AND the owner\'s yes', () => {
  assertStrictEquals(modelPhrasingAllowed(true, true), true)
  assertStrictEquals(modelPhrasingAllowed(true, false), false)
  assertStrictEquals(modelPhrasingAllowed(false, true), false)
  assertStrictEquals(modelPhrasingAllowed(false, false), false)
})

Deno.test('CUL-552 wiring — consent is read service-role for the verified uid and decides every phrasing call', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  // The read: service-role, the uid getUser verified (never a body field).
  assertStrictEquals(
    /const consented = await readAiBoundaryConsent\(serviceClient\(\), user\.id\)/.test(src),
    true,
    'the consent read is not service-role for the verified uid',
  )
  assertStrictEquals(
    /const phrasingEnabled = modelPhrasingAllowed\(phrasingFlag, consented\)/.test(src),
    true,
    'phrasing is no longer decided by the flag AND consent',
  )
  // Every phrasing call receives the gated value, and phrasing is reached only after it.
  assertStrictEquals(/const phraseWithModel = phrasingEnabled && /.test(src), true, 'the finding phrasing no longer reads the gate')
  assertStrictEquals(/phraseFinding\(r\.finding, result\.petName, phraseWithModel\)/.test(src), true, 'a finding is phrased without the gate')
  assertStrictEquals(/phraseSummaryText\(result\.summaryPacket, phrasingEnabled, consentNow\)/.test(src), true, 'the summary is phrased without the gate')
  assertStrictEquals((src.match(/\bphraseFinding\(/g) ?? []).length, 2, 'a second phraseFinding call site exists')
  assertStrictEquals((src.match(/\bphraseSummaryText\(/g) ?? []).length, 2, 'a second phraseSummaryText call site exists')
  // Both functions return their template before any model request when the gate is shut,
  // and the file makes no other model request.
  for (const [name, ret] of [['phraseFinding', 'fallback'], ['phraseSummaryText', 'templated']] as const) {
    const start = src.indexOf(`async function ${name}(`)
    const body = src.slice(start, src.indexOf('api.anthropic.com', start))
    assertStrictEquals(new RegExp(`if \\(!phrasingEnabled\\) return ${ret}\\b`).test(body), true, `${name} reaches the model with the gate shut`)
    assertStrictEquals(/phrasingEnabled = true/.test(src.slice(start, start + 200)), false, `${name} defaults the gate open`)
  }
  assertStrictEquals(src.split('api.anthropic.com').length - 1, 2, 'a model request exists outside the two gated phrasing functions')
})

// ── CUL-2900: the yes is read again right before each send ─────────────────────────────────
// The read at 0b is as old as the detection pipeline by the time a phrasing call goes out. A
// revoke in between must stop the sends, so the owner's yes is re-read, service-role for the
// verified uid, after detection and before the finding batch, and again inside the summary's
// function right before its request. Pinned on the source, like CUL-552's wiring above.
Deno.test('CUL-2900 — consent is re-read after detection, before every phrasing send', async () => {
  const { blankComments } = await import('../_shared/sourceScan.testutil.ts')
  const src = blankComments(await Deno.readTextFile(new URL('./index.ts', import.meta.url)))
  const reread = 'const consentNow = () => readAiBoundaryConsent(serviceClient(), user.id)'
  assertStrictEquals(src.split(reread).length - 1, 1, 'the re-read is not service-role for the verified uid')
  // The finding batch: the fresh read is part of the gate every finding receives, and it sits
  // after detection and before the first phrasing call.
  assertStrictEquals(
    /const phraseWithModel = phrasingEnabled && result\.incompleteDisclosure === null && \(await consentNow\(\)\)/.test(src),
    true,
    'the finding phrasing does not re-read consent',
  )
  const detect = src.indexOf('const result = runSignalPipeline(')
  const at = src.indexOf(reread)
  const firstPhrase = src.indexOf('phraseFinding(r.finding')
  assertStrictEquals(detect >= 0 && detect < at && at < firstPhrase, true, 'the re-read is not between detection and the phrasing calls')
  // The summary: re-read inside the function, after its other gates and before its request.
  const start = src.indexOf('async function phraseSummaryText(')
  const body = src.slice(start, src.indexOf('api.anthropic.com', start))
  assertStrictEquals(/if \(!\(await consentNow\(\)\)\) return templated\s*try \{/.test(body), true, 'the summary request does not re-read consent right before it')
})
