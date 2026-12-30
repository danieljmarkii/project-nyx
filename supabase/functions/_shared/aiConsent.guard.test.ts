// The consent gate's discovery guard (CUL-552 PR 2). Run with:
// deno test --allow-read=supabase/functions supabase/functions/_shared/aiConsent.guard.test.ts
//
// D10 is the whole boundary: every Anthropic call the server makes is behind the owner's
// recorded yes. A file that reaches Anthropic (its endpoint or its key) is discovered here
// from the REPOSITORY, never from a list (C-38: a floor derived from the constant under test
// cannot see a removal), and must be registered below with the gate it holds. A sixth caller
// added later reds this suite until it is gated and registered.
//
// What each registered file must show: it imports the one reader, and calls it with the
// uid `auth.getUser()` verified (`user.id`), never a body value. Each file's ORDER (the gate
// before any unit, download or model call) is pinned where its behaviour is tested:
//   _shared/incident-analysis.ts      incident-analysis.pipeline.test.ts (driven end to end)
//   generate-signal/index.ts          generate-signal/index.test.ts (source pin)
//   ask/index.ts                      ask/index.test.ts (source pin)
//   extract-*-from-photo/index.ts     the pins below
//
// Blind spots, stated so they do not read as coverage: a model call through a third-party
// SDK that names none of the endpoint, the key or the two headers would not be discovered,
// nor would one in a `lib/` module a function imports (none calls a model today), and nothing here
// proves the gate's result is USED beyond the order pins (the per-file suites do that).

import { assertEquals, assert } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { blankComments, sourceFiles } from './sourceScan.testutil.ts'

const ROOT = new URL('../', import.meta.url) // supabase/functions/

const REGISTERED: Record<string, string> = {
  '_shared/incident-analysis.ts': 'photo reads (analyze-vomit, analyze-stool, Ask A8): consent_declined gate → read_disabled / contextual escalation',
  'generate-signal/index.ts': 'Signal phrasing: modelPhrasingAllowed(flag, consent) → templates',
  'ask/index.ts': 'Ask: consent_off deflection before any unit or model call',
  'extract-food-from-photo/index.ts': 'food extraction: feature_disabled before the gate config, the counter and the download',
  'extract-medication-from-photo/index.ts': 'medication extraction: feature_disabled before the gate config, the counter and the download',
}

// Files gated by the vet report summary's gate (reportSummaryGate.ts), which requires BOTH the
// ai_boundary yes this suite exists for and the report_summary yes (CUL-2304), reading the
// consent table inside the shared gate rather than through `readAiBoundaryConsent`. Their chain
// is pinned below instead: the verified uid → `runSummaryGate` → a ticket only an allowing gate
// mints → the one send, which refuses without a ticket before any fetch (VR2-25, CUL-2305).
const SUMMARY_GATED: Record<string, string> = {
  'generate-report/aiLead/model.ts': 'the vet report AI lead: runSummaryGate (both scopes, both flags, pet, cap) → GateTicket → sendChecked',
}

// Files gated by the visit summary's own gate (CUL-3024, summarize-visit/gate.ts), which reads
// BOTH the ai_boundary yes and the visit_summary yes (migration 129) in one read for the verified
// uid, rather than through `readAiBoundaryConsent`. Its chain is pinned below: the verified uid →
// readConsent → the entitlement → the cap → the one model call, in that order, in the handler.
const VISIT_SUMMARY_GATED: Record<string, string> = {
  'summarize-visit/model.ts': 'the visit summary: readConsent (both scopes) → entitlement → cap → callModel',
}

// Record's written summary (CUL-3338): both the ai_boundary yes and the record_reading yes
// (migration 137), read by this module's own `readRecordReadingConsent`. Its chain is pinned below.
const RECORD_GATED: Record<string, string> = {
  'summarize-record/model.ts': 'Record\'s summary: readRecordReadingConsent (both scopes) → flag → ownership → cap → callModel',
}

// Ask's second reader (CUL-3558). It sends inside a question `ask/index.ts` already gated, so it holds no
// gate of its own: `ask/index.ts` asks for the standing yes again right before it. Pinned below.
const ASK_READER: Record<string, string> = {
  'ask/judge.ts': 'Ask\'s second reader: mayStillSend (every yes the question runs on) → judgeReply, from one place',
}

// The endpoint, the key, and the two headers every Anthropic request must carry: a URL or
// a key name can be built out of pieces, the mandatory `anthropic-version` header and the
// `x-api-key` header far less plausibly (rls-privacy-reviewer, proved by mutation).
const REACHES_ANTHROPIC = /api\.anthropic\.com|ANTHROPIC_API_KEY|anthropic-version|x-api-key/i

async function read(rel: string): Promise<string> {
  return blankComments(await Deno.readTextFile(new URL(rel, ROOT)))
}

Deno.test('consent guard — every file that reaches Anthropic is registered, and every registered file still does', async () => {
  const found: string[] = []
  for await (const url of sourceFiles(ROOT)) {
    const rel = url.pathname.slice(ROOT.pathname.length)
    if (rel === '_shared/aiConsent.ts') continue // the reader itself names neither
    if (REACHES_ANTHROPIC.test(blankComments(await Deno.readTextFile(url)))) found.push(rel)
  }
  assertEquals(found.sort(), [...Object.keys(REGISTERED), ...Object.keys(SUMMARY_GATED), ...Object.keys(VISIT_SUMMARY_GATED), ...Object.keys(RECORD_GATED), ...Object.keys(ASK_READER)].sort())
})

Deno.test('consent guard — Ask\'s second reader: one fetch, one caller, and the standing yes right before it', async () => {
  const index = await read('ask/index.ts')
  assertEquals((await read('ask/judge.ts')).split('fetchWithTimeout(').length - 1, 1, 'a second fetch in judge.ts')
  assertEquals(index.split('judgeReply(').length - 1, 1, 'a second way to the reader')
  assert(/\(await mayStillSend\(visitResults\.length > 0\)\) \? await judgeReply\(/.test(index), 'the reader is sent to without asking again')
  assert(/const mayStillSend = async \(visitRead: boolean\) =>\s*\(wordsAllowed \? await readNotesYes\(\) : await readAiBoundaryConsent\(serviceClient\(\), user\.id\)\)/.test(index), 'mayStillSend no longer asks for the yes')
  for await (const url of sourceFiles(ROOT)) {
    const rel = url.pathname.slice(ROOT.pathname.length)
    if (rel !== 'ask/index.ts' && rel !== 'ask/judge.ts') assert(!(await read(rel)).includes('judgeReply('), `${rel} calls the reader`)
  }
})

Deno.test('consent guard — Record\'s summary: both yeses for the verified uid, before the flag, the pet, the cap and any model call', async () => {
  const index = await read('summarize-record/index.ts')
  assert(/import \{ readRecordReadingConsent \} from '\.\.\/_shared\/aiConsent\.ts'/.test(index), 'the shared reader is not imported')
  const body = index.slice(index.indexOf('function handle('), index.indexOf('async function write('))
  const steps = ['user.auth.getUser()', 'uid = data.user.id', 'if (!(await readRecordReadingConsent(admin, uid, RECORD_READING_COPY_VERSION))) return', 'await readConfig(admin, uid)', 'await readOwnership(admin, uid, body.pet_id)', 'await readRow(admin, owned.petId)', 'await readRecord(admin, owned)', 'await write(']
  const at = steps.map((x) => body.indexOf(x))
  assert(at.every((n) => n > 0), `a step left the handler: ${steps[at.findIndex((n) => n <= 0)]}`)
  assertEquals([...at].sort((a, b) => a - b), at, 'the gate is out of order')
  assert(!body.includes('callModel('), 'the handler calls the model outside write')
  // write() is reached from that one place, and asks the cap before the first call.
  assertEquals(index.split('await write(').length - 1, 1, 'a second way into write')
  const write = index.slice(index.indexOf('async function write('))
  assert(write.indexOf('await recordUsage(user, owned.petId, caps)') > 0 && write.indexOf('await recordUsage(') < write.indexOf('callModel('), 'a model call before the cap')
  // ... and both yeses again before every request and before the save (CUL-3338, B1).
  const parts = write.split('await callModel(')
  assertEquals(parts.length - 1, 2, 'a model call was added: ask before it, and count it here')
  for (const before of parts.slice(0, -1)) assert(/const stop = await mayNotSend\(\)\s*if \(stop\) return none\(stop, owned\.petId\)\s*const \w+ = $/.test(before), 'a request leaves without asking again')
  assert(/const mayNotSend = async \(\)[^=]*=>\s*!\(await readRecordReadingConsent\(admin, uid, RECORD_READING_COPY_VERSION\)\) \? 'consent_needed'/.test(write), 'mayNotSend no longer asks for the yes')
  const last = parts[2]
  assert(last.indexOf('readRecordReadingConsent(admin, uid, RECORD_READING_COPY_VERSION)') > 0 && last.indexOf('readRecordReadingConsent(') < last.indexOf('.upsert('), 'the yes is not asked again before the save')
  assertEquals((await read('summarize-record/model.ts')).split('fetchWithTimeout(').length - 1, 1, 'a second fetch in model.ts')
  for await (const url of sourceFiles(ROOT)) {
    const rel = url.pathname.slice(ROOT.pathname.length)
    if (!rel.startsWith('summarize-record/') || rel.includes('testutil')) continue
    const src = await read(rel)
    if (rel !== 'summarize-record/model.ts' && rel !== 'summarize-record/index.ts') assert(!src.includes('callModel('), `${rel} calls the model`)
    assert(!/from\(\s*['"`](?:ai_consent|looks)['"`]|\blooks\s*\(/.test(src), `${rel} reads consent by hand, or a look`)
    if (rel !== 'summarize-record/log.ts') assert(!/console\./.test(src), `${rel} logs outside log.ts`)
  }
})

Deno.test('consent guard — the visit summary: both scopes for the verified uid, before the cap and the one model call', async () => {
  const gate = await read('summarize-visit/gate.ts')
  assert(/\.from\('ai_consent'\)\.select\('scope, granted, copy_version'\)\s*\.eq\('user_id', uid\)\.in\('scope', \[AI_CONSENT_SCOPE, VISIT_SUMMARY_SCOPE\]\)/.test(gate), 'readConsent does not read both scopes for the uid it is given')
  const index = await read('summarize-visit/index.ts')
  const body = index.slice(index.indexOf('export function makeHandler('))
  const verified = body.indexOf('uid = data.user.id')
  const consent = body.indexOf('await readConsent(admin, uid)')
  const entitled = body.indexOf("config.entitled !== true")
  const cap = body.indexOf('await recordUsage(user, owned.petId, config.caps)')
  const model = body.indexOf('await callModel(')
  assert(body.indexOf('user.auth.getUser()') >= 0 && verified > body.indexOf('user.auth.getUser()'), 'the uid is not the verified one')
  for (const [name, at] of [['consent', consent], ['entitlement', entitled], ['cap', cap], ['model', model]] as const) {
    assert(at > 0, `${name} step not found in the handler`)
  }
  assert(verified < consent && consent < entitled && entitled < cap && cap < model, 'the summary gate is out of order')
  assertEquals(body.split('callModel(').length - 1, 1, 'a second model call in the handler')
  // The one fetch lives in model.ts and is reached only through callModel.
  const model_ = await read('summarize-visit/model.ts')
  assertEquals(model_.split('fetchWithTimeout(').length - 1, 1, 'a second fetch in model.ts')
  for await (const url of sourceFiles(ROOT)) {
    const rel = url.pathname.slice(ROOT.pathname.length)
    if (rel.startsWith('summarize-visit/') && rel !== 'summarize-visit/model.ts' && rel !== 'summarize-visit/index.ts' && !rel.includes('testutil')) {
      assert(!(await read(rel)).includes('callModel('), `${rel} calls the model`)
    }
  }
})

Deno.test('consent guard — the AI lead: no ticket, no fetch; a ticket only from an allowing gate', async () => {
  const model = await read('generate-report/aiLead/model.ts')
  const send = model.slice(model.indexOf('export async function sendChecked'))
  const refuse = send.indexOf('if (ticket === null || !MINTED.has(ticket)) return')
  assert(refuse > 0, 'sendChecked no longer refuses a missing ticket')
  assert(refuse < send.indexOf('fetchWithTimeout('), 'sendChecked fetches before it checks the ticket')
  assert(send.indexOf('assertSendable(role, body)') < send.indexOf('fetchWithTimeout('), 'sendChecked fetches before it checks the payload')
  assert(/export function ticketFor\(gate: SummaryGate\): GateTicket \| null \{\s*return gate\.allow === true \? mint\(\) : null/.test(model), 'ticketFor mints on something other than an allowing gate')
  assertEquals((model.match(/(?<!function )\bmint\(\)/g) ?? []).length, 1, 'a ticket minted somewhere other than ticketFor')
  assertEquals(model.split('fetchWithTimeout(').length - 1, 1, 'a second fetch in model.ts')
})

Deno.test('consent guard — the AI lead: the one ticket comes from runSummaryGate, for the verified uid', async () => {
  const minted: string[] = []
  for await (const url of sourceFiles(ROOT)) {
    const rel = url.pathname.slice(ROOT.pathname.length)
    if (rel.endsWith('.test.ts') || rel === 'generate-report/aiLead/model.ts') continue
    if (blankComments(await Deno.readTextFile(url)).includes('ticketFor(')) minted.push(rel)
  }
  assertEquals(minted, ['generate-report/aiLead/leadPipeline.ts'])
  const pipeline = await read('generate-report/aiLead/leadPipeline.ts')
  assert(/const gate = await io\.runGate\(true\)[\s\S]*?const ticket = ticketFor\(gate\)/.test(pipeline), 'the ticket is not minted from the spending gate')
  assertEquals(pipeline.split('ticketFor(').length - 1, 1)
  const run = await read('generate-report/aiLead/run.ts')
  assert(/runGate: \(spend\) => runSummaryGate\(summaryGateIO\(admin, user, key\.uid, key\.petId\), key\.uid, \{ spend \}\)/.test(run), 'runGate is not the shared summary gate for the key\'s uid')
  // The keep's gate (CUL-2575): the same reads, for the same verified key (rls-privacy-reviewer L1).
  assert(/keepGate: \(\) => runKeepGate\(summaryGateIO\(admin, user, key\.uid, key\.petId\), key\.uid\)/.test(run), 'keepGate is not the shared keep gate for the key\'s uid')
  const keepFn = (await read('generate-report/index.ts')).split('async function keepForPet(')[1] ?? ''
  const keepBody = keepFn.slice(0, keepFn.indexOf('\n}\n'))
  assert(/draftLeadIO\(adminClient, supabase, \{ reportId, petId, uid: user\.id \}\)/.test(keepBody), 'the keep\'s draft key uid is not the verified user.id')
  assert(keepBody.indexOf('if (userErr || !user) return') >= 0 && keepBody.indexOf('if (userErr || !user) return') < keepBody.indexOf('draftLeadIO('), 'the keep uses the uid before it is verified')
  const index = await read('generate-report/index.ts')
  const fn = index.slice(index.indexOf('async function aiLeadForPet('))
  const body = fn.slice(0, fn.indexOf('\n}\n'))
  assert(/draftLeadIO\(adminClient, supabase, \{ reportId: req\.reportId, petId, uid: user\.id \}\)/.test(body), 'the draft key\'s uid is not the verified user.id')
  const verified = body.indexOf('if (userErr || !user) return')
  assert(body.indexOf('supabase.auth.getUser(') >= 0 && verified > body.indexOf('supabase.auth.getUser('), 'aiLeadForPet does not verify the uid')
  assert(verified < body.indexOf('draftLeadIO('), 'the uid is used before it is verified')
})

Deno.test('consent guard — every registered file reads consent through the one reader, for the verified uid', async () => {
  for (const rel of Object.keys(REGISTERED)) {
    const src = await read(rel)
    assert(/import \{[^}]*\breadAiBoundaryConsent\b[^}]*\} from '(\.\.\/_shared|\.)\/aiConsent\.ts'/.test(src), `${rel} does not import the consent reader`)
    // The first argument is a client expression (one level of parens: `serviceClient()`).
    const calls = src.match(/readAiBoundaryConsent\((?:[^()]|\([^()]*\))*\)/g) ?? []
    assert(calls.length >= 1, `${rel} never calls the consent reader`)
    for (const c of calls) assert(/,\s*user\.id\)$/.test(c), `${rel} reads consent for something other than the verified uid: ${c}`)
    // No hand-rolled read of the table beside the reader.
    assert(!/from\('ai_consent'\)/.test(src), `${rel} reads ai_consent directly instead of through the reader`)
  }
})

for (const rel of ['extract-food-from-photo/index.ts', 'extract-medication-from-photo/index.ts']) {
  Deno.test(`consent guard — ${rel}: declined returns feature_disabled before the gate config, the counter, the download and the model`, async () => {
    const src = await read(rel)
    const handler = src.slice(src.indexOf('const handler = async'))
    const gate = handler.indexOf('if (!(await readAiBoundaryConsent(adminClient, user.id))) return featureDisabledResponse()')
    assert(gate > 0, 'the declined branch is gone or no longer returns feature_disabled')
    assert(handler.indexOf('auth.getUser()') < gate, 'the gate runs before the uid is verified')
    for (const must of ['readGateConfig(', 'recordUsage(']) assert(handler.includes(must), `${must} left the handler: re-point this pin`)
    for (const after of ['readGateConfig(', 'recordUsage(', 'fetchUsableImageBlob(', 'downloadLabel(', 'checkedDownload(', '.download(', 'runVisionCall(', 'fetchWithTimeout(']) {
      const at = handler.indexOf(after)
      if (at >= 0) assert(at > gate, `${after} runs before the consent gate`)
    }
    assertEquals(handler.split('readAiBoundaryConsent(').length - 1, 1, 'a second consent read in the handler')
  })
}
