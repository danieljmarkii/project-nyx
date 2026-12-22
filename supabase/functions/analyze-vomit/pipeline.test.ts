// EN-0's with-and-without pipeline diff (Engines v3 PR-13a, CUL-1130). Run with:
// deno test supabase/functions/analyze-vomit/
//
// The real vomit descriptor (reads, context builder, flag rule, copy, stamps) driven
// through the real shared pipeline, once with engines_v3_en0 off for the pet's owner and
// once on, over the same hand-built record. What lands in event_ai_analysis is compared:
// flag-off must be the shipped read word for word; flag-on may change the words and may
// ADD a warning, never remove one; a stored escalation is never lowered (CUL-1201).
//
// The fake answers the reads the way PostgREST does for the filters the descriptor sends
// (eq, is null, gte), so a read bound that is too narrow drops rows here exactly as it
// would in production: scenario C is the test that the widened bounds are wired in.
// Times are relative to the real clock because assembleContext reads Date.now().

import { assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { READ_DATED_SENTENCE, runIncidentAnalysis, type PipelineDeps, type SupabaseClient } from '../_shared/incident-analysis.ts'
import { buildCatPlantCompanion, buildCatPlantReadText, buildContextualReadText, buildDogPlantReadText, VOMIT_DESCRIPTOR, type VomitAnalysis } from './index.ts'

type Row = Record<string, unknown>
const H = 3_600_000
const EVENT_ID = 'evt-1'
const PET_ID = 'pet-1'
const OWNER = 'owner-1'

interface World {
  species: 'cat' | 'dog' | 'other'
  vomitMs: number
  others: { event_type: string; occurred_at: string; rating?: string | null }[]
  en0: boolean
  // EN-5 (PR-30): its key, and a meal read that answers with an error.
  en5?: boolean
  mealsError?: 'anchored'
  bowlError?: boolean
  // EN-5's question (PR-30q): the answers under this vomit the read returns, and a read that
  // answers with an error.
  answers?: { id: string; form: string; answer: string; answered_at: string }[]
  answersError?: boolean
  vision: VomitAnalysis
  row: Row | null
  writes: number
  // The next n writes to the analysis row fail (CUL-3210).
  failWrites?: number
}

const iso = (ms: number) => new Date(ms).toISOString()

// Migration 075: updated_at moves strictly forward on every UPDATE, and the pipeline holds
// each write to the version it read (CUL-2773). The fake keeps that contract.
let versionTick = 0
const nextVersion = (): string => `2026-01-01T00:00:00.${String(++versionTick).padStart(6, '0')}+00:00`
const versioned = (row: Row): Row => { row.updated_at ??= nextVersion(); return row }

class FakeQuery {
  private mode: 'select' | 'update' | 'upsert' = 'select'
  private values: Row = {}
  private filters: Row = {}
  private since: string | null = null
  private until: string | null = null
  private before: string | null = null
  private single = false
  constructor(private w: World, private table: string) {}
  select() { return this }
  eq(c: string, v: unknown) { this.filters[c] = v; return this }
  is() { return this }
  in() { return this }
  order() { return this }
  limit() { return this }
  gte(_c: string, v: string) { this.since = v; return this }
  lte(_c: string, v: string) { this.until = v; return this }
  lt(_c: string, v: string) { this.before = v; return this }
  maybeSingle() { this.single = true; return this }
  update(v: Row) { this.mode = 'update'; this.values = v; return this }
  private ignoreDuplicates = false
  upsert(v: Row, o?: { ignoreDuplicates?: boolean }) { this.mode = 'upsert'; this.values = v; this.ignoreDuplicates = o?.ignoreDuplicates === true; return this }
  then<T>(res: (r: { data: unknown; error: null }) => T, rej?: (e: unknown) => T) {
    return Promise.resolve().then(() => this.run()).then(res, rej)
  }
  private run(): { data: unknown; error: null } {
    const w = this.w
    if (this.table === 'events' && this.filters.id !== undefined) {
      return {
        data: {
          id: EVENT_ID, pet_id: PET_ID, event_type: 'vomit', occurred_at: iso(w.vomitMs), created_at: iso(w.vomitMs), deleted_at: null,
          pets: { name: 'Nyx', species: w.species, user_id: OWNER },
        },
        error: null,
      }
    }
    if (this.table === 'events' && this.filters.event_type === 'meal' && w.mealsError === 'anchored' && this.before !== null) {
      return { data: null, error: { message: 'meal read failed' } } as unknown as { data: unknown; error: null }
    }
    if (this.table === 'feeding_arrangements') {
      return (w.bowlError ? { data: null, error: { message: 'bowl read failed' } } : { data: [], error: null }) as { data: unknown; error: null }
    }
    if (this.table === 'events') {
      const all = [{ event_type: 'vomit', occurred_at: iso(w.vomitMs) }, ...w.others]
      const rows = all
        .filter((e) => e.event_type === this.filters.event_type)
        .filter((e) => this.since === null || Date.parse(e.occurred_at) >= Date.parse(this.since))
        .filter((e) => this.until === null || Date.parse(e.occurred_at) <= Date.parse(this.until))
        .filter((e) => this.before === null || Date.parse(e.occurred_at) < Date.parse(this.before))
        .map((e) => (e.event_type === 'meal' ? { occurred_at: e.occurred_at, meals: { intake_rating: e.rating ?? null } } : { id: 'x', occurred_at: e.occurred_at }))
      return { data: rows, error: null }
    }
    if (this.table === 'intake_checks') {
      return (w.answersError
        ? { data: null, error: { message: 'answers read failed' } }
        : { data: w.answers ?? [], error: null }) as { data: unknown; error: null }
    }
    if (this.table === 'event_attachments') return { data: [{ id: '0f8e7d6c-5b4a-4938-8271-605f4e3d2c1b', storage_path: 'pet-1/evt-1/0f8e7d6c-5b4a-4938-8271-605f4e3d2caa.jpg', created_at: '2020-06-01T00:00:00+00:00' }], error: null }
    if (this.table === 'app_config') {
      const on = (key: string) => ({ key, value: { enabled: false, allowlist: [OWNER] } })
      return { data: [...(w.en0 ? [on('engines_v3_en0')] : []), ...(w.en5 ? [on('engines_v3_en5')] : [])], error: null }
    }
    // CUL-552 PR 2: the owner has said yes; the declined branch is _shared/incident-analysis.pipeline.test.ts's.
    if (this.table === 'ai_consent') return { data: { granted: true }, error: null }
    // CUL-1835: one yes long before any event here, so the photo is read as these suites expect;
    // the held branch is _shared/incident-analysis.pipeline.test.ts's.
    if (this.table === 'ai_consent_events') return { data: [{ granted: true, decided_at: '2020-01-01T00:00:00+00:00' }], error: null }
    if (this.table !== 'event_ai_analysis') throw new Error(`unexpected table ${this.table}`)
    if (this.mode === 'select') return { data: w.row ? { ...versioned(w.row) } : null, error: null }
    if ((w.failWrites ?? 0) > 0) {
      w.failWrites!--
      return { data: null, error: { message: 'write failed' } } as unknown as { data: unknown; error: null }
    }
    w.writes++
    if (this.mode === 'update') {
      if (!w.row) return { data: [], error: null }
      if (this.filters.updated_at !== undefined && this.filters.updated_at !== w.row.updated_at) return { data: [], error: null }
      Object.assign(w.row, this.values, { updated_at: nextVersion() })
      return { data: [{ id: w.row.id }], error: null }
    }
    if (w.row && this.ignoreDuplicates) return { data: [], error: null }
    w.row = w.row ? Object.assign(w.row, this.values) : { id: 'a1', edited_at: null, ...this.values }
    w.row.updated_at = nextVersion()
    return { data: [{ id: w.row.id }], error: null }
  }
}

function deps(w: World): PipelineDeps {
  const client = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: OWNER } }, error: null }) },
    from: (t: string) => new FakeQuery(w, t),
    rpc: () => Promise.resolve({ data: { day_count: 1, month_count: 1 }, error: null }),
    storage: { from: () => ({ download: () => Promise.resolve({ data: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]), error: null }) }) },
  } as unknown as SupabaseClient
  return {
    userClient: () => client,
    adminClient: () => client,
    // deno-lint-ignore require-await
    vision: (async () => structuredClone(w.vision)) as PipelineDeps['vision'],
  }
}

async function read(w: World, status = 200): Promise<Row> {
  const quiet = { error: console.error, warn: console.warn, info: console.info }
  console.error = console.warn = console.info = () => {}
  try {
    const res = await runIncidentAnalysis(
      VOMIT_DESCRIPTOR,
      new Request('http://local/analyze-vomit', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event_id: EVENT_ID }) }),
      deps(w),
    )
    assertStrictEquals(res.status, status)
  } finally {
    Object.assign(console, quiet)
  }
  return w.row!
}

const CLEAN: VomitAnalysis = {
  appears_to_show_vomit: true, colour: 'yellow', contents: ['foam'], consistency: 'foamy', blood_present: 'none_visible',
  bile_present: 'no', foreign_material_present: 'no', foreign_material_note: null, description: null,
  visual_flags: [], recommendation: 'monitor', read_text: null, confidence: null,
}
const FOREIGN: VomitAnalysis = {
  ...CLEAN, foreign_material_present: 'yes', foreign_material_note: 'a dark grey piece', visual_flags: ['suspected_foreign_material'],
  recommendation: 'worth_a_call', read_text: 'MODEL WORDS about a grey piece', description: 'MODEL DESCRIPTION',
}

// Runs the same world twice, key off then on, from an empty row each time.
async function diff(make: () => Omit<World, 'en0' | 'row' | 'writes'>): Promise<{ off: Row; on: Row }> {
  const off = await read({ ...make(), en0: false, row: null, writes: 0 })
  const on = await read({ ...make(), en0: true, row: null, writes: 0 })
  return { off: { ...off }, on: { ...on } }
}

const ESCALATES = (r: Row) => r.recommendation === 'worth_a_call'
function assertNoWarningLost(off: Row, on: Row) {
  if (ESCALATES(off)) assertStrictEquals(ESCALATES(on), true, 'EN-0 lowered the verdict')
  for (const f of off.contextual_flags as string[]) assertStrictEquals((on.contextual_flags as string[]).includes(f), true, f)
  for (const f of off.visual_flags as string[]) assertStrictEquals((on.visual_flags as string[]).includes(f), true, f)
}

Deno.test('pipeline diff A · 8/19: a late read over unrated meals — same verdict, the record in place of the conclusion', async () => {
  const { off, on } = await diff(() => {
    const vomitMs = Date.now() - 48 * H
    return {
      species: 'cat', vomitMs, vision: CLEAN,
      others: [
        ...[2, 5, 8, 12, 16, 20].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: null })),
        { event_type: 'meal', occurred_at: iso(vomitMs - 96 * H), rating: 'all' },
      ],
    }
  })
  assertNoWarningLost(off, on)
  assertStrictEquals(off.read_text, buildContextualReadText('Nyx', ['feline_reduced_intake']))
  assertStrictEquals(
    on.read_text,
    "When I read this, 6 meals were logged for Nyx in the 24 hours before this vomit, and none was marked Most or All. In a cat that's vomiting, call your vet today.",
  )
  assertEquals([off.recommendation, on.recommendation], ['worth_a_call', 'worth_a_call'])
  assertEquals(off.engine_flags, [])
  assertEquals(on.engine_flags, ['engines_v3_en0'])
  assertStrictEquals(on.rule_version, 'f3.vomit6')
})

Deno.test('pipeline diff B · 9/22: foreign material and the intake flag — the photo finding leads, the model\'s words stay out', async () => {
  const { off, on } = await diff(() => {
    const vomitMs = Date.now() - 1 * H
    return {
      species: 'cat', vomitMs, vision: FOREIGN,
      others: [
        ...[2, 6, 10, 14, 18].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: null })),
        { event_type: 'meal', occurred_at: iso(vomitMs - 22 * H), rating: 'picked' },
      ],
    }
  })
  assertNoWarningLost(off, on)
  // CUL-2682: flag-off, the floor photo sign leads too.
  assertStrictEquals(off.read_text, `I can see something that doesn't look like food in this photo. ${buildContextualReadText('Nyx', ['feline_reduced_intake'])}`)
  assertStrictEquals(
    on.read_text,
    "I can see something that doesn't look like food in this photo. When I read this, 6 meals were logged for Nyx in the 24 hours before this vomit, and none was marked Most or All. In a cat that's vomiting, call your vet today.",
  )
  // Pattern 10 unchanged: a contextual read carries neither of the model's texts.
  for (const r of [off, on]) {
    assertStrictEquals(String(r.read_text).includes('MODEL'), false)
    assertStrictEquals(r.description, null)
  }
  // Everything but the words, the flag stamp and the row's version is the same row.
  const strip = (r: Row) => { const { read_text: _t, engine_flags: _f, updated_at: _v, ...rest } = r; return rest }
  assertEquals(strip(on), strip(off))
})

Deno.test('pipeline diff C · a late read of a dog\'s two vomits an hour apart: EN-0 adds the warning the read-time window lost', async () => {
  const { off, on } = await diff(() => {
    const vomitMs = Date.now() - 30 * H
    return { species: 'dog', vomitMs, vision: CLEAN, others: [{ event_type: 'vomit', occurred_at: iso(vomitMs - 1 * H) }] }
  })
  assertNoWarningLost(off, on)
  assertStrictEquals(off.recommendation, 'monitor')
  assertEquals(off.contextual_flags, [])
  // Needs the widened read bound: from the read's 24 h, neither vomit is fetched at all.
  assertStrictEquals(on.recommendation, 'worth_a_call')
  assertEquals(on.contextual_flags, ['repeated_vomiting'])
  assertStrictEquals(on.read_text, buildContextualReadText('Nyx', ['repeated_vomiting']))
})

Deno.test('pipeline diff D · ate, vomited, then refused, read late: the warning stands, stated against the read', async () => {
  const { off, on } = await diff(() => {
    const vomitMs = Date.now() - 30 * H
    return {
      species: 'cat', vomitMs, vision: CLEAN,
      others: [
        { event_type: 'meal', occurred_at: iso(vomitMs - 2 * H), rating: 'all' },
        // Clear of the read-time window's edge (vomit + 6 h): the clock moves between
        // building this record and the read, so a row on the edge would flicker (C-29).
        { event_type: 'meal', occurred_at: iso(vomitMs + 8 * H), rating: 'refused' },
        { event_type: 'meal', occurred_at: iso(vomitMs + 14 * H), rating: 'refused' },
      ],
    }
  })
  assertNoWarningLost(off, on)
  assertEquals(on.contextual_flags, ['feline_reduced_intake'])
  assertStrictEquals(
    on.read_text,
    "When I read this, 2 meals had been logged for Nyx in the 24 hours before then, and none was marked Most or All. In a cat that's vomiting, call your vet today.",
  )
})

Deno.test('pipeline · 6/7: a flag-on re-read after the back-fill never lowers the stored escalation (CUL-1201)', async () => {
  const vomitMs = Date.now() - 10 * 60_000
  const w: World = {
    species: 'cat', vomitMs, vision: CLEAN, en0: true, writes: 0, row: null,
    others: [{ event_type: 'meal', occurred_at: iso(vomitMs - 50 * H), rating: 'most' }],
  }
  const first = { ...(await read(w)) }
  assertStrictEquals(first.recommendation, 'worth_a_call')
  // Pinned to the read's own moment, so the held words stay true after the back-fill.
  assertStrictEquals(String(first.read_text).startsWith('When I read this, no meals had been logged for Nyx in the 24 hours before then.'), true)
  // The morning's meals land; the same vomit is read again, now quiet by both halves.
  w.others.push({ event_type: 'meal', occurred_at: iso(vomitMs - 1 * H), rating: 'all' })
  const writesBefore = w.writes
  await read(w)
  assertStrictEquals(w.writes, writesBefore, 'a calmer re-read wrote over a stored escalation')
  assertEquals(w.row, first)
})

Deno.test('pipeline · a photo the model says is not vomit is never read as holding a finding, even on its own worth_a_call', async () => {
  const vomitMs = Date.now() - 1 * H
  const w: World = {
    species: 'cat', vomitMs, en0: true, writes: 0, row: null,
    vision: { ...CLEAN, appears_to_show_vomit: false, recommendation: 'worth_a_call' },
    others: [{ event_type: 'meal', occurred_at: iso(vomitMs - 72 * H), rating: 'all' }],
  }
  const row = await read(w)
  assertStrictEquals(row.recommendation, 'worth_a_call')
  assertStrictEquals(
    row.read_text,
    "When I read this, no meals had been logged for Nyx in the 24 hours before then. In a cat that's vomiting, call your vet today.",
  )
})

Deno.test('pipeline · the anchored reads never re-read a row the shipped read already holds (a vomit read twice counts twice)', async () => {
  // Two vomits ten hours apart, both inside the read-time window: two in 24 h, no flag.
  // Read twice, they would be four, and "3+ in 24 h" would fire on nothing.
  const vomitMs = Date.now() - 1 * H
  const row = await read({
    species: 'dog', vomitMs, vision: CLEAN, en0: true, writes: 0, row: null,
    others: [{ event_type: 'vomit', occurred_at: iso(vomitMs - 10 * H) }],
  })
  assertEquals(row.contextual_flags, [])
  assertStrictEquals(row.recommendation, 'monitor')
})

// ── EN-5 (Engines v3 PR-30, CUL-1722): unrated meals are unknown ─────────────────────────

Deno.test('pipeline EN-5 · 9/4: four unrated meals, a calm photo: the intake warning goes, and the read says nothing about eating', async () => {
  const world = () => {
    const vomitMs = Date.now() - 10 * 60_000
    return {
      species: 'cat' as const, vomitMs, vision: CLEAN,
      others: [
        ...[4, 9, 14, 19].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: null })),
        { event_type: 'meal', occurred_at: iso(vomitMs - 72 * H), rating: 'some' },
      ],
    }
  }
  const off = await read({ ...world(), en0: false, row: null, writes: 0 })
  const on = await read({ ...world(), en0: false, en5: true, row: null, writes: 0 })
  assertEquals(off.contextual_flags, ['feline_reduced_intake'])
  assertStrictEquals(off.recommendation, 'worth_a_call')
  assertEquals(on.contextual_flags, [])
  assertStrictEquals(on.recommendation, 'monitor')
  assertEquals(on.engine_flags, ['engines_v3_en5'])
  assertStrictEquals(on.rule_version, 'f3.vomit6')
})

Deno.test('pipeline EN-5 · a meal read that fails never reads as quiet: the rule without EN-5 stands', async () => {
  // A vomit eight days old, re-read now: the meals before it come only from the anchored read,
  // and that read fails. EN-5 would see no meals before the vomit and stay quiet; the rule without
  // it fires on the week it can see (a Some three days ago, nothing eaten well since). On a failed
  // read the louder rule stands (the CUL-815 posture).
  const world = () => {
    const vomitMs = Date.now() - 8 * 24 * H
    return {
      species: 'cat' as const, vomitMs, vision: CLEAN,
      others: [
        ...[2, 3, 4].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: 'refused' })),
        { event_type: 'meal', occurred_at: iso(Date.now() - 72 * H), rating: 'some' },
        { event_type: 'meal', occurred_at: iso(Date.now() - 5 * H), rating: null },
      ],
    }
  }
  const off = await read({ ...world(), en0: false, mealsError: 'anchored', row: null, writes: 0 })
  const on = await read({ ...world(), en0: false, en5: true, mealsError: 'anchored', row: null, writes: 0 })
  assertEquals(off.contextual_flags, ['feline_reduced_intake'])
  assertEquals(on.contextual_flags, ['feline_reduced_intake'])
  // And with the read answering, EN-5 reads the refusals before the vomit itself.
  const answered = await read({ ...world(), en0: false, en5: true, row: null, writes: 0 })
  assertEquals(answered.contextual_flags, ['feline_reduced_intake'])
  assertStrictEquals(String(answered.read_text).startsWith('When I read this, 3 rated meals were logged for Nyx in the 24 hours before this vomit'), true)
})

Deno.test('pipeline EN-5 · 7/27-shaped refusals stay a call, stated over rated meals', async () => {
  const vomitMs = Date.now() - 15 * 60_000
  const on = await read({
    species: 'cat', vomitMs, vision: CLEAN, en0: false, en5: true, row: null, writes: 0,
    others: (['refused', 'refused', 'picked'] as const).map((rating, i) => ({ event_type: 'meal', occurred_at: iso(vomitMs - (2 + i * 4) * H), rating })),
  })
  assertEquals(on.contextual_flags, ['feline_reduced_intake'])
  assertStrictEquals(on.recommendation, 'worth_a_call')
  assertStrictEquals(
    on.read_text,
    "When I read this, 3 rated meals were logged for Nyx in the 24 hours before this vomit, and none was marked Most or All. In a cat that's vomiting, call your vet today.",
  )
})

Deno.test('pipeline EN-5 · a failed bowl read never reads as quiet either (the adversarial pass, K)', async () => {
  // 9/4's shape, which EN-5 reads as quiet on a complete read. With the bowl read failing, the
  // rule without EN-5 stands and the shipped warning is kept.
  const world = () => {
    const vomitMs = Date.now() - 10 * 60_000
    return {
      species: 'cat' as const, vomitMs, vision: CLEAN,
      others: [
        ...[4, 9, 14, 19].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: null })),
        { event_type: 'meal', occurred_at: iso(vomitMs - 72 * H), rating: 'some' },
      ],
    }
  }
  const failed = await read({ ...world(), en0: false, en5: true, bowlError: true, row: null, writes: 0 })
  assertEquals(failed.contextual_flags, ['feline_reduced_intake'])
  const answered = await read({ ...world(), en0: false, en5: true, row: null, writes: 0 })
  assertEquals(answered.contextual_flags, [])
})

// ── EN-5's question (Engines v3 PR-30q, CUL-1724): the owner's answer under this vomit ────

Deno.test('pipeline EN-5 · 9/4\'s shape, then the owner answers No: a call today, said in her words', async () => {
  const world = (answers: World['answers']) => {
    const vomitMs = Date.now() - 2 * H
    return {
      species: 'cat' as const, vomitMs, vision: CLEAN, en0: false, en5: true, row: null, writes: 0, answers,
      others: [
        ...[4, 9, 14, 19].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: null })),
        { event_type: 'meal', occurred_at: iso(vomitMs - 72 * H), rating: 'some' },
      ],
    }
  }
  const unanswered = await read(world([]))
  assertEquals(unanswered.contextual_flags, [])
  const no = await read(world([{ id: 'a1', form: 'meal_fed', answer: 'no', answered_at: iso(Date.now() - H) }]))
  assertEquals(no.contextual_flags, ['feline_reduced_intake'])
  assertStrictEquals(no.recommendation, 'worth_a_call')
  assertStrictEquals(
    no.read_text,
    "When I read this, you'd said Nyx hadn't eaten a meal since the day before this vomit. In a cat that's vomiting, call your vet today.",
  )
  // "A little" stores as Picked (I3) and fires on its own, as one Picked meal does (threshold A).
  const little = await read(world([{ id: 'a1', form: 'meal_fed', answer: 'a_little', answered_at: iso(Date.now() - H) }]))
  assertEquals(little.contextual_flags, ['feline_reduced_intake'])
  // Yes and Not sure add nothing: the read stays as the record left it.
  for (const answer of ['yes', 'not_observable']) {
    const r = await read(world([{ id: 'a1', form: 'meal_fed', answer, answered_at: iso(Date.now() - H) }]))
    assertEquals(r.contextual_flags, [], answer)
  }
})

Deno.test('pipeline EN-5 · flag off, an answer is never read', async () => {
  const vomitMs = Date.now() - 2 * H
  const r = await read({
    species: 'cat', vomitMs, vision: CLEAN, en0: false, en5: false, row: null, writes: 0,
    answers: [{ id: 'a1', form: 'meal_fed', answer: 'no', answered_at: iso(Date.now() - H) }],
    others: [],
  })
  assertEquals(r.contextual_flags, [])
})

Deno.test('pipeline EN-5 · an answers read that fails reads as UNANSWERED, never as the rule without EN-5 (the adversarial pass, B1)', async () => {
  // B1's counterexample: two refusals, then a Most, before the vomit. EN-5's Noticed half fires
  // (2 of the last 3); the shipped arm and EN-0 do not (a Most in the 24 h before). Falling back
  // to the rule without EN-5 on a failed answers read wrote "monitor" here.
  const world = (answersError: boolean, en0: boolean) => {
    const vomitMs = Date.now() - 60 * 60_000
    return {
      species: 'cat' as const, vomitMs, vision: CLEAN, en0, en5: true, answersError, row: null, writes: 0,
      others: [
        { event_type: 'meal', occurred_at: iso(vomitMs - 40 * H), rating: 'refused' },
        { event_type: 'meal', occurred_at: iso(vomitMs - 30 * H), rating: 'refused' },
        { event_type: 'meal', occurred_at: iso(vomitMs - 10 * H), rating: 'most' },
      ],
    }
  }
  for (const en0 of [false, true]) {
    const answered = await read(world(false, en0))
    const failed = await read(world(true, en0))
    assertEquals(answered.contextual_flags, ['feline_reduced_intake'])
    assertEquals(failed.contextual_flags, answered.contextual_flags)
    assertStrictEquals(failed.recommendation, 'worth_a_call')
  }
  // And on 9/4's shape (quiet unanswered under EN-5), a failed answers read is the same quiet.
  const vomitMs = Date.now() - 10 * 60_000
  const nineFour = (answersError: boolean) => read({
    species: 'cat', vomitMs, vision: CLEAN, en0: false, en5: true, answersError, row: null, writes: 0,
    others: [
      ...[4, 9, 14, 19].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: null })),
      { event_type: 'meal', occurred_at: iso(vomitMs - 72 * H), rating: 'some' },
    ],
  })
  assertEquals((await nineFour(true)).contextual_flags, (await nineFour(false)).contextual_flags)
})

// ── The plant rule through the real pipeline (CUL-1782; ruled R1a R2a R3B R4, 2026-12-15) ─────
// Live for every owner: no key on. A calm photo the model calls dietary plant.
const PLANT: VomitAnalysis = { ...CLEAN, colour: 'green', contents: ['grass_or_plant', 'foam'] }

for (const species of ['cat', 'other'] as const) {
  Deno.test(`pipeline plant · a ${species} read with plant is worth a call, in the lily words, with no key on`, async () => {
    const row = await read({ species, vomitMs: Date.now() - 2 * H, others: [], en0: false, vision: PLANT, row: null, writes: 0 })
    assertStrictEquals(row.recommendation, 'worth_a_call')
    assertEquals(row.contextual_flags, ['plant_material'])
    assertStrictEquals(row.read_text, buildCatPlantReadText('Nyx'))
    assertStrictEquals(row.rule_version, 'f3.vomit6')
  })
}

Deno.test('pipeline plant · a dog read with plant keeps Keep an eye out, with its plant line', async () => {
  const row = await read({ species: 'dog', vomitMs: Date.now() - 2 * H, others: [], en0: false, vision: PLANT, row: null, writes: 0 })
  assertStrictEquals(row.recommendation, 'monitor')
  assertEquals(row.contextual_flags, [])
  assertStrictEquals(row.read_text, buildDogPlantReadText('Nyx'))
})

Deno.test('pipeline plant · no plant in the photo: the shipped calm read, no plant or lily words', async () => {
  const row = await read({ species: 'cat', vomitMs: Date.now() - 2 * H, others: [], en0: false, vision: CLEAN, row: null, writes: 0 })
  assertStrictEquals(row.recommendation, 'monitor')
  assertEquals(row.contextual_flags, [])
  assertEquals(/plant|lil(y|ies)/i.test(row.read_text as string), false)
})

Deno.test('pipeline plant · beside the cat intake flag: both reasons stand, the intake words lead', async () => {
  const vomitMs = Date.now() - 48 * H
  const row = await read({
    species: 'cat', vomitMs, en0: false, vision: PLANT, row: null, writes: 0,
    others: [2, 5, 8, 12, 16, 20].map((h) => ({ event_type: 'meal', occurred_at: iso(vomitMs - h * H), rating: 'none' })),
  })
  assertStrictEquals(row.recommendation, 'worth_a_call')
  assertEquals(row.contextual_flags, ['feline_reduced_intake', 'plant_material'])
  assertStrictEquals(row.read_text, `${buildContextualReadText('Nyx', ['feline_reduced_intake'])} ${buildCatPlantCompanion('Nyx')}`)
})

Deno.test('pipeline plant · the owner\'s stored contents say plant: the flag fires though the model saw none', async () => {
  const row = await read({
    species: 'cat', vomitMs: Date.now() - 2 * H, others: [], en0: false, vision: CLEAN, writes: 0,
    row: { id: 'a1', event_id: EVENT_ID, pet_id: PET_ID, status: 'completed', recommendation: 'monitor', edited_at: '2026-01-01T00:00:00Z', contents: ['grass_or_plant'], contextual_flags: [], visual_flags: [] },
  })
  assertStrictEquals(row.recommendation, 'worth_a_call')
  assertEquals((row.contextual_flags as string[]).includes('plant_material'), true)
})

Deno.test('pipeline plant · CUL-3210: a re-read that finds plant and fails to save adds the lily line to a stored call for vomiting', async () => {
  const vomitMs = Date.now() - 1 * H
  const w: World = {
    species: 'cat', vomitMs, en0: false, writes: 0, failWrites: 1,
    vision: { ...CLEAN, contents: ['grass_or_plant'] },
    others: [{ event_type: 'meal', occurred_at: iso(vomitMs - 2 * H), rating: 'all' }],
    row: {
      id: 'a1', event_id: EVENT_ID, pet_id: PET_ID, edited_at: null, status: 'completed', recommendation: 'worth_a_call', tier: null,
      read_text: buildContextualReadText('Nyx', ['repeated_vomiting']), visual_flags: [], contextual_flags: ['repeated_vomiting'], error: null,
    },
  }
  const row = await read(w, 500)
  assertStrictEquals(w.failWrites, 0) // the run's own save was tried, and refused
  assertEquals(row.contextual_flags, ['repeated_vomiting', 'plant_material'])
  assertStrictEquals(row.read_text, `${buildContextualReadText('Nyx', ['repeated_vomiting'])} ${buildCatPlantCompanion('Nyx')}`)
  assertStrictEquals(row.recommendation, 'worth_a_call')
  assertStrictEquals(row.status, 'completed')
})

Deno.test('pipeline · CUL-3210: a failed re-read keeps the stored sentence whole and adds the new reason\'s own shipped sentence', async () => {
  const world = (row: Row, others: World['others'], vision = CLEAN): World => ({
    species: 'cat', vomitMs: Date.now() - 1 * H, en0: false, writes: 0, failWrites: 1, vision,
    others: [{ event_type: 'meal', occurred_at: iso(Date.now() - 3 * H), rating: 'all' }, ...others],
    row: { id: 'a1', event_id: EVENT_ID, pet_id: PET_ID, edited_at: null, status: 'completed', recommendation: 'worth_a_call', tier: null, visual_flags: [], contextual_flags: [], error: null, ...row },
  })
  const repeat = buildContextualReadText('Nyx', ['repeated_vomiting'])
  const lethargy = buildContextualReadText('Nyx', ['concurrent_lethargy'])
  // A template over both names one lead reason, so low energy would have gone unsaid.
  const two = await read(world({ read_text: repeat, contextual_flags: ['repeated_vomiting'] }, [{ event_type: 'lethargy', occurred_at: iso(Date.now() - 1.5 * H) }]), 500)
  assertEquals(two.contextual_flags, ['repeated_vomiting', 'concurrent_lethargy'])
  assertStrictEquals(two.read_text, `${repeat} ${lethargy}`)
  // What no flag or column can give back (adversarial pass 2), edited or not: a call the model made
  // itself, and blood found after the owner corrected only the colour.
  const blood = "I can see what looks like blood in this photo. That's worth a call to your vet today."
  for (const edited_at of [null, '2026-01-01T00:00:00Z']) {
    for (const [read_text, visual_flags] of [['Bright green pellets. Call your vet today.', []], [blood, ['blood']]] as const) {
      const row = await read(world({ read_text, visual_flags, edited_at, blood_present: 'none_visible', colour: 'brown' }, [{ event_type: 'lethargy', occurred_at: iso(Date.now() - 1.5 * H) }]), 500)
      assertStrictEquals(row.read_text, `${read_text} ${lethargy}`)
      assertEquals(row.visual_flags, visual_flags)
    }
  }
})

Deno.test('pipeline · CUL-3210: a stored sentence migration 086 dates by its write is never written again by a failed re-read', async () => {
  const stored = buildContextualReadText('Nyx', ['feline_reduced_intake'])
  // The guard and the shipped copy name the same sentence (086's LIKE is read by hand: no test here can open it).
  assertStrictEquals(stored.includes(READ_DATED_SENTENCE), true)
  const row = await read({
    species: 'cat', vomitMs: Date.now() - 1 * H, en0: false, writes: 0, failWrites: 1, vision: { ...CLEAN, contents: ['grass_or_plant'] },
    others: [{ event_type: 'meal', occurred_at: iso(Date.now() - 3 * H), rating: 'all' }],
    row: { id: 'a1', event_id: EVENT_ID, pet_id: PET_ID, edited_at: null, status: 'completed', recommendation: 'worth_a_call', tier: null, read_text: stored, visual_flags: [], contextual_flags: ['feline_reduced_intake'], error: null },
  }, 500)
  assertEquals([row.read_text, row.contextual_flags], [stored, ['feline_reduced_intake']])
  assertStrictEquals(typeof row.error, 'string')
})
