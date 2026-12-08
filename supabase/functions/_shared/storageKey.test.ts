// CUL-1456 — the one key check every service-role Storage read passes, and the guard that keeps
// every read going through it.
import { assert, assertEquals, assertStrictEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { blankComments, sourceFiles } from './sourceScan.testutil.ts'
import {
  checkedDownload,
  eventPhotoShape,
  foodPhotoShape,
  isStorageKey,
  medicationLabelShape,
  savedCopyShape,
  storageKeyRefusal,
} from './storageKey.ts'

const PET = '11111111-1111-4111-8111-111111111111'
const EVT = '22222222-2222-4222-8222-222222222222'
const ATT = '33333333-3333-4333-8333-333333333333'
const OTHER = '44444444-4444-4444-8444-444444444444'

// ── The shape ────────────────────────────────────────────────────────────────

Deno.test('storageKey — the real event photo key passes, in either case for the verified pet', () => {
  // Production holds keys whose folder is not the row's event (CUL-1456): only the pet is bound.
  assert(isStorageKey(`${PET}/${OTHER}/${ATT}.jpg`, eventPhotoShape(PET)))
  assert(isStorageKey(`${PET}/${EVT}/${ATT}.jpg`, eventPhotoShape(PET)))
  assert(isStorageKey(`${PET}/${EVT}/${ATT}.heic`, eventPhotoShape(PET)))
  assert(isStorageKey(`${PET}/${EVT}/${ATT}.jpg`, eventPhotoShape(PET.toUpperCase())))
})

const TRAVERSALS = [
  `${PET}/../${OTHER}/${EVT}/${ATT}.jpg`,
  `${PET}/${EVT}/../${ATT}.jpg`,
  `${PET}/%2e%2e/${OTHER}/${ATT}.jpg`,
  `${PET}/%2E%2E/${OTHER}/${ATT}.jpg`,
  `${PET}/.%2E/${OTHER}/${ATT}.jpg`,
  `${PET}/./${ATT}.jpg`,
  `${PET}/${EVT}/..%2f${ATT}.jpg`,
  `${PET}/${EVT}/%2e%2e%2f${ATT}.jpg`,
  `${PET}\\..\\${OTHER}/${EVT}/${ATT}.jpg`,
  `/${PET}/${EVT}/${ATT}.jpg`,
  `${PET}//${ATT}.jpg`,
  `${PET}/${EVT}/${ATT}.jpg/`,
  `${PET}/${EVT}/${ATT}.jpg?x=1`,
  `${PET}/${EVT}/${ATT}.jpg#x`,
  `${PET}/${EVT}/${ATT}..jpg`,
  `${PET}/${EVT}/${ATT}.JPG.exe`,
  `${PET}/${EVT}/${ATT}`,
  `${PET}/${EVT}/x.jpg`,
  `${OTHER}/${EVT}/${ATT}.jpg`,
  '',
]
for (const key of TRAVERSALS) {
  Deno.test(`storageKey — refuses ${JSON.stringify(key.replace(/[0-9a-f-]{36}/gi, 'ID'))}`, () => {
    assert(storageKeyRefusal(key, eventPhotoShape(PET)) !== null)
  })
}

Deno.test('storageKey — a non-string and an over-long key are refused', () => {
  assert(!isStorageKey(null, eventPhotoShape(PET)))
  assert(!isStorageKey(42, eventPhotoShape(PET)))
  assert(!isStorageKey(`${PET}/${'a'.repeat(600)}.jpg`, foodPhotoShape(PET)))
})

Deno.test('storageKey — an empty exact segment matches nothing', () => {
  assert(!isStorageKey(`/${EVT}/${ATT}.jpg`, eventPhotoShape('')))
})

Deno.test('storageKey — the food, medication and saved-copy shapes take their real keys and refuse traversal', () => {
  assert(isStorageKey(`${PET}/0-front.jpg`, foodPhotoShape(PET)))
  assert(isStorageKey(`${PET}/0-qab12cd34-front.jpg`, foodPhotoShape(PET)))
  assert(!isStorageKey(`${PET}/%2e%2e/${OTHER}/0-front.jpg`, foodPhotoShape(PET)))
  assert(!isStorageKey(`${OTHER}/0-front.jpg`, foodPhotoShape(PET)))
  assert(isStorageKey(`${PET}/${EVT}/0-label.jpg`, medicationLabelShape(PET, '0-label')))
  assert(!isStorageKey(`${PET}/%2e%2e/${OTHER}/0-label.jpg`, medicationLabelShape(PET, '0-label')))
  assert(isStorageKey(`${PET}/${EVT}.html`, savedCopyShape(PET)))
  assert(!isStorageKey(`${PET}/../${OTHER}/${EVT}.html`, savedCopyShape(PET)))
  assert(!isStorageKey(`${OTHER}/${EVT}.html`, savedCopyShape(PET)))
})

// ── The download ─────────────────────────────────────────────────────────────

function recorder() {
  const calls: string[] = []
  const client = {
    storage: {
      from: (_b: string) => ({
        download: (path: string) => {
          calls.push(path)
          return Promise.resolve({ data: new Blob([new Uint8Array(4)]), error: null })
        },
      }),
    },
  }
  // deno-lint-ignore no-explicit-any
  return { client: client as any, calls }
}

Deno.test('checkedDownload — a refused key never reaches Storage', async () => {
  const { client, calls } = recorder()
  const r = await checkedDownload(client, 'nyx-event-attachments', `${PET}/%2e%2e/${OTHER}/${ATT}.jpg`, eventPhotoShape(PET))
  assertStrictEquals(r.refused, true)
  assertStrictEquals(r.data, null)
  assertEquals(calls, [])
})

Deno.test('checkedDownload — the real key reaches Storage unchanged', async () => {
  const { client, calls } = recorder()
  const key = `${PET}/${EVT}/${ATT}.jpg`
  const r = await checkedDownload(client, 'nyx-event-attachments', key, eventPhotoShape(PET))
  assertStrictEquals(r.refused, false)
  assert(r.data !== null)
  assertEquals(calls, [key])
})

// ── The guard: no service-role read under supabase/functions skips the helper ──

const ROOT = new URL('../', import.meta.url) // supabase/functions/
const HELPER = '_shared/storageKey.ts'
const STORAGE_READ = /\.\s*download\b|\[\s*['\"`]download['\"`]\s*\]|\{[^{}]*\bdownload\b[^{}]*\}\s*=|\bcreateSignedUrls?\b|\bgetPublicUrl\b|storage\/v1\/object/g

function storageReadsIn(src: string): number {
  return (blankComments(src).match(STORAGE_READ) ?? []).length
}

Deno.test('storageKey guard — the scan sees a direct read when there is one (the guard, proven)', () => {
  assertEquals(storageReadsIn("await admin.storage.from('b').download(path)"), 1)
  assertEquals(storageReadsIn("await bucket\n  .download(path, { transform })"), 1)
  assertEquals(storageReadsIn("await admin.storage.from('b').createSignedUrl(path, 60)"), 1)
  assertEquals(storageReadsIn("// bucket.download(path) in a comment"), 0)
  assertEquals(storageReadsIn("await checkedDownload(admin, 'b', path, shape)"), 0)
  assertEquals(storageReadsIn("await bucket['download'](path)"), 1)
  assertEquals(storageReadsIn("const dl = bucket.download; await dl(path)"), 1)
  assertEquals(storageReadsIn("const { download } = admin.storage.from('b')"), 1)
  assertEquals(storageReadsIn("await fetch(`${url}/storage/v1/object/b/${path}`)"), 1)
})

Deno.test('storageKey guard — every Storage read under supabase/functions goes through the helper', async () => {
  const offenders: string[] = []
  let helperReads = 0
  for await (const url of sourceFiles(ROOT)) {
    const rel = url.pathname.slice(ROOT.pathname.length)
    const n = storageReadsIn(await Deno.readTextFile(url))
    if (rel === HELPER) helperReads = n
    else if (n > 0) offenders.push(`${rel} (${n})`)
  }
  assertEquals(offenders, [], 'a Storage read outside _shared/storageKey.ts: route it through checkedDownload')
  // Two in the helper: its one download, and the `Bucket['download']` type its options borrow.
  assertEquals(helperReads, 2, 'the helper is the one place a download is issued')
})
