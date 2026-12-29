// Unit tests for fetchWithTimeout (CUL-258 / B-130).
// Run with: deno test -A supabase/functions/_shared/http.test.ts
//
// Covers the things the timeout wrapper must get right:
//   1. a healthy response passes through untouched (and the abort timer is cleared —
//      Deno's op-leak sanitizer fails the test if clearTimeout is ever dropped);
//   2. a hung upstream rejects with a legible "timed out" error;
//   3. the FAIL-SAFE CONTRACT — that timeout error carries no "Claude API error 400"
//      substring, so incident-analysis.ts's vision-call catch re-throws it as a
//      transient failure (a `failed` row + retry CTA) instead of misclassifying it as
//      a permanently-unreadable image (degrade to a benign photoUnreadable read).
//      The same words cover a reply that starts and then stalls (CUL-3497);
//   4. a real (non-abort) network error propagates unchanged — never mislabelled a timeout.

import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { fetchWithTimeout, ANTHROPIC_FETCH_TIMEOUT_MS } from './http.ts'

const URL = 'https://api.anthropic.com/v1/messages'

// A fetch that never settles until its signal aborts — models a hung upstream.
const hangingFetch: typeof fetch = (_input, init) =>
  new Promise<Response>((_resolve, reject) => {
    const signal = (init as RequestInit | undefined)?.signal
    if (signal?.aborted) {
      reject(new DOMException('The signal has been aborted', 'AbortError'))
      return
    }
    signal?.addEventListener('abort', () =>
      reject(new DOMException('The signal has been aborted', 'AbortError')),
    )
  })

Deno.test('fetchWithTimeout — the default ceiling is 30s (CUL-258 headroom, not a tight bound)', () => {
  assertEquals(ANTHROPIC_FETCH_TIMEOUT_MS, 30_000)
})

Deno.test('fetchWithTimeout — a healthy response passes straight through, with the abort signal wired in', async () => {
  let sawSignal = false
  const okFetch: typeof fetch = (_input, init) => {
    // The wrapper must attach an AbortSignal so it can actually cancel a hung call.
    sawSignal = (init as RequestInit | undefined)?.signal instanceof AbortSignal
    return Promise.resolve(new Response('ok', { status: 200 }))
  }

  // A generous timeout that will NOT fire; the timer must still be cleared on success
  // (Deno's timer/op-leak sanitizer fails this test if clearTimeout is dropped).
  const res = await fetchWithTimeout(URL, { method: 'POST' }, 30_000, okFetch)

  assertEquals(res.status, 200)
  assertEquals(await res.text(), 'ok')
  assert(sawSignal, 'wrapper should pass an AbortSignal into the underlying fetch')
})

Deno.test('fetchWithTimeout — a hung upstream aborts and rejects with a legible timeout error', async () => {
  let threw: unknown
  try {
    await fetchWithTimeout(URL, { method: 'POST' }, 5, hangingFetch)
  } catch (err) {
    threw = err
  }

  assert(threw instanceof Error, 'a hung call must reject')
  const message = (threw as Error).message
  assertStringIncludes(message, 'timed out')
  assertStringIncludes(message, '5ms')
})

Deno.test('fetchWithTimeout — FAIL-SAFE: the timeout error is NOT a "Claude API error 400" (must re-throw, never degrade to a benign read)', async () => {
  // incident-analysis.ts degrades ONLY on a message containing "Claude API error 400"
  // (a permanently-unreadable image → photoUnreadable) and re-throws everything else as a
  // transient, retryable failure. A timeout is transient, so its message must never match
  // that branch — otherwise a hung upstream would silently produce a reassuring n=1 read.
  let threw: unknown
  try {
    await fetchWithTimeout(URL, { method: 'POST' }, 5, hangingFetch)
  } catch (err) {
    threw = err
  }
  const message = (threw as Error).message
  assert(
    !message.includes('Claude API error 400'),
    'timeout message must not collide with the vision-call degrade branch',
  )
})

Deno.test('fetchWithTimeout — a real network error propagates unchanged (never mislabelled a timeout)', async () => {
  const networkErr = new TypeError('network unreachable')
  const failingFetch: typeof fetch = () => Promise.reject(networkErr)

  let threw: unknown
  try {
    // Large timeout so the timer cannot be the cause; the rejection is the network error.
    await fetchWithTimeout(URL, { method: 'POST' }, 30_000, failingFetch)
  } catch (err) {
    threw = err
  }

  assertEquals(threw, networkErr)
  assert(!(threw as Error).message.includes('timed out'), 'a network error is not a timeout')
})

// ── A reply that starts and then stalls (CUL-3497) ──────────────────────────────────────────

const REPLY = '{"content":[]}'

// Headers at once, then `first`, then nothing, ever. `deaf` ignores the abort signal, so only
// the wrapper's own limit can end the read; otherwise the body errors as a real fetch's does.
function stallingFetch(first: string, opts: { status?: number; deaf?: boolean } = {}) {
  const seen: { signal?: AbortSignal } = {}
  const impl = ((_input: unknown, init?: RequestInit) => {
    seen.signal = init?.signal ?? undefined
    const body = new ReadableStream<Uint8Array>({
      start(out) {
        if (first) out.enqueue(new TextEncoder().encode(first))
        if (!opts.deaf) seen.signal?.addEventListener('abort', () => out.error(new DOMException('aborted', 'AbortError')))
      },
    })
    return Promise.resolve(new Response(body, { status: opts.status ?? 200 }))
  }) as typeof fetch
  return { impl, seen }
}

// The rejection, or a failure within two seconds: a lost limit must fail here, not hang the run.
async function caught(p: Promise<unknown>): Promise<Error> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const hung = new Promise<string>((r) => { timer = setTimeout(() => r('nothing ended the read'), 2_000) })
  const got = await Promise.race([p.then(() => 'it resolved', (err) => err), hung])
  clearTimeout(timer)
  assert(got instanceof Error, `expected a rejection: ${got}`)
  return got
}

Deno.test('fetchWithTimeout — a body that stalls gives the SAME message as headers that stall, never the 400 branch', async () => {
  const headers = await caught(fetchWithTimeout(URL, { method: 'POST' }, 20, hangingFetch))
  for (const first of ['', '{"content":[']) {
    for (const deaf of [false, true]) {
      for (const read of ['json', 'text', 'arrayBuffer'] as const) {
        const { impl, seen } = stallingFetch(first, { deaf })
        const res = await fetchWithTimeout(URL, { method: 'POST' }, 20, impl)
        assertEquals(res.status, 200)
        const body = await caught(res[read]())
        assertEquals(body.message, headers.message)
        assert(!body.message.includes('Claude API error 400'))
        assert(seen.signal?.aborted, 'the connection is dropped, not left open')
      }
    }
  }
})

Deno.test('fetchWithTimeout — FAIL-SAFE: a 400 whose own text stalls is a timeout, not an unreadable photo', async () => {
  // The line incident-analysis.ts runs on an error status.
  const { impl } = stallingFetch('{"error":', { status: 400 })
  const err = await caught((async () => {
    const res = await fetchWithTimeout(URL, { method: 'POST' }, 20, impl)
    if (!res.ok) throw new Error(`Claude API error ${res.status}: ${await res.text()}`)
  })())
  assertStringIncludes(err.message, 'timed out')
  assert(!err.message.includes('Claude API error 400'))
})

Deno.test('fetchWithTimeout — one limit, not one per read: a body that drips past it is stopped', async () => {
  let timer: ReturnType<typeof setInterval> | undefined
  const drip = (() => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
    start(out) { timer = setInterval(() => out.enqueue(new Uint8Array([32])), 5) },
    cancel() { clearInterval(timer) },
  })))) as typeof fetch
  const started = performance.now()
  const err = await caught((await fetchWithTimeout(URL, { method: 'POST' }, 60, drip)).text())
  clearInterval(timer)
  assertStringIncludes(err.message, 'timed out after 60ms')
  assert(performance.now() - started < 2_000)
})

Deno.test('fetchWithTimeout — the time the headers took comes off the body\'s share', async () => {
  const { impl } = stallingFetch('{')
  const slow = (async (i: string, init?: RequestInit) => {
    await new Promise((r) => setTimeout(r, 500))
    return impl(i, init)
  }) as typeof fetch
  const started = performance.now()
  await caught((await fetchWithTimeout(URL, { method: 'POST' }, 700, slow)).text())
  assert(performance.now() - started < 1_100, 'a fresh limit for the body would take 1200ms')
})

Deno.test('fetchWithTimeout — a body that never stops being ready cannot outrun the limit', async () => {
  const giveUp = performance.now() + 1_000 // so a lost limit fails here rather than spinning
  const flood = (() => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
    pull(out) { performance.now() < giveUp ? out.enqueue(new Uint8Array(1)) : out.error(new Error('outran the limit')) },
  })))) as typeof fetch
  const err = await caught((await fetchWithTimeout(URL, { method: 'POST' }, 30, flood)).text())
  assertStringIncludes(err.message, 'timed out')
})

Deno.test('fetchWithTimeout — a slow body inside the limit arrives whole, and the Response is the one callers use today', async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(60_000))
  const slow = (status: number) => (() => {
    let at = 0
    return Promise.resolve(new Response(new ReadableStream<Uint8Array>({
      async pull(out) {
        await new Promise((r) => setTimeout(r, 2))
        if (at >= bytes.length) return out.close()
        out.enqueue(bytes.slice(at, at += 10_000))
      },
    }), { status, statusText: 'As sent', headers: { 'content-type': 'application/json', 'request-id': 'r1' } }))
  }) as typeof fetch
  for (const status of [200, 429]) {
    const res = await fetchWithTimeout(URL, { method: 'POST' }, 10_000, slow(status))
    assertEquals([res.ok, res.status, res.statusText], [status === 200, status, 'As sent'])
    assertEquals([res.headers.get('content-type'), res.headers.get('request-id')], ['application/json', 'r1'])
    assertEquals(new Uint8Array(await res.arrayBuffer()), bytes)
    assert(res.bodyUsed)
  }
  const json = await fetchWithTimeout(URL, { method: 'POST' }, 10_000, () => Promise.resolve(new Response(REPLY)))
  assertEquals(await json.json(), { content: [] })
  const empty = await fetchWithTimeout(URL, { method: 'POST' }, 10_000, () => Promise.resolve(new Response(null, { status: 204 })))
  assertEquals([empty.status, await empty.text()], [204, ''])
})

Deno.test('fetchWithTimeout — an error body nobody reads is neither waited for nor timed, and cancel reaches it', async () => {
  // Ask returns on an error status without reading the body: past the limit, nothing has run for it.
  const { impl, seen } = stallingFetch('', { status: 529 })
  assertEquals((await fetchWithTimeout(URL, { method: 'POST' }, 20, impl)).status, 529)
  await new Promise((r) => setTimeout(r, 60))
  assertEquals(seen.signal?.aborted, false)

  let cancelled = false
  const open = (() => Promise.resolve(new Response(new ReadableStream({ cancel() { cancelled = true } }), { status: 500 }))) as typeof fetch
  await (await fetchWithTimeout(URL, { method: 'POST' }, 10_000, open)).body?.cancel()
  assert(cancelled)
})

Deno.test('fetchWithTimeout — a connection lost partway through the body is not called a timeout', async () => {
  const lost = new TypeError('connection reset')
  const impl = (() => Promise.resolve(new Response(new ReadableStream({ start(out) { out.error(lost) } })))) as typeof fetch
  assertEquals(await caught((await fetchWithTimeout(URL, { method: 'POST' }, 10_000, impl)).text()), lost)
})
