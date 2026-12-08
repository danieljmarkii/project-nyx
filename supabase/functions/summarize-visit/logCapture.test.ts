// Spec §10's log capture test (privacy brief §C.5 item 12; spec §7.2 step 9): no note,
// question, file word, title, model output, rejected line, library error or storage path
// reaches any console call, on any branch. Owner words are planted in every source and
// the handler is driven down every branch with every console method captured.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { blankComments } from '../_shared/sourceScan.testutil.ts'
import { makeHandler } from './index.ts'
import { logEvent } from './log.ts'
import { DOC, docRow, fakeClient, fakeModel, type FakeState, jpeg, PET, pdfBytes, request, scene, UID, VISIT } from './fake.testutil.ts'

const PLANTS = [
  'PLANT-NOTES', 'PLANT-QUESTION', 'PLANT-ANSWER', 'PLANT-TITLE', 'PLANT-MODEL-LINE',
  'PLANT-REJECTED', 'PLANT-FILE-TEXT', 'PLANTED-MODEL-ERROR', 'PLANT-REASON', 'boom',
]
const NOTES = 'PLANT-NOTES: Treat left ear. Motozol. Once a day. If she is still scratching, call us.'
const KEY = `${PET}/${DOC}.jpg`

function planted(): FakeState {
  const s = scene({
    notes: NOTES,
    reason: 'PLANT-REASON',
    questions: [{ id: 'q1', text: 'PLANT-QUESTION which ear?', answer: 'PLANT-ANSWER both' }],
    documents: [docRow({ id: DOC, title: 'PLANT-TITLE' })],
    storage: { [KEY]: { raw: jpeg('raw'), transformed: jpeg('t') } },
  })
  return s
}

const MODEL = {
  lines: [
    { kind: 'decided', source: 'notes', quote: 'Treat left ear. Motozol. Once a day.', medicine: 'Motozol' },
    { kind: 'found', source: 'notes', quote: 'PLANT-REJECTED not in the notes' },
    { kind: 'decided', source: 'file', file: 1, quote: 'PLANT-MODEL-LINE dispensed' },
    { kind: 'nonsense', source: 'notes', quote: 'PLANT-REJECTED' },
  ],
  file_text: [{ file: 1, text: 'PLANT-FILE-TEXT. If worse, call us.' }],
}

type Branch = { name: string; setup?: (s: FakeState) => void; body?: unknown; status?: number }
const READ = { notes: true, questions: true, document_ids: [DOC] }
const BRANCHES: Branch[] = [
  { name: 'success' },
  { name: 'read after success', body: { action: 'read', visit_id: VISIT } },
  { name: 'flag off', setup: (s) => { s.tables.app_config = [] } },
  { name: 'config error', setup: (s) => { s.failTables = new Set(['app_config']) } },
  { name: 'not found', body: { action: 'summarize', visit_id: '2c2c2c2c-0000-4000-8000-000000000009', read: READ } },
  { name: 'consent', setup: (s) => { s.tables.ai_consent = [] } },
  { name: 'consent error', setup: (s) => { s.failTables = new Set(['ai_consent']) } },
  { name: 'not entitled', setup: (s) => { s.tables.app_config.push({ key: 'visit_summary_entitled', value: false }) } },
  { name: 'cap error', setup: (s) => { s.rpcResult = { data: null, error: { message: 'boom PLANT-NOTES' } } } },
  { name: 'cap reached', setup: (s) => { s.rpcResult = { data: [{ day_count: 99, month_count: 99 }], error: null } } },
  { name: 'pdf', setup: (s) => { s.tables.vet_documents = [docRow({ id: DOC, title: 'PLANT-TITLE', mime_type: 'application/pdf', storage_path: `${PET}/${DOC}.pdf` })]; s.storage[`${PET}/${DOC}.pdf`] = { raw: pdfBytes() } } },
  { name: 'storage missing', setup: (s) => { s.storage = {} } },
  { name: 'transform fails', setup: (s) => { s.storage[KEY] = { raw: jpeg('raw'), transformed: new TextEncoder().encode('PLANT-NOTES') } } },
  { name: 'documents error', setup: (s) => { s.failTables = new Set(['vet_documents']) } },
  { name: 'visit text error', setup: (s) => { s.failTables = new Set(['vet_appointments']) } },
  { name: 'model error', status: 500 },
  { name: 'write refused', setup: (s) => { s.upsertGuard = () => 'vet_visit_summaries: a line is malformed PLANT-NOTES' } },
  { name: 'write source gone', setup: (s) => { s.upsertGuard = () => 'vet_visit_summaries: source_gone' } },
  { name: 'bytes swapped', setup: (s) => { s.afterDownload = (_p, n) => { if (n === 2) s.storage[KEY] = { raw: jpeg('PLANT-NOTES'), transformed: jpeg('x') } } } },
  { name: 'bad body', body: { action: 'summarize', visit_id: VISIT, read: { notes: 'PLANT-NOTES' } } },
  { name: 'bad json', body: '{not json PLANT-NOTES' },
]

async function capture(fn: () => Promise<void>): Promise<string[]> {
  const out: string[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
  const saved = methods.map((m) => console[m])
  for (const m of methods) {
    // deno-lint-ignore no-explicit-any
    (console as any)[m] = (...args: unknown[]) => out.push(args.map((a) => typeof a === 'string' ? a : JSON.stringify(a) ?? String(a)).join(' '))
  }
  try {
    await fn()
  } finally {
    methods.forEach((m, i) => {
      // deno-lint-ignore no-explicit-any
      (console as any)[m] = saved[i]
    })
  }
  return out
}

Deno.test('log capture · no owner word, model text, error text or path in any console call, on any branch', async () => {
  let lines = 0
  for (const b of BRANCHES) {
    const state = planted()
    b.setup?.(state)
    const { fetchImpl } = fakeModel(MODEL, b.status ?? 200)
    const handler = makeHandler({ clients: () => ({ user: fakeClient(state), admin: fakeClient(state) }), fetchImpl })
    const logs = await capture(async () => {
      if (b.name === 'read after success') {
        await handler(request({ action: 'summarize', visit_id: VISIT, read: READ }))
      }
      const req = typeof b.body === 'string'
        ? new Request('http://localhost/x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: b.body })
        : request(b.body ?? { action: 'summarize', visit_id: VISIT, read: READ })
      await handler(req)
    })
    lines += logs.length
    for (const line of logs) {
      for (const p of PLANTS) assert(!line.includes(p), `${b.name}: "${p}" reached a log`)
      assert(!line.includes(KEY) && !line.includes('.jpg') && !line.includes('.pdf'), `${b.name}: a path reached a log`)
      assert(!/Motozol|scratching|left ear/i.test(line), `${b.name}: a quote reached a log`)
      assert(!line.includes(UID), `${b.name}: the account id reached a log`)
    }
  }
  assert(lines > BRANCHES.length, 'the branches logged something (non-vacuous)')
})

Deno.test('log capture · the logger keeps ids, numbers and closed codes, and masks every other string', () => {
  const logs: string[] = []
  const saved = console.log
  console.log = (s: string) => logs.push(s)
  try {
    logEvent({ event: 'done', visit: VISIT, reason: 'PLANT-NOTES', step: 'C:/secret/path.jpg', lines: 3, dropped: { quote_unfound: 2, 'PLANT-NOTES': 1 }, notes: 'PLANT-NOTES' } as never)
  } finally {
    console.log = saved
  }
  assertEquals(JSON.parse(logs[0]), { fn: 'summarize-visit', event: 'done', visit: VISIT, reason: '[x]', step: '[x]', lines: 3, dropped: { quote_unfound: 2 } })
})

Deno.test('log capture · no shipping file of this function calls console but log.ts', () => {
  const dir = new URL('.', import.meta.url).pathname
  const offenders: string[] = []
  for (const entry of Deno.readDirSync(dir)) {
    const name = entry.name
    if (!name.endsWith('.ts') || name.endsWith('.test.ts') || name.endsWith('.testutil.ts') || name === 'log.ts') continue
    const src = blankComments(Deno.readTextFileSync(dir + name))
    if (/\bconsole\s*\./.test(src)) offenders.push(name)
    // A test helper is skipped by guards/visitReaders.test.ts; no shipping file may import one.
    if (/testutil/.test(src)) offenders.push(`${name} imports a testutil`)
  }
  assertEquals(offenders, [])
})
