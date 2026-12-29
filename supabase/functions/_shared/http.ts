// Supabase Edge Function shared util — fetch with an abort-on-timeout (CUL-258 / B-130).
//
// Every Anthropic `fetch` in the Edge Functions was unbounded: a hung upstream held
// the function open to Supabase's wall-clock ceiling. This wraps fetch in an
// AbortController that fires after `timeoutMs`, turning a stall, before the reply or partway
// through it, into a prompt, catchable rejection. Applied to every Claude call site.
//
// The thrown message deliberately contains no "Claude API error 400" substring:
// incident-analysis.ts's vision-call catch treats a 400 as a permanently-unreadable
// image (degrade to photoUnreadable) and RE-THROWS everything else as a transient,
// retryable failure. A timeout IS transient, so its message must NOT match the 400
// branch — it belongs on the re-throw path (a `failed` row + retry CTA), never a
// degrade-to-benign read. That fail-safe contract is pinned by http.test.ts.

// Default ceiling for a single Anthropic request. One image + one tool call responds
// well under 30s (CUL-258), so 30s is generous headroom, not a tight bound — it
// exists to cap a HUNG upstream, never to clip a slow-but-healthy call.
export const ANTHROPIC_FETCH_TIMEOUT_MS = 30_000

// fetch(), with ONE deadline over the whole reply: headers and body (CUL-3497). It used to
// end once the headers arrived, so a reply that started and then stalled held its caller
// open, and in Ask held back a warning already found.
//
// A header stall rejects here. A body stall rejects the caller's own `json()` / `text()`,
// with the same words. Neither resolves to a partial reply, so every caller's existing
// error handling carries the failure. `fetchImpl` is injectable for tests only; production
// callers pass (url, init), and a limit of their own where 30s is not enough.
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = ANTHROPIC_FETCH_TIMEOUT_MS,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController()
  const deadline = performance.now() + timeoutMs
  const timedOut = () => new Error(`Request to ${url} timed out after ${timeoutMs}ms`)
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal })
    return withBodyDeadline(res, deadline, controller, timedOut)
  } catch (err) {
    // An abort surfaces as an AbortError from fetch; translate it into a legible,
    // provider-agnostic timeout error. Any non-abort error (a real network failure)
    // propagates unchanged so callers can't mistake it for a timeout.
    if (controller.signal.aborted) throw timedOut()
    throw err
  } finally {
    clearTimeout(timer)
  }
}

// The same status, headers and bytes, each read of the body bounded by what is left of the
// deadline. Read as the caller reads, never up front: Ask does not read an error reply's
// body, so reading it here would make a stalled one delay the warning Ask holds. A timer
// exists only while a read is waiting, so a body nobody reads leaves nothing running.
function withBodyDeadline(
  res: Response,
  deadline: number,
  controller: AbortController,
  timedOut: () => Error,
): Response {
  if (!res.body) return res
  const reader = res.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      // Checked first, so a body that always has a little more ready cannot outrun the timer.
      const left = deadline - performance.now()
      if (left <= 0) {
        controller.abort()
        throw timedOut()
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      // Raced, not left to the abort alone: the limit must hold even if the body ignores it.
      const limit = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(timedOut())
          controller.abort()
        }, left)
      })
      try {
        const { done, value } = await Promise.race([reader.read(), limit])
        if (done) out.close()
        else out.enqueue(value)
      } finally {
        clearTimeout(timer)
      }
    },
    cancel: (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 })
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
}
