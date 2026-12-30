// The real generate-signal handler against the real save_ai_signal (CUL-3500) and the real
// signal_build_start (CUL-3563), run by overlap.sh. Auth and the record's reads are canned; the
// save, the start, and every read of ai_signals, are Postgres, as the owner and under RLS. LOCAL
// scratch database only.
//
// Two builds overlap by holding one build's save until the other has landed, which is the race
// itself: the older started first and finishes last.
import { handler } from '../../../supabase/functions/generate-signal/index.ts'

type Row = Record<string, unknown>
const DB = Deno.args[0]
const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const PET = 'aaaaaaaa-0000-4000-8000-0000000000a1'
const env: Record<string, string> = { SUPABASE_URL: 'https://probe.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' }
Deno.env.get = (k: string) => env[k]

async function psql(sql: string): Promise<{ ok: boolean; out: string }> {
  const p = new Deno.Command('psql', { args: ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-c', sql], stdout: 'piped', stderr: 'piped' })
  const r = await p.output()
  return { ok: r.success, out: new TextDecoder().decode(r.success ? r.stdout : r.stderr).trim() }
}
const asOwner = (sql: string) => `BEGIN; SET LOCAL request.jwt.claim.sub = '${OWNER}'; SET LOCAL ROLE authenticated; ${sql}; COMMIT;`
const quoted = (v: unknown) => `$probe$${JSON.stringify(v)}$probe$`
const ARGS = 'p_pet_id uuid, p_generated_at timestamptz, p_signal_text text, p_is_building boolean, p_findings jsonb, p_coverage jsonb, p_summary jsonb, p_engine_flags text[], p_engine_fingerprint text, p_expires_at timestamptz'

// This server's clock, moved. The database's is the real one.
const trueNow = Date.now
let skew: () => number = () => 0
Date.now = () => trueNow() + skew()

interface World { warning: boolean; logged: Row[]; answers: string[]; beforeSave?: (n: number) => Promise<void>; saves: number }
let w: World = { warning: false, logged: [], answers: [], saves: 0 }
const PHOTO_AT = new Date(Date.now() - 3_600_000).toISOString()
const warningRow = () => ({
  event_id: 'e1', incident_type: 'vomit', status: 'completed', blood_present: 'fresh_red', updated_at: new Date().toISOString(),
  events: { occurred_at: PHOTO_AT },
})
globalThis.fetch = async (input, init) => {
  const req = new Request(input as RequestInfo, init)
  const at = new URL(req.url).pathname.replace('/rest/v1/', '')
  if (at === '/auth/v1/user') return Response.json({ id: OWNER, aud: 'authenticated' })
  if (at === 'rpc/record_ai_usage') return Response.json([{ day_count: 1, month_count: 1 }])
  if (at === 'rpc/signal_build_start') {
    // As PostgREST answers it: the value as JSON.
    const r = await psql(asOwner('SELECT to_json(public.signal_build_start())'))
    return r.ok ? new Response(r.out, { headers: { 'content-type': 'application/json' } }) : Response.json({ message: r.out }, { status: 404 })
  }
  if (at === 'rpc/save_ai_signal') {
    const body = await req.json()
    await w.beforeSave?.(++w.saves)
    // As PostgREST calls it: named arguments out of the JSON body.
    const names = ARGS.split(', ').map((a) => a.split(' ')[0])
    const r = await psql(asOwner(`SELECT public.save_ai_signal(${names.map((n) => `${n} => b.${n}`).join(', ')}) FROM json_to_record(${quoted(body)}) AS b(${ARGS})`))
    w.answers.push(r.out)
    return r.ok ? Response.json(r.out) : Response.json({ message: r.out }, { status: 400 })
  }
  if (at === 'signal_shown_log') { w.logged.push(...(await req.json())); return new Response(null, { status: 201 }) }
  let rows: Row[] = []
  if (at === 'pets') rows = [{ id: PET, name: 'A1', species: 'cat', user_id: OWNER }]
  if (at === 'event_ai_analysis' && w.warning) rows = [warningRow()]
  if (at === 'ai_signals') {
    rows = await stored()
    if (new URL(req.url).searchParams.get('order')?.startsWith('generated_at')) rows.sort((a, b) => Date.parse(b.generated_at as string) - Date.parse(a.generated_at as string))
  }
  return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
}

const stored = async (): Promise<Row[]> =>
  JSON.parse((await psql(asOwner(`SELECT coalesce(json_agg(s ORDER BY s.expires_at DESC), '[]') FROM public.ai_signals s WHERE s.pet_id = '${PET}'`))).out)
const invoke = () => handler(new Request('https://fn.test', { method: 'POST', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ petId: PET }) }))
const count = (r: Row) => (r.findings as unknown[]).length
const texts = (r: Row) => (r.findings as { text: string }[]).map((f) => f.text)

let bad = 0
const say = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) bad++
  console.log(`overlap ${ok ? 'pass' : `FAIL: want ${JSON.stringify(want)} got ${JSON.stringify(got)}`}: ${name}`)
}
async function start(seed: boolean, warning: boolean) {
  w = { warning, logged: [], answers: [], saves: 0 }
  await psql(`DELETE FROM public.ai_signals WHERE pet_id = '${PET}'`)
  if (seed) await psql(`INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('${PET}', 'old', now() - interval '1 h')`)
}
/** Reads as the owner's phone would until told to stop: the fewest and most rows any read found. */
function reader() {
  let on = true
  const seen: number[] = []
  const done = (async () => { while (on) seen.push((await stored()).length) })()
  return async () => { on = false; await done; return { reads: seen.length > 5, fewest: Math.min(...seen), most: Math.max(...seen) } }
}

// 1. The harm: an older calm build finishes after a newer one that found a warning.
// 2. The mirror: the older build is the one that saw the warning, and a newer calm one is saved.
for (const olderSaw of [false, true]) {
  await start(true, olderSaw)
  const stop = reader()
  let newer: Promise<Response> | undefined
  w.beforeSave = async (n) => {
    if (n !== 1) return
    // The older build has read everything. Only now does the newer one start.
    w.warning = !olderSaw
    newer = invoke()
    await newer
    w.warning = true
  }
  const older = invoke()
  while (!newer) await new Promise((r) => setTimeout(r, 5))
  const newerBody = await (await newer).json()
  const res = await older
  const body = await res.json()
  const rows = await stored()
  const name = olderSaw ? 'the older saw the warning, the newer did not' : 'the older is calm, the newer holds the warning'
  say(`${name}: saved, dropped, saved again`, w.answers, ['saved', 'newer_kept', 'saved'])
  say(`${name}: one row stands, with the warning`, rows.map(count), [1])
  say(`${name}: the older answers with the row that stands`, [res.status, texts(body)], [200, texts(rows[0])])
  say(`${name}: the log holds only saved builds`, w.logged.length, newerBody.findings.length + 1)
  say(`${name}: and the standing row's start is in it`, w.logged.some((l) => Date.parse(l.generated_at as string) === Date.parse(rows[0].generated_at as string)), true)
  say(`${name}: a reader always found exactly one row`, await stop(), { reads: true, fewest: 1, most: 1 })
}

// 3. Beaten twice, by rows that started later. The phone that logged gets a success only when the
// row that stands holds its warning, and then it is that row it is handed.
for (const holds of [true, false]) {
  await start(false, true)
  await invoke()
  const [{ findings }] = await stored()
  w = { warning: true, logged: [], answers: [], saves: 0 }
  w.beforeSave = async () => {
    await psql(asOwner(`DELETE FROM public.ai_signals WHERE pet_id = '${PET}'; INSERT INTO public.ai_signals (pet_id, signal_text, generated_at, findings) VALUES ('${PET}', 'newest', clock_timestamp() + interval '1 s' * ${w.saves}, ${quoted(holds ? findings : [])})`))
  }
  const res = await invoke()
  const body = await res.json()
  say(`beaten twice, warning ${holds ? 'held' : 'missing'}: two builds, then the answer`, [w.answers, res.status, body.signal_text ?? null], [['newer_kept', 'newer_kept'], holds ? 200 : 409, holds ? 'newest' : null])
  say(`beaten twice, warning ${holds ? 'held' : 'missing'}: the newest stands and nothing is logged`, [(await stored()).map((r) => r.signal_text), w.logged.length], [['newest'], 0])
}

// 3b. No overlap: a calm row saved by a server whose clock runs 30 s fast. The next build, on a true
// clock, found a warning, and saves it.
await start(false, true)
await psql(`INSERT INTO public.ai_signals (pet_id, signal_text, generated_at) VALUES ('${PET}', 'calm', clock_timestamp() + interval '30 s')`)
const skewed = await invoke()
say('a calm row from a fast clock does not refuse a warning', [skewed.status, w.answers, (await stored()).map(count)], [200, ['newer_kept', 'saved'], [1]])
w.answers = []
await invoke()
say('and the build after that one is kept too', [w.answers.at(-1), (await stored()).map(count)], ['saved', [1]])

// 4. The saved values: 24 hours when nothing shortens it.
await start(false, true)
await invoke()
const [row] = await stored()
say('a complete read keeps the 24 hours', Math.round((Date.parse(row.expires_at as string) - Date.parse(row.generated_at as string)) / 3_600_000), 24)
say('the stamps land', [row.engine_flags, (row.engine_fingerprint as string).length], [[], 64])

// 5. CUL-3563: the servers' clocks are wrong, and the database's orders the builds. The older one
// starts first and is held until the newer, which found the warning, is saved.
for (const [name, olderBy, newerBy] of [['the older on a clock 3 min fast', 180_000, 0], ['both fast, the older by more', 240_000, 60_000], ['the newer on a clock 90 min slow', 0, -5_400_000]] as const) {
  await start(true, false)
  let newer: Promise<Response> | undefined
  w.beforeSave = async (n) => {
    if (n !== 1) return
    w.warning = true
    skew = () => newerBy
    newer = invoke()
    await newer
  }
  skew = () => olderBy
  const res = await invoke()
  skew = () => 0
  await newer
  say(`${name}: the older is refused and builds again`, [w.answers, res.status], [['saved', 'newer_kept', 'saved'], 200])
  say(`${name}: the warning stands`, (await stored()).map(count), [1])
}

// A true build saved a calm row; then a server 90 min slow finds a warning, with nothing overlapping.
await start(false, false)
await invoke()
w = { warning: true, logged: [], answers: [], saves: 0 }
skew = () => -5_400_000
const slow = await invoke()
skew = () => 0
say('a warning from a server 90 min slow is saved at once', [slow.status, w.answers, (await stored()).map(count)], [200, ['saved'], [1]])

// No row is dated ahead, so no change can land inside a lead and look seen.
await start(false, true)
skew = () => 240_000
await invoke()
skew = () => 0
const ahead = await psql(`SELECT count(*) FROM public.ai_signals WHERE pet_id = '${PET}' AND generated_at > clock_timestamp()`)
say('a fast server dates no row ahead', [w.answers, ahead.out], [['saved'], '0'])
const [stamped] = await stored()
say('the log and the row hold one start, to the microsecond', [w.logged.length, (await psql(`SELECT '${w.logged[0]?.generated_at}'::timestamptz = '${stamped.generated_at}'::timestamptz`)).out], [1, 't'])

// Forty builds at once, every reading of this server's clock off by up to two hours either way,
// landing in any order: the one that stands is the last that started.
await start(true, true)
skew = () => (Math.random() - 0.5) * 4 * 3_600_000
const starts: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const at = new URL(input instanceof Request ? input.url : String(input)).pathname
  const res = await realFetch(input, init)
  if (at.endsWith('/rpc/signal_build_start') && res.ok) starts.push(await res.clone().json())
  return res
}
w.beforeSave = () => new Promise((r) => setTimeout(r, Math.random() * 150))
const all = await Promise.all(Array.from({ length: 40 }, invoke))
skew = () => 0
globalThis.fetch = realFetch
const last = await psql(`SELECT max(x::timestamptz) = (SELECT generated_at FROM public.ai_signals WHERE pet_id = '${PET}') FROM unnest(ARRAY[${starts.map((x) => `'${x}'`).join(',')}]) x`)
say('forty builds on wild clocks: the last to start stands, alone', [last.out, (await stored()).length], ['t', 1])
say('and some were refused, none failed', [w.answers.includes('newer_kept'), all.every((r) => r.status === 200)], [true, true])

// The function gone: a build goes by its own clock and still saves.
await psql('DROP FUNCTION public.signal_build_start()')
await start(true, true)
const alone = await invoke()
say('with no function to ask, the build is saved by its own clock', [alone.status, w.answers, (await stored()).map(count)], [200, ['saved'], [1]])

Deno.exit(bad ? 1 : 0)
